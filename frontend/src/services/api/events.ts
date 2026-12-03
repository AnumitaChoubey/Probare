import { apiClient, ensureActiveProjectId } from './client';
import { QualityEvent, QualityStatus } from '../../types';

export interface NLInterpretedFilters {
  status?: string | null;
  severity?: string | null;
  process_area?: string | null;
  sop_id?: string | null;
  sla_status?: string | null;
  team?: string | null;
  owner?: string | null;
  employee?: string | null;
  date_from?: string | null;
  date_to?: string | null;
  keywords?: string[];
  interpretation_summary?: string;
}

export interface NLSearchItem extends QualityEvent {
  relevanceScore?: number;
  matchedTerms?: string[];
}

export interface NLSearchResult {
  query: string;
  interpretedFilters: NLInterpretedFilters;
  interpretationSummary: string;
  usedAi: boolean;
  totalMatches: number;
  items: NLSearchItem[];
}

export const formatEventId = (ev?: { id?: string; eventNumber?: string } | null): string => {
  if (!ev) return '';
  if (ev.eventNumber) return ev.eventNumber;
  return ev.id ? `QE-${ev.id.slice(0, 5).toUpperCase()}` : '';
};

// Maps backend snake_case response → frontend camelCase QualityEvent type
function mapEventFromApi(e: any): QualityEvent {
  const now = new Date();
  const slaDue = e.sla_due_at ? new Date(e.sla_due_at) : new Date(now.getTime() + 48 * 3600 * 1000);
  const hoursRemaining = Math.round((slaDue.getTime() - now.getTime()) / 3600000 * 10) / 10;
  const slaStatus = hoursRemaining < 0 ? 'Breached' : hoursRemaining < 8 ? 'At Risk' : hoursRemaining < 20 ? 'Warning' : 'On Track';

  return {
    id: e.id,
    eventNumber: e.event_number || (e.id ? `QE-${String(e.id).slice(0, 5).toUpperCase()}` : undefined),
    title: e.title || '(Untitled)',
    date: e.created_at ? new Date(e.created_at).toLocaleString() : '',
    createdAtIso: e.created_at || undefined,
    employee: e.employee_name || e.employee_id || 'Unknown',
    employeeId: e.employee_id || '',
    team: e.team_name || e.team_id || 'Unknown Team',
    processArea: e.process_id || '',
    subCategory: e.sub_process_id || '',
    errorType: e.error_type_id || '',
    sopId: e.sop_id || '',
    sopTitle: e.sop_title || e.sop_id || '',
    sopExcerpt: e.sop_excerpt || undefined,
    severity: e.severity || 'MEDIUM',
    status: e.status || 'Logged',
    owner: e.owner_name || e.owner_id || 'Unassigned',
    createdBy: e.created_by_name || e.created_by_id || '',
    description: e.description || '',
    customerImpact: e.customer_impact || '',
    financialImpact: e.financial_impact || undefined,
    complianceImpact: e.compliance_impact || undefined,
    expectedOutcome: e.expected_outcome || undefined,
    actualOutcome: e.actual_outcome || undefined,
    transactionId: e.transaction_id || undefined,
    customerId: e.customer_id || undefined,
    tenor: e.tenor || undefined,
    rootCause: e.root_cause || undefined,
    employeeRole: e.employee_role || undefined,
    slaDueDate: slaDue.toISOString(),
    slaDeadline: slaDue.toISOString(),
    slaStatus,
    slaHoursRemaining: hoursRemaining,
    evidence: Array.isArray(e.evidence) ? e.evidence : [],
    rebuttal: e.rebuttal || undefined,
    rca: e.rca || undefined,
    correctiveActions: Array.isArray(e.corrective_actions) ? e.corrective_actions : [],
    effectiveness: e.effectiveness || undefined,
    history: Array.isArray(e.history) ? e.history : [],
    version: e.version || 1,
  };
}

