import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  X,
  Check,
  Trash2,
  Send,
  ArrowRight,
  Calendar,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { calibrationsApi, formatCalibrationId } from '../../services/api';
import { formatEventId } from '../../services/api/events';
import { useQueryClient } from '@tanstack/react-query';

export const CalibrationCenter: React.FC = () => {
  const {
    calibrations,
    events,
    taxonomy,
    projectUsers,
    currentUser,
    sessionData,
    currentRole,
    activeProjectId,
    setSelectedEventId,
    setActiveSection,
    addToast,
  } = useQEMS();
  const queryClient = useQueryClient();

  const currentUserId: string =
    sessionData?.qems_user_id ||
    projectUsers.find((u) => u.email === currentUser.email)?.id ||
    '';

  const [selectedSessionId, setSelectedSessionId] = useState<string>(calibrations[0]?.id || '');

  // Schedule Session Modal state
  const [isScheduleOpen, setIsScheduleOpen] = useState(false);
  const processList = useMemo(
    () => Object.keys(taxonomy?.processes || {}),
    [taxonomy]
  );
  const [formTitle, setFormTitle] = useState('');
  const [formProcess, setFormProcess] = useState('');
  const [formSampleId, setFormSampleId] = useState('');
  const [formDate, setFormDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedParticipantIds, setSelectedParticipantIds] = useState<string[]>([]);
  const [isCreating, setIsCreating] = useState(false);

  // Score submission state
  const [scoreUserId, setScoreUserId] = useState('');
  const [scoreInput, setScoreInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [isSubmittingScore, setIsSubmittingScore] = useState(false);

  // Consensus edit state
  const [consensusInput, setConsensusInput] = useState('');
  const [isSavingConsensus, setIsSavingConsensus] = useState(false);

  useEffect(() => {
    if ((!selectedSessionId || !calibrations.some((c) => c.id === selectedSessionId)) && calibrations.length > 0) {
      setSelectedSessionId(calibrations[0].id);
    }
  }, [calibrations, selectedSessionId]);

  const selectedSession =
    calibrations.find((c) => c.id === selectedSessionId) || calibrations[0];

  useEffect(() => {
    if (!selectedSession) return;
    setConsensusInput(selectedSession.decisionRationale || '');
    const parts = selectedSession.participants || [];
    const matchedCurrent = parts.find((p) => p.id === currentUserId);
    const defaultTarget = matchedCurrent?.id || parts[0]?.id || currentUserId || '';
    setScoreUserId(defaultTarget);
    const targetPart = parts.find((p) => p.id === defaultTarget);
    setScoreInput(targetPart?.score != null ? String(targetPart.score) : '');
    setNotesInput(targetPart?.notes || '');
  }, [selectedSession?.id, currentUserId]);

  const canManageCalibration =
    currentRole === 'System Administrator' || currentRole === 'QA Manager';

  const openScheduleModal = () => {
    const defaultProc = processList[0] || 'Payment Verification';
    setFormProcess(defaultProc);
    setFormTitle(`${defaultProc} Blind Calibration`);
    setFormSampleId(events[0]?.id || '');
    setFormDate(new Date().toISOString().slice(0, 10));
    const defaultMembers = projectUsers
      .filter((u) => u.role.includes('QA') || u.role.includes('Admin'))
      .map((u) => u.id);
    setSelectedParticipantIds(defaultMembers.length > 0 ? defaultMembers : [currentUserId].filter(Boolean));
    setIsScheduleOpen(true);
  };

  const toggleParticipant = (uid: string) => {
    setSelectedParticipantIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleCreateSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) {
      addToast({ type: 'warning', title: 'Title Required', description: 'Please enter a session title.' });
      return;
    }
    setIsCreating(true);
    try {
      const created = await calibrationsApi.createSession({
        title: formTitle.trim(),
        processArea: formProcess || 'Payment Verification',
        sampleCaseId: formSampleId || undefined,
        scheduledDate: formDate || new Date().toISOString().slice(0, 10),
        participantIds: selectedParticipantIds.length > 0 ? selectedParticipantIds : undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ['calibrations', activeProjectId] });
      setSelectedSessionId(created.id);
      setIsScheduleOpen(false);
      addToast({
        type: 'success',
        title: 'Calibration Session Scheduled',
        description: `${formatCalibrationId(created)} created with evaluators enrolled.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Failed to Schedule Session',
        description: err?.response?.data?.detail || err.message,
      });
    } finally {
      setIsCreating(false);
    }
  };

  const handleSubmitScore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSession) return;
    const numericScore = Number(scoreInput);
    if (Number.isNaN(numericScore) || numericScore < 0 || numericScore > 100) {
      addToast({
        type: 'warning',
        title: 'Invalid Score',
        description: 'Enter a numeric score between 0 and 100.',
      });
      return;
    }
    const targetUserId = scoreUserId || currentUserId;
    if (!targetUserId) return;

    setIsSubmittingScore(true);
    try {
      await calibrationsApi.submitEvaluation(selectedSession.id, targetUserId, {
        score: numericScore,
        notes: notesInput.trim() || undefined,
      });
      await queryClient.invalidateQueries({ queryKey: ['calibrations', activeProjectId] });
      addToast({
        type: 'success',
        title: 'Blind Score Recorded',
        description: `Submitted ${numericScore}% and recalculated benchmark variance.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Score Submission Failed',
        description: err?.response?.data?.detail || 'Could not record evaluation score.',
      });
    } finally {
      setIsSubmittingScore(false);
    }
  };

  const handleSaveConsensus = async () => {
    if (!selectedSession || !consensusInput.trim()) return;
    setIsSavingConsensus(true);
    try {
      await calibrationsApi.saveConsensus(selectedSession.id, consensusInput.trim());
      await queryClient.invalidateQueries({ queryKey: ['calibrations', activeProjectId] });
      addToast({
        type: 'success',
        title: 'Consensus Saved',
        description: 'Alignment consensus decision updated.',
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Save Failed',
        description: err?.response?.data?.detail || 'Could not save consensus decision.',
      });
    } finally {
      setIsSavingConsensus(false);
    }
  };

  const handleDeleteSession = async (sessionId: string, label: string) => {
    if (!window.confirm(`Delete calibration session ${label}?`)) return;
    try {
      await calibrationsApi.deleteSession(sessionId);
      await queryClient.invalidateQueries({ queryKey: ['calibrations', activeProjectId] });
      if (selectedSessionId === sessionId) setSelectedSessionId('');
      addToast({ type: 'success', title: 'Session Deleted', description: `${label} removed.` });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Delete Failed',
        description: err?.response?.data?.detail || 'Could not delete calibration session.',
      });
    }
  };

  const resolveSampleLabel = (session: any): string => {
    if (session?.sampleCaseNumber) return session.sampleCaseNumber;
    const matched = events.find((e) => e.id === session?.sampleCaseId);
    if (matched) return formatEventId(matched);
    if (session?.sampleCaseId && session.sampleCaseId !== 'GENERAL') {
      return formatEventId({ id: session.sampleCaseId });
    }
    return 'No Sample Linked';
  };

  const getAlignmentPercent = (session: any): number | null => {
    const parts = session?.participants || [];
    const scoredCount = parts.filter((p: any) => p.score != null).length;
    if (scoredCount === 0 && session?.finalCalibratedScore == null) return null;
    if (scoredCount < 2) return 100;
    const variance = typeof session?.scoreVariance === 'number' ? session.scoreVariance : 0;
    return Math.max(0, Math.round(100 - variance));
  };

  const avgTeamAlignment = useMemo(() => {
    const values = calibrations
      .map((s) => getAlignmentPercent(s))
      .filter((v): v is number => v !== null);
    if (values.length === 0) return null;
    return (values.reduce((sum, v) => sum + v, 0) / values.length).toFixed(1);
  }, [calibrations]);

  const openLinkedEvent = (eventId?: string) => {
    if (!eventId || eventId === 'GENERAL') return;
    setSelectedEventId(eventId);
    setActiveSection('QUALITY EVENTS');
  };

  const selectedParts = selectedSession?.participants || [];
  const scoredParts = selectedParts.filter((p) => p.score != null);
  const benchmark = selectedSession?.finalCalibratedScore ?? null;
  const submittedNotes = scoredParts.filter((p) => p.notes && p.notes.trim().length > 0);

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-violet-800 bg-violet-50 px-2 py-0.5 rounded border border-violet-200">
              Audit Consistency
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              Auditor Consensus & Alignment
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 tracking-tight">
            Calibration & Quality Alignment Center
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Blind multi-evaluator reviews on real sample cases to measure scoring variance and align QA standards.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded text-xs font-mono">
            <span className="text-qems-text-disabled text-[10px] block">Avg Team Alignment</span>
            <strong className="text-qems-brand-dark text-sm">
              {avgTeamAlignment !== null ? `${avgTeamAlignment}%` : 'Pending'}
            </strong>
          </div>
          <button
            onClick={openScheduleModal}
            className="px-3 py-1.5 bg-qems-brand hover:bg-qems-brand-dark text-white rounded text-xs font-semibold flex items-center space-x-1.5 transition"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Schedule Session</span>
          </button>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Sessions List (4 Cols) */}
        <div className="lg:col-span-4 bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden flex flex-col">
          <div className="p-3 border-b border-qems-border bg-qems-bg-surface/70 flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-qems-text-secondary">
              Sessions History ({calibrations.length})
            </span>
            <span className="text-[10px] text-qems-text-disabled font-mono">Blind Reviews</span>
          </div>

          <div className="divide-y divide-slate-100">
            {calibrations.length === 0 && (
              <div className="p-6 text-center text-xs text-qems-text-muted">
                No calibration sessions scheduled yet. Click <strong>Schedule Session</strong> to start a blind QA review.
              </div>
            )}
            {(calibrations || []).map((session) => {
              const isSelected = session.id === selectedSessionId;
              const calCode = formatCalibrationId(session);
              const sampleLabel = resolveSampleLabel(session);
              const alignment = getAlignmentPercent(session);

              return (
                <div
                  key={session.id}
                  onClick={() => setSelectedSessionId(session.id)}
                  className={`p-3 cursor-pointer transition ${
                    isSelected ? 'bg-violet-50/80 border-l-4 border-violet-600' : 'hover:bg-qems-bg-surface'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1 gap-2">
                    <span className="font-mono text-xs font-bold text-violet-700">{calCode}</span>
                    <div className="flex items-center space-x-1.5">
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                          session.status === 'Completed'
                            ? 'bg-qems-success-bg text-qems-success-dark border-emerald-200'
                            : session.status === 'In Progress'
                            ? 'bg-qems-brand-light text-qems-brand-dark border-qems-brand/30'
                            : 'bg-qems-warning-bg text-qems-warning-dark border-amber-200'
                        }`}
                      >
                        {session.status}
                      </span>
                      {canManageCalibration && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteSession(session.id, calCode);
                          }}
                          className="p-0.5 text-qems-text-disabled hover:text-rose-600 rounded"
                          title="Delete session"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <h4 className="text-xs font-semibold text-qems-text-primary line-clamp-1">
                    {session.title}
                  </h4>

                  <div className="text-[11px] text-qems-text-muted mt-1 flex items-center justify-between">
                    <span>{session.processArea}</span>
                    <span className="font-mono text-[10px]">{session.scheduledDate}</span>
                  </div>

                  <div className="mt-1.5 flex items-center justify-between text-[11px]">
                    <span className="text-qems-text-disabled">
                      Sample: <strong className="text-qems-text-secondary font-mono">{sampleLabel}</strong>
                    </span>
                    <span className="font-mono font-bold text-qems-brand-dark">
                      {alignment !== null ? `${alignment}% Agreement` : 'Awaiting Scores'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Session Detail & Scoring (8 Cols) */}
        <div className="lg:col-span-8 space-y-4">
          {selectedSession ? (
            <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 space-y-4">
              <div className="flex items-start justify-between pb-3 border-b border-qems-border gap-3">
                <div>
                  <div className="flex items-center space-x-2 mb-1">
                    <span className="font-mono text-xs font-bold text-violet-700">
                      {formatCalibrationId(selectedSession)}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded bg-qems-bg-secondary text-qems-text-muted font-mono border border-qems-border">
                      {selectedSession.scheduledDate}
                    </span>
                  </div>
                  <h2 className="text-sm font-bold text-qems-text-primary">{selectedSession.title}</h2>
                  <p className="text-xs text-qems-text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span>Evaluated Transaction:</span>
                    {selectedSession.sampleCaseId && selectedSession.sampleCaseId !== 'GENERAL' ? (
                      <button
                        type="button"
                        onClick={() => openLinkedEvent(selectedSession.sampleCaseId)}
                        className="font-mono font-bold text-qems-brand-dark hover:underline inline-flex items-center space-x-1"
                      >
                        <span>{resolveSampleLabel(selectedSession)}</span>
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    ) : (
                      <strong className="text-qems-text-primary font-mono">No Sample Linked</strong>
                    )}
                    <span>• Process: {selectedSession.processArea}</span>
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <span className="text-[10px] uppercase font-bold text-qems-text-disabled block">
                    Benchmark Consensus
                  </span>
                  {benchmark !== null ? (
                    <span className="text-xl font-bold font-mono text-qems-success">{benchmark}%</span>
                  ) : (
                    <span className="text-sm font-semibold font-mono text-qems-text-muted">Pending</span>
                  )}
                </div>
              </div>

              {/* Submit Blind Score Form */}
              <form
                onSubmit={handleSubmitScore}
                className="p-3 rounded-md border border-qems-border bg-qems-bg-surface/70 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-qems-text-secondary">
                    Record Blind Evaluation Score
                  </span>
                  <span className="text-[10px] text-qems-text-muted">
                    {scoredParts.length} of {selectedParts.length} evaluators scored
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 text-xs">
                  <div className="sm:col-span-4">
                    <select
                      value={scoreUserId}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setScoreUserId(uid);
                        const existing = selectedParts.find((p) => p.id === uid);
                        setScoreInput(existing?.score != null ? String(existing.score) : '');
                        setNotesInput(existing?.notes || '');
                      }}
                      disabled={!canManageCalibration}
                      className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary disabled:opacity-75"
                    >
                      {selectedParts.map((p, idx) => (
                        <option key={p.id || idx} value={p.id || ''}>
                          {p.name} ({p.role})
                        </option>
                      ))}
                      {selectedParts.length === 0 && currentUserId && (
                        <option value={currentUserId}>{currentUser.name}</option>
                      )}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step="0.5"
                      placeholder="Score %"
                      value={scoreInput}
                      onChange={(e) => setScoreInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary font-mono"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <input
                      type="text"
                      placeholder="Audit notes / rubric observations..."
                      value={notesInput}
                      onChange={(e) => setNotesInput(e.target.value)}
                      className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      disabled={isSubmittingScore}
                      className="w-full px-3 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded font-semibold inline-flex items-center justify-center space-x-1 transition"
                    >
                      <Send className="w-3 h-3" />
                      <span>{isSubmittingScore ? 'Saving' : 'Submit'}</span>
                    </button>
                  </div>
                </div>
              </form>

              {/* Multi-Auditor Table */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-qems-text-primary">
                    Multi-Auditor Blind Evaluation Results
                  </span>
                  <span className="text-[11px] text-qems-text-muted">
                    Target Variance Tolerance: <strong className="text-qems-text-secondary">±3.0%</strong>
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border border-qems-border rounded overflow-hidden">
                    <thead className="bg-qems-bg-surface text-qems-text-muted font-bold uppercase text-[10px] border-b border-qems-border">
                      <tr>
                        <th className="py-2.5 px-3">Auditor</th>
                        <th className="py-2.5 px-3 font-mono text-right">Score</th>
                        <th className="py-2.5 px-3 font-mono text-right">Variance vs Benchmark</th>
                        <th className="py-2.5 px-3">Audit Notes & Findings</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedParts.map((ev: any, idx: number) => {
                        const hasScore = ev.score !== null && ev.score !== undefined;
                        const variance =
                          hasScore && benchmark !== null
                            ? Math.round((ev.score - benchmark) * 10) / 10
                            : null;
                        const isHighVariance = variance !== null && Math.abs(variance) > 3;

                        return (
                          <tr key={ev.id || idx} className="hover:bg-qems-bg-surface/80">
                            <td className="py-2.5 px-3 font-semibold text-qems-text-primary">
                              {ev.name}{' '}
                              <span className="text-[10px] text-qems-text-disabled font-normal">
                                ({ev.role || 'Evaluator'})
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-right text-qems-text-primary">
                              {hasScore ? (
                                `${ev.score}%`
                              ) : (
                                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-qems-bg-surface text-qems-text-muted border border-qems-border">
                                  Pending
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-right">
                              {variance !== null ? (
                                <span
                                  className={`px-1.5 py-0.5 rounded font-bold text-[11px] border ${
                                    variance === 0
                                      ? 'bg-qems-success-bg text-qems-success-dark border-emerald-200'
                                      : isHighVariance
                                      ? 'bg-qems-danger-bg text-qems-danger-dark border-rose-200'
                                      : 'bg-qems-warning-bg text-qems-warning-dark border-amber-200'
                                  }`}
                                >
                                  {variance > 0 ? `+${variance}%` : `${variance}%`}
                                </span>
                              ) : (
                                <span className="text-qems-text-disabled text-[10px]">In Progress</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-qems-text-muted text-[11px]">
                              {ev.notes ||
                                (hasScore
                                  ? 'Scoring submitted according to calibration rubrics.'
                                  : 'Blind scoring in progress.')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Consensus Points & Action Items */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-qems-border text-xs">
                <div className="p-3 rounded bg-qems-bg-surface border border-qems-border space-y-1.5">
                  <span className="font-bold text-qems-text-primary block text-[11px] uppercase tracking-wider">
                    Variance & Evaluator Summary
                  </span>
                  {scoredParts.length === 0 ? (
                    <p className="text-qems-text-muted leading-relaxed text-[11px]">
                      Waiting for evaluators to submit blind scores. Variance and spread will calculate automatically once scores arrive.
                    </p>
                  ) : (
                    <div className="text-[11px] text-qems-text-secondary space-y-1">
                      <p>
                        <strong>{scoredParts.length}</strong> of <strong>{selectedParts.length}</strong> scores submitted • Spread:{' '}
                        <strong className="font-mono">{selectedSession.scoreVariance ?? 0}%</strong>
                        {selectedSession.scoreVariance != null && selectedSession.scoreVariance > 3
                          ? ' (Exceeds ±3.0% tolerance — alignment discussion recommended)'
                          : ' (Within ±3.0% tolerance)'}
                      </p>
                      {submittedNotes.length > 0 && (
                        <ul className="list-disc pl-4 text-qems-text-muted space-y-0.5">
                          {submittedNotes.slice(0, 3).map((p, i) => (
                            <li key={i}>
                              <strong>{p.name}:</strong> {p.notes}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded bg-qems-brand-light/40 border border-qems-brand space-y-2">
                  <span className="font-bold text-indigo-900 block text-[11px] uppercase tracking-wider">
                    Alignment Consensus Decision
                  </span>
                  {canManageCalibration ? (
                    <div className="space-y-1.5">
                      <textarea
                        rows={2}
                        value={consensusInput}
                        onChange={(e) => setConsensusInput(e.target.value)}
                        placeholder="Record final agreed benchmark, rubric clarification, or SOP action..."
                        className="w-full px-2.5 py-1.5 border border-qems-brand/40 rounded text-[11px] bg-qems-bg-white text-qems-text-primary"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleSaveConsensus}
                          disabled={isSavingConsensus || !consensusInput.trim()}
                          className="px-2.5 py-1 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded text-[11px] font-semibold inline-flex items-center space-x-1"
                        >
                          <Check className="w-3 h-3" />
                          <span>{isSavingConsensus ? 'Saving...' : 'Save Decision'}</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-indigo-900 leading-relaxed text-[11px]">
                      {selectedSession.decisionRationale || 'No final consensus decision recorded yet.'}
                    </p>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-qems-bg-white border border-qems-border rounded-lg p-8 text-center text-xs text-qems-text-muted">
              Select or schedule a calibration session to begin blind evaluation.
            </div>
          )}
        </div>
      </div>

      {/* Schedule Session Modal */}
      {isScheduleOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-qems-bg-white border border-qems-border rounded-lg shadow-xl w-full max-w-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-qems-border flex items-center justify-between bg-qems-bg-surface">
              <div className="flex items-center space-x-2">
                <Calendar className="w-4 h-4 text-violet-700" />
                <h3 className="text-sm font-bold text-qems-text-primary">Schedule Calibration Session</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsScheduleOpen(false)}
                className="p-1 rounded text-qems-text-muted hover:bg-qems-bg-secondary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSession} className="p-4 space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">Session Title *</label>
                <input
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. Monthly Wire Verification Calibration"
                  className="w-full px-3 py-1.5 border border-qems-border rounded text-sm bg-qems-bg-white text-qems-text-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-qems-text-secondary mb-1">Process Area</label>
                  <select
                    value={formProcess}
                    onChange={(e) => setFormProcess(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                  >
                    {(processList.length > 0 ? processList : ['Payment Verification']).map((proc) => (
                      <option key={proc} value={proc}>
                        {proc}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-qems-text-secondary mb-1">Scheduled Date</label>
                  <input
                    type="date"
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">
                  Sample Case (Evaluated Transaction)
                </label>
                <select
                  value={formSampleId}
                  onChange={(e) => setFormSampleId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-qems-border rounded bg-qems-bg-white text-qems-text-primary"
                >
                  <option value="">No specific case (General Rubric)</option>
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {formatEventId(ev)} — {ev.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-semibold text-qems-text-secondary mb-1">
                  Enrolled Evaluators ({selectedParticipantIds.length} selected)
                </label>
                <div className="max-h-36 overflow-y-auto border border-qems-border rounded p-2 space-y-1 bg-qems-bg-surface/50">
                  {projectUsers.map((u) => (
                    <label
                      key={u.id}
                      className="flex items-center space-x-2 py-0.5 px-1 hover:bg-qems-bg-white rounded cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedParticipantIds.includes(u.id)}
                        onChange={() => toggleParticipant(u.id)}
                        className="rounded text-qems-brand-dark"
                      />
                      <span className="font-medium text-qems-text-primary">{u.name}</span>
                      <span className="text-[10px] text-qems-text-muted">({u.role})</span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-qems-border flex items-center justify-end space-x-2">
                <button
                  type="button"
                  onClick={() => setIsScheduleOpen(false)}
                  className="px-3 py-1.5 border border-qems-border rounded text-qems-text-secondary hover:bg-qems-bg-surface font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isCreating}
                  className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded font-semibold inline-flex items-center space-x-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isCreating ? 'Scheduling...' : 'Create Calibration Session'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
