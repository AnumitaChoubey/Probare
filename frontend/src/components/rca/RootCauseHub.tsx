import React, { useEffect, useMemo, useState } from 'react';
import {
  GitFork,
  Sparkles,
  CheckCircle2,
  ArrowRight,
  Search,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { SeverityBadge, StatusBadge } from '../common/StatusBadge';
import { FishboneCategory, RootCauseAnalysis } from '../../types';
import { aiApi } from '../../services/api';
import { formatEventId } from '../../services/api/events';

const FISHBONE_CATEGORIES: FishboneCategory[] = [
  'People',
  'Process',
  'System',
  'Environment',
  'Management',
  'Material',
];

const EMPTY_WHYS = ['', '', '', '', ''];

const extractWhys = (rca?: RootCauseAnalysis): string[] => {
  if (!rca?.fiveWhys || rca.fiveWhys.length === 0) return [...EMPTY_WHYS];
  const mapped = rca.fiveWhys.map((w: any) => (typeof w === 'string' ? w : w.answer || w.question || ''));
  while (mapped.length < 5) mapped.push('');
  return mapped.slice(0, 5);
};

export const RootCauseHub: React.FC = () => {
  const {
    events,
    currentUser,
    saveRCA,
    setSelectedEventId,
    setActiveSection,
    addToast,
  } = useQEMS();

  const [filterMode, setFilterMode] = useState<'ALL' | 'PENDING' | 'COMPLETED'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRcaEventId, setSelectedRcaEventId] = useState<string>(events[0]?.id || '');

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (events || []).filter((ev) => {
      const hasRca = Boolean(ev.rca || ev.rootCause);
      if (filterMode === 'PENDING' && hasRca) return false;
      if (filterMode === 'COMPLETED' && !hasRca) return false;
      if (!q) return true;
      return (
        formatEventId(ev).toLowerCase().includes(q) ||
        ev.title.toLowerCase().includes(q) ||
        ev.processArea.toLowerCase().includes(q) ||
        (ev.rootCause || '').toLowerCase().includes(q)
      );
    });
  }, [events, filterMode, searchQuery]);

  useEffect(() => {
    if (
      (!selectedRcaEventId || !filteredEvents.some((e) => e.id === selectedRcaEventId)) &&
      filteredEvents.length > 0
    ) {
      setSelectedRcaEventId(filteredEvents[0].id);
    }
  }, [filteredEvents, selectedRcaEventId]);

  const activeEvent =
    filteredEvents.find((e) => e.id === selectedRcaEventId) || filteredEvents[0];

  const [fishbone, setFishbone] = useState<FishboneCategory>('Process');
  const [whys, setWhys] = useState<string[]>([...EMPTY_WHYS]);
  const [primaryCause, setPrimaryCause] = useState<string>('Process Gap');
  const [otherCause, setOtherCause] = useState<string>('');
  const [recurrenceRisk, setRecurrenceRisk] = useState<number>(3);
  const [preventativeMeasure, setPreventativeMeasure] = useState<string>('');
  const [aiLoading, setAiLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!activeEvent) return;
    setWhys(extractWhys(activeEvent.rca));
    setFishbone((activeEvent.rca?.fishboneCategory as FishboneCategory) || 'Process');
    setPrimaryCause(activeEvent.rca?.primaryCategory || activeEvent.rootCause || 'Process Gap');
    setOtherCause('');
    setRecurrenceRisk(Number(activeEvent.rca?.recurrenceRisk || 3) || 3);
    setPreventativeMeasure(activeEvent.rca?.preventativeMeasure || '');
  }, [activeEvent?.id]);

  const analyzedCount = (events || []).filter((e) => Boolean(e.rca || e.rootCause)).length;
  const pendingCount = (events || []).length - analyzedCount;
  const topDriver = useMemo(() => {
    const counts: Record<string, number> = {};
    (events || []).forEach((e) => {
      const cat = e.rca?.primaryCategory || e.rootCause;
      if (cat) counts[cat] = (counts[cat] || 0) + 1;
    });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    return sorted[0]?.[0] || 'Pending';
  }, [events]);

  const handleAiSuggest = async () => {
    if (!activeEvent) return;
    setAiLoading(true);
    try {
      const data = await aiApi.rca({
        errorDescription: activeEvent.description || activeEvent.title,
        sopId: activeEvent.sopId,
        errorType: activeEvent.errorType,
        employeeExplanation: activeEvent.rebuttal?.explanation,
      });
      if (data.fiveWhys && data.fiveWhys.length > 0) {
        const nextWhys = [...data.fiveWhys];
        while (nextWhys.length < 5) nextWhys.push('');
        setWhys(nextWhys.slice(0, 5));
        if (data.primaryRootCause) setPrimaryCause(data.primaryRootCause);
        addToast({
          type: 'success',
          title: 'AI Root Cause Draft Ready',
          description: '5 Whys and primary category suggested.',
        });
      }
    } catch {
      setWhys([
        `Why 1: Deviation occurred during ${activeEvent.processArea} (${activeEvent.title}).`,
        `Why 2: Required check under ${activeEvent.sopId || 'standard SOP'} was skipped or incomplete.`,
        `Why 3: Operational workflow lacked a mandatory verification prompt before completion.`,
        `Why 4: Pre-submission QA validation rule was not enforced in the queue.`,
        `Why 5: Process governance review had not updated controls for this error pattern.`,
      ]);
      setPrimaryCause('Process Gap');
      addToast({
        type: 'info',
        title: 'Suggested RCA Template Applied',
        description: 'Structured 5 Whys populated for review.',
      });
    } finally {
      setAiLoading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent) return;
    const filledWhys = whys.map((w) => w.trim()).filter(Boolean);
    if (filledWhys.length < 3) {
      addToast({
        type: 'warning',
        title: 'Incomplete 5 Whys',
        description: 'Please enter at least 3 Why steps before saving RCA.',
      });
      return;
    }

    setSaving(true);
    try {
      const finalPrimary = primaryCause === 'Other' ? otherCause.trim() || 'Other' : primaryCause;
      const payload: RootCauseAnalysis = {
        errorId: activeEvent.id,
        fiveWhys: whys.map((text, idx) => ({
          step: idx + 1,
          question: `Why Step ${idx + 1}`,
          answer: text.trim() || 'N/A',
        })),
        fishboneCategory: fishbone,
        primaryCategory: finalPrimary,
        contributingFactors: [],
        recurrenceRisk: String(recurrenceRisk),
        preventativeMeasure: preventativeMeasure.trim() || 'Update SOP verification gate.',
        completedBy: currentUser.name,
        completedAt: new Date().toISOString().substring(0, 16),
      };
      await saveRCA(activeEvent.id, payload);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-5 lg:p-6 space-y-4 max-w-7xl mx-auto">
      {/* Header */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center space-x-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
              Systemic Diagnostics
            </span>
            <span className="text-xs text-qems-text-disabled">•</span>
            <span className="text-xs font-medium text-qems-text-muted">
              5 Whys & Ishikawa Workbench
            </span>
          </div>
          <h1 className="text-base font-bold text-qems-text-primary mt-1 tracking-tight">
            Root Cause Analysis (RCA) Center
          </h1>
          <p className="text-xs text-qems-text-muted mt-0.5">
            Investigate systemic operational, SOP, and system drivers across all project quality events.
          </p>
        </div>

        <div className="flex items-center space-x-2 text-xs font-mono">
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded">
            <span className="text-qems-text-disabled text-[10px] block">Analyzed</span>
            <strong className="text-qems-success text-sm">{analyzedCount}</strong>
          </div>
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded">
            <span className="text-qems-text-disabled text-[10px] block">Pending RCA</span>
            <strong className="text-qems-warning text-sm">{pendingCount}</strong>
          </div>
          <div className="bg-qems-bg-surface border border-qems-border px-3 py-1.5 rounded max-w-[160px]">
            <span className="text-qems-text-disabled text-[10px] block">Top Driver</span>
            <strong className="text-qems-brand-dark text-xs truncate block">{topDriver}</strong>
          </div>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Queue (4 Cols) */}
        <div className="lg:col-span-4 bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden flex flex-col">
          <div className="p-3 border-b border-qems-border bg-qems-bg-surface/70 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-qems-text-secondary">
                Investigation Queue ({filteredEvents.length})
              </span>
              <div className="flex items-center space-x-1 text-[10px]">
                {(['ALL', 'PENDING', 'COMPLETED'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setFilterMode(mode)}
                    className={`px-2 py-0.5 rounded font-semibold border transition ${
                      filterMode === mode
                        ? 'bg-qems-brand text-white border-qems-brand-dark'
                        : 'bg-qems-bg-white text-qems-text-muted border-qems-border'
                    }`}
                  >
                    {mode === 'ALL' ? 'All' : mode === 'PENDING' ? 'Pending' : 'Done'}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-qems-text-disabled absolute left-2.5 top-2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search QE ID, title, process..."
                className="w-full pl-8 pr-2.5 py-1 bg-qems-bg-white border border-qems-border rounded text-xs"
              />
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {filteredEvents.length === 0 && (
              <div className="p-6 text-center text-xs text-qems-text-muted">
                No matching quality events found.
              </div>
            )}
            {filteredEvents.map((ev) => {
              const isSelected = ev.id === activeEvent?.id;
              const rcaCat = ev.rca?.primaryCategory || ev.rootCause;
              return (
                <div
                  key={ev.id}
                  onClick={() => setSelectedRcaEventId(ev.id)}
                  className={`p-3 cursor-pointer transition ${
                    isSelected ? 'bg-qems-brand-light/40 border-l-4 border-qems-brand-dark' : 'hover:bg-qems-bg-surface'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-xs font-bold text-qems-brand-dark">
                      {formatEventId(ev)}
                    </span>
                    <SeverityBadge severity={ev.severity} />
                  </div>
                  <h4 className="text-xs font-semibold text-qems-text-primary line-clamp-1">
                    {ev.title}
                  </h4>
                  <div className="mt-1.5 flex items-center justify-between text-[11px]">
                    <span className="text-qems-text-muted truncate">{ev.processArea}</span>
                    {rcaCat ? (
                      <span className="px-1.5 py-0.5 rounded bg-qems-success-bg text-qems-success-dark border border-emerald-200 text-[10px] font-semibold">
                        {rcaCat}
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded bg-qems-warning-bg text-qems-warning-dark border border-amber-200 text-[10px] font-semibold">
                        Needs RCA
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right Investigation Workbench (8 Cols) */}
        <div className="lg:col-span-8">
          {activeEvent ? (
            <form
              onSubmit={handleSave}
              className="bg-qems-bg-white border border-qems-border rounded-lg p-4 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-qems-border">
                <div>
                  <div className="flex items-center space-x-2 mb-1">
                    <span className="font-mono text-xs font-bold text-qems-brand-dark bg-qems-brand-light px-2 py-0.5 rounded border border-qems-brand">
                      {formatEventId(activeEvent)}
                    </span>
                    <StatusBadge status={activeEvent.status} />
                  </div>
                  <h2 className="text-sm font-bold text-qems-text-primary">{activeEvent.title}</h2>
                  <p className="text-xs text-qems-text-muted mt-0.5 line-clamp-2">
                    {activeEvent.description}
                  </p>
                </div>

                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={handleAiSuggest}
                    disabled={aiLoading}
                    className="px-2.5 py-1.5 bg-qems-brand-light border border-qems-brand text-qems-brand-dark rounded text-xs font-semibold inline-flex items-center space-x-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{aiLoading ? 'Analyzing...' : 'AI RCA Assist'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedEventId(activeEvent.id);
                      setActiveSection('QUALITY EVENTS');
                    }}
                    className="px-2.5 py-1.5 border border-qems-border rounded text-xs font-semibold text-qems-text-secondary hover:bg-qems-bg-surface inline-flex items-center space-x-1"
                  >
                    <span>Full Case</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Ishikawa 6M Selector */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-qems-text-secondary uppercase tracking-wider">
                  Ishikawa (6M) Dimension
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                  {FISHBONE_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setFishbone(cat)}
                      className={`py-1.5 px-2 rounded text-xs font-semibold border transition ${
                        fishbone === cat
                          ? 'bg-qems-brand text-white border-qems-brand-dark'
                          : 'bg-qems-bg-white text-qems-text-secondary border-qems-border hover:bg-qems-bg-surface'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* 5 Whys Inputs */}
              <div className="space-y-2">
                <label className="block text-[11px] font-bold text-qems-text-secondary uppercase tracking-wider">
                  5 Whys Iterative Analysis (min 3 steps)
                </label>
                {whys.map((w, idx) => (
                  <div key={idx} className="flex items-start space-x-2">
                    <span className="w-5 h-5 rounded bg-qems-bg-secondary text-qems-text-secondary font-mono font-bold text-[11px] flex items-center justify-center shrink-0 mt-1 border border-qems-border">
                      {idx + 1}
                    </span>
                    <input
                      type="text"
                      value={w}
                      onChange={(e) => {
                        const updated = [...whys];
                        updated[idx] = e.target.value;
                        setWhys(updated);
                      }}
                      placeholder={`Why did this happen? (Step ${idx + 1})`}
                      className="flex-1 px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-xs text-qems-text-primary focus:bg-qems-bg-white focus:outline-none focus:border-qems-brand"
                    />
                  </div>
                ))}
              </div>

              {/* Primary Driver & Recurrence Risk */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-qems-border-light">
                <div>
                  <label className="block text-xs font-semibold text-qems-text-secondary mb-1">
                    Primary Root Cause Category
                  </label>
                  <select
                    value={primaryCause}
                    onChange={(e) => setPrimaryCause(e.target.value)}
                    className="w-full px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-xs text-qems-text-primary"
                  >
                    <option value="SOP Ambiguity">SOP Ambiguity</option>
                    <option value="Process Gap">Process Gap</option>
                    <option value="System Issue">System UI / Infrastructure Issue</option>
                    <option value="Training Gap">Training Gap</option>
                    <option value="Cognitive Overload">Surge Volume / Cognitive Fatigue</option>
                    <option value="Tool Misconfiguration">Tool Misconfiguration</option>
                    <option value="Other">Other (Specify)</option>
                  </select>
                  {primaryCause === 'Other' && (
                    <input
                      type="text"
                      value={otherCause}
                      onChange={(e) => setOtherCause(e.target.value)}
                      placeholder="Specify primary driver..."
                      className="w-full mt-2 px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-xs"
                    />
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-qems-text-secondary mb-1">
                    Recurrence Risk Score (1 to 5)
                  </label>
                  <div className="flex items-center space-x-2">
                    {[1, 2, 3, 4, 5].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setRecurrenceRisk(num)}
                        className={`flex-1 py-1.5 rounded font-mono text-xs font-bold border transition ${
                          recurrenceRisk === num
                            ? num >= 4
                              ? 'bg-qems-danger text-white border-rose-600'
                              : 'bg-qems-brand text-white border-qems-brand-dark'
                            : 'bg-qems-bg-white text-qems-text-secondary border-qems-border hover:bg-qems-bg-surface'
                        }`}
                      >
                        {num}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-qems-text-secondary mb-1">
                  Recommended Preventative Measure
                </label>
                <input
                  type="text"
                  value={preventativeMeasure}
                  onChange={(e) => setPreventativeMeasure(e.target.value)}
                  placeholder="Describe systemic fix to prevent recurrence..."
                  className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-xs text-qems-text-primary focus:bg-qems-bg-white"
                />
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-qems-border-light">
                <span className="text-[11px] text-qems-text-muted font-mono">
                  {activeEvent.rca ? `RCA recorded (${activeEvent.rca.primaryCategory})` : 'Not analyzed yet'}
                </span>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded text-xs font-semibold inline-flex items-center space-x-1.5 transition"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{saving ? 'Saving...' : 'Save & Bind RCA to Event'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="bg-qems-bg-white border border-qems-border rounded-lg p-8 text-center text-xs text-qems-text-muted space-y-2">
              <GitFork className="w-6 h-6 mx-auto text-qems-text-disabled" />
              <p>Select a quality event from the left queue to perform Root Cause Analysis.</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
