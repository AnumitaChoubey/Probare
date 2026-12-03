import React, { useState, useEffect, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BookOpenCheck,
  Upload,
  Trash2,
  FileText,
  Sparkles,
  Loader2,
  ShieldCheck,
  GitFork,
  CheckCircle2,
  AlertCircle,
  Quote,
  Zap,
  Lock,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { ragApi, RagAdviceResponse, RagDocumentItem, formatEventId } from '../../services/api';
import { SeverityBadge, StatusBadge } from '../common/StatusBadge';

export const SopAdvisorHub: React.FC = () => {
  const {
    activeProjectId,
    currentRole,
    currentUser,
    sessionData,
    events,
    selectedEventId,
    setSelectedEventId,
    setActiveSection,
    saveRCA,
    addCorrectiveAction,
    addToast,
  } = useQEMS();

  const queryClient = useQueryClient();
  const canManageSops = currentRole === 'QA Manager' || currentRole === 'System Administrator';

  // Upload state (QA Manager & System Administrator only)
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [docTitle, setDocTitle] = useState('');
  const [sopCode, setSopCode] = useState('');
  const [isUploading, setIsUploading] = useState(false);

  // Advisor state
  const [targetEventId, setTargetEventId] = useState<string>(selectedEventId || '');
  const [customQuestion, setCustomQuestion] = useState('');
  const [isAdvising, setIsAdvising] = useState(false);
  const [advice, setAdvice] = useState<RagAdviceResponse | null>(null);

  useEffect(() => {
    if (selectedEventId && events.some((e) => e.id === selectedEventId)) {
      setTargetEventId(selectedEventId);
    } else if ((!targetEventId || !events.some((e) => e.id === targetEventId)) && events.length > 0) {
      setTargetEventId(events[0].id);
    }
  }, [events, selectedEventId, targetEventId]);

  // Reset advice when active project changes so cross-project results never linger
  useEffect(() => {
    setAdvice(null);
  }, [activeProjectId]);

  const { data: documents = [], isLoading: docsLoading } = useQuery<RagDocumentItem[]>({
    queryKey: ['ragDocuments', activeProjectId],
    queryFn: () => ragApi.listDocuments(activeProjectId),
    enabled: !!activeProjectId,
  });

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === targetEventId) || null,
    [events, targetEventId]
  );

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !canManageSops) return;
    setIsUploading(true);
    try {
      const created = await ragApi.uploadDocument(selectedFile, docTitle, sopCode, activeProjectId);
      setSelectedFile(null);
      setDocTitle('');
      setSopCode('');
      await queryClient.invalidateQueries({ queryKey: ['ragDocuments', activeProjectId] });
      addToast({
        type: 'success',
        title: 'SOP Indexed for Project RAG',
        description: `"${created.title}" split into ${created.chunk_count} searchable policy clauses (${created.total_tokens_estimate} est. tokens).`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'SOP Upload Failed',
        description: err?.response?.data?.detail || err?.message || 'Could not index document.',
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleDelete = async (doc: RagDocumentItem) => {
    if (!canManageSops) return;
    try {
      await ragApi.deleteDocument(doc.id, activeProjectId);
      await queryClient.invalidateQueries({ queryKey: ['ragDocuments', activeProjectId] });
      addToast({
        type: 'info',
        title: 'SOP Removed',
        description: `Removed "${doc.title}" from this project's knowledge base.`,
      });
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Delete Failed',
        description: err?.response?.data?.detail || err?.message || 'Unable to delete document.',
      });
    }
  };

  const handleRunAdvisor = async () => {
    if (!selectedEvent) return;
    setIsAdvising(true);
    try {
      const res = await ragApi.adviseForEvent(selectedEvent.id, customQuestion, activeProjectId);
      setAdvice(res);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'RAG Advisor Error',
        description: err?.response?.data?.detail || err?.message || 'Failed to generate advice.',
      });
    } finally {
      setIsAdvising(false);
    }
  };

  const handleApplyToRca = async () => {
    if (!selectedEvent || !advice) return;
    const whys = advice.recommended_five_whys.slice(0, 5).map((ans, idx) => ({
      step: idx + 1,
      question: `Why ${idx + 1}`,
      answer: ans,
    }));
    while (whys.length < 3) {
      whys.push({
        step: whys.length + 1,
        question: `Why ${whys.length + 1}`,
        answer: advice.probable_root_causes[0] || advice.summary,
      });
    }
    const fishbone = advice.fishbone_category || 'Process';
    const primaryDriverMap: Record<string, string> = {
      System: 'System Issue',
      People: 'Training Gap',
      Environment: 'Process Gap',
      Management: 'SOP Ambiguity',
      Material: 'SOP Ambiguity',
      Process: 'Process Gap',
    };
    const firstCause = (advice.probable_root_causes[0] || '').trim();
    const derivedPrimaryCategory =
      firstCause && firstCause.length <= 90
        ? firstCause
        : primaryDriverMap[fishbone] || 'Process Gap';

    try {
      await saveRCA(selectedEvent.id, {
        errorId: selectedEvent.id,
        problemStatement: `${selectedEvent.title}: ${advice.summary}`,
        fiveWhys: whys,
        fishboneCategory: fishbone,
        primaryCategory: derivedPrimaryCategory,
        contributingFactors: [
          ...advice.probable_root_causes.slice(0, 3),
          ...advice.preventive_solutions.slice(0, 2),
        ],
        preventativeMeasure: advice.preventive_solutions[0] || '',
        recurrenceRisk: selectedEvent.severity === 'CRITICAL' || selectedEvent.severity === 'HIGH' ? '4' : '3',
        completedBy: currentUser.name,
        completedAt: new Date().toISOString().substring(0, 10),
      });
    } catch {
      // Toast handled in QEMSContext mutation
    }
  };

  const handleCreateCapaFromAdvice = async (capaItem: {
    title: string;
    type: string;
    verification_method?: string;
  }) => {
    if (!selectedEvent) return;
    try {
      const due = new Date(Date.now() + 7 * 86400 * 1000).toISOString().substring(0, 10);
      await addCorrectiveAction(selectedEvent.id, {
        title: capaItem.title,
        description: `${advice?.policy_gap_notes || 'Grounded in project SOP.'} Preventive note: ${advice?.preventive_solutions?.[0] || ''}`.trim(),
        owner: sessionData?.qems_user_id || currentUser.name,
        ownerRole: currentRole,
        priority: selectedEvent.severity,
        dueDate: due,
        status: 'Not Started',
        type: capaItem.type === 'Preventive' ? 'Preventive' : 'Corrective',
        verificationMethod: capaItem.verification_method || 'Audit sample verification against cited SOP clause.',
        evidenceRequired: ['SOP Compliance Sign-off'],
      });
    } catch {
      // Toast handled in QEMSContext mutation
    }
  };

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-brand-dark bg-qems-brand-light px-2 py-0.5 rounded border border-qems-brand">
              Project-Scoped RAG
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              Token-Optimized Policy Retrieval
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 flex items-center space-x-2">
            <BookOpenCheck className="w-4 h-4 text-qems-brand-dark" />
            <span>Requirement-Grounded Root Cause & CAPA Advisor</span>
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Retrieves only the most relevant clauses from this project’s indexed SOPs and requirement documents—minimizing AI tokens while grounding RCA & CAPA recommendations in official policy.
          </p>
        </div>

        <div className="flex items-center space-x-3 shrink-0 bg-qems-bg-surface border border-qems-border rounded-md px-3 py-2 text-xs">
          <div>
            <div className="text-[10px] uppercase font-bold text-qems-text-muted">Project SOPs</div>
            <div className="font-mono font-bold text-qems-text-primary text-sm">{documents.length}</div>
          </div>
          <div className="h-6 w-px bg-qems-border" />
          <div>
            <div className="text-[10px] uppercase font-bold text-qems-text-muted">Indexed Clauses</div>
            <div className="font-mono font-bold text-qems-brand-dark text-sm">
              {documents.reduce((acc, d) => acc + (d.chunk_count || 0), 0)}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Project SOP Library */}
        <div className="lg:col-span-5 bg-qems-bg-white border border-qems-border rounded-lg p-4 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-qems-text-primary flex items-center space-x-1.5">
              <FileText className="w-4 h-4 text-qems-brand-dark" />
              <span>Project SOP & Requirement Library</span>
            </h2>
            <span className="text-[10px] font-mono text-qems-text-muted">Isolated per project</span>
          </div>

          {canManageSops ? (
            <form onSubmit={handleUpload} className="p-3 bg-qems-bg-surface border border-qems-border rounded-lg space-y-2.5 text-xs">
              <div className="font-semibold text-qems-text-primary flex items-center space-x-1.5">
                <Upload className="w-3.5 h-3.5 text-qems-brand-dark" />
                <span>Upload & Index Project Policy Document</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={docTitle}
                  onChange={(e) => setDocTitle(e.target.value)}
                  placeholder="Document Title (optional)"
                  className="px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-xs"
                />
                <input
                  type="text"
                  value={sopCode}
                  onChange={(e) => setSopCode(e.target.value)}
                  placeholder="SOP Code (e.g. SOP-PAY-014)"
                  className="px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-xs font-mono"
                />
              </div>
              <input
                type="file"
                accept=".pdf,.docx,.txt,.md,.csv"
                onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                className="w-full text-[11px] text-qems-text-secondary file:mr-2 file:py-1 file:px-2.5 file:rounded file:border file:border-qems-border file:text-xs file:font-semibold file:bg-qems-bg-white hover:file:bg-qems-bg-secondary"
              />
              <div className="flex items-center justify-between">
                <span className="text-[10px] text-qems-text-disabled">Supports PDF, DOCX, TXT, MD, CSV (max 25 MB)</span>
                <button
                  type="submit"
                  disabled={!selectedFile || isUploading}
                  className="px-3 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-50 text-white rounded font-semibold flex items-center space-x-1.5 transition"
                >
                  {isUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{isUploading ? 'Indexing...' : 'Index SOP'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="p-2.5 rounded-md bg-qems-bg-surface border border-qems-border-light text-[11px] text-qems-text-muted flex items-center space-x-2">
              <Lock className="w-3.5 h-3.5 shrink-0 text-qems-text-disabled" />
              <span>Uploading or deleting SOP documents is restricted to QA Manager and System Administrator.</span>
            </div>
          )}

          {/* Indexed Documents List */}
          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
            {docsLoading ? (
              <div className="py-8 text-center text-xs text-qems-text-muted">Loading project documents...</div>
            ) : documents.length === 0 ? (
              <div className="py-8 px-4 text-center border border-dashed border-qems-border rounded-lg text-xs text-qems-text-muted">
                No SOP or requirement documents uploaded for this project yet.
              </div>
            ) : (
              documents.map((doc) => (
                <div
                  key={doc.id}
                  className="p-3 rounded-lg border border-qems-border bg-qems-bg-white hover:border-qems-brand/50 transition flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-bold text-qems-text-primary truncate">{doc.title}</span>
                      {doc.sop_code && (
                        <span className="px-1.5 py-0.5 rounded bg-qems-brand-light text-qems-brand-dark font-mono text-[10px] font-semibold">
                          {doc.sop_code}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-qems-text-muted truncate">{doc.file_name}</div>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-qems-text-disabled">
                      <span>{doc.chunk_count} chunks</span>
                      <span>•</span>
                      <span>~{doc.total_tokens_estimate} tokens</span>
                      <span>•</span>
                      <span>{doc.embedding_model}</span>
                    </div>
                  </div>

                  {canManageSops && (
                    <button
                      type="button"
                      onClick={() => handleDelete(doc)}
                      className="p-1.5 text-qems-text-disabled hover:text-qems-danger rounded hover:bg-rose-50 transition shrink-0"
                      title="Delete project SOP document"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Right: Event Selector & Grounded RAG Output */}
        <div className="lg:col-span-7 bg-qems-bg-white border border-qems-border rounded-lg p-4 space-y-4">
          <div className="space-y-2.5">
            <h2 className="text-sm font-bold text-qems-text-primary flex items-center space-x-1.5">
              <Sparkles className="w-4 h-4 text-qems-brand-dark" />
              <span>Analyze Logged Error Against Project SOPs</span>
            </h2>

            <div className="grid grid-cols-1 gap-2 text-xs">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Select Logged Quality Event
                </label>
                <select
                  value={targetEventId}
                  onChange={(e) => setTargetEventId(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-xs text-qems-text-primary focus:outline-none focus:border-qems-brand"
                >
                  {events.length === 0 ? (
                    <option value="">No events available in this project</option>
                  ) : (
                    events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {formatEventId(ev)} • {ev.title} ({ev.severity} • {ev.sopId})
                      </option>
                    ))
                  )}
                </select>
              </div>

              {selectedEvent && (
                <div className="p-2.5 rounded-md bg-qems-bg-surface border border-qems-border-light flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-qems-brand-dark">{formatEventId(selectedEvent)}</span>
                    <SeverityBadge severity={selectedEvent.severity} />
                    <StatusBadge status={selectedEvent.status} />
                    <span className="text-[11px] text-qems-text-muted">
                      {selectedEvent.processArea} • {selectedEvent.sopId}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEventId(selectedEvent.id);
                      setActiveSection('QUALITY EVENTS');
                    }}
                    className="text-[11px] text-qems-brand-dark hover:underline font-medium"
                  >
                    Open Event Record
                  </button>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={customQuestion}
                  onChange={(e) => setCustomQuestion(e.target.value)}
                  placeholder="Optional question (e.g. 'Which secondary approval threshold was breached?')"
                  className="flex-1 px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-xs"
                />
                <button
                  type="button"
                  disabled={!selectedEvent || isAdvising}
                  onClick={handleRunAdvisor}
                  className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-50 text-white rounded font-semibold flex items-center justify-center space-x-1.5 transition shrink-0"
                >
                  {isAdvising ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  <span>{isAdvising ? 'Retrieving & Analyzing...' : 'Generate Grounded RCA & CAPA'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Results */}
          {!advice ? (
            <div className="py-12 px-4 text-center border border-dashed border-qems-border rounded-lg text-xs text-qems-text-muted space-y-1">
              <p className="font-medium text-qems-text-secondary">
                Select a Quality Event and click “Generate Grounded RCA & CAPA”.
              </p>
              <p>
                Only the top matching policy clauses from this project’s SOP library are retrieved and sent to the LLM.
              </p>
            </div>
          ) : (
            <div className="space-y-4 text-xs">
              {/* Token Optimization Strip */}
              <div className="p-3 rounded-lg bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center space-x-2">
                  <Zap className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="font-semibold text-emerald-950">
                    {advice.grounded
                      ? `Retrieved ${advice.rag_metrics.retrieved_chunks} of ${advice.rag_metrics.total_project_chunks} project clauses (~${advice.rag_metrics.retrieved_tokens_estimate} vs ${advice.rag_metrics.full_corpus_tokens_estimate} full tokens)`
                      : 'No SOP documents indexed in this project yet'}
                  </span>
                </div>
                {advice.grounded && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-700 text-white font-mono text-[10px] font-bold">
                    {advice.rag_metrics.token_savings_pct}% Token Savings • {advice.used_ai ? 'Gemini Grounded' : 'Clause Synthesis'}
                  </span>
                )}
              </div>

              {!advice.grounded ? (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 flex items-start space-x-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p>{advice.summary}</p>
                </div>
              ) : (
                <>
                  {/* Executive Grounded Summary */}
                  <div className="p-3 rounded-lg bg-qems-bg-surface border border-qems-border space-y-1">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-qems-text-muted">
                      Policy-Grounded Assessment
                    </div>
                    <p className="text-qems-text-primary leading-relaxed">{advice.summary}</p>
                    {advice.policy_gap_notes && (
                      <p className="text-[11px] text-qems-brand-dark font-medium pt-1">{advice.policy_gap_notes}</p>
                    )}
                  </div>

                  {/* Probable Root Causes & 5-Whys */}
                  <div className="p-3 rounded-lg border border-qems-border space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-qems-text-primary flex items-center space-x-1.5">
                        <GitFork className="w-3.5 h-3.5 text-qems-brand-dark" />
                        <span>Probable Root Causes & 5-Whys ({advice.fishbone_category})</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleApplyToRca}
                        className="px-2.5 py-1 rounded bg-qems-brand-light text-qems-brand-dark border border-qems-brand/40 hover:bg-qems-brand hover:text-white font-semibold text-[11px] transition"
                      >
                        Apply to Event RCA
                      </button>
                    </div>
                    <ul className="list-disc pl-5 space-y-1 text-qems-text-secondary">
                      {advice.probable_root_causes.map((rc, idx) => (
                        <li key={idx}>{rc}</li>
                      ))}
                    </ul>
                    {advice.recommended_five_whys.length > 0 && (
                      <div className="pt-2 border-t border-qems-border-light space-y-1">
                        <div className="text-[10px] font-bold uppercase text-qems-text-muted">Suggested 5-Whys Chain</div>
                        {advice.recommended_five_whys.map((w, idx) => (
                          <div key={idx} className="text-[11px] text-qems-text-secondary">
                            {w}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Corrective Actions + Preventive Solutions */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="p-3 rounded-lg border border-qems-border space-y-2">
                      <div className="font-bold text-qems-text-primary flex items-center space-x-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Recommended CAPA Actions</span>
                      </div>
                      <div className="space-y-2">
                        {advice.corrective_actions.map((ca, idx) => (
                          <div key={idx} className="p-2 rounded bg-qems-bg-surface border border-qems-border-light space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-semibold text-qems-text-primary">{ca.title}</span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-200 text-slate-800 text-[9px] font-bold uppercase shrink-0">
                                {ca.type}
                              </span>
                            </div>
                            {ca.verification_method && (
                              <div className="text-[11px] text-qems-text-muted">Verify: {ca.verification_method}</div>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCreateCapaFromAdvice(ca)}
                              className="text-[11px] text-qems-brand-dark hover:underline font-semibold"
                            >
                              + Create CAPA Task on Event
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg border border-qems-border space-y-2">
                      <div className="font-bold text-qems-text-primary flex items-center space-x-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-qems-brand-dark" />
                        <span>Preventive Solutions</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-1.5 text-qems-text-secondary">
                        {advice.preventive_solutions.map((sol, idx) => (
                          <li key={idx}>{sol}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Retrieved Policy Citations */}
                  <div className="p-3 rounded-lg border border-qems-border space-y-2">
                    <div className="font-bold text-qems-text-primary flex items-center space-x-1.5">
                      <Quote className="w-3.5 h-3.5 text-qems-brand-dark" />
                      <span>Cited Project Policy Clauses ({advice.citations.length})</span>
                    </div>
                    <div className="space-y-2">
                      {advice.citations.map((cit, idx) => (
                        <div key={idx} className="p-2.5 rounded bg-qems-bg-surface border border-qems-border-light space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="font-semibold text-qems-text-primary">
                              {cit.document_title}
                              {cit.sop_code ? ` (${cit.sop_code})` : ''}
                              {cit.section_title ? ` • ${cit.section_title}` : ''}
                              {cit.page_number ? ` • p.${cit.page_number}` : ''}
                            </div>
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-mono text-[10px] font-semibold">
                              {cit.relevance_score}% match
                            </span>
                          </div>
                          <p className="text-[11px] text-qems-text-muted leading-relaxed">{cit.excerpt}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
