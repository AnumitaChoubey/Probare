import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.ai.provider import AIAnalysisRequest
from app.services.ai_capability_service import (
    AIUnavailableError,
    check_capability_gate,
    log_invocation,
)

logger = logging.getLogger(__name__)

_VALID_STATUSES = (
    "Draft",
    "Logged",
    "Under Review",
    "Rebuttal Pending",
    "QA Review",
    "Escalated",
    "Overturned",
    "Upheld",
    "Corrective Action",
    "Effectiveness Review",
    "Closed",
)

_STATUS_SYNONYMS: Tuple[Tuple[str, str], ...] = (
    ("rebuttal pending", "Rebuttal Pending"),
    ("pending rebuttal", "Rebuttal Pending"),
    ("awaiting rebuttal", "Rebuttal Pending"),
    ("dispute pending", "Rebuttal Pending"),
    ("under review", "Under Review"),
    ("qa review", "QA Review"),
    ("corrective action", "Corrective Action"),
    ("effectiveness review", "Effectiveness Review"),
    ("escalated", "Escalated"),
    ("overturned", "Overturned"),
    ("upheld", "Upheld"),
    ("rebuttal", "Rebuttal Pending"),
    ("dispute", "Rebuttal Pending"),
    ("capa", "Corrective Action"),
    ("closed", "Closed"),
    ("logged", "Logged"),
    ("draft", "Draft"),
)

_SEVERITY_SYNONYMS: Tuple[Tuple[str, str], ...] = (
    ("critical", "CRITICAL"),
    ("sev 1", "CRITICAL"),
    ("p1", "CRITICAL"),
    ("high", "HIGH"),
    ("severe", "HIGH"),
    ("medium", "MEDIUM"),
    ("moderate", "MEDIUM"),
    ("low", "LOW"),
    ("minor", "LOW"),
)

_SLA_SYNONYMS: Tuple[Tuple[str, str], ...] = (
    ("breached", "Breached"),
    ("overdue", "Breached"),
    ("missed sla", "Breached"),
    ("sla breach", "Breached"),
    ("at risk", "At Risk"),
    ("near breach", "At Risk"),
    ("warning", "Warning"),
    ("on track", "On Track"),
    ("escalated", "Escalated"),
)

_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "during", "error", "errors",
    "event", "events", "find", "for", "from", "get", "having", "in", "into", "is",
    "issue", "issues", "last", "list", "me", "my", "of", "on", "or", "past", "quality",
    "recent", "record", "records", "search", "show", "since", "still", "that", "the",
    "their", "them", "this", "those", "to", "with", "within", "where", "which", "who",
    "days", "day", "weeks", "week", "months", "month", "today", "yesterday", "all",
    "sla", "severity", "status", "stage", "process", "sop", "team", "owner", "employee",
    "pending", "awaiting", "open",
})


def _compute_sla_label(sla_due_at: Any, now: Optional[datetime] = None) -> str:
    if not sla_due_at:
        return "On Track"
    now_dt = now or datetime.now(timezone.utc)
    if isinstance(sla_due_at, str):
        try:
            sla_due_at = datetime.fromisoformat(sla_due_at.replace("Z", "+00:00"))
        except ValueError:
            return "On Track"
    if sla_due_at.tzinfo is None:
        sla_due_at = sla_due_at.replace(tzinfo=timezone.utc)
    hours_remaining = (sla_due_at - now_dt).total_seconds() / 3600.0
    if hours_remaining < 0:
        return "Breached"
    if hours_remaining < 8:
        return "At Risk"
    if hours_remaining < 20:
        return "Warning"
    return "On Track"


def _match_option(text_lower: str, options: List[str]) -> Optional[str]:
    for opt in sorted(options, key=len, reverse=True):
        if opt and opt.lower() in text_lower:
            return opt
    return None


