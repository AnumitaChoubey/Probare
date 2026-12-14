import React, { useState, useRef, useEffect } from 'react';
import {
  ShieldAlert,
  Search,
  Command,
  Bell,
  Sparkles,
  Plus,
  RotateCcw,
  CheckCircle,
  AlertTriangle,
  ChevronDown,
  User,
  ExternalLink,
  LifeBuoy,
  X,
  Sun,
  Moon,
  Rows3,
  Rows4,
  Sliders,
} from 'lucide-react';
import { useQEMS } from '../../context/QEMSContext';
import { UserRole, ALLOWED_USER_ROLES } from '../../types';
import { UserButton } from '@clerk/clerk-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { projectsApi } from '../../services/api/projects';
import { setActiveProjectId } from '../../services/api/client';

const formatNotificationTime = (raw: string): string => {
  if (!raw) return 'Just now';
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const diffSec = Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return parsed.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export const Header: React.FC = () => {
  const {
    currentRole,
    setCurrentRole,
    currentUser,
    notifications,
    markNotificationRead,
    markAllNotificationsRead,
    searchQuery,
    setSearchQuery,
    setIsCommandPaletteOpen,
    setIsAiDrawerOpen,
    setIsNewErrorModalOpen,
    setSelectedEventId,
    setActiveSection,
    activeProjectId,
    setSelectedProjectId,
    resetDemoData,
    addToast,
    theme,
    toggleTheme,
    sessionData,
  } = useQEMS();

  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isRoleMenuOpen, setIsRoleMenuOpen] = useState(false);
  const [isHelpOpen, setIsHelpOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const roleRef = useRef<HTMLDivElement>(null);

  const unreadCount = (notifications || []).filter((n) => !n.read).length;

  // Close menus on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setIsNotifOpen(false);
      }
      if (roleRef.current && !roleRef.current.contains(e.target as Node)) {
        setIsRoleMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const backendRoles: UserRole[] = Array.from(
    new Set(
      (sessionData?.roles || ['Frontline Employee']).filter((r): r is UserRole =>
        (ALLOWED_USER_ROLES as readonly string[]).includes(r)
      )
    )
  );
  const roles: UserRole[] = backendRoles.length > 0 ? backendRoles : ['Frontline Employee'];
  
  const queryClient = useQueryClient();
  const { data: projects = [] } = useQuery({
    queryKey: ['myProjects'],
    queryFn: projectsApi.list
  });

  return (
    <header className="h-14 bg-qems-bg-white border-b border-qems-border px-4 flex items-center justify-between sticky top-0 z-30 select-none">
      {/* Left: Brand Identity */}
      <div className="flex items-center space-x-3">
        <div
          onClick={() => setActiveSection('COMMAND CENTER')}
          className="flex items-center space-x-2.5 cursor-pointer group"
          title="Probare Command Center"
        >
          <div className="w-9 h-9 flex items-center justify-center transition drop-shadow-sm group-hover:scale-105">
            <svg width="100%" height="100%" viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <linearGradient id="tealGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#14b8a6" />
                  <stop offset="100%" stopColor="#0f766e" />
                </linearGradient>
                <linearGradient id="navyGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#0f172a" />
                  <stop offset="100%" stopColor="#020617" />
                </linearGradient>
              </defs>
              <path d="M25 45 C25 10 45 5 70 5 C95 5 95 30 95 45 C95 70 80 85 60 85 C40 85 30 75 25 65 Z" fill="url(#tealGrad)" />
              <path d="M25 95 V 20 C25 15 35 15 45 25 V 80 C45 95 35 100 25 95 Z" fill="url(#navyGrad)" />
              <path d="M45 80 C60 80 80 75 80 50 C80 30 65 25 45 25 C30 25 25 35 25 45 C25 60 30 80 45 80 Z" fill="url(#navyGrad)" />
              <path d="M42 45 L 50 53 L 68 32 L 75 38 L 50 65 L 35 50 Z" fill="#ffffff" />
            </svg>
          </div>
          <div className="flex flex-col">
            <div className="flex items-center space-x-2">
              <span className="font-bold text-xl tracking-tight text-qems-text-primary leading-none group-hover:text-qems-brand-dark transition-colors lowercase" style={{ fontFamily: 'sans-serif' }}>
                probare
              </span>
              <span className="text-[10px] px-1.5 py-0.2 bg-qems-bg-secondary text-qems-text-secondary font-bold rounded border border-qems-border uppercase">
                ENTERPRISE
              </span>
            </div>
            <span className="text-[9px] font-bold tracking-[0.1em] mt-0.5">
              <span className="text-[#14b8a6]">PROACTIVE. PRECISE. </span>
              <span className="text-qems-text-primary">QUALITY.</span>
            </span>
          </div>
        </div>

        {/* Project Selector */}
        {projects.length > 0 && (
          <div className="hidden md:flex items-center ml-4 pl-4 border-l border-qems-border">
            <span className="text-[10px] font-bold text-qems-text-disabled uppercase mr-2 tracking-wider">Project</span>
            <select
              className="text-xs py-1 px-2 bg-qems-bg-surface border border-qems-border rounded focus:outline-none focus:border-qems-brand text-qems-text-primary font-mono"
              value={activeProjectId}
              onChange={(e) => {
                const newProjectId = e.target.value;
                if (newProjectId) {
                  setSelectedProjectId(newProjectId);
                  setActiveProjectId(newProjectId);
                  setSelectedEventId(null);
                  queryClient.invalidateQueries();
                  addToast({ type: 'success', title: 'Project Switched', description: `Now viewing project: ${e.target.options[e.target.selectedIndex].text}` });
                }
              }}
            >
              {projects.map((p: any) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Center: Global Search & Shortcuts */}
      <div className="flex-1 max-w-xl mx-6">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 absolute left-3 text-qems-text-disabled pointer-events-none" />
          <input
            type="text"
            placeholder="Search errors, employees, SOPs, root causes, evidence... (Ctrl + K)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-20 py-1.5 bg-qems-bg-white border border-qems-border rounded-md text-xs text-qems-text-primary placeholder-qems-text-disabled focus:outline-none focus:bg-white focus:border-qems-brand focus:ring-1 focus:ring-qems-brand transition"
          />
          <button
            onClick={() => setIsCommandPaletteOpen(true)}
            className="absolute right-2 px-1.5 py-0.5 bg-qems-bg-surface border border-qems-border rounded text-[10px] font-mono text-qems-text-muted hover:text-qems-text-primary flex items-center space-x-1"
            title="Open Command Palette"
          >
            <Command className="w-2.5 h-2.5" />
            <span>K</span>
          </button>
        </div>
      </div>

      {/* Right Controls: Actions, AI, Notifs, Persona Switcher */}
      <div className="flex items-center space-x-2.5">
        {/* Quick New Error button */}
        <button
          onClick={() => setIsNewErrorModalOpen(true)}
          className="h-8 px-2.5 bg-qems-brand hover:bg-qems-brand-dark text-qems-bg-white rounded-md text-xs font-semibold flex items-center space-x-1.5 transition"
          title="Create Quality Defect Record (Ctrl + N)"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">New Error</span>
          <span className="text-[10px] opacity-70 font-mono hidden md:inline">⌘N</span>
        </button>

        {/* Notification Center */}
        <div className="relative" ref={notifRef}>
          <button
            onClick={() => {
              const nextOpen = !isNotifOpen;
              setIsNotifOpen(nextOpen);
              if (nextOpen) {
                queryClient.invalidateQueries({ queryKey: ['notifications'] });
              }
            }}
            className="h-8 w-8 relative flex items-center justify-center rounded-md border border-qems-border text-qems-text-muted hover:text-qems-text-primary :text-white hover:bg-qems-bg-surface :bg-slate-800 transition"
            title="Notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 bg-qems-danger text-white text-[9px] font-bold rounded-full flex items-center justify-center border-2 border-white ">
                {unreadCount}
              </span>
            )}
          </button>

          {isNotifOpen && (
            <div className="absolute right-0 mt-2 w-80 bg-qems-bg-white border border-qems-border rounded-lg shadow-lg py-2 z-50 animate-in fade-in duration-100">
              <div className="px-3 pb-2 border-b border-qems-border-light flex items-center justify-between">
                <div className="flex items-center space-x-1.5">
                  <span className="font-semibold text-xs text-qems-text-primary ">Notifications</span>
                  {unreadCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-qems-danger-bg text-qems-danger-dark text-[10px] font-bold rounded">
                      {unreadCount} unread
                    </span>
                  )}
                </div>
                {unreadCount > 0 && (
                  <button
                    onClick={markAllNotificationsRead}
                    className="text-[11px] text-qems-brand-dark hover:underline font-medium"
                  >
                    Mark all read
                  </button>
                )}
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 ">
                {(!notifications || notifications.length === 0) ? (
                  <div className="p-4 text-center text-xs text-qems-text-disabled ">
                    No active notifications
                  </div>
                ) : (
                  (notifications || []).map((notif) => (
                    <div
                      key={notif.id}
                      onClick={() => {
                        if (!notif.read) {
                          markNotificationRead(notif.id);
                        }
                        if (notif.linkId && /^[A-Z0-9\-_]{6,60}$/i.test(notif.linkId)) {
                          queryClient.invalidateQueries({ queryKey: ['events'] });
                          setSelectedEventId(notif.linkId);
                          setActiveSection('QUALITY EVENTS');
                        }
                        setIsNotifOpen(false);
                      }}
                      className={`p-3 cursor-pointer hover:bg-qems-bg-surface :bg-slate-800 transition ${
                        !notif.read ? 'bg-qems-brand-light/40 ' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center space-x-1.5 min-w-0">
                          {!notif.read && (
                            <span className="w-1.5 h-1.5 rounded-full bg-qems-brand shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-qems-text-primary leading-snug">
                            {notif.title}
                          </span>
                        </div>
                        <span className="text-[10px] text-qems-text-disabled font-mono shrink-0">
                          {formatNotificationTime(notif.timestamp)}
                        </span>
                      </div>
                      <p className="text-[11px] text-qems-text-muted mt-1 leading-relaxed whitespace-pre-line">
                        {notif.message}
                      </p>
                      {notif.linkId && /^[A-Z0-9\-_]{6,60}$/i.test(notif.linkId) && (
                        <div className="mt-1.5 flex items-center text-[10px] text-qems-brand-dark font-medium">
                          <span>Open Quality Event</span>
                          <ExternalLink className="w-2.5 h-2.5 ml-1" />
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>



        {/* Help & Shortcuts Guide */}
        <button
          onClick={() => setIsHelpOpen(true)}
          className="h-8 w-8 flex items-center justify-center rounded-md border border-qems-border text-qems-text-muted hover:text-qems-text-primary :text-white hover:bg-qems-bg-surface :bg-slate-800 transition"
          title="Workflow & Keyboard Guide"
        >
          <LifeBuoy className="w-4 h-4" />
        </button>

        <div className="h-4 w-px bg-slate-200 mx-1" />

        {/* User Account & Logout (Clerk) */}
        <div className="flex items-center justify-center h-8 w-8">
          <UserButton afterSignOutUrl="/" />
        </div>

        {/* Role Indicator / Switcher (strictly limited to caller's assigned roles) */}
        <div className="relative" ref={roleRef}>
          <button
            type="button"
            onClick={() => {
              if (roles.length > 1) setIsRoleMenuOpen(!isRoleMenuOpen);
            }}
            className={`flex items-center space-x-2 px-2.5 py-1 bg-qems-bg-surface border border-qems-border rounded-md text-xs font-medium text-qems-text-primary transition ${
              roles.length > 1 ? 'hover:border-qems-brand cursor-pointer' : 'cursor-default'
            }`}
            title={roles.length > 1 ? 'Switch between your assigned roles' : `Assigned role: ${currentRole}`}
          >
            <div className="text-left hidden lg:block">
              <div className="text-[11px] font-semibold text-qems-text-primary leading-tight">
                {currentUser.name}
              </div>
              <div className="text-[9px] text-qems-brand-dark font-bold uppercase tracking-wider flex items-center space-x-1">
                <span>{currentRole}</span>
                {roles.length > 1 && <ChevronDown className="w-3 h-3" />}
              </div>
            </div>
            <div className="lg:hidden">
              <User className="w-4 h-4" />
            </div>
          </button>

          {isRoleMenuOpen && roles.length > 1 && (
            <div className="absolute right-0 mt-2 w-48 bg-qems-bg-white border border-qems-border rounded-md shadow-lg py-1 z-50">
              <div className="px-3 py-1.5 border-b border-qems-border-light bg-qems-bg-surface/50">
                <span className="text-[10px] font-bold text-qems-text-disabled uppercase">Active Role</span>
              </div>
              {roles.map((r) => (
                <button
                  key={r}
                  onClick={() => {
                    setCurrentRole(r);
                    setIsRoleMenuOpen(false);
                  }}
                  className={`w-full text-left px-3 py-2 text-xs hover:bg-qems-bg-surface transition flex items-center justify-between ${
                    currentRole === r ? 'text-qems-brand-dark font-bold bg-qems-brand-light/20' : 'text-qems-text-primary'
                  }`}
                >
                  <span>{r}</span>
                  {currentRole === r && <CheckCircle className="w-3 h-3 text-qems-brand-dark" />}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Help Modal */}
      {isHelpOpen && (
        <div className="fixed inset-0 bg-slate-900/40  flex items-center justify-center z-50 p-4">
          <div className="bg-qems-bg-white rounded-lg border border-qems-border shadow-xl max-w-md w-full p-5">
            <div className="flex items-center justify-between pb-3 border-b border-qems-border-light ">
              <div className="flex items-center space-x-2">
                <LifeBuoy className="w-5 h-5 text-qems-brand-dark" />
                <h3 className="font-bold text-sm text-qems-text-primary ">Probare Operating Framework</h3>
              </div>
              <button
                onClick={() => setIsHelpOpen(false)}
                className="text-qems-text-disabled hover:text-qems-text-secondary :text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="py-3 text-xs text-qems-text-muted space-y-2.5 leading-relaxed">
              <p>
                <strong>Continuous Quality Improvement:</strong> Every quality error follows a
                traceable 8-stage lifecycle from detection through root cause analysis (5 Whys /
                Fishbone) to corrective action and 30-day effectiveness verification.
              </p>
              <div className="bg-qems-bg-surface p-3 rounded-md border border-qems-border space-y-1 font-mono text-[11px]">
                <div className="flex justify-between">
                  <span className="text-qems-text-muted ">Ctrl + K</span>
                  <span className="text-qems-text-primary font-semibold">Global Command Palette</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-qems-text-muted ">Ctrl + N</span>
                  <span className="text-qems-text-primary font-semibold">Fast Error Entry (60s)</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-qems-text-muted ">Active Navigation</span>
                  <span className="text-qems-brand-dark font-semibold">Role-Scoped Workflows</span>
                </div>
              </div>
              <p className="text-[11px] text-qems-text-muted ">
                Use the Role Switcher in the top-right to test Frontline Employee rebuttals,
                QA Auditor arbitrations, QA Manager reviews, and Quality Governance audits.
              </p>
            </div>
            <div className="pt-3 border-t border-qems-border-light flex justify-end">
              <button
                onClick={() => setIsHelpOpen(false)}
                className="px-3 py-1.5 bg-slate-900 text-white rounded text-xs font-medium hover:bg-slate-800 :bg-slate-200"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </header>
  );
};
