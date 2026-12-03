import React, { useState } from "react";
import {
  AlertTriangle,
  AlertCircle,
  Clock,
  CheckCircle2,
  TrendingDown,
  TrendingUp,
  ArrowRight,
  Filter,
  ShieldCheck,
  Zap,
  Users,
  Eye,
  FileCheck2,
  ShieldAlert,
  SlidersHorizontal,
  Activity,
  Award,
  Layers,
  Sparkles,
} from "lucide-react";
import { useQEMS } from "../../context/QEMSContext";
import { StatusBadge, SeverityBadge, SLABadge } from "../common/StatusBadge";
import { QualityEvent } from "../../types";
import { formatEventId } from "../../services/api/events";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
type ActionCategory =
  | "ALL"
  | "REBUTTALS"
  | "REVIEWS"
  | "SLA_RISKS"
  | "ESCALATIONS"
  | "CAPAS_DUE"
  | "APPROVALS"
  | "EFFECTIVENESS";

export const CommandCenter: React.FC = () => {
  const {
    events,
    currentRole,
    currentUser,
    setSelectedEventId,
    setActiveSection,
    setParetoDrillDownCategory,
  } = useQEMS();

  const [activeActionFilter, setActiveActionFilter] =
    useState<ActionCategory>("ALL");
  const [trendMetric, setTrendMetric] = useState<
    "volume" | "critical" | "rebuttals"
  >("volume");

  // Compute realistic KPIs for QUALITY HEALTH
  const totalEvents = events.length;
  const openEvents = events.filter((e) => e.status !== "Closed").length;
  const criticalErrors = events.filter((e) => e.severity === "CRITICAL").length;
  const openRebuttals = events.filter(
    (e) =>
      e.status === "Rebuttal Pending" ||
      (e.rebuttal && e.rebuttal.status === "Pending QA"),
  ).length;
  const closedEvents = events.filter((e) => e.status === "Closed");
  const slaCompliance =
    closedEvents.length > 0
      ? (
          (closedEvents.filter((e) => e.slaStatus !== "Breached").length /
            closedEvents.length) *
          100
        ).toFixed(1)
      : 100.0;

  const ftr =
    closedEvents.length > 0
      ? (
          (closedEvents.filter((e) => e.rebuttal == null).length /
            closedEvents.length) *
          100
        ).toFixed(1)
      : 100.0;

  const avgResolutionHours = React.useMemo(() => {
    const resolvedEvents = closedEvents.filter((e) => e.slaDueDate && e.date);
    if (resolvedEvents.length === 0) return null;
    const totalHours = resolvedEvents.reduce((sum, e) => {
      const created = new Date(e.date).getTime();
      const due = new Date(e.slaDueDate).getTime();
      return sum + Math.max(0, (due - created) / 3600000);
    }, 0);
    return Math.round((totalHours / resolvedEvents.length) * 10) / 10;
  }, [closedEvents]);

  const capaEffectiveness = React.useMemo(() => {
    const allCapas = events.flatMap((e) => e.correctiveActions || []);
    const completedCapas = allCapas.filter((c) => c.status === "Completed");
    const verifiedReviews = events
      .map((e) => ({ event: e, review: e.effectiveness }))
      .filter(
        (
          item,
        ): item is {
          event: QualityEvent;
          review: NonNullable<QualityEvent["effectiveness"]>;
        } => Boolean(item.review),
      );

    const remediationPct =
      allCapas.length > 0
        ? `${((completedCapas.length / allCapas.length) * 100).toFixed(1)}%`
        : "—";

    const effectiveCount = verifiedReviews.filter(
      (r) => r.review.decision === "Effective",
    ).length;
    const avgRecurrence =
      verifiedReviews.length > 0
        ? verifiedReviews.reduce(
            (sum, r) => sum + Number(r.review.recurrenceRate || 0),
            0,
          ) / verifiedReviews.length
        : null;

    const avgVerificationDays =
      verifiedReviews.length > 0
        ? verifiedReviews.reduce((sum, r) => {
            const start = new Date(r.event.date).getTime();
            const end = new Date(
              r.review.reviewedAt || r.review.completedDate || r.event.date,
            ).getTime();
            if (Number.isNaN(start) || Number.isNaN(end) || end < start)
              return sum;
            return sum + (end - start) / 86400000;
          }, 0) / verifiedReviews.length
        : null;

    return {
      totalCapas: allCapas.length,
      completedCapas: completedCapas.length,
      remediationPct,
      verifiedCount: verifiedReviews.length,
      effectiveCount,
      recurrencePct:
        avgRecurrence !== null ? `${avgRecurrence.toFixed(1)}%` : "—",
      avgVerificationLabel:
        avgVerificationDays !== null
          ? `${avgVerificationDays.toFixed(1)}d`
          : "—",
    };
  }, [events]);

  // "MY ACTIONS" category calculations
  const rebuttalsWaiting = events.filter(
    (e) =>
      e.status === "Rebuttal Pending" ||
      (e.rebuttal && e.rebuttal.status === "Pending QA"),
  );
  const reviewsWaiting = events.filter(
    (e) =>
      e.status === "Under Review" ||
      e.status === "QA Review" ||
      e.status === "Manager Review",
  );
  const slaRisks = events.filter(
    (e) => e.slaStatus === "At Risk" || e.slaStatus === "Breached",
  );
  const escalations = events.filter((e) => e.status === "Escalated");
  const correctiveActionsDue = events.filter(
    (e) =>
      e.status === "Corrective Action" ||
      e.correctiveActions.some(
        (c) => c.status === "In Progress" || c.status === "Not Started",
      ),
  );
  const approvalsWaiting = events.filter(
    (e) =>
      e.status === "Manager Review" ||
      (e.rebuttal &&
        (e.rebuttal.status === "Escalated" ||
          (e.rebuttal.status as string) === "Escalated to Manager")),
  );
  const effectivenessReviews = events.filter(
    (e) => e.status === "Effectiveness Review",
  );

  // Filtered action items
  const getFilteredActions = (): QualityEvent[] => {
    switch (activeActionFilter) {
      case "REBUTTALS":
        return rebuttalsWaiting;
      case "REVIEWS":
        return reviewsWaiting;
      case "SLA_RISKS":
        return slaRisks;
      case "ESCALATIONS":
        return escalations;
      case "CAPAS_DUE":
        return correctiveActionsDue;
      case "APPROVALS":
        return approvalsWaiting;
      case "EFFECTIVENESS":
        return effectivenessReviews;
      case "ALL":
      default:
        // Priority sorted attention list
        const newlyLogged = events.filter((e) => e.status === "Logged");
        const combined = [
          ...rebuttalsWaiting,
          ...slaRisks,
          ...escalations,
          ...correctiveActionsDue,
          ...effectivenessReviews,
          ...reviewsWaiting,
          ...newlyLogged,
        ];
        // Deduplicate
        const seen = new Set<string>();
        return combined.filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
    }
  };

  const actionList = getFilteredActions().slice(0, 7);

  // Root cause counts for Pareto
  const rootCauseCounts: Record<string, number> = {};
  events.forEach((e) => {
    if (e.rootCause) {
      rootCauseCounts[e.rootCause] = (rootCauseCounts[e.rootCause] || 0) + 1;
    }
  });

  const topRootCauses = Object.entries(rootCauseCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6);

  // Top Error Processes (Pareto 80/20)
  const processCounts: Record<string, number> = {};
  events.forEach((e) => {
    processCounts[e.processArea] = (processCounts[e.processArea] || 0) + 1;
  });
  const topProcesses = Object.entries(processCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  // Deterministic 14-day trend derived from real quality events
  const trendData = React.useMemo(() => {
    const data = [];
    for (let i = 14; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const isoDay = d.toISOString().slice(0, 10);
      const dayEvents = events.filter((ev) => {
        if (!ev.date) return false;
        const parsed = new Date(ev.date);
        if (!Number.isNaN(parsed.getTime())) {
          return parsed.toISOString().slice(0, 10) === isoDay;
        }
        return ev.date.slice(0, 10) === isoDay;
      });
      data.push({
        date: d.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
        volume: dayEvents.length,
        critical: dayEvents.filter((ev) => ev.severity === "CRITICAL").length,
        rebuttals: dayEvents.filter(
          (ev) => Boolean(ev.rebuttal) || ev.status === "Rebuttal Pending",
        ).length,
      });
    }
    return data;
  }, [events]);

  const openEvent = (id: string) => {
    setSelectedEventId(id);
    setActiveSection("QUALITY EVENTS");
  };

  const handleDrillDownProcess = (proc: string) => {
    setParetoDrillDownCategory(proc);
    setActiveSection("QUALITY EVENTS");
  };

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-7xl mx-auto">
      {/* ========================================================================= */}
      {/* 1. WHAT NEEDS MY ATTENTION? / MY ACTIONS (FIRST THING USERS SEE)           */}
      {/* ========================================================================= */}
      <section
        id="what-needs-attention"
        className="bg-qems-bg-white border border-qems-border rounded-lg overflow-hidden"
      >
        {/* Header with Role Context */}
        <div className="p-4 sm:p-5 border-b border-qems-border flex flex-col md:flex-row md:items-center justify-between gap-3 bg-qems-bg-surface/70 ">
          <div>
            <div className="flex items-center space-x-2">
              <span className="w-2 h-2 rounded-full bg-amber-500" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-qems-text-muted ">
                Action Required • Priority Queue
              </span>
              <span className="text-slate-300 ">•</span>
              <span className="text-[11px] font-medium text-qems-text-muted ">
                Operating Persona:{" "}
                <strong className="text-qems-text-primary font-semibold">
                  {currentRole}
                </strong>
              </span>
            </div>
            <h1 className="text-base sm:text-lg font-bold text-qems-text-primary mt-1 tracking-tight">
              WHAT NEEDS MY ATTENTION?
            </h1>
            <p className="text-xs text-qems-text-muted mt-0.5">
              Triage open rebuttals, impending SLA deadlines, pending review
              decisions, and corrective action commitments.
            </p>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            {events.length > 0 && (
              <button
                onClick={() =>
                  openEvent(
                    (events.find((e) => e.severity === "CRITICAL") || events[0])
                      .id,
                  )
                }
                className="px-3 py-1.5 bg-qems-brand-light hover:bg-qems-brand-light :bg-indigo-900/50 text-qems-brand-dark border border-qems-brand rounded-md text-xs font-semibold flex items-center space-x-1.5 transition"
              >
                <Zap className="w-3.5 h-3.5 text-qems-brand-dark " />
                <span>
                  Priority Case:{" "}
                  {formatEventId(
                    events.find((e) => e.severity === "CRITICAL") || events[0],
                  )}
                </span>
              </button>
            )}
            <button
              onClick={() => setActiveSection("QUALITY EVENTS")}
              className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 :bg-slate-200 text-white rounded-md text-xs font-semibold flex items-center space-x-1.5 transition"
            >
              <span>All {events.length} Records</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* MY ACTIONS Sub-category Navigation Pills */}
        <div className="px-4 sm:px-5 py-2 bg-qems-bg-surface/40 border-b border-qems-border flex items-center gap-1.5 overflow-x-auto text-xs">
          <span className="text-[11px] font-bold text-qems-text-disabled uppercase tracking-wider mr-1 shrink-0">
            Filter Queue:
          </span>

          <button
            onClick={() => setActiveActionFilter("ALL")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "ALL"
                ? "bg-slate-900 text-white "
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>All Items</span>
            <span className="px-1.5 py-0.2 bg-black/15 text-[10px] rounded font-mono">
              {getFilteredActions().length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("REBUTTALS")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "REBUTTALS"
                ? "bg-qems-warning text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>Rebuttals waiting for response</span>
            <span className="px-1.5 py-0.2 bg-amber-100 text-amber-900 text-[10px] rounded font-mono font-bold">
              {rebuttalsWaiting.length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("REVIEWS")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "REVIEWS"
                ? "bg-qems-brand text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>Reviews waiting for decision</span>
            <span className="px-1.5 py-0.2 bg-qems-brand-light text-indigo-900 text-[10px] rounded font-mono font-bold">
              {reviewsWaiting.length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("SLA_RISKS")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "SLA_RISKS"
                ? "bg-qems-danger text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>SLA risks</span>
            <span className="px-1.5 py-0.2 bg-rose-100 text-rose-900 text-[10px] rounded font-mono font-bold">
              {slaRisks.length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("ESCALATIONS")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "ESCALATIONS"
                ? "bg-purple-600 text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>Escalations</span>
            <span className="px-1.5 py-0.2 bg-purple-100 text-purple-900 text-[10px] rounded font-mono font-bold">
              {escalations.length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("CAPAS_DUE")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "CAPAS_DUE"
                ? "bg-blue-600 text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>Corrective actions due</span>
            <span className="px-1.5 py-0.2 bg-blue-100 text-blue-900 text-[10px] rounded font-mono font-bold">
              {correctiveActionsDue.length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("APPROVALS")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "APPROVALS"
                ? "bg-qems-success text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>Approvals</span>
            <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-900 text-[10px] rounded font-mono font-bold">
              {approvalsWaiting.length}
            </span>
          </button>

          <button
            onClick={() => setActiveActionFilter("EFFECTIVENESS")}
            className={`px-2.5 py-1 rounded-md font-semibold transition shrink-0 flex items-center space-x-1.5 ${
              activeActionFilter === "EFFECTIVENESS"
                ? "bg-teal-600 text-white"
                : "text-qems-text-muted hover:bg-slate-200/60 :bg-slate-800"
            }`}
          >
            <span>Effectiveness reviews</span>
            <span className="px-1.5 py-0.2 bg-teal-100 text-teal-900 text-[10px] rounded font-mono font-bold">
              {effectivenessReviews.length}
            </span>
          </button>
        </div>

        {/* Action Items Interactive Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-qems-bg-surface text-qems-text-muted border-b border-qems-border text-[10px] uppercase font-bold tracking-wider">
              <tr>
                <th className="py-2.5 px-4">Event ID</th>
                <th className="py-2.5 px-3">Title & Process</th>
                <th className="py-2.5 px-3">Employee</th>
                <th className="py-2.5 px-3">Severity</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">SLA Status</th>
                <th className="py-2.5 px-3">Owner</th>
                <th className="py-2.5 px-4 text-right">Quick Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 ">
              {actionList.map((item) => (
                <tr
                  key={item.id}
                  onClick={() => openEvent(item.id)}
                  className="hover:bg-qems-brand-light/40 :bg-indigo-950/30 cursor-pointer transition group"
                >
                  <td className="py-2.5 px-4 font-mono font-bold text-qems-brand-dark group-hover:underline">
                    {formatEventId(item)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-semibold text-qems-text-primary ">
                      {item.title}
                    </div>
                    <div className="text-[10px] text-qems-text-disabled ">
                      {item.processArea} • {item.sopId}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-qems-text-primary font-medium">
                      {item.employee}
                    </div>
                    <div className="text-[10px] text-qems-text-disabled ">
                      {item.team}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <SeverityBadge severity={item.severity} />
                  </td>
                  <td className="py-2.5 px-3">
                    <StatusBadge status={item.status} />
                  </td>
                  <td className="py-2.5 px-3">
                    <SLABadge
                      status={item.slaStatus}
                      hoursRemaining={item.slaHoursRemaining}
                    />
                  </td>
                  <td className="py-2.5 px-3 text-qems-text-muted ">
                    {item.owner}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <span className="inline-flex items-center px-2 py-0.5 bg-qems-bg-white border border-qems-border rounded text-[11px] font-semibold text-qems-brand-dark group-hover:border-indigo-400 transition">
                      <Eye className="w-3 h-3 mr-1" />
                      Take Action
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 2. QUALITY HEALTH (KPI METRICS)                                            */}
      {/* ========================================================================= */}
      <section id="quality-health" className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <Activity className="w-4 h-4 text-qems-brand-dark " />
            <h2 className="text-xs font-bold uppercase tracking-wider text-qems-text-secondary ">
              QUALITY HEALTH METRICS
            </h2>
          </div>
          <span className="text-[11px] text-qems-text-disabled font-mono">
            Real-time enterprise operational telemetry
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-disabled block">
              Total Quality Events
            </span>
            <div className="text-2xl font-bold font-mono text-qems-text-primary mt-1 tabular-nums">
              {totalEvents}
            </div>
            <div className="flex items-center space-x-1 text-[11px] text-qems-text-muted mt-1">
              <span>{closedEvents.length} closed records</span>
            </div>
          </div>

          <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-disabled block">
              Open Events
            </span>
            <div className="text-2xl font-bold font-mono text-qems-warning mt-1 tabular-nums">
              {openEvents}
            </div>
            <div className="flex items-center space-x-1 text-[11px] text-qems-text-muted mt-1">
              <span>
                {totalEvents > 0
                  ? Math.round((openEvents / totalEvents) * 100)
                  : 0}
                % active pipeline
              </span>
            </div>
          </div>

          <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-disabled block">
              Critical Events
            </span>
            <div className="text-2xl font-bold font-mono text-qems-danger mt-1 tabular-nums">
              {criticalErrors}
            </div>
            <div className="flex items-center space-x-1 text-[11px] text-qems-danger mt-1">
              <ShieldAlert className="w-3 h-3" />
              <span>
                {
                  events.filter(
                    (e) => e.severity === "CRITICAL" && e.status !== "Closed",
                  ).length
                }{" "}
                open critical
              </span>
            </div>
          </div>

          <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-disabled block">
              SLA Compliance
            </span>
            <div className="text-2xl font-bold font-mono text-qems-text-primary mt-1 tabular-nums">
              {slaCompliance}%
            </div>
            <div className="flex items-center space-x-1 text-[11px] text-qems-text-muted mt-1">
              <span>{slaRisks.length} at risk / breached</span>
            </div>
          </div>

          <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-disabled block">
              First-Time-Right (FTR)
            </span>
            <div className="text-2xl font-bold font-mono text-qems-text-primary mt-1 tabular-nums">
              {ftr}%
            </div>
            <div className="flex items-center space-x-1 text-[11px] text-qems-text-muted mt-1">
              <span>{openRebuttals} open rebuttals</span>
            </div>
          </div>

          <div className="bg-qems-bg-white border border-qems-border rounded-lg p-3.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-qems-text-disabled block">
              Avg Resolution Window
            </span>
            <div className="text-2xl font-bold font-mono text-qems-text-primary mt-1 tabular-nums">
              {avgResolutionHours !== null ? `${avgResolutionHours}h` : "—"}
            </div>
            <div className="flex items-center space-x-1 text-[11px] text-qems-text-muted mt-1">
              <span>{closedEvents.length} closed sample(s)</span>
            </div>
          </div>
        </div>
      </section>

      {/* ========================================================================= */}
      {/* 3. QUALITY TRENDS & 4. TOP QUALITY DRIVERS (PARETO)                       */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 3. QUALITY TRENDS */}
        <section
          id="quality-trends"
          className="bg-qems-bg-white border border-qems-border rounded-lg p-5 flex flex-col"
        >
          <div className="flex items-center justify-between pb-3 border-b border-qems-border-light ">
            <div>
              <div className="flex items-center space-x-2">
                <TrendingUp className="w-4 h-4 text-qems-brand-dark " />
                <h3 className="text-xs font-bold uppercase tracking-wider text-qems-text-primary ">
                  QUALITY TRENDS (14-DAY DEFECT VELOCITY)
                </h3>
              </div>
              <p className="text-[11px] text-qems-text-muted mt-0.5">
                Daily logged defect volume compared against operational
                threshold ceiling
              </p>
            </div>
            <div className="flex items-center space-x-1 text-[10px] font-mono">
              <button
                onClick={() => setTrendMetric("volume")}
                className={`px-2 py-0.5 rounded border text-[10px] font-medium transition ${
                  trendMetric === "volume"
                    ? "bg-qems-brand text-white border-qems-brand-dark"
                    : "bg-qems-bg-surface text-qems-text-muted border-qems-border "
                }`}
              >
                Volume
              </button>
              <button
                onClick={() => setTrendMetric("critical")}
                className={`px-2 py-0.5 rounded border text-[10px] font-medium transition ${
                  trendMetric === "critical"
                    ? "bg-qems-danger text-white border-rose-600"
                    : "bg-qems-bg-surface text-qems-text-muted border-qems-border "
                }`}
              >
                Critical
              </button>
            </div>
          </div>

          <div className="mt-4 pt-4 border-t border-qems-border-light flex flex-col space-y-3 flex-grow">
            <div className="flex justify-between items-center text-xs">
              <span className="font-semibold text-qems-text-primary">
                14-Day Velocity
              </span>
              <span className="font-mono text-qems-warning font-bold">
                {(
                  trendData.reduce((sum, d) => sum + d[trendMetric], 0) /
                  Math.max(1, trendData.length)
                ).toFixed(1)}{" "}
                Avg / Day
              </span>
            </div>
            <div className="flex justify-between items-center text-xs mb-4">
              <span className="text-qems-text-muted">Window Total</span>
              <span className="font-mono text-qems-text-secondary">
                {trendData.reduce((sum, d) => sum + d[trendMetric], 0)} logged (
                {trendData.length}d)
              </span>
            </div>

            <div className="h-[200px] w-full mt-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={trendData}
                  margin={{ top: 5, right: 5, left: -20, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="#E2E8F0"
                  />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 10, fill: "#64748B" }}
                    tickLine={false}
                    axisLine={false}
                    minTickGap={20}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: "#64748B" }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <RechartsTooltip
                    contentStyle={{
                      borderRadius: "8px",
                      border: "1px solid #E2E8F0",
                      fontSize: "12px",
                      boxShadow: "0 4px 6px -1px rgb(0 0 0 / 0.1)",
                    }}
                  />
                  <Line
                    type="monotone"
                    dataKey={trendMetric}
                    stroke={trendMetric === "volume" ? "#4F46E5" : "#E11D48"}
                    strokeWidth={3}
                    dot={{ r: 4, strokeWidth: 2, fill: "#fff" }}
                    activeDot={{ r: 6, strokeWidth: 0 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        {/* 4. TOP QUALITY DRIVERS (PARETO 80/20) */}
        <section
          id="top-quality-drivers"
          className="bg-qems-bg-white border border-qems-border rounded-lg p-5 flex flex-col"
        >
          <div className="flex items-center justify-between pb-3 border-b border-qems-border-light ">
            <div>
              <div className="flex items-center space-x-2">
                <Layers className="w-4 h-4 text-qems-brand-dark " />
                <h3 className="text-xs font-bold uppercase tracking-wider text-qems-text-primary ">
                  TOP QUALITY DRIVERS (PARETO 80/20)
                </h3>
              </div>
              <p className="text-[11px] text-qems-text-muted mt-0.5">
                Click any process area to drill down directly into filtered
                quality records
              </p>
            </div>
            <span className="text-[10px] px-2 py-0.5 bg-qems-warning-bg text-amber-800 font-mono font-bold rounded border border-amber-200 ">
              80/20 Rule
            </span>
          </div>

          <div className="mt-6 flex-grow h-[220px] w-full">
            {topProcesses.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={topProcesses}
                  layout="vertical"
                  margin={{ top: 0, right: 20, left: 0, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    horizontal={false}
                    stroke="#E2E8F0"
                  />
                  <XAxis type="number" hide />
                  <YAxis
                    type="category"
                    dataKey="name"
                    width={120}
                    tick={{ fontSize: 10, fill: "#334155", fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <RechartsTooltip
                    cursor={{ fill: "#F1F5F9" }}
                    contentStyle={{
                      borderRadius: "8px",
                      border: "1px solid #E2E8F0",
                      fontSize: "12px",
                    }}
                  />
                  <Bar
                    dataKey="count"
                    radius={[0, 4, 4, 0]}
                    onClick={(data) => handleDrillDownProcess(data.name)}
                    className="cursor-pointer"
                  >
                    {topProcesses.map((entry, index) => (
                      <Cell
                        key={`cell-${index}`}
                        fill={
                          index === 0
                            ? "#4F46E5"
                            : index === 1
                              ? "#6366F1"
                              : index === 2
                                ? "#818CF8"
                                : "#94A3B8"
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-400">
                Not enough data for Pareto analysis
              </div>
            )}
          </div>
        </section>
      </div>

      {/* ========================================================================= */}
      {/* 5. ROOT CAUSE DISTRIBUTION & 6. CORRECTIVE ACTION EFFECTIVENESS           */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* 5. ROOT CAUSE DISTRIBUTION */}
        <section
          id="root-cause-distribution"
          className="bg-qems-bg-white border border-qems-border rounded-lg p-5"
        >
          <div className="flex items-center justify-between pb-3 border-b border-qems-border-light ">
            <div>
              <div className="flex items-center space-x-2">
                <SlidersHorizontal className="w-4 h-4 text-qems-brand-dark " />
                <h3 className="text-xs font-bold uppercase tracking-wider text-qems-text-primary ">
                  ROOT CAUSE DISTRIBUTION
                </h3>
              </div>
              <p className="text-[11px] text-qems-text-muted mt-0.5">
                Categorized via 5 Whys and 6M Ishikawa fishbone dimensions
              </p>
            </div>
            <button
              onClick={() => setActiveSection("ROOT CAUSE")}
              className="text-xs text-qems-brand-dark hover:underline font-semibold flex items-center space-x-1"
            >
              <span>Investigation Lab</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {topRootCauses.map(([cause, cnt]) => (
              <div
                key={cause}
                className="p-3 rounded-lg border border-qems-border bg-qems-bg-surface/50 flex items-start justify-between"
              >
                <div>
                  <div className="text-xs font-bold text-qems-text-primary ">
                    {cause}
                  </div>
                  <div className="text-[11px] text-qems-text-muted mt-0.5 leading-relaxed">
                    {cause === "SOP Ambiguity"
                      ? "Conflicting procedural definitions between matrices"
                      : cause === "Process Gap"
                        ? "Missing validation checkpoints in operational handoff"
                        : cause === "System Issue"
                          ? "CRM latency or auto-collapsing UI panels"
                          : cause === "Training Gap"
                            ? "Knowledge retention gap post-onboarding"
                            : "Cognitive load during peak volume bursts"}
                  </div>
                </div>
                <span className="px-2 py-0.5 bg-qems-bg-white border border-qems-border rounded font-mono font-bold text-xs text-qems-brand-dark shrink-0 ml-2 tabular-nums">
                  {cnt}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 6. CORRECTIVE ACTION EFFECTIVENESS */}
        <section
          id="corrective-action-effectiveness"
          className="bg-qems-bg-white border border-qems-border rounded-lg p-5 flex flex-col justify-between"
        >
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-qems-border-light ">
              <div>
                <div className="flex items-center space-x-2">
                  <CheckCircle2 className="w-4 h-4 text-qems-success " />
                  <h3 className="text-xs font-bold uppercase tracking-wider text-qems-text-primary ">
                    CORRECTIVE ACTION EFFECTIVENESS
                  </h3>
                </div>
                <p className="text-[11px] text-qems-text-muted mt-0.5">
                  Post-remediation measurement: defect recurrence and 30-day
                  efficacy verification
                </p>
              </div>
              <button
                onClick={() => setActiveSection("CAPA")}
                className="text-xs text-qems-brand-dark hover:underline font-semibold flex items-center space-x-1"
              >
                <span>All CAPAs</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {/* Efficacy KPIs */}
            <div className="grid grid-cols-3 gap-3 my-4">
              <div className="p-3 rounded-lg bg-qems-success-bg/60 border border-emerald-200 text-center">
                <span className="text-[10px] font-bold text-emerald-800 uppercase block">
                  CAPA Completion
                </span>
                <span className="text-xl font-bold font-mono text-emerald-900 mt-1 block tabular-nums">
                  {capaEffectiveness.remediationPct}
                </span>
                <span className="text-[10px] text-qems-success-dark ">
                  {capaEffectiveness.completedCapas} /{" "}
                  {capaEffectiveness.totalCapas} completed
                </span>
              </div>

              <div className="p-3 rounded-lg bg-qems-brand-light/60 border border-qems-brand text-center">
                <span className="text-[10px] font-bold text-indigo-800 uppercase block">
                  Recurrence Rate
                </span>
                <span className="text-xl font-bold font-mono text-indigo-900 mt-1 block tabular-nums">
                  {capaEffectiveness.recurrencePct}
                </span>
                <span className="text-[10px] text-qems-brand-dark ">
                  {capaEffectiveness.verifiedCount} reviewed
                </span>
              </div>

              <div className="p-3 rounded-lg bg-qems-bg-surface border border-qems-border text-center">
                <span className="text-[10px] font-bold text-qems-text-secondary uppercase block">
                  Avg Verification
                </span>
                <span className="text-xl font-bold font-mono text-qems-text-primary mt-1 block tabular-nums">
                  {capaEffectiveness.avgVerificationLabel}
                </span>
                <span className="text-[10px] text-qems-text-muted ">
                  {capaEffectiveness.effectiveCount} effective
                </span>
              </div>
            </div>

            {/* Active CAPA Spotlight - Dynamic from events context */}
            <div className="space-y-2 text-xs">
              {events
                .flatMap((e) =>
                  (e.correctiveActions || []).map((ca) => ({
                    ...ca,
                    eventId: e.id,
                  })),
                )
                .filter((ca) => ca.status !== "Completed")
                .slice(0, 2)
                .map((ca) => (
                  <div
                    key={ca.id}
                    className="p-2.5 rounded-lg border border-qems-border bg-qems-bg-surface/60 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-semibold text-qems-text-primary ">
                        {ca.id}: {ca.title}
                      </div>
                      <div className="text-[10px] text-qems-text-muted ">
                        Owner: {ca.owner} • Due: {ca.dueDate}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                        ca.status === "In Progress"
                          ? "bg-blue-100 text-blue-800"
                          : ca.status === "Completed"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-qems-bg-surface text-qems-text-muted border border-qems-border"
                      }`}
                    >
                      {ca.status}
                    </span>
                  </div>
                ))}
              {events
                .flatMap((e) => e.correctiveActions || [])
                .filter((ca) => ca.status !== "Completed").length === 0 && (
                <div className="p-3 text-center text-xs text-qems-text-disabled border border-dashed border-qems-border rounded">
                  No active corrective actions
                </div>
              )}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-qems-border-light flex items-center justify-between text-xs text-qems-text-muted ">
            <span>
              Root-cause remediation eliminates recurring errors at the source.
            </span>
            <span className="text-qems-success font-semibold flex items-center">
              <ShieldCheck className="w-3.5 h-3.5 mr-1" />
              Auditable ISO 9001 Trail
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
