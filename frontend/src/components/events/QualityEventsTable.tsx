import React, { useState, useMemo } from 'react';
import {
  Search,
  Filter,
  Download,
  UserCheck,
  Columns3,
  ChevronUp,
  ChevronDown,
  ArrowUpDown,
  RotateCcw,
  CheckSquare,
  Square,
  Eye,
  SlidersHorizontal,
  X,
  Calendar,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { StatusBadge, SeverityBadge, SLABadge } from '../common/StatusBadge';
import { QualityEvent } from '../../types';
import { eventsApi, formatEventId, NLSearchResult, NLSearchItem } from '../../services/api/events';
import {
  QualityEventFilters,
  DEFAULT_EVENT_FILTERS,
  filterQualityEvents,
  countActiveFilters,
} from '../../services/eventFilters';

export const QualityEventsTable: React.FC = () => {
  const {
    events,
    searchQuery,
    setSearchQuery,
    setSelectedEventId,
    bulkAssign,
    bulkUpdateStatus,
    addToast,
    taxonomy,
    projectUsers
  } = useQEMS();
  
  const teamsList = taxonomy?.teams || [];
  const qaAuditors = projectUsers?.filter(u => u.project_role.includes('QA')) || [];
  const auditorsList = qaAuditors.length > 0 ? qaAuditors : (projectUsers || []);

  // Multi-Criteria Filters State
  const [selectedSeverity, setSelectedSeverity] = useState<string>('ALL');
  const [selectedStatus, setSelectedStatus] = useState<string>('ALL');
  const [selectedProcessArea, setSelectedProcessArea] = useState<string>('ALL');
  const [selectedSopId, setSelectedSopId] = useState<string>('ALL');
  const [selectedOwner, setSelectedOwner] = useState<string>('ALL');
  const [selectedEmployee, setSelectedEmployee] = useState<string>('ALL');
  const [selectedTeam, setSelectedTeam] = useState<string>('ALL');
  const [selectedSLA, setSelectedSLA] = useState<string>('ALL');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [showAdvancedFilters, setShowAdvancedFilters] = useState<boolean>(true);

  // Natural-Language Search State
  const [nlQuery, setNlQuery] = useState<string>('');
  const [nlLoading, setNlLoading] = useState<boolean>(false);
  const [nlResult, setNlResult] = useState<NLSearchResult | null>(null);

  const processAreaOptions = useMemo(() => {
    const set = new Set<string>(Object.keys(taxonomy?.processes || {}));
    events.forEach((ev) => {
      if (ev.processArea) set.add(ev.processArea);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [taxonomy, events]);

  const sopOptions = useMemo(() => {
    const set = new Set<string>();
    Object.values(taxonomy?.processes || {}).forEach((proc: any) => {
      if (proc?.defaultSop?.id) set.add(proc.defaultSop.id);
    });
    events.forEach((ev) => {
      if (ev.sopId) set.add(ev.sopId);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [taxonomy, events]);

  const ownerOptions = useMemo(() => {
    const set = new Set<string>();
    (projectUsers || []).forEach((u) => {
      if (u.name) set.add(u.name);
    });
    events.forEach((ev) => {
      if (ev.owner) set.add(ev.owner);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [projectUsers, events]);

  const employeeOptions = useMemo(() => {
    const set = new Set<string>();
    (projectUsers || []).forEach((u) => {
      if (u.name) set.add(u.name);
    });
    events.forEach((ev) => {
      if (ev.employee) set.add(ev.employee);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [projectUsers, events]);

  const teamOptions = useMemo(() => {
    const set = new Set<string>(teamsList);
    events.forEach((ev) => {
      if (ev.team) set.add(ev.team);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [teamsList, events]);

  const currentFilters: QualityEventFilters = useMemo(
    () => ({
      searchQuery,
      status: selectedStatus,
      processArea: selectedProcessArea,
      sopId: selectedSopId,
      severity: selectedSeverity,
      slaStatus: selectedSLA,
      owner: selectedOwner,
      employee: selectedEmployee,
      team: selectedTeam,
      dateFrom,
      dateTo,
    }),
    [
      searchQuery,
      selectedStatus,
      selectedProcessArea,
      selectedSopId,
      selectedSeverity,
      selectedSLA,
      selectedOwner,
      selectedEmployee,
      selectedTeam,
      dateFrom,
      dateTo,
    ]
  );

  const activeFilterCount = useMemo(() => countActiveFilters(currentFilters), [currentFilters]);

  // Sorting State
  const [sortField, setSortField] = useState<keyof QualityEvent>('date');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Multi-select State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isBulkAssignOpen, setIsBulkAssignOpen] = useState(false);
  const [bulkOwner, setBulkOwner] = useState(auditorsList[0]?.id || '');

  React.useEffect(() => {
    if (!bulkOwner && auditorsList.length > 0) {
      setBulkOwner(auditorsList[0].id);
    }
  }, [auditorsList, bulkOwner]);

  // Column Visibility
  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>({
    id: true,
    date: true,
    employee: true,
    team: true,
    process: true,
    category: true,
    severity: true,
    status: true,
    owner: true,
    sla: true,
    rootCause: true,
    createdBy: false,
  });
  const [isColMenuOpen, setIsColMenuOpen] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 20;

  React.useEffect(() => {
    setCurrentPage(1);
  }, [currentFilters]);

  // Filtered & Sorted Events
  const filteredEvents = useMemo(() => {
    const sourceEvents: QualityEvent[] = nlResult ? nlResult.items : events;
    return filterQualityEvents(sourceEvents, currentFilters, formatEventId);
  }, [events, nlResult, currentFilters]);

  const sortedEvents = useMemo(() => {
    // Preserve backend AI relevance ordering when NL search is active and using default date sort
    if (nlResult && sortField === 'date' && sortDirection === 'desc') {
      return filteredEvents;
    }
    return [...filteredEvents].sort((a, b) => {
      let aVal = a[sortField];
      let bVal = b[sortField];

      if (aVal === undefined || aVal === null) return 1;
      if (bVal === undefined || bVal === null) return -1;

      if (typeof aVal === 'string') {
        const cmp = (aVal as string).localeCompare(bVal as string);
        return sortDirection === 'asc' ? cmp : -cmp;
      }
      if (typeof aVal === 'number') {
        return sortDirection === 'asc'
          ? (aVal as number) - (bVal as number)
          : (bVal as number) - (aVal as number);
      }
      return 0;
    });
  }, [filteredEvents, sortField, sortDirection]);

  // Paginated events
  const totalPages = Math.ceil(sortedEvents.length / pageSize);
  const paginatedEvents = sortedEvents.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  );

  const handleSort = (field: keyof QualityEvent) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === paginatedEvents.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(paginatedEvents.map((e) => e.id));
    }
  };

  const toggleSelectRow = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleExportCSV = () => {
    const headers = [
      'Error ID',
      'Date',
      'Employee',
      'Team',
      'Process Area',
      'Error Type',
      'SOP',
      'Severity',
      'Status',
      'Owner',
      'SLA Status',
      'Root Cause',
    ];
    const rows = sortedEvents.map((e) => [
      formatEventId(e),
      e.date,
      `"${e.employee}"`,
      `"${e.team}"`,
      `"${e.processArea}"`,
      `"${e.errorType}"`,
      e.sopId,
      e.severity,
      e.status,
      `"${e.owner}"`,
      e.slaStatus,
      `"${e.rootCause || ''}"`,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `qems-quality-events-export-${new Date().toISOString().substring(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    addToast({
      type: 'success',
      title: 'Export Complete',
      description: `Exported ${sortedEvents.length} records to CSV format.`,
    });
  };

  const handleBulkAssignConfirm = () => {
    if (selectedIds.length === 0) return;
    bulkAssign(selectedIds, bulkOwner);
    setIsBulkAssignOpen(false);
    setSelectedIds([]);
  };

  const resetFilters = () => {
    setSelectedSeverity(DEFAULT_EVENT_FILTERS.severity);
    setSelectedStatus(DEFAULT_EVENT_FILTERS.status);
    setSelectedProcessArea(DEFAULT_EVENT_FILTERS.processArea);
    setSelectedSopId(DEFAULT_EVENT_FILTERS.sopId);
    setSelectedOwner(DEFAULT_EVENT_FILTERS.owner);
    setSelectedEmployee(DEFAULT_EVENT_FILTERS.employee);
    setSelectedTeam(DEFAULT_EVENT_FILTERS.team);
    setSelectedSLA(DEFAULT_EVENT_FILTERS.slaStatus);
    setDateFrom(DEFAULT_EVENT_FILTERS.dateFrom);
    setDateTo(DEFAULT_EVENT_FILTERS.dateTo);
    setSearchQuery('');
    setNlQuery('');
    setNlResult(null);
    setCurrentPage(1);
  };

  const handleRunNlSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? nlQuery).trim();
    if (q.length < 2) {
      addToast({
        type: 'warning',
        title: 'Enter a Search Query',
        description: 'Describe the error or scenario in plain English (at least 2 characters).',
      });
      return;
    }
    if (queryOverride !== undefined) {
      setNlQuery(queryOverride);
    }
    setNlLoading(true);
    try {
      const result = await eventsApi.nlSearch(q);
      setNlResult(result);
      setCurrentPage(1);
    } catch (err: any) {
      addToast({
        type: 'error',
        title: 'Natural-Language Search Failed',
        description: err?.response?.data?.detail || err?.message || 'Unable to execute AI search.',
      });
    } finally {
      setNlLoading(false);
    }
  };

  const handleClearNlSearch = () => {
    setNlQuery('');
    setNlResult(null);
    setCurrentPage(1);
  };

  const handleApplyNlToDropdowns = () => {
    if (!nlResult?.interpretedFilters) return;
    const f = nlResult.interpretedFilters;
    setSelectedStatus(f.status || 'ALL');
    setSelectedProcessArea(f.process_area || 'ALL');
    setSelectedSopId(f.sop_id || 'ALL');
    setSelectedSeverity(f.severity || 'ALL');
    setSelectedSLA(f.sla_status || 'ALL');
    setSelectedTeam(f.team || 'ALL');
    setDateFrom(f.date_from || '');
    setDateTo(f.date_to || '');
    setNlResult(null);
    addToast({
      type: 'info',
      title: 'Synced to Multi-Criteria Filters',
      description: 'You can now refine each dropdown directly.',
    });
  };

  const activeFilterPills = useMemo(() => {
    const pills: { key: string; label: string; clear: () => void }[] = [];
    if (searchQuery.trim()) {
      pills.push({ key: 'q', label: `Search: "${searchQuery.trim()}"`, clear: () => setSearchQuery('') });
    }
    if (selectedStatus !== 'ALL') {
      pills.push({ key: 'status', label: `Stage: ${selectedStatus}`, clear: () => setSelectedStatus('ALL') });
    }
    if (selectedProcessArea !== 'ALL') {
      pills.push({ key: 'process', label: `Process: ${selectedProcessArea}`, clear: () => setSelectedProcessArea('ALL') });
    }
    if (selectedSopId !== 'ALL') {
      pills.push({ key: 'sop', label: `SOP: ${selectedSopId}`, clear: () => setSelectedSopId('ALL') });
    }
    if (selectedSeverity !== 'ALL') {
      pills.push({ key: 'severity', label: `Severity: ${selectedSeverity}`, clear: () => setSelectedSeverity('ALL') });
    }
    if (selectedSLA !== 'ALL') {
      pills.push({ key: 'sla', label: `SLA: ${selectedSLA}`, clear: () => setSelectedSLA('ALL') });
    }
    if (selectedOwner !== 'ALL') {
      pills.push({ key: 'owner', label: `Owner: ${selectedOwner}`, clear: () => setSelectedOwner('ALL') });
    }
    if (selectedEmployee !== 'ALL') {
      pills.push({ key: 'employee', label: `Evaluated: ${selectedEmployee}`, clear: () => setSelectedEmployee('ALL') });
    }
    if (selectedTeam !== 'ALL') {
      pills.push({ key: 'team', label: `Team: ${selectedTeam}`, clear: () => setSelectedTeam('ALL') });
    }
    if (dateFrom) {
      pills.push({ key: 'from', label: `From: ${dateFrom}`, clear: () => setDateFrom('') });
    }
    if (dateTo) {
      pills.push({ key: 'to', label: `To: ${dateTo}`, clear: () => setDateTo('') });
    }
    return pills;
  }, [
    searchQuery,
    selectedStatus,
    selectedProcessArea,
    selectedSopId,
    selectedSeverity,
    selectedSLA,
    selectedOwner,
    selectedEmployee,
    selectedTeam,
    dateFrom,
    dateTo,
    setSearchQuery,
  ]);

  const renderSortIndicator = (field: keyof QualityEvent) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 text-slate-300 ml-1 inline" />;
    }
    return sortDirection === 'asc' ? (
      <ChevronUp className="w-3 h-3 text-qems-brand-dark ml-1 inline" />
    ) : (
      <ChevronDown className="w-3 h-3 text-qems-brand-dark ml-1 inline" />
    );
  };

  return (
    <div className="p-6 space-y-4 max-w-7xl mx-auto">
      {/* Table Header Controls */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-qems-text-primary tracking-tight flex items-center space-x-2">
              <span>Quality Events Registry</span>
              <span className="text-xs px-2 py-0.5 rounded bg-qems-bg-secondary text-qems-text-secondary font-mono font-medium border border-qems-border ">
                {sortedEvents.length} of {events.length} records
              </span>
            </h1>
            <p className="text-xs text-qems-text-muted mt-0.5">
              High-density auditable log of evaluated transactions and procedural deviations.
            </p>
          </div>

          {/* Action Tools */}
          <div className="flex items-center space-x-2 shrink-0">
            {selectedIds.length > 0 && (
              <div className="flex items-center space-x-2 bg-qems-brand-light px-2.5 py-1 rounded border border-qems-brand ">
                <span className="text-xs font-semibold text-indigo-900 font-mono">
                  {selectedIds.length} Selected
                </span>
                <button
                  onClick={() => setIsBulkAssignOpen(true)}
                  className="px-2 py-1 bg-qems-brand text-white rounded text-[11px] font-medium hover:bg-qems-brand-dark flex items-center space-x-1"
                >
                  <UserCheck className="w-3 h-3" />
                  <span>Assign</span>
                </button>
                <button
                  onClick={() => bulkUpdateStatus(selectedIds, 'Under Review')}
                  className="px-2 py-1 bg-qems-bg-white border border-indigo-300 text-qems-brand-dark rounded text-[11px] font-medium hover:bg-qems-brand-light :bg-slate-700"
                >
                  Move to Review
                </button>
              </div>
            )}

            {/* Column Visibility */}
            <div className="relative">
              <button
                onClick={() => setIsColMenuOpen(!isColMenuOpen)}
                className="px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-xs font-medium text-qems-text-secondary hover:bg-qems-bg-surface :bg-slate-700 flex items-center space-x-1"
                title="Toggle Columns"
              >
                <Columns3 className="w-3.5 h-3.5 text-qems-text-muted " />
                <span className="hidden sm:inline">Columns</span>
              </button>

              {isColMenuOpen && (
                <div className="absolute right-0 mt-2 w-48 bg-qems-bg-white border border-qems-border rounded-lg shadow-lg p-2 z-40 text-xs">
                  <div className="font-semibold text-qems-text-secondary pb-1 mb-1 border-b border-qems-border-light ">
                    Visible Columns
                  </div>
                  {Object.keys(visibleColumns).map((col) => (
                    <label
                      key={col}
                      className="flex items-center space-x-2 py-1 px-1 hover:bg-qems-bg-surface :bg-slate-800 rounded cursor-pointer capitalize text-qems-text-secondary "
                    >
                      <input
                        type="checkbox"
                        checked={visibleColumns[col]}
                        onChange={(e) =>
                          setVisibleColumns((prev) => ({
                            ...prev,
                            [col]: e.target.checked,
                          }))
                        }
                        className="rounded text-qems-brand-dark focus:ring-0"
                      />
                      <span>{col}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            {/* Export CSV */}
            <button
              onClick={handleExportCSV}
              className="px-2.5 py-1.5 bg-qems-bg-white border border-qems-border rounded text-xs font-medium text-qems-text-secondary hover:bg-qems-bg-surface :bg-slate-700 flex items-center space-x-1"
            >
              <Download className="w-3.5 h-3.5 text-qems-text-muted " />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Conversational Natural-Language Error Search */}
        <div className="pt-3 border-t border-qems-border-light space-y-2 text-xs">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleRunNlSearch();
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <div className="relative flex-1">
              <Sparkles className="w-3.5 h-3.5 text-qems-brand-dark absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={nlQuery}
                onChange={(e) => setNlQuery(e.target.value)}
                placeholder="Natural-language search: e.g. 'high severity payment verification errors from last 7 days pending rebuttal'..."
                className="w-full pl-8 pr-8 py-1.5 bg-qems-bg-surface border border-qems-border rounded-md text-xs text-qems-text-primary placeholder:text-qems-text-disabled focus:outline-none focus:bg-qems-bg-white focus:border-qems-brand"
              />
              {nlQuery && (
                <button
                  type="button"
                  onClick={handleClearNlSearch}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-qems-text-disabled hover:text-qems-text-primary"
                  aria-label="Clear natural-language query"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="submit"
              disabled={nlLoading}
              className="px-3 py-1.5 bg-qems-brand hover:bg-qems-brand-dark disabled:opacity-60 text-white rounded-md text-xs font-semibold flex items-center justify-center space-x-1.5 transition shrink-0"
            >
              {nlLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>{nlLoading ? 'Searching...' : 'Ask AI Search'}</span>
            </button>
          </form>

          {!nlResult ? (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-qems-text-muted">
              <span className="font-medium text-qems-text-disabled">Try:</span>
              {[
                'critical errors from last 7 days',
                'rebuttal pending payment verification',
                'breached SLA missing secondary auth',
              ].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => handleRunNlSearch(sample)}
                  className="px-2 py-0.5 rounded bg-qems-bg-surface hover:bg-qems-bg-secondary border border-qems-border-light text-[11px] text-qems-text-secondary transition"
                >
                  “{sample}”
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-md bg-qems-brand-light/40 border border-qems-brand/30">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="px-1.5 py-0.5 rounded bg-qems-brand text-white font-semibold text-[10px]">
                  {nlResult.usedAi ? 'AI Interpreted' : 'Smart Parser'}
                </span>
                <span className="font-medium text-qems-text-primary">
                  {nlResult.interpretationSummary}
                </span>
                <span className="text-qems-text-muted font-mono">
                  ({nlResult.totalMatches} match{nlResult.totalMatches === 1 ? '' : 'es'})
                </span>
              </div>
              <div className="flex items-center space-x-2 text-[11px]">
                <button
                  type="button"
                  onClick={handleApplyNlToDropdowns}
                  className="px-2 py-0.5 rounded border border-qems-brand/40 bg-qems-bg-white text-qems-brand-dark hover:bg-qems-brand-light font-medium transition"
                >
                  Sync to Filters
                </button>
                <button
                  type="button"
                  onClick={handleClearNlSearch}
                  className="text-qems-danger hover:underline font-medium"
                >
                  Clear AI Search
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Multi-Criteria Filter Panel */}
        <div className="pt-3 border-t border-qems-border-light space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center space-x-2">
              <button
                type="button"
                onClick={() => setShowAdvancedFilters((prev) => !prev)}
                className="px-2.5 py-1 bg-qems-bg-surface border border-qems-border rounded text-xs font-semibold text-qems-text-secondary hover:bg-qems-bg-secondary flex items-center space-x-1.5 transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-qems-brand-dark" />
                <span>Multi-Criteria Filters</span>
                {activeFilterCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] rounded-full bg-qems-brand text-white font-mono">
                    {activeFilterCount}
                  </span>
                )}
              </button>

              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-2 py-1 text-[11px] text-qems-danger hover:underline flex items-center space-x-1 font-medium"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Clear all ({activeFilterCount})</span>
                </button>
              )}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-qems-text-disabled absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Quick filter ID, title, SOP, user..."
                className="w-full pl-8 pr-7 py-1 bg-qems-bg-surface border border-qems-border rounded text-xs text-qems-text-primary placeholder:text-qems-text-disabled focus:outline-none focus:bg-qems-bg-white focus:border-qems-brand"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-qems-text-disabled hover:text-qems-text-primary"
                  aria-label="Clear search"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {showAdvancedFilters && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2.5 bg-qems-bg-surface/60 border border-qems-border-light rounded-lg p-3">
              {/* Lifecycle Stage */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Lifecycle Stage
                </label>
                <select
                  value={selectedStatus}
                  onChange={(e) => setSelectedStatus(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All Stages</option>
                  <option value="Draft">Draft</option>
                  <option value="Logged">Logged</option>
                  <option value="Under Review">Under Review</option>
                  <option value="Rebuttal Pending">Rebuttal Pending</option>
                  <option value="QA Review">QA Review</option>
                  <option value="Escalated">Escalated</option>
                  <option value="Overturned">Overturned</option>
                  <option value="Upheld">Upheld</option>
                  <option value="Corrective Action">Corrective Action</option>
                  <option value="Effectiveness Review">Effectiveness Review</option>
                  <option value="Closed">Closed</option>
                </select>
              </div>

              {/* Process Area */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Process Area
                </label>
                <select
                  value={selectedProcessArea}
                  onChange={(e) => setSelectedProcessArea(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All Processes</option>
                  {processAreaOptions.map((proc) => (
                    <option key={proc} value={proc}>
                      {proc}
                    </option>
                  ))}
                </select>
              </div>

              {/* SOP Standard */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  SOP Standard
                </label>
                <select
                  value={selectedSopId}
                  onChange={(e) => setSelectedSopId(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All SOPs</option>
                  {sopOptions.map((sop) => (
                    <option key={sop} value={sop}>
                      {sop}
                    </option>
                  ))}
                </select>
              </div>

              {/* Severity */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Severity
                </label>
                <select
                  value={selectedSeverity}
                  onChange={(e) => setSelectedSeverity(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All Severities</option>
                  <option value="CRITICAL">Critical</option>
                  <option value="HIGH">High</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="LOW">Low</option>
                </select>
              </div>

              {/* SLA Status */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  SLA Status
                </label>
                <select
                  value={selectedSLA}
                  onChange={(e) => setSelectedSLA(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All SLA States</option>
                  <option value="On Track">On Track</option>
                  <option value="Warning">Warning (&lt;20h)</option>
                  <option value="At Risk">At Risk (&lt;8h)</option>
                  <option value="Breached">Breached</option>
                  <option value="Escalated">Escalated</option>
                </select>
              </div>

              {/* Assigned Owner */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Assigned Owner
                </label>
                <select
                  value={selectedOwner}
                  onChange={(e) => setSelectedOwner(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All Owners</option>
                  {ownerOptions.map((ownerName) => (
                    <option key={ownerName} value={ownerName}>
                      {ownerName}
                    </option>
                  ))}
                </select>
              </div>

              {/* Employee Evaluated */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Employee Evaluated
                </label>
                <select
                  value={selectedEmployee}
                  onChange={(e) => setSelectedEmployee(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All Employees</option>
                  {employeeOptions.map((empName) => (
                    <option key={empName} value={empName}>
                      {empName}
                    </option>
                  ))}
                </select>
              </div>

              {/* Team */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1">
                  Team / Queue
                </label>
                <select
                  value={selectedTeam}
                  onChange={(e) => setSelectedTeam(e.target.value)}
                  className="w-full px-2 py-1.5 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                >
                  <option value="ALL">All Teams</option>
                  {teamOptions.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              {/* Date Range: From */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1 flex items-center space-x-1">
                  <Calendar className="w-3 h-3" />
                  <span>From Date</span>
                </label>
                <input
                  type="date"
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(e) => setDateFrom(e.target.value)}
                  className="w-full px-2 py-1 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                />
              </div>

              {/* Date Range: To */}
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-qems-text-muted mb-1 flex items-center space-x-1">
                  <Calendar className="w-3 h-3" />
                  <span>To Date</span>
                </label>
                <input
                  type="date"
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full px-2 py-1 bg-qems-bg-white border border-qems-border rounded text-qems-text-secondary focus:outline-none focus:border-qems-brand text-xs"
                />
              </div>
            </div>
          )}

          {/* Active Filter Pills */}
          {activeFilterPills.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-qems-text-disabled mr-1">
                Active:
              </span>
              {activeFilterPills.map((pill) => (
                <span
                  key={pill.key}
                  className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-qems-brand-light text-qems-brand-dark border border-qems-brand/40 text-[11px] font-medium"
                >
                  <span>{pill.label}</span>
                  <button
                    type="button"
                    onClick={pill.clear}
                    className="hover:text-qems-danger transition"
                    aria-label={`Remove ${pill.label}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Main High-Density Enterprise Table */}
      <div className="bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-qems-bg-surface text-qems-text-muted border-b border-qems-border font-bold text-[11px] uppercase tracking-wider select-none sticky top-0 z-10">
              <tr>
                <th className="py-2 px-3 w-8 text-center">
                  <button
                    onClick={toggleSelectAll}
                    className="text-qems-text-disabled hover:text-qems-text-muted :text-slate-200"
                  >
                    {selectedIds.length === paginatedEvents.length && paginatedEvents.length > 0 ? (
                      <CheckSquare className="w-4 h-4 text-qems-brand-dark " />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>

                {visibleColumns.id && (
                  <th
                    onClick={() => handleSort('eventNumber')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Error ID {renderSortIndicator('eventNumber')}
                  </th>
                )}

                {visibleColumns.date && (
                  <th
                    onClick={() => handleSort('date')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Date {renderSortIndicator('date')}
                  </th>
                )}

                {visibleColumns.employee && (
                  <th
                    onClick={() => handleSort('employee')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Employee {renderSortIndicator('employee')}
                  </th>
                )}

                {visibleColumns.team && (
                  <th
                    onClick={() => handleSort('team')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Team {renderSortIndicator('team')}
                  </th>
                )}

                {visibleColumns.process && (
                  <th
                    onClick={() => handleSort('processArea')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Process Area {renderSortIndicator('processArea')}
                  </th>
                )}

                {visibleColumns.category && (
                  <th
                    onClick={() => handleSort('errorType')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Error Type {renderSortIndicator('errorType')}
                  </th>
                )}

                {visibleColumns.severity && (
                  <th
                    onClick={() => handleSort('severity')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Severity {renderSortIndicator('severity')}
                  </th>
                )}

                {visibleColumns.status && (
                  <th
                    onClick={() => handleSort('status')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Status {renderSortIndicator('status')}
                  </th>
                )}

                {visibleColumns.sla && (
                  <th
                    onClick={() => handleSort('slaStatus')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    SLA Clock {renderSortIndicator('slaStatus')}
                  </th>
                )}

                {visibleColumns.owner && (
                  <th
                    onClick={() => handleSort('owner')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Owner {renderSortIndicator('owner')}
                  </th>
                )}

                {visibleColumns.rootCause && (
                  <th
                    onClick={() => handleSort('rootCause')}
                    className="py-2 px-3 cursor-pointer hover:bg-qems-bg-secondary :bg-slate-700/50 transition whitespace-nowrap"
                  >
                    Root Cause {renderSortIndicator('rootCause')}
                  </th>
                )}

                <th className="py-2 px-3 text-right">View</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-slate-100 font-sans">
              {paginatedEvents.length === 0 ? (
                <tr>
                  <td colSpan={13} className="py-12 text-center text-qems-text-disabled text-xs">
                    No quality records match current filter criteria.
                  </td>
                </tr>
              ) : (
                paginatedEvents.map((ev) => {
                  const isSelected = selectedIds.includes(ev.id);
                  const isHeroCase = ev.severity === 'CRITICAL' && ev.slaStatus === 'Breached';

                  return (
                    <tr
                      key={ev.id}
                      onClick={() => setSelectedEventId(ev.id)}
                      className={`hover:bg-qems-bg-surface :bg-slate-800/60 cursor-pointer transition select-none group ${
                        isSelected
                          ? 'bg-qems-brand-light/60 '
                          : isHeroCase
                          ? 'bg-qems-warning-bg/30 '
                          : ''
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="py-1.5 px-3 text-center" onClick={(e) => toggleSelectRow(ev.id, e)}>
                        {isSelected ? (
                          <CheckSquare className="w-4 h-4 text-qems-brand-dark inline" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-300 group-hover:text-qems-text-muted :text-qems-text-disabled inline" />
                        )}
                      </td>

                      {/* ID */}
                      {visibleColumns.id && (
                        <td className="py-1.5 px-3 font-mono font-bold text-qems-brand-dark whitespace-nowrap">
                          {formatEventId(ev)}
                          {isHeroCase && (
                            <span className="ml-1.5 px-1 py-0.2 bg-qems-brand text-white text-[9px] font-sans font-bold rounded">
                              HERO
                            </span>
                          )}
                          {nlResult && typeof (ev as NLSearchItem).relevanceScore === 'number' && (
                            <span className="ml-1.5 px-1.5 py-0.5 bg-emerald-100 text-emerald-800 text-[9px] font-sans font-semibold rounded">
                              {(ev as NLSearchItem).relevanceScore}% match
                            </span>
                          )}
                        </td>
                      )}

                      {/* Date */}
                      {visibleColumns.date && (
                        <td className="py-1.5 px-3 text-qems-text-muted font-mono text-[11px] whitespace-nowrap tabular-nums">
                          {ev.date}
                        </td>
                      )}

                      {/* Employee */}
                      {visibleColumns.employee && (
                        <td className="py-1.5 px-3 font-medium text-qems-text-primary whitespace-nowrap">
                          {ev.employee}
                        </td>
                      )}

                      {/* Team */}
                      {visibleColumns.team && (
                        <td className="py-1.5 px-3 text-qems-text-muted whitespace-nowrap">
                          {ev.team}
                        </td>
                      )}

                      {/* Process */}
                      {visibleColumns.process && (
                        <td className="py-1.5 px-3 font-medium text-qems-text-primary whitespace-nowrap">
                          {ev.processArea}
                        </td>
                      )}

                      {/* Error Type */}
                      {visibleColumns.category && (
                        <td className="py-1.5 px-3 text-qems-text-secondary whitespace-nowrap max-w-xs truncate" title={ev.title}>
                          {ev.errorType}
                        </td>
                      )}

                      {/* Severity */}
                      {visibleColumns.severity && (
                        <td className="py-1.5 px-3 whitespace-nowrap">
                          <SeverityBadge severity={ev.severity} />
                        </td>
                      )}

                      {/* Status */}
                      {visibleColumns.status && (
                        <td className="py-1.5 px-3 whitespace-nowrap">
                          <StatusBadge status={ev.status} />
                        </td>
                      )}

                      {/* SLA */}
                      {visibleColumns.sla && (
                        <td className="py-1.5 px-3 whitespace-nowrap">
                          <SLABadge status={ev.slaStatus} hoursRemaining={ev.slaHoursRemaining} />
                        </td>
                      )}

                      {/* Owner */}
                      {visibleColumns.owner && (
                        <td className="py-1.5 px-3 text-qems-text-muted whitespace-nowrap text-[11px]">
                          {ev.owner}
                        </td>
                      )}

                      {/* Root Cause */}
                      {visibleColumns.rootCause && (
                        <td className="py-1.5 px-3 text-qems-text-muted whitespace-nowrap text-[11px]">
                          {ev.rootCause || <span className="text-slate-300 italic">Pending RCA</span>}
                        </td>
                      )}

                      {/* Action */}
                      <td className="py-1.5 px-3 text-right whitespace-nowrap">
                        <span className="inline-flex items-center px-2 py-0.5 bg-qems-bg-white border border-qems-border rounded text-[11px] font-medium text-qems-text-secondary group-hover:border-indigo-400 group-hover:text-qems-brand-dark :text-indigo-400 transition">
                          <Eye className="w-3 h-3 mr-1" />
                          Open
                        </span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Table Footer & Pagination */}
        <div className="p-3 border-t border-qems-border bg-qems-bg-surface/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-qems-text-muted ">
          <div>
            Showing{' '}
            <strong className="text-qems-text-primary font-mono">
              {Math.min((currentPage - 1) * pageSize + 1, sortedEvents.length)}
            </strong>{' '}
            to{' '}
            <strong className="text-qems-text-primary font-mono">
              {Math.min(currentPage * pageSize, sortedEvents.length)}
            </strong>{' '}
            of <strong className="text-qems-text-primary font-mono">{sortedEvents.length}</strong> entries
          </div>

          <div className="flex items-center space-x-1.5">
            <button
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="px-2.5 py-1 bg-qems-bg-white border border-qems-border rounded text-xs text-qems-text-secondary disabled:opacity-40 hover:bg-qems-bg-surface :bg-slate-700"
            >
              Previous
            </button>
            <span className="px-2 font-mono text-xs text-qems-text-muted ">
              Page {currentPage} of {totalPages || 1}
            </span>
            <button
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage >= totalPages}
              className="px-2.5 py-1 bg-qems-bg-white border border-qems-border rounded text-xs text-qems-text-secondary disabled:opacity-40 hover:bg-qems-bg-surface :bg-slate-700"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Bulk Assignment Modal */}
      {isBulkAssignOpen && (
        <div className="fixed inset-0 bg-slate-900/60  flex items-center justify-center z-50 p-4">
          <div className="bg-qems-bg-white rounded-lg border border-qems-border shadow-xl max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-qems-border-light ">
              <h3 className="font-bold text-sm text-qems-text-primary ">Bulk Reassign Quality Events</h3>
              <button
                onClick={() => setIsBulkAssignOpen(false)}
                className="text-qems-text-disabled hover:text-qems-text-muted :text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-qems-text-muted ">
              Select an authorized QA Auditor to reassign <strong>{selectedIds.length}</strong> selected
              quality events.
            </p>
            <div>
              <label className="block text-xs font-semibold text-qems-text-secondary mb-1">
                Assignee
              </label>
              <select
                value={bulkOwner}
                onChange={(e) => setBulkOwner(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-qems-bg-surface border border-qems-border rounded text-xs text-qems-text-primary focus:outline-none"
              >
                {auditorsList.map((auditor) => (
                  <option key={auditor.id} value={auditor.id}>
                    {auditor.name} ({auditor.project_role})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex justify-end space-x-2 pt-2 border-t border-qems-border-light ">
              <button
                onClick={() => setIsBulkAssignOpen(false)}
                className="px-3 py-1.5 border border-qems-border rounded text-xs font-medium text-qems-text-muted hover:bg-qems-bg-surface :bg-slate-800"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkAssignConfirm}
                className="px-3 py-1.5 bg-qems-brand text-white rounded text-xs font-medium hover:bg-qems-brand-dark"
              >
                Confirm Reassignment
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
