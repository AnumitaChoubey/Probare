import React, { useState, useEffect } from 'react';
import {
  Search,
  FileSpreadsheet,
  PlusCircle,
  Sparkles,
  LayoutDashboard,
  MessageSquareWarning,
  Scale,
  GitFork,
  CheckCircle2,
  LineChart,
  User,
  ArrowRight,
  X,
  Moon,
  Sun,
} from 'lucide-react';
import { useQEMS, NavSection } from '../../context/QEMSContext';
import { UserRole, ALLOWED_USER_ROLES } from '../../types';
import { formatEventId } from '../../services/api/events';
import { useRoleNavigation } from '../../hooks/useRoleNavigation';

export const CommandPalette: React.FC = () => {
  const {
    isCommandPaletteOpen,
    setIsCommandPaletteOpen,
    events,
    setSelectedEventId,
    setActiveSection,
    setIsNewErrorModalOpen,
    setIsAiDrawerOpen,
    currentRole,
    setCurrentRole,
    sessionData,
    hasPermission,
    addToast,
    theme,
    toggleTheme,
  } = useQEMS();

  const roleNavItems = useRoleNavigation(currentRole);
  const allowedSectionIds = new Set(roleNavItems.map((item) => item.id));

  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (isCommandPaletteOpen) {
      setQuery('');
      setSelectedIndex(0);
    }
  }, [isCommandPaletteOpen]);

  if (!isCommandPaletteOpen) return null;

  // Filter events and navigation options
  const matchedEvents = events
    .filter(
      (e) =>
        e.id.toLowerCase().includes(query.toLowerCase()) ||
        formatEventId(e).toLowerCase().includes(query.toLowerCase()) ||
        e.title.toLowerCase().includes(query.toLowerCase()) ||
        e.employee.toLowerCase().includes(query.toLowerCase()) ||
        e.sopId.toLowerCase().includes(query.toLowerCase())
    )
    .slice(0, 5);

  const quickNav = [
    { label: 'Command Center (Action Hub)', section: 'COMMAND CENTER' as NavSection, icon: LayoutDashboard },
    { label: 'Quality Events (Enterprise Table)', section: 'QUALITY EVENTS' as NavSection, icon: FileSpreadsheet },
    { label: 'Dispute Center (Rebuttals Queue)', section: 'DISPUTE CENTER' as NavSection, icon: MessageSquareWarning },
    { label: 'Root Cause Analysis (5 Whys / Fishbone)', section: 'ROOT CAUSE' as NavSection, icon: GitFork },
    { label: 'Corrective Actions (CAPA Tracker)', section: 'CORRECTIVE ACTIONS' as NavSection, icon: CheckCircle2 },
    { label: 'Calibration Center (Auditor Alignment)', section: 'CALIBRATION' as NavSection, icon: Scale },
    { label: 'Quality Intelligence (Executive Analytics)', section: 'QUALITY INTELLIGENCE' as NavSection, icon: LineChart },
  ]
    .filter((item) => allowedSectionIds.has(item.section))
    .filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));

  const assignedRoles: UserRole[] = Array.from(
    new Set(
      (sessionData?.roles || []).filter((r): r is UserRole =>
        (ALLOWED_USER_ROLES as readonly string[]).includes(r)
      )
    )
  );
  const quickRoles = assignedRoles
    .filter((role) => role !== currentRole)
    .map((role) => ({
      role,
      label: `Switch to ${role}`,
    }))
    .filter((item) => item.label.toLowerCase().includes(query.toLowerCase()));

  const quickThemes = [
    {
      id: 'theme-toggle',
      label: `Toggle Theme (Currently ${theme === 'dark' ? 'Dark' : 'Light'})`,
      icon: theme === 'dark' ? Sun : Moon,
      action: () => toggleTheme(),
    },
    {
      id: 'theme-dark',
      label: 'Switch to Dark Mode (Black & White palette)',
      icon: Moon,
      action: () => {
        if (theme !== 'dark') toggleTheme();
      },
    },
    {
      id: 'theme-light',
      label: 'Switch to Light Mode (White & Black palette)',
      icon: Sun,
      action: () => {
        if (theme !== 'light') toggleTheme();
      },
    },
  ].filter(
    (item) =>
      item.label.toLowerCase().includes(query.toLowerCase()) ||
      'theme'.includes(query.toLowerCase()) ||
      'dark'.includes(query.toLowerCase()) ||
      'light'.includes(query.toLowerCase())
  );

  const handleSelectEvent = (id: string) => {
    setSelectedEventId(id);
    setActiveSection('QUALITY EVENTS');
    setIsCommandPaletteOpen(false);
  };

  const handleSelectNav = (sec: NavSection) => {
    setActiveSection(sec);
    setIsCommandPaletteOpen(false);
  };

  const handleSelectRole = (r: UserRole) => {
    setCurrentRole(r);
    setIsCommandPaletteOpen(false);
    addToast({
      type: 'info',
      title: `Switched Persona to ${r}`,
    });
  };

  return (
    <div className="fixed inset-0 bg-slate-900/60  flex items-start justify-center pt-20 z-50 p-4">
      <div className="bg-qems-bg-white rounded-lg border border-qems-border shadow-xl max-w-2xl w-full overflow-hidden">
        {/* Search header */}
        <div className="p-3 border-b border-qems-border flex items-center space-x-3 bg-qems-bg-surface/70 ">
          <Search className="w-4 h-4 text-qems-text-disabled shrink-0" />
          <input
            autoFocus
            type="text"
            placeholder="Type a command or search records (e.g. QEMS-2026, employee name, SOP, RCA)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="flex-1 bg-transparent text-xs text-qems-text-primary placeholder-slate-400 focus:outline-none"
          />
          <button
            onClick={() => setIsCommandPaletteOpen(false)}
            className="text-qems-text-disabled hover:text-qems-text-muted :text-slate-200 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick action buttons row */}
        <div className="px-3 py-2 border-b border-qems-border bg-qems-bg-white flex items-center space-x-2 overflow-x-auto text-[11px]">
          {hasPermission('CREATE_QUALITY_EVENT') && (
            <button
              onClick={() => {
                setIsCommandPaletteOpen(false);
                setIsNewErrorModalOpen(true);
              }}
              className="px-2 py-1 bg-qems-brand-light text-qems-brand-dark font-medium rounded hover:bg-qems-brand-light :bg-indigo-900/60 flex items-center space-x-1 shrink-0 border border-qems-brand "
            >
              <PlusCircle className="w-3 h-3" />
              <span>New Error (Ctrl+N)</span>
            </button>
          )}
          <button
            onClick={() => {
              setIsCommandPaletteOpen(false);
              setIsAiDrawerOpen(true);
            }}
            className="px-2 py-1 bg-qems-brand-light text-qems-brand-dark font-medium rounded hover:bg-qems-brand-light :bg-indigo-900/60 flex items-center space-x-1 shrink-0 border border-qems-brand "
          >
            <Sparkles className="w-3 h-3" />
            <span>AI Quality Assistant</span>
          </button>
          <button
            onClick={() => {
              toggleTheme();
              setIsCommandPaletteOpen(false);
            }}
            className="px-2 py-1 bg-qems-bg-secondary text-qems-text-secondary font-medium rounded hover:bg-slate-200 :bg-slate-700 flex items-center space-x-1 shrink-0 border border-qems-border "
          >
            {theme === 'dark' ? <Sun className="w-3 h-3 text-amber-400" /> : <Moon className="w-3 h-3 text-qems-text-secondary" />}
            <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'} (D)</span>
          </button>
          {events.length > 0 && (
            <button
              onClick={() => handleSelectEvent(events[0].id)}
              className="px-2 py-1 bg-qems-bg-secondary text-qems-text-secondary font-medium rounded hover:bg-slate-200 :bg-slate-700 flex items-center space-x-1 shrink-0 font-mono border border-qems-border "
            >
              <span>Latest Case: {formatEventId(events[0])}</span>
            </button>
          )}
        </div>

        {/* Results List */}
        <div className="max-h-96 overflow-y-auto p-2 divide-y divide-slate-100 ">
          {/* Quality Events Match */}
          {matchedEvents.length > 0 && (
            <div className="py-2">
              <div className="px-2 pb-1 text-[10px] font-bold text-qems-text-disabled uppercase tracking-wider">
                Quality Events ({matchedEvents.length})
              </div>
              {matchedEvents.map((ev) => (
                <div
                  key={ev.id}
                  onClick={() => handleSelectEvent(ev.id)}
                  className="px-2.5 py-1.5 rounded hover:bg-qems-bg-secondary :bg-slate-800 cursor-pointer flex items-center justify-between transition group"
                >
                  <div className="flex items-center space-x-2.5">
                    <FileSpreadsheet className="w-4 h-4 text-qems-brand-dark shrink-0" />
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="font-mono text-xs font-bold text-qems-text-primary group-hover:text-qems-brand-dark :text-indigo-400">
                          {formatEventId(ev)}
                        </span>
                        <span className="text-[11px] font-medium text-qems-text-secondary ">
                          {ev.title}
                        </span>
                      </div>
                      <div className="text-[10px] text-qems-text-disabled ">
                        {ev.employee} • {ev.team} • {ev.sopId}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center space-x-2 text-xs">
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-qems-bg-secondary text-qems-text-muted border border-qems-border ">
                      {ev.status}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-qems-text-disabled group-hover:text-qems-text-secondary :text-slate-200" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Navigation Quick Links */}
          {quickNav.length > 0 && (
            <div className="py-2">
              <div className="px-2 pb-1 text-[10px] font-bold text-qems-text-disabled uppercase tracking-wider">
                Navigation Modules
              </div>
              {quickNav.map((nav) => {
                const Icon = nav.icon;
                return (
                  <div
                    key={nav.section}
                    onClick={() => handleSelectNav(nav.section)}
                    className="px-2.5 py-1.5 rounded hover:bg-qems-bg-secondary :bg-slate-800 cursor-pointer flex items-center justify-between transition group"
                  >
                    <div className="flex items-center space-x-2.5 text-xs font-medium text-qems-text-primary ">
                      <Icon className="w-4 h-4 text-qems-text-disabled group-hover:text-qems-brand-dark :text-indigo-400 shrink-0" />
                      <span>{nav.label}</span>
                    </div>
                    <ArrowRight className="w-3 h-3 text-qems-text-disabled" />
                  </div>
                );
              })}
            </div>
          )}

          {/* Persona Switchers */}
          {quickRoles.length > 0 && (
            <div className="py-2">
              <div className="px-2 pb-1 text-[10px] font-bold text-qems-text-disabled uppercase tracking-wider">
                Switch Persona
              </div>
              {quickRoles.map((r) => (
                <div
                  key={r.role}
                  onClick={() => handleSelectRole(r.role)}
                  className="px-2.5 py-1.5 rounded hover:bg-qems-bg-secondary :bg-slate-800 cursor-pointer flex items-center justify-between transition"
                >
                  <div className="flex items-center space-x-2.5 text-xs text-qems-text-secondary ">
                    <User className="w-3.5 h-3.5 text-indigo-500" />
                    <span>{r.label}</span>
                  </div>
                  <span className="text-[10px] text-qems-text-disabled uppercase font-mono">Role</span>
                </div>
              ))}
            </div>
          )}

          {/* Theme & Display Options */}
          {quickThemes.length > 0 && (
            <div className="py-2">
              <div className="px-2 pb-1 text-[10px] font-bold text-qems-text-disabled uppercase tracking-wider">
                Theme & Appearance
              </div>
              {quickThemes.map((th) => {
                const Icon = th.icon;
                return (
                  <div
                    key={th.id}
                    onClick={() => {
                      th.action();
                      setIsCommandPaletteOpen(false);
                      addToast({
                        type: 'info',
                        title: 'Appearance Updated',
                        message: th.label,
                      });
                    }}
                    className="px-2.5 py-1.5 rounded hover:bg-qems-bg-secondary :bg-slate-800 cursor-pointer flex items-center justify-between transition group"
                  >
                    <div className="flex items-center space-x-2.5 text-xs text-qems-text-secondary ">
                      <Icon className="w-3.5 h-3.5 text-amber-500 " />
                      <span className="group-hover:text-qems-text-primary :text-white font-medium">
                        {th.label}
                      </span>
                    </div>
                    <span className="text-[10px] text-qems-text-disabled font-mono">Theme</span>
                  </div>
                );
              })}
            </div>
          )}

          {matchedEvents.length === 0 && quickNav.length === 0 && quickRoles.length === 0 && quickThemes.length === 0 && (
            <div className="p-8 text-center text-xs text-qems-text-disabled ">
              No matching records or commands found for "{query}".
            </div>
          )}
        </div>

        {/* Footer shortcuts */}
        <div className="px-3 py-2 bg-qems-bg-surface border-t border-qems-border flex items-center justify-between text-[11px] text-qems-text-disabled font-mono">
          <span>Navigate with ↑ ↓ and Enter</span>
          <span>ESC to close</span>
        </div>
      </div>
    </div>
  );
};
