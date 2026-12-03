import csv
import io
import json
import logging
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.integrations.storage.factory import get_storage_adapter
from app.models.core import Team, User
from app.models.integration import ReportRun, ReportTemplate
from app.models.quality import QualityEvent, RootCause

logger = logging.getLogger(__name__)

COLUMN_LABELS: Dict[str, str] = {
    "event_number": "Error ID",
    "title": "Title",
    "severity": "Severity",
    "status": "Status",
    "process_id": "Process Area",
    "sub_process_id": "Sub-Category",
    "error_type_id": "Error Type",
    "sop_id": "SOP ID",
    "team_name": "Team",
    "owner_name": "Owner",
    "employee_name": "Employee",
    "root_cause": "Root Cause",
    "sla_status": "SLA Status",
    "sla_due_at": "SLA Due",
    "customer_impact": "Customer Impact",
    "financial_impact": "Financial Impact",
    "created_at": "Created At",
    "updated_at": "Updated At",
}

DEFAULT_STANDARD_REPORTS: List[Dict[str, Any]] = [
    {
        "name": "Quality Events Register",
        "description": "Complete register of all quality events with readable QE IDs, severity levels, workflow status, and SLA compliance.",
        "report_type": "Quality Register",
        "columns": ["event_number", "title", "severity", "status", "process_id", "sla_status", "created_at"],
        "filters": {},
    },
    {
        "name": "SLA Breaches & At-Risk Cases",
        "description": "Escalation tracker of quality events approaching or exceeding SLA response deadlines.",
        "report_type": "SLA Compliance",
        "columns": ["event_number", "title", "severity", "status", "owner_name", "sla_status", "sla_due_at"],
        "filters": {"sla_status": ["BREACHED", "AT_RISK", "WARNING"]},
    },
    {
        "name": "Critical & High Severity Incidents",
        "description": "Executive summary of Critical and High impact deviations, including customer and financial impact.",
        "report_type": "Executive Summary",
        "columns": ["event_number", "title", "severity", "status", "customer_impact", "financial_impact", "created_at"],
        "filters": {"severity": ["CRITICAL", "HIGH"]},
    },
    {
        "name": "Governance, Ownership & RCA Pack",
        "description": "Accountability export linking quality events to teams, assigned owners, root cause categories, and current status.",
        "report_type": "Governance & CAPA",
        "columns": ["event_number", "title", "team_name", "owner_name", "root_cause", "status", "updated_at"],
        "filters": {},
    },
]


