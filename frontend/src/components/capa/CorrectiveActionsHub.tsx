import React, { useMemo, useState } from 'react';
import {
  Filter,
  Plus,
  ArrowRight,
  X,
  CheckCircle2,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { CorrectiveAction } from '../../types';
import { formatEventId } from '../../services/api/events';

const formatCapaId = (id: string, index: number): string =>
  id.startsWith('CAPA-') ? id : `CAPA-${10001 + index}`;

export const CorrectiveActionsHub: React.FC = () => {
  const {
    events,
    projectUsers,
    currentUser,
    setSelectedEventId,
    setActiveSection,
    addCorrectiveAction,
    updateCorrectiveActionStatus,
    addToast,
  } = useQEMS();
  const [filterStatus, setFilterStatus] = useState<string>('ALL');

  // Create CAPA Modal state
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [formEventId, setFormEventId] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState<'Corrective' | 'Preventative'>('Corrective');
  const [formPriority, setFormPriority] = useState('HIGH');
  const [formOwnerId, setFormOwnerId] = useState('');
  const [formDueDate, setFormDueDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().slice(0, 10);
  });
  const [formVerification, setFormVerification] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Gather all CAPAs from all events
  const allCapas = useMemo(() => {
    const list: (CorrectiveAction & { eventTitle: string; processArea: string; eventNumber?: string; displayId: string })[] = [];
    (events || []).forEach((ev) => {
      (ev.correctiveActions || []).forEach((ca) => {
        list.push({
          ...ca,
          type: ca.type || 'Corrective',
          eventTitle: ev.title,
          processArea: ev.processArea,
          eventNumber: ev.eventNumber,
          displayId: formatCapaId(ca.id, list.length),
        });
      });
    });
    return list;
  }, [events]);

  const filteredCapas = allCapas.filter((ca) => {
    if (filterStatus === 'ALL') return true;
    return ca.status === filterStatus;
  });

  const openEvent = (errorId: string) => {
    setSelectedEventId(errorId);
    setActiveSection('QUALITY EVENTS');
  };

  const openCreateModal = () => {
    setFormEventId(events[0]?.id || '');
    setFormTitle('');
    setFormType('Corrective');
    setFormPriority('HIGH');
    setFormOwnerId(projectUsers[0]?.id || currentUser.name);
    const d = new Date();
    d.setDate(d.getDate() + 7);
    setFormDueDate(d.toISOString().slice(0, 10));
    setFormVerification('');
    setIsCreateOpen(true);
  };

  const handleCreateCapa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formEventId) {
      addToast({ type: 'warning', title: 'Select Event', description: 'Please choose a linked quality event.' });
      return;
    }
    if (!formTitle.trim()) {
      addToast({ type: 'warning', title: 'Title Required', description: 'Please enter a remediation action title.' });
      return;
    }

    setIsSubmitting(true);
    try {
      const baseDesc = formVerification.trim() || `${formType} verification check`;
      const descWithType =
        formType === 'Preventative' && !baseDesc.toLowerCase().includes('prevent')
          ? `Preventative measure: ${baseDesc}`
          : baseDesc;

      await addCorrectiveAction(formEventId, {
        title: formTitle.trim(),
        description: descWithType,
        type: formType,
        priority: formPriority as any,
        owner: formOwnerId || currentUser.name,
        dueDate: formDueDate,
        verificationMethod: descWithType,
      } as any);
      setIsCreateOpen(false);
    } catch {
      // Toast handled in QEMSContext
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCount = allCapas.filter((c) => c.status === 'Open' || c.status === 'Not Started').length;
  const inProgressCount = allCapas.filter((c) => c.status === 'In Progress').length;
  const completedCount = allCapas.filter((c) => c.status === 'Completed').length;

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-cyan-800 bg-cyan-50 px-2 py-0.5 rounded border border-cyan-200">
              Remediation Management
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              CAPA Register
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 tracking-tight">
            Corrective & Preventative Actions (CAPA) Registry
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Systemic action items designed to resolve root causes and prevent repeat quality deviations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded">
            <span className="text-qems-text-disabled text-[10px] block">Open</span>
            <strong className="text-qems-warning text-sm">{openCount}</strong>
          </div>
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded">
            <span className="text-qems-text-disabled text-[10px] block">In Progress</span>
            <strong className="text-blue-600 text-sm">{inProgressCount}</strong>
          </div>
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded">
            <span className="text-qems-text-disabled text-[10px] block">Completed</span>
            <strong className="text-qems-success text-sm">{completedCount}</strong>
          </div>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={events.length === 0}
            className="px-3 py-2 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-50 text-white rounded text-xs font-sans font-semibold inline-flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Create CAPA</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3 flex items-center justify-between text-xs">
        <div className="flex items-center space-x-2">
          <Filter className="w-3.5 h-3.5 text-qems-text-disabled" />
          <span className="font-semibold text-qems-text-secondary">Filter Status:</span>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-2.5 py-1 bg-qems-bg-surface border border-qems-border rounded text-qems-text-primary"
          >
            <option value="ALL">All Statuses ({allCapas.length})</option>
            <option value="Not Started">Not Started ({allCapas.filter((c) => c.status === 'Not Started').length})</option>
            <option value="Open">Open ({allCapas.filter((c) => c.status === 'Open').length})</option>
            <option value="In Progress">In Progress ({inProgressCount})</option>
            <option value="Completed">Completed ({completedCount})</option>
          </select>
        </div>

        <span className="text-qems-text-disabled font-mono text-[11px]">
          Showing {filteredCapas.length} CAPAs
        </span>
      </div>

      {/* CAPA List Table */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-qems-bg-surface text-qems-text-muted border-b border-qems-border text-[10px] uppercase font-bold tracking-wider">
              <tr>
                <th className="py-2.5 px-3">CAPA ID</th>
                <th className="py-2.5 px-3">Remediation Action Title</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Owner</th>
                <th className="py-2.5 px-3">Due Date</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Verification Method</th>
                <th className="py-2.5 px-3 text-right">Linked Event</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCapas.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 px-4 text-center">
                    <div className="max-w-md mx-auto space-y-2">
                      <p className="font-semibold text-qems-text-primary">
                        {allCapas.length === 0 ? 'No Corrective or Preventative Actions logged yet' : 'No CAPAs match this filter'}
                      </p>
                      <p className="text-[11px] text-qems-text-muted">
                        Create systemic remediation tasks linked to any quality event to assign owners, deadlines, and verification steps.
                      </p>
                      {allCapas.length === 0 && events.length > 0 && (
                        <button
                          type="button"
                          onClick={openCreateModal}
                          className="mt-2 px-3 py-1.5 bg-qems-brand hover:bg-qems-brand-dark text-white rounded text-xs font-semibold inline-flex items-center space-x-1.5"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Create First CAPA</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                filteredCapas.map((ca) => (
                  <tr key={ca.id} className="hover:bg-qems-bg-surface/80 transition">
                    <td className="py-2.5 px-3 font-mono font-bold text-qems-brand-dark whitespace-nowrap">
                      {ca.displayId}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-qems-text-primary">{ca.title}</div>
                      <div className="text-[10px] text-qems-text-disabled">
                        Process: {ca.processArea}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-qems-text-muted font-medium whitespace-nowrap">
                      {ca.type}
                    </td>
                    <td className="py-2.5 px-3 text-qems-text-primary whitespace-nowrap">{ca.owner}</td>
                    <td className="py-2.5 px-3 font-mono text-qems-text-muted whitespace-nowrap">
                      {ca.dueDate}
                    </td>
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <select
                        value={ca.status}
                        onChange={(e) =>
                          updateCorrectiveActionStatus(
                            ca.errorId,
                            ca.id,
                            e.target.value as any
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                          ca.status === 'Completed'
                            ? 'bg-qems-success-bg text-emerald-800 border-emerald-300'
                            : ca.status === 'In Progress'
                            ? 'bg-blue-50 text-blue-800 border-blue-300'
                            : 'bg-qems-bg-surface text-qems-text-secondary border-qems-border'
                        }`}
                      >
                        <option value="Not Started">Not Started</option>
                        <option value="Open">Open</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Completed">Completed</option>
                      </select>
                    </td>
                    <td className="py-2.5 px-3 text-qems-text-muted text-[11px] max-w-xs truncate">
                      {ca.verificationMethod || ca.description}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => openEvent(ca.errorId)}
                        className="inline-flex items-center space-x-1 text-qems-brand-dark hover:text-indigo-800 font-medium font-mono text-[11px]"
                      >
                        <span>{formatEventId({ id: ca.errorId, eventNumber: ca.eventNumber })}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create CAPA Modal */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-qems-bg-white border border-qems-border rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-qems-border flex items-center justify-between bg-qems-bg-surface">
              <h3 className="text-sm font-bold text-qems-text-primary">
                Create Corrective / Preventative Action
              </h3>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-1 rounded text-qems-text-muted hover:bg-qems-bg-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCapa} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Linked Quality Event *</label>
                <select
                  value={formEventId}
                  onChange={(e) => setFormEventId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                >
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {formatEventId(ev)} — {ev.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Remediation Action Title *</label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. Enforce dual verification check on wire payouts"
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-sm bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-qems-text-secondary mb-1">Action Type</label>
                  <select
                    value={formType}
                    onChange={(e) => setFormType(e.target.value as any)}
                    className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                  >
                    <option value="Corrective">Corrective</option>
                    <option value="Preventative">Preventative</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-qems-text-secondary mb-1">Priority</label>
                  <select
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                  >
                    <option value="CRITICAL">CRITICAL</option>
                    <option value="HIGH">HIGH</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="LOW">LOW</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-qems-text-secondary mb-1">Due Date</label>
                  <input
                    type="date"
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Action Owner</label>
                <select
                  value={formOwnerId}
                  onChange={(e) => setFormOwnerId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                >
                  {projectUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.role})
                    </option>
                  ))}
                  {projectUsers.length === 0 && <option value={currentUser.name}>{currentUser.name}</option>}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Verification Method & Notes</label>
                <textarea
                  rows={2}
                  value={formVerification}
                  onChange={(e) => setFormVerification(e.target.value)}
                  placeholder="How will completion and effectiveness be verified? (e.g. Sample 20 transactions after SOP update)"
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-xs bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div className="pt-2 border-t border-qems-border flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-3 py-1.5 border border-qems-border rounded text-qems-text-secondary hover:bg-qems-bg-surface font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded font-semibold inline-flex items-center space-x-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isSubmitting ? 'Saving...' : 'Create CAPA'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