export const eventsApi = {
  getEvents: async (params?: Record<string, any>): Promise<QualityEvent[]> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.get(`/projects/${projectId}/quality-events`, {
      params: { limit: 100, ...params }
    });
    const items = response.data.items || response.data;
    return Array.isArray(items) ? items.map(mapEventFromApi) : [];
  },
  
  getEvent: async (id: string): Promise<QualityEvent> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.get(`/projects/${projectId}/quality-events/${id}`);
    return mapEventFromApi(response.data);
  },
  
  createEvent: async (data: any): Promise<QualityEvent> => {
    const projectId = await ensureActiveProjectId();
    const payload = {
      title: data.title,
      description: data.description,
      severity: data.severity || 'MEDIUM',
      status: data.status || 'Logged',
      employee_id: data.employeeId || data.employee_id || 'system',
      team_id: data.teamId || data.team_id || data.team,
      process_id: data.processArea || data.processId || data.process_id,
      sub_process_id: data.subCategory || data.sub_process_id,
      error_type_id: data.errorType || data.error_type_id,
      sop_id: data.sopId || data.sop_id,
      customer_impact: data.customerImpact || data.customer_impact || 'None',
      financial_impact: data.financialImpact !== undefined ? String(data.financialImpact) : data.financial_impact,
      compliance_impact: data.complianceImpact || data.compliance_impact,
      expected_outcome: data.expectedOutcome || data.expected_outcome,
      actual_outcome: data.actualOutcome || data.actual_outcome,
      owner_id: data.ownerId || data.owner_id
    };

    const response = await apiClient.post(`/projects/${projectId}/quality-events`, payload);
    return mapEventFromApi(response.data);
  },
  
  updateEvent: async (id: string, data: Partial<QualityEvent>): Promise<QualityEvent> => {
    const projectId = await ensureActiveProjectId();
    const payload: Record<string, any> = {};
    if (data.version !== undefined) payload.expected_version = data.version;
    if (data.title !== undefined) payload.title = data.title;
    if (data.description !== undefined) payload.description = data.description;
    if (data.severity !== undefined) payload.severity = data.severity;
    if (data.customerImpact !== undefined) payload.customer_impact = data.customerImpact;
    if (data.financialImpact !== undefined) payload.financial_impact = String(data.financialImpact);
    if (data.complianceImpact !== undefined) payload.compliance_impact = data.complianceImpact;
    if (data.expectedOutcome !== undefined) payload.expected_outcome = data.expectedOutcome;
    if (data.actualOutcome !== undefined) payload.actual_outcome = data.actualOutcome;
    if (data.processArea !== undefined) payload.process_id = data.processArea;
    if (data.subCategory !== undefined) payload.sub_process_id = data.subCategory;
    if (data.errorType !== undefined) payload.error_type_id = data.errorType;
    if (data.sopId !== undefined) payload.sop_id = data.sopId;
    if (data.team !== undefined) payload.team_id = data.team;
    if (data.employeeId !== undefined) payload.employee_id = data.employeeId;

    const response = await apiClient.patch(`/projects/${projectId}/quality-events/${id}`, payload);
    return mapEventFromApi(response.data);
  },
  
  updateStatus: async (id: string, status: QualityStatus, expected_version: number = 1): Promise<QualityEvent> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(`/projects/${projectId}/quality-events/${id}/transitions`, {
      target_state: status,
      expected_version: expected_version,
      reason: 'Status transition from UI'
    });
    return mapEventFromApi(response.data);
  },

  nlSearch: async (query: string, limit: number = 50): Promise<NLSearchResult> => {
    const projectId = await ensureActiveProjectId();
    const response = await apiClient.post(`/projects/${projectId}/quality-events/nl-search`, {
      query,
      limit,
    });
    const data = response.data || {};
    const items: NLSearchItem[] = (Array.isArray(data.items) ? data.items : []).map((raw: any) => ({
      ...mapEventFromApi(raw),
      relevanceScore: typeof raw.relevance_score === 'number' ? raw.relevance_score : undefined,
      matchedTerms: Array.isArray(raw.matched_terms) ? raw.matched_terms : [],
    }));
    return {
      query: data.query || query,
      interpretedFilters: data.interpreted_filters || {},
      interpretationSummary: data.interpretation_summary || '',
      usedAi: Boolean(data.used_ai),
      totalMatches: typeof data.total_matches === 'number' ? data.total_matches : items.length,
      items,
    };
  },
};
