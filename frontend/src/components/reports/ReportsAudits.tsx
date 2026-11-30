import React, { useState } from 'react';
import {
  Download,
  Printer,
  History,
  ArrowRight,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { useQuery, useMutation } from '@tanstack/react-query';
import { reportsApi, auditApi } from '../../services/api';

const ENTITY_TYPE_LABELS: Record<string, string> = {
  QualityEvent: 'Quality Event',
  quality_error: 'Quality Event',
  Evidence: 'Evidence File',
  Decision: 'QA Decision',
  Rebuttal: 'Rebuttal',
  RootCause: 'Root Cause (RCA)',
  CorrectiveAction: 'Corrective Action',
  EffectivenessReview: 'Effectiveness Review',
  ReopenEvent: 'Case Reopened',
  AIAnalysisRun: 'AI Analysis',
};

const ACTION_LABELS: Record<string, string> = {
  CREATE: 'Created',
  STATUS_CHANGED: 'Status Changed',
  SOFT_DELETE: 'Deleted',
  UPDATE: 'Updated',
  SUBMIT_REBUTTAL: 'Rebuttal Submitted',
  RESOLVE_REBUTTAL: 'Decision Issued',
};

const formatAuditAction = (action: string): string =>
  ACTION_LABELS[action] ||
  action
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

export const ReportsAudits: React.FC = () => {
  const { addToast, activeProjectId, setSelectedEventId, setActiveSection } = useQEMS();
  const [activeTab, setActiveTab] = useState<'reports' | 'audit'>('reports');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const { data: templates = [], isLoading: isLoadingTemplates } = useQuery({
    queryKey: ['reportTemplates', activeProjectId],
    queryFn: reportsApi.getTemplates,
  });

  const { data: auditTrail = [], isLoading: isLoadingAudit } = useQuery({
    queryKey: ['auditTrail', activeProjectId],
    queryFn: () => auditApi.getTrail({ limit: 50 }),
  });

  const downloadMutation = useMutation({
    mutationFn: async (tpl: { id: string; name: string }) => {
      setDownloadingId(tpl.id);
      const { blob, filename } = await reportsApi.downloadTemplateCsv(tpl.id, tpl.name);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      return filename;
    },
    onSuccess: (filename) => {
      addToast({
        type: 'success',
        title: 'Report Downloaded',
        description: `Exported ${filename}.`,
      });
    },
    onError: (err: any) => {
      addToast({
        type: 'error',
        title: 'Export Failed',
        description: err?.response?.data?.detail || 'Failed to generate CSV report.',
      });
    },
    onSettled: () => setDownloadingId(null),
  });

  const openLinkedEvent = (eventId?: string | null) => {
    if (!eventId) return;
    setSelectedEventId(eventId);
    setActiveSection('QUALITY EVENTS');
  };

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto h-full flex flex-col">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-secondary bg-qems-bg-secondary px-2 py-0.5 rounded border border-qems-border">
              Phase I Operations
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              Reporting & Audit Engines
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 tracking-tight">
            Governance & Compliance Center
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Standard quality compliance exports and human-readable immutable audit trail.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden shrink-0">
        <div className="flex border-b border-qems-border bg-qems-bg-surface/70 text-xs font-semibold overflow-x-auto">
          <button
            onClick={() => setActiveTab('reports')}
            className={`py-2.5 px-4 border-b-2 flex items-center space-x-2 transition whitespace-nowrap ${
              activeTab === 'reports'
                ? 'border-qems-brand-dark text-qems-brand-dark bg-qems-bg-white'
                : 'border-transparent text-qems-text-muted hover:text-qems-text-primary'
            }`}
          >
            <Printer className="w-4 h-4" />
            <span>Standard Reports</span>
          </button>
          <button
            onClick={() => setActiveTab('audit')}
            className={`py-2.5 px-4 border-b-2 flex items-center space-x-2 transition whitespace-nowrap ${
              activeTab === 'audit'
                ? 'border-qems-brand-dark text-qems-brand-dark bg-qems-bg-white'
                : 'border-transparent text-qems-text-muted hover:text-qems-text-primary'
            }`}
          >
            <History className="w-4 h-4" />
            <span>System Audit Trail</span>
          </button>
        </div>
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {activeTab === 'reports' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {isLoadingTemplates && <p className="text-xs text-slate-500">Loading standard reports...</p>}
            {templates.length === 0 && !isLoadingTemplates && (
              <div className="col-span-full p-8 text-center text-slate-500 bg-white border border-dashed rounded-lg text-xs">
                No standard reports available for this workspace yet.
              </div>
            )}
            {templates.map((tpl: any) => (
              <div
                key={tpl.id}
                className="bg-qems-bg-white border border-qems-border rounded-lg p-4 hover:border-qems-brand transition space-y-3 flex flex-col justify-between shadow-sm"
              >
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-qems-brand-dark bg-qems-brand-light px-2 py-0.5 rounded border border-qems-brand">
                      {tpl.report_type}
                    </span>
                    <span className="text-[10px] text-qems-text-disabled font-mono">
                      {tpl.cron_schedule ? 'Scheduled' : 'On-Demand CSV'}
                    </span>
                  </div>
                  <h3 className="font-bold text-sm text-qems-text-primary leading-snug">{tpl.name}</h3>
                  <p className="text-xs text-qems-text-muted mt-1.5 leading-relaxed">
                    {tpl.description || 'Standard project quality & compliance export.'}
                  </p>
                </div>

                <div className="pt-3 border-t border-qems-border-light flex items-center justify-between">
                  <span className="text-[10px] font-mono text-qems-text-muted font-medium bg-qems-bg-surface px-2 py-0.5 rounded border border-qems-border">
                    {tpl.columns?.length || 0} fields included
                  </span>
                  <button
                    onClick={() => downloadMutation.mutate({ id: tpl.id, name: tpl.name })}
                    disabled={downloadingId === tpl.id}
                    className="px-3 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded text-xs font-semibold flex items-center space-x-1.5 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{downloadingId === tpl.id ? 'Exporting...' : 'Download CSV'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {activeTab === 'audit' && (
          <div className="bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden shadow-sm">
            <div className="px-4 py-3 border-b border-qems-border-light bg-qems-bg-surface flex justify-between items-center">
              <h3 className="font-semibold text-sm text-qems-text-primary">Immutable Event Ledger</h3>
              <span className="text-xs text-qems-text-muted font-mono">Latest 50 events shown</span>
            </div>

            {isLoadingAudit ? (
              <div className="p-8 text-center text-xs text-qems-text-muted">Loading secure audit trail...</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full text-left text-xs">
                  <thead className="bg-qems-bg-surface border-b border-qems-border text-qems-text-secondary">
                    <tr>
                      <th className="px-4 py-2 font-semibold">Timestamp</th>
                      <th className="px-4 py-2 font-semibold">Actor</th>
                      <th className="px-4 py-2 font-semibold">Action</th>
                      <th className="px-4 py-2 font-semibold">Entity</th>
                      <th className="px-4 py-2 font-semibold">Record ID & Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-qems-border-light">
                    {auditTrail.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-qems-text-muted">
                          No audit events recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditTrail.map((log: any) => {
                        const oldStatus = log.old_value?.status;
                        const newStatus = log.new_value?.status;
                        const entityTypeLabel = ENTITY_TYPE_LABELS[log.entity_type] || log.entity_type;
                        const displayId = log.entity_display_id || log.entity_id;

                        return (
                          <tr key={log.id} className="hover:bg-qems-bg-surface/60 transition-colors">
                            <td className="px-4 py-2.5 font-mono text-[11px] whitespace-nowrap text-qems-text-muted">
                              {log.timestamp ? new Date(log.timestamp).toLocaleString() : '—'}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="font-medium text-qems-text-primary">
                                {log.actor_name || log.actor_id}
                              </div>
                              {log.actor_email && (
                                <div className="text-[10px] text-qems-text-muted">{log.actor_email}</div>
                              )}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span className="px-2 py-0.5 bg-qems-bg-surface border border-qems-border rounded font-semibold text-qems-text-secondary text-[11px]">
                                {formatAuditAction(log.action)}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-medium text-qems-text-secondary whitespace-nowrap">
                              {entityTypeLabel}
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                {log.event_id ? (
                                  <button
                                    type="button"
                                    onClick={() => openLinkedEvent(log.event_id)}
                                    className="font-mono text-[11px] font-bold text-qems-brand-dark bg-qems-brand-light px-1.5 py-0.5 rounded border border-qems-brand/30 hover:underline inline-flex items-center space-x-1"
                                    title="Open quality event"
                                  >
                                    <span>{displayId}</span>
                                    <ArrowRight className="w-3 h-3" />
                                  </button>
                                ) : (
                                  <span className="font-mono text-[11px] font-semibold text-qems-text-secondary bg-qems-bg-surface px-1.5 py-0.5 rounded border border-qems-border">
                                    {displayId}
                                  </span>
                                )}
                                {log.entity_label && (
                                  <span className="text-qems-text-primary truncate max-w-xs">
                                    {log.entity_label}
                                  </span>
                                )}
                                {oldStatus && newStatus && (
                                  <span className="text-[10px] font-mono text-qems-text-muted bg-qems-bg-surface px-1.5 py-0.5 rounded border border-qems-border">
                                    {oldStatus} → {newStatus}
                                  </span>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