def parse_query_deterministic(
    query: str,
    *,
    today: Optional[datetime] = None,
    process_areas: Optional[List[str]] = None,
    sops: Optional[List[str]] = None,
    teams: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Deterministic fallback NL parser extracting structured filters and keywords."""
    now_dt = today or datetime.now(timezone.utc)
    today_date = now_dt.date()
    q_lower = (query or "").strip().lower()
    matched_phrases: List[str] = []

    status_val = None
    for phrase, canonical in _STATUS_SYNONYMS:
        if re.search(rf"\b{re.escape(phrase)}\b", q_lower):
            status_val = canonical
            matched_phrases.append(phrase)
            break

    severity_val = None
    for phrase, canonical in _SEVERITY_SYNONYMS:
        if re.search(rf"\b{re.escape(phrase)}\b", q_lower):
            severity_val = canonical
            matched_phrases.append(phrase)
            break

    sla_val = None
    for phrase, canonical in _SLA_SYNONYMS:
        if re.search(rf"\b{re.escape(phrase)}\b", q_lower):
            sla_val = canonical
            matched_phrases.append(phrase)
            break

    process_val = _match_option(q_lower, process_areas or [])
    if process_val:
        matched_phrases.append(process_val.lower())

    sop_val = _match_option(q_lower, sops or [])
    if not sop_val:
        sop_m = re.search(r"\bsop[-_]?[a-z0-9]+(?:[-_][a-z0-9]+)?\b", q_lower)
        if sop_m:
            sop_val = sop_m.group(0).upper()
            matched_phrases.append(sop_m.group(0))
    else:
        matched_phrases.append(sop_val.lower())

    team_val = _match_option(q_lower, teams or [])
    if team_val:
        matched_phrases.append(team_val.lower())

    date_from = None
    date_to = None
    if re.search(r"\btoday\b", q_lower):
        date_from = today_date.isoformat()
        date_to = today_date.isoformat()
    elif re.search(r"\byesterday\b", q_lower):
        yday = (today_date - timedelta(days=1)).isoformat()
        date_from = yday
        date_to = yday
    elif m_days := re.search(r"\b(?:last|past)\s+(\d{1,3})\s+days?\b", q_lower):
        days = max(1, min(365, int(m_days.group(1))))
        date_from = (today_date - timedelta(days=days)).isoformat()
        date_to = today_date.isoformat()
    elif re.search(r"\b(?:this|last|past)\s+week\b", q_lower):
        date_from = (today_date - timedelta(days=7)).isoformat()
        date_to = today_date.isoformat()
    elif re.search(r"\b(?:this|last|past)\s+month\b", q_lower):
        date_from = (today_date - timedelta(days=30)).isoformat()
        date_to = today_date.isoformat()
    else:
        iso_dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", q_lower)
        if len(iso_dates) == 1:
            date_from = iso_dates[0]
        elif len(iso_dates) >= 2:
            date_from, date_to = iso_dates[0], iso_dates[1]

    # Remove matched filter phrases before extracting semantic keywords
    residual = q_lower
    for ph in matched_phrases:
        residual = residual.replace(ph, " ")
    residual = re.sub(r"\b(?:last|past|this)\s+(?:\d+\s+)?(?:days?|weeks?|months?)\b", " ", residual)
    residual = re.sub(r"\b\d{4}-\d{2}-\d{2}\b", " ", residual)

    raw_tokens = re.findall(r"[a-z0-9][a-z0-9\-_]{1,}", residual)
    keywords = []
    for tok in raw_tokens:
        if tok in _STOPWORDS:
            continue
        if tok not in keywords:
            keywords.append(tok)

    parts = []
    if severity_val:
        parts.append(f"Severity={severity_val}")
    if status_val:
        parts.append(f"Stage={status_val}")
    if sla_val:
        parts.append(f"SLA={sla_val}")
    if process_val:
        parts.append(f"Process={process_val}")
    if sop_val:
        parts.append(f"SOP={sop_val}")
    if team_val:
        parts.append(f"Team={team_val}")
    if date_from or date_to:
        parts.append(f"Date={date_from or '...'} to {date_to or '...'}")
    if keywords:
        parts.append(f"Keywords={', '.join(keywords[:6])}")

    summary = (
        "Interpreted as: " + " | ".join(parts)
        if parts
        else f"Keyword search for \"{query.strip()}\""
    )

    return {
        "status": status_val,
        "severity": severity_val,
        "process_area": process_val,
        "sop_id": sop_val,
        "sla_status": sla_val,
        "team": team_val,
        "owner": None,
        "employee": None,
        "date_from": date_from,
        "date_to": date_to,
        "keywords": keywords[:10],
        "interpretation_summary": summary,
    }


def _clean_ai_filters(
    ai_out: Dict[str, Any],
    fallback: Dict[str, Any],
    *,
    process_areas: List[str],
    sops: List[str],
    teams: List[str],
) -> Dict[str, Any]:
    """Validate AI-extracted filter values against canonical options and merge safely."""
    valid_sev = {"CRITICAL", "HIGH", "MEDIUM", "LOW"}
    valid_sla = {"On Track", "Warning", "At Risk", "Breached", "Escalated"}

    def _pick_case_insensitive(val: Any, allowed: List[str]) -> Optional[str]:
        if not val or not isinstance(val, str):
            return None
        low = val.strip().lower()
        for item in allowed:
            if item.lower() == low:
                return item
        return None

    def _pick_date(val: Any) -> Optional[str]:
        if isinstance(val, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", val.strip()):
            return val.strip()
        return None

    status_val = _pick_case_insensitive(ai_out.get("status"), list(_VALID_STATUSES)) or fallback.get("status")
    sev_raw = str(ai_out.get("severity") or "").strip().upper()
    severity_val = sev_raw if sev_raw in valid_sev else fallback.get("severity")
    sla_val = _pick_case_insensitive(ai_out.get("sla_status"), list(valid_sla)) or fallback.get("sla_status")
    process_val = _pick_case_insensitive(ai_out.get("process_area"), process_areas) or fallback.get("process_area")
    sop_val = _pick_case_insensitive(ai_out.get("sop_id"), sops) or (
        ai_out.get("sop_id").strip() if isinstance(ai_out.get("sop_id"), str) and ai_out.get("sop_id").strip() else fallback.get("sop_id")
    )
    team_val = _pick_case_insensitive(ai_out.get("team"), teams) or fallback.get("team")
    owner_val = ai_out.get("owner").strip() if isinstance(ai_out.get("owner"), str) and ai_out.get("owner").strip() else None
    employee_val = ai_out.get("employee").strip() if isinstance(ai_out.get("employee"), str) and ai_out.get("employee").strip() else None
    date_from = _pick_date(ai_out.get("date_from")) or fallback.get("date_from")
    date_to = _pick_date(ai_out.get("date_to")) or fallback.get("date_to")

    raw_kw = ai_out.get("keywords")
    keywords: List[str] = []
    if isinstance(raw_kw, list):
        for k in raw_kw:
            if isinstance(k, str):
                clean = k.strip().lower()
                if clean and clean not in _STOPWORDS and clean not in keywords:
                    keywords.append(clean)
    if not keywords:
        keywords = list(fallback.get("keywords") or [])

    summary = ai_out.get("interpretation_summary")
    if not isinstance(summary, str) or not summary.strip():
        summary = fallback.get("interpretation_summary")

    return {
        "status": status_val,
        "severity": severity_val,
        "process_area": process_val,
        "sop_id": sop_val,
        "sla_status": sla_val,
        "team": team_val,
        "owner": owner_val,
        "employee": employee_val,
        "date_from": date_from,
        "date_to": date_to,
        "keywords": keywords[:10],
        "interpretation_summary": summary,
    }


async def interpret_nl_search(
    *,
    session: AsyncSession,
    tenant_id: str,
    user_id: str,
    query: str,
    process_areas: List[str],
    sops: List[str],
    teams: List[str],
    provider_instance: Any = None,
) -> Tuple[Dict[str, Any], bool]:
    """Interpret natural-language query via AI when available, with deterministic fallback."""
    now_dt = datetime.now(timezone.utc)
    fallback = parse_query_deterministic(
        query,
        today=now_dt,
        process_areas=process_areas,
        sops=sops,
        teams=teams,
    )

    if not provider_instance:
        return fallback, False

    try:
        await check_capability_gate(session, tenant_id, "ask_qems")
        prompt_params = {
            "today": now_dt.date().isoformat(),
            "query": query.strip(),
            "statuses": ", ".join(_VALID_STATUSES),
            "process_areas": ", ".join(process_areas[:25]) or "General",
            "sops": ", ".join(sops[:25]) or "SOP-GEN-001",
            "teams": ", ".join(teams[:25]) or "Default Team",
        }
        req = AIAnalysisRequest(
            analysis_type="nl_search_parse",
            structured_input=prompt_params,
            tenant_id=tenant_id,
            user_id=user_id,
        )
        res = await provider_instance.analyze(req)
        if res.error_info or not res.structured_output or res.provider == "mock":
            return fallback, False

        await log_invocation(
            session=session,
            tenant_id=tenant_id,
            capability="nl_search_parse",
            provider=res.provider,
            entity_type="QualityEventSearch",
            entity_id=None,
            prompt_data={"query": query.strip()},
            response_summary=str(res.structured_output.get("interpretation_summary", ""))[:200],
            tokens_used=res.usage.total_tokens if res.usage else None,
            cost_estimate=res.usage.estimated_cost if res.usage else None,
            invoked_by=user_id,
        )
        parsed = _clean_ai_filters(
            res.structured_output,
            fallback,
            process_areas=process_areas,
            sops=sops,
            teams=teams,
        )
        return parsed, True
    except AIUnavailableError:
        return fallback, False
    except Exception as exc:
        logger.warning(f"NL search AI parse failed, using deterministic fallback: {exc}")
        return fallback, False


def rank_and_filter_events(
    enriched_events: List[Dict[str, Any]],
    parsed_filters: Dict[str, Any],
    raw_query: str = "",
) -> List[Dict[str, Any]]:
    """Filter project events by parsed structured criteria and rank by keyword relevance."""
    now_dt = datetime.now(timezone.utc)
    status_f = parsed_filters.get("status")
    sev_f = parsed_filters.get("severity")
    proc_f = parsed_filters.get("process_area")
    sop_f = parsed_filters.get("sop_id")
    sla_f = parsed_filters.get("sla_status")
    team_f = parsed_filters.get("team")
    owner_f = parsed_filters.get("owner")
    emp_f = parsed_filters.get("employee")
    date_from = parsed_filters.get("date_from")
    date_to = parsed_filters.get("date_to")
    keywords: List[str] = [k.lower() for k in (parsed_filters.get("keywords") or []) if k]

    from_dt = datetime.fromisoformat(f"{date_from}T00:00:00+00:00") if date_from else None
    to_dt = datetime.fromisoformat(f"{date_to}T23:59:59+00:00") if date_to else None

    structured_matches: List[Dict[str, Any]] = []
    for ev in enriched_events:
        if status_f and (ev.get("status") or "").lower() != status_f.lower():
            continue
        if sev_f and (ev.get("severity") or "").upper() != sev_f.upper():
            continue
        if proc_f and proc_f.lower() not in (ev.get("process_id") or "").lower():
            continue
        if sop_f and sop_f.lower() not in (ev.get("sop_id") or "").lower():
            continue
        if team_f and team_f.lower() not in (ev.get("team_name") or ev.get("team_id") or "").lower():
            continue
        if owner_f and owner_f.lower() not in (ev.get("owner_name") or "").lower():
            continue
        if emp_f and emp_f.lower() not in (ev.get("employee_name") or "").lower():
            continue
        if sla_f:
            computed_sla = _compute_sla_label(ev.get("sla_due_at"), now=now_dt)
            if computed_sla.lower() != sla_f.lower():
                continue

        if from_dt or to_dt:
            created = ev.get("created_at")
            if isinstance(created, str):
                try:
                    created = datetime.fromisoformat(created.replace("Z", "+00:00"))
                except ValueError:
                    created = None
            if not created:
                continue
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            if from_dt and created < from_dt:
                continue
            if to_dt and created > to_dt:
                continue

        structured_matches.append(ev)

    has_structured = any([status_f, sev_f, proc_f, sop_f, sla_f, team_f, owner_f, emp_f, date_from, date_to])

    scored: List[Tuple[int, Dict[str, Any]]] = []
    for ev in structured_matches:
        title_text = (ev.get("title") or "").lower()
        desc_text = (ev.get("description") or "").lower()
        meta_text = " ".join([
            str(ev.get("event_number") or ""),
            str(ev.get("process_id") or ""),
            str(ev.get("error_type_id") or ""),
            str(ev.get("sop_id") or ""),
            str(ev.get("root_cause") or ""),
            str(ev.get("employee_name") or ""),
            str(ev.get("owner_name") or ""),
            str(ev.get("team_name") or ""),
            str(ev.get("expected_outcome") or ""),
            str(ev.get("actual_outcome") or ""),
        ]).lower()
        full_text = f"{title_text} {desc_text} {meta_text}"

        if not keywords:
            item_copy = dict(ev)
            item_copy["relevance_score"] = 100
            item_copy["matched_terms"] = []
            scored.append((100, item_copy))
            continue

        matched_terms = [kw for kw in keywords if kw in full_text]
        if not matched_terms and not has_structured:
            continue

        # Score weighted toward title matches + ratio of matched keywords
        title_hits = sum(1 for kw in keywords if kw in title_text)
        ratio = len(matched_terms) / max(len(keywords), 1)
        base_score = int(round(ratio * 75 + (title_hits / max(len(keywords), 1)) * 25))
        if has_structured and not matched_terms:
            base_score = 45  # Matched all structured filters, keyword wasn't found verbatim

        item_copy = dict(ev)
        item_copy["relevance_score"] = min(100, max(1, base_score))
        item_copy["matched_terms"] = matched_terms
        scored.append((item_copy["relevance_score"], item_copy))

    # If keywords existed + structured filters existed, prefer items with keyword hits first
    scored.sort(key=lambda pair: pair[0], reverse=True)
    return [item for _, item in scored]
