import path from "path";
import { app } from "electron";
import fs from "fs";

interface OutboxRecord {
  id: number;
  entity_type: string;
  entity_local_id: string;
  operation: string;
  payload_json: string;
  idempotency_key: string;
  created_at: string;
  attempt_count: number;
  last_attempt_at: string | null;
  status: string;
}

interface LocalErrorRecord {
  _local_id: string;
  _server_id: string | null;
  _sync_status: string;
  _local_version: number;
  _server_version: number | null;
  _last_synced_at: string | null;
  _created_offline: number;
  event_number: string | null;
  title: string;
  description: string;
  status: string;
  severity: string;
  project_id: string;
  employee_id: string;
  created_by_id: string;
  team_id: string;
  process_id: string;
  sub_process_id: string | null;
  error_type_id: string | null;
  sop_id: string | null;
  owner_id: string | null;
  customer_impact: string | null;
  financial_impact: string | null;
  compliance_impact: string | null;
  sla_due_at: string | null;
  sla_status: string | null;
  closed_at: string | null;
}

interface LocalDbStore {
  nextOutboxId: number;
  sync_outbox: OutboxRecord[];
  quality_error: LocalErrorRecord[];
}

function getStorePath(): string {
  const userDataPath = app.getPath("userData");
  return path.join(userDataPath, "qems-local.json");
}

function loadStore(): LocalDbStore {
  const storePath = getStorePath();
  if (!fs.existsSync(storePath)) {
    return { nextOutboxId: 1, sync_outbox: [], quality_error: [] };
  }
  try {
    const raw = fs.readFileSync(storePath, "utf-8");
    const parsed = JSON.parse(raw);
    return {
      nextOutboxId:
        typeof parsed.nextOutboxId === "number" ? parsed.nextOutboxId : 1,
      sync_outbox: Array.isArray(parsed.sync_outbox) ? parsed.sync_outbox : [],
      quality_error: Array.isArray(parsed.quality_error)
        ? parsed.quality_error
        : [],
    };
  } catch {
    return { nextOutboxId: 1, sync_outbox: [], quality_error: [] };
  }
}

function saveStore(store: LocalDbStore): void {
  const storePath = getStorePath();
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  const tmpPath = `${storePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), "utf-8");
  fs.renameSync(tmpPath, storePath);
}

export function initSchema(): void {
  const storePath = getStorePath();
  if (!fs.existsSync(storePath)) {
    saveStore({ nextOutboxId: 1, sync_outbox: [], quality_error: [] });
  }
}

export function getQualityErrors(filters: any = {}): LocalErrorRecord[] {
  const store = loadStore();
  let rows = store.quality_error;
  if (filters && typeof filters === "object") {
    if (filters.project_id) {
      rows = rows.filter((r) => r.project_id === filters.project_id);
    }
    if (filters.status) {
      rows = rows.filter((r) => r.status === filters.status);
    }
    if (filters.severity) {
      rows = rows.filter((r) => r.severity === filters.severity);
    }
  }
  return rows;
}

export function createQualityError(
  errorData: any,
  localId: string,
  idempotencyKey: string,
) {
  const store = loadStore();
  const record: LocalErrorRecord = {
    _local_id: localId,
    _server_id: errorData._server_id || null,
    _sync_status: "pending",
    _local_version: 1,
    _server_version: errorData._server_version ?? null,
    _last_synced_at: null,
    _created_offline: 1,
    event_number: errorData.event_number || null,
    title: errorData.title || "",
    description: errorData.description || "",
    status: errorData.status || "Draft",
    severity: errorData.severity || "MEDIUM",
    project_id: errorData.project_id || "",
    employee_id: errorData.employee_id || "",
    created_by_id: errorData.created_by_id || "",
    team_id: errorData.team_id || "",
    process_id: errorData.process_id || "",
    sub_process_id: errorData.sub_process_id || null,
    error_type_id: errorData.error_type_id || null,
    sop_id: errorData.sop_id || null,
    owner_id: errorData.owner_id || null,
    customer_impact: errorData.customer_impact || null,
    financial_impact: errorData.financial_impact || null,
    compliance_impact: errorData.compliance_impact || null,
    sla_due_at: errorData.sla_due_at || null,
    sla_status: errorData.sla_status || null,
    closed_at: errorData.closed_at || null,
  };

  store.quality_error.push(record);
  store.sync_outbox.push({
    id: store.nextOutboxId++,
    entity_type: "quality_error",
    entity_local_id: localId,
    operation: "create",
    payload_json: JSON.stringify(errorData),
    idempotency_key: idempotencyKey,
    created_at: new Date().toISOString(),
    attempt_count: 0,
    last_attempt_at: null,
    status: "pending",
  });
  saveStore(store);
  return { success: true, localId };
}

export function updateQualityError(
  localId: string,
  errorData: any,
  idempotencyKey: string,
) {
  const store = loadStore();
  const idx = store.quality_error.findIndex((r) => r._local_id === localId);
  if (idx === -1) throw new Error("Not found");

  const current = store.quality_error[idx];
  const newVersion = current._local_version + 1;
  const newSyncStatus =
    current._sync_status === "synced" ? "pending" : current._sync_status;

  const updated: any = { ...current };
  for (const [k, v] of Object.entries(errorData || {})) {
    if (k.startsWith("_")) continue;
    updated[k] = v;
  }
  updated._local_version = newVersion;
  updated._sync_status = newSyncStatus;

  store.quality_error[idx] = updated;
  store.sync_outbox.push({
    id: store.nextOutboxId++,
    entity_type: "quality_error",
    entity_local_id: localId,
    operation: "update",
    payload_json: JSON.stringify(errorData),
    idempotency_key: idempotencyKey,
    created_at: new Date().toISOString(),
    attempt_count: 0,
    last_attempt_at: null,
    status: "pending",
  });
  saveStore(store);
  return { success: true };
}