class ReportingService:
    def __init__(self, db: AsyncSession):
        self.db = db

    async def create_template(
        self,
        tenant_id: str,
        project_id: str,
        name: str,
        description: Optional[str],
        report_type: str,
        columns: List[str],
        filters: Dict[str, Any],
        group_by: Optional[str],
        cron_schedule: Optional[str],
        recipients: Optional[List[str]],
        created_by: Optional[str],
    ) -> ReportTemplate:
        template = ReportTemplate(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            project_id=project_id,
            name=name,
            description=description,
            report_type=report_type,
            columns=columns,
            filters=filters or {},
            group_by=group_by,
            cron_schedule=cron_schedule,
            recipients=recipients,
            created_by=created_by,
        )
        self.db.add(template)
        await self.db.commit()
        await self.db.refresh(template)
        return template

    async def ensure_default_templates(
        self, tenant_id: str, project_id: str, created_by: Optional[str] = None
    ) -> List[ReportTemplate]:
        stmt = (
            select(ReportTemplate)
            .filter_by(tenant_id=tenant_id, project_id=project_id)
            .order_by(ReportTemplate.created_at.asc(), ReportTemplate.id.asc())
        )
        existing = list((await self.db.execute(stmt)).scalars().all())
        if existing:
            return existing

        for spec in DEFAULT_STANDARD_REPORTS:
            self.db.add(
                ReportTemplate(
                    id=str(uuid.uuid4()),
                    tenant_id=tenant_id,
                    project_id=project_id,
                    name=spec["name"],
                    description=spec["description"],
                    report_type=spec["report_type"],
                    columns=spec["columns"],
                    filters=spec["filters"],
                    created_by=created_by,
                )
            )
        await self.db.commit()
        return list((await self.db.execute(stmt)).scalars().all())

    async def get_templates(
        self, tenant_id: str, project_id: str, created_by: Optional[str] = None
    ) -> List[ReportTemplate]:
        return await self.ensure_default_templates(tenant_id, project_id, created_by=created_by)

    async def _query_events_for_template(
        self, tenant_id: str, template: ReportTemplate
    ) -> List[QualityEvent]:
        event_stmt = (
            select(QualityEvent)
            .filter_by(tenant_id=tenant_id, project_id=template.project_id)
            .order_by(QualityEvent.created_at.desc())
        )
        filters = template.filters or {}
        if "status" in filters and filters["status"]:
            event_stmt = event_stmt.filter(QualityEvent.status.in_(filters["status"]))
        if "severity" in filters and filters["severity"]:
            event_stmt = event_stmt.filter(QualityEvent.severity.in_(filters["severity"]))
        if "sla_status" in filters and filters["sla_status"]:
            event_stmt = event_stmt.filter(QualityEvent.sla_status.in_(filters["sla_status"]))
        return list((await self.db.execute(event_stmt)).scalars().all())

    async def _collect_report_rows(
        self, tenant_id: str, template: ReportTemplate
    ) -> Tuple[List[str], List[Dict[str, str]], List[QualityEvent]]:
        events = await self._query_events_for_template(tenant_id, template)

        user_ids = set()
        team_ids = set()
        event_ids = set()
        for ev in events:
            event_ids.add(ev.id)
            if ev.owner_id:
                user_ids.add(ev.owner_id)
            if ev.employee_id:
                user_ids.add(ev.employee_id)
            if ev.team_id:
                team_ids.add(ev.team_id)

        users_map: Dict[str, str] = {}
        if user_ids:
            u_rows = (await self.db.execute(select(User.id, User.name).where(User.id.in_(user_ids)))).all()
            users_map = {uid: uname for uid, uname in u_rows}

        teams_map: Dict[str, str] = {}
        if team_ids:
            t_rows = (await self.db.execute(select(Team.id, Team.name).where(Team.id.in_(team_ids)))).all()
            teams_map = {tid: tname for tid, tname in t_rows}

        rca_map: Dict[str, str] = {}
        if event_ids:
            r_rows = (
                await self.db.execute(
                    select(RootCause.quality_event_id, RootCause.primary_category).where(
                        RootCause.quality_event_id.in_(event_ids)
                    )
                )
            ).all()
            rca_map = {eid: cat for eid, cat in r_rows}

        rows: List[Dict[str, str]] = []
        for ev in events:
            row_dict: Dict[str, str] = {}
            for col in template.columns:
                if col == "event_number":
                    val = ev.event_number or f"QE-{str(ev.id)[:5].upper()}"
                elif col == "owner_name":
                    val = users_map.get(ev.owner_id, ev.owner_id or "Unassigned")
                elif col == "employee_name":
                    val = users_map.get(ev.employee_id, ev.employee_id or "Unknown")
                elif col == "team_name":
                    val = teams_map.get(ev.team_id, ev.team_id or "")
                elif col == "root_cause":
                    val = rca_map.get(ev.id, "")
                else:
                    raw = getattr(ev, col, "")
                    if isinstance(raw, datetime):
                        val = raw.strftime("%Y-%m-%d %H:%M UTC")
                    else:
                        val = "" if raw is None else str(raw)
                row_dict[col] = val
            rows.append(row_dict)

        return list(template.columns), rows, events

    async def build_csv_export(
        self, tenant_id: str, template_id: str, project_id: str, triggered_by: Optional[str] = None
    ) -> Tuple[str, str]:
        """Generate a live CSV export for the given template and record a completed ReportRun."""
        stmt = select(ReportTemplate).filter_by(id=template_id, tenant_id=tenant_id, project_id=project_id)
        template = (await self.db.execute(stmt)).scalars().first()
        if not template:
            raise ValueError("Report Template not found")

        columns, rows, events = await self._collect_report_rows(tenant_id, template)

        output = io.StringIO()
        writer = csv.writer(output)
        writer.writerow([COLUMN_LABELS.get(col, col) for col in columns])
        for row in rows:
            writer.writerow([row.get(col, "") for col in columns])

        now = datetime.now(timezone.utc)
        run = ReportRun(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            template_id=template.id,
            triggered_by=triggered_by,
            trigger_type="manual",
            status="completed",
            row_count=len(events),
            export_format="csv",
            started_at=now,
            completed_at=now,
        )
        self.db.add(run)
        await self.db.commit()

        slug = "".join(ch.lower() if ch.isalnum() else "-" for ch in template.name).strip("-")
        filename = f"{slug}-{now.strftime('%Y-%m-%d')}.csv"
        return filename, output.getvalue()

    async def trigger_run(
        self, template_id: str, tenant_id: str, triggered_by: str, trigger_type: str = "manual", export_format: str = "csv"
    ) -> ReportRun:
        run_id = str(uuid.uuid4())

        stmt = select(ReportTemplate).filter_by(id=template_id, tenant_id=tenant_id)
        template = (await self.db.execute(stmt)).scalars().first()
        if not template:
            raise ValueError("Report Template not found")

        run = ReportRun(
            id=run_id,
            tenant_id=tenant_id,
            template_id=template_id,
            triggered_by=triggered_by,
            trigger_type=trigger_type,
            status="pending",
            export_format=export_format,
        )
        self.db.add(run)
        await self.db.commit()
        await self.db.refresh(run)
        return run

    async def process_report_run(self, run_id: str):
        """Background processing of a report run: builds export content and uploads to configured storage."""
        stmt = select(ReportRun).filter_by(id=run_id)
        run = (await self.db.execute(stmt)).scalars().first()
        if not run or run.status != "pending":
            return

        run.status = "running"
        run.started_at = datetime.now(timezone.utc)
        await self.db.commit()

        try:
            template_stmt = select(ReportTemplate).filter_by(id=run.template_id)
            template = (await self.db.execute(template_stmt)).scalars().first()
            if not template:
                raise ValueError("Report Template not found")

            columns, rows, events = await self._collect_report_rows(run.tenant_id, template)
            run.row_count = len(events)

            fmt = (run.export_format or "csv").lower()
            if fmt == "csv":
                out_buf = io.StringIO()
                writer = csv.writer(out_buf)
                writer.writerow([COLUMN_LABELS.get(col, col) for col in columns])
                for row in rows:
                    writer.writerow([row.get(col, "") for col in columns])
                content_bytes = out_buf.getvalue().encode("utf-8")
                content_type = "text/csv; charset=utf-8"
                object_name = f"reports/{run.id}.csv"
            elif fmt == "json":
                payload = json.dumps({"columns": columns, "rows": rows, "count": len(rows)}, indent=2)
                content_bytes = payload.encode("utf-8")
                content_type = "application/json"
                object_name = f"reports/{run.id}.json"
            else:
                raise ValueError(f"Unsupported export format '{run.export_format}'. Supported formats: csv, json.")

            storage = get_storage_adapter()
            run.storage_key = await storage.upload_file(
                io.BytesIO(content_bytes),
                object_name=object_name,
                content_type=content_type,
                metadata={"report_run_id": run.id, "template_id": template.id},
            )
            run.status = "completed"
        except Exception as e:
            logger.error(f"Report run failed: {e}")
            run.status = "failed"
            run.error_detail = str(e)
        finally:
            run.completed_at = datetime.now(timezone.utc)
            await self.db.commit()
