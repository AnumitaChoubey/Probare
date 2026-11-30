from typing import Any, Dict, List, Optional, Tuple
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.api.deps.auth import get_current_user
from app.core.database import get_db
from app.models.core import User
from app.models.integration import AuditEvent
from app.models.quality import (
    CorrectiveAction,
    Decision,
    EffectivenessReview,
    Evidence,
    QualityEvent,
    Rebuttal,
    ReopenEvent,
    RootCause,
)
from app.schemas.auth import AuthContext

router = APIRouter(prefix="/projects/{project_id}/audit-trail", tags=["Audit"])

# Maps AuditEvent.entity_type -> (ModelClass, label formatter)
_CHILD_ENTITY_MODELS = {
    "Evidence": (Evidence, lambda r: r.file_name or r.title or "Evidence File"),
    "Rebuttal": (Rebuttal, lambda r: f"Rebuttal ({r.category})" if r.category else "Rebuttal"),
    "Decision": (Decision, lambda r: f"Decision: {r.outcome}" if r.outcome else "Decision"),
    "RootCause": (RootCause, lambda r: f"RCA ({r.primary_category})" if r.primary_category else "Root Cause"),
    "CorrectiveAction": (CorrectiveAction, lambda r: r.title or "Corrective Action"),
    "EffectivenessReview": (EffectivenessReview, lambda r: f"Effectiveness: {r.decision}" if r.decision else "Effectiveness Review"),
    "ReopenEvent": (ReopenEvent, lambda r: f"Reopened ({r.previous_status})" if r.previous_status else "Reopened"),
}


async def _load_quality_event_map(
    db: AsyncSession, event_ids: set[str]
) -> Dict[str, Tuple[str, str]]:
    if not event_ids:
        return {}
    rows = (
        await db.execute(
            select(QualityEvent.id, QualityEvent.event_number, QualityEvent.title).where(
                QualityEvent.id.in_(event_ids)
            )
        )
    ).all()
    out: Dict[str, Tuple[str, str]] = {}
    for eid, ev_num, title in rows:
        code = ev_num or f"QE-{str(eid)[:5].upper()}"
        out[eid] = (code, title or "Quality Event")
    return out


async def _resolve_audit_metadata(
    db: AsyncSession, events: List[AuditEvent]
) -> tuple[Dict[str, Tuple[str, Optional[str]]], Dict[Tuple[str, str], Dict[str, Optional[str]]]]:
    actor_ids = {e.actor_id for e in events if e.actor_id and e.actor_id not in ("system", "sla_worker")}
    users_map: Dict[str, Tuple[str, Optional[str]]] = {}
    if actor_ids:
        u_rows = (
            await db.execute(select(User.id, User.name, User.email).where(User.id.in_(actor_ids)))
        ).all()
        for uid, uname, uemail in u_rows:
            users_map[uid] = (uname or uemail or uid[:8], uemail)

    qe_ids = {
        e.entity_id
        for e in events
        if e.entity_type in ("QualityEvent", "quality_error") and e.entity_id
    }

    child_records: Dict[Tuple[str, str], Tuple[Optional[str], str]] = {}
    for etype, (model_cls, label_fn) in _CHILD_ENTITY_MODELS.items():
        ids = {e.entity_id for e in events if e.entity_type == etype and e.entity_id}
        if not ids:
            continue
        rows = (await db.execute(select(model_cls).where(model_cls.id.in_(ids)))).scalars().all()
        for row in rows:
            parent_qe_id = getattr(row, "quality_event_id", None)
            if parent_qe_id:
                qe_ids.add(parent_qe_id)
            child_records[(etype, row.id)] = (parent_qe_id, label_fn(row))

    qe_map = await _load_quality_event_map(db, qe_ids)

    entity_meta: Dict[Tuple[str, str], Dict[str, Optional[str]]] = {}
    for e in events:
        key = (e.entity_type, e.entity_id)
        if key in entity_meta:
            continue

        if e.entity_type in ("QualityEvent", "quality_error"):
            code, title = qe_map.get(e.entity_id, (f"QE-{str(e.entity_id)[:5].upper()}", "Quality Event"))
            entity_meta[key] = {
                "entity_display_id": code,
                "entity_label": title,
                "event_id": e.entity_id if e.entity_id in qe_map else None,
                "event_number": code,
            }
        elif key in child_records:
            parent_qe_id, label = child_records[key]
            parent_code = qe_map.get(parent_qe_id, (None, None))[0] if parent_qe_id else None
            entity_meta[key] = {
                "entity_display_id": parent_code or f"{e.entity_type[:3].upper()}-{str(e.entity_id)[:5].upper()}",
                "entity_label": label,
                "event_id": parent_qe_id,
                "event_number": parent_code,
            }
        else:
            entity_meta[key] = {
                "entity_display_id": f"{str(e.entity_type)[:3].upper()}-{str(e.entity_id)[:5].upper()}",
                "entity_label": e.entity_type,
                "event_id": None,
                "event_number": None,
            }

    return users_map, entity_meta


@router.get("")
async def get_audit_trail(
    project_id: str,
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    actor_id: Optional[str] = None,
    action: Optional[str] = None,
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    auth: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Retrieves the audit trail for a given project, optionally filtered by entity or actor."""
    if project_id not in auth.accessible_projects:
        raise HTTPException(status_code=403, detail="Project access denied")

    stmt = select(AuditEvent).filter_by(tenant_id=auth.qems_tenant_id, project_id=project_id)

    if entity_type:
        stmt = stmt.filter_by(entity_type=entity_type)
    if entity_id:
        stmt = stmt.filter_by(entity_id=entity_id)
    if actor_id:
        stmt = stmt.filter_by(actor_id=actor_id)
    if action:
        stmt = stmt.filter_by(action=action)
        
    stmt = stmt.order_by(AuditEvent.created_at.desc()).limit(limit).offset(offset)
    
    events = list((await db.execute(stmt)).scalars().all())
    users_map, entity_meta = await _resolve_audit_metadata(db, events)

    out: List[Dict[str, Any]] = []
    for event in events:
        if event.actor_id in ("system", "sla_worker"):
            actor_name, actor_email = ("System (Automated)", None)
        else:
            actor_name, actor_email = users_map.get(
                event.actor_id, (f"User ({str(event.actor_id)[:6]})", None)
            )
        meta = entity_meta.get((event.entity_type, event.entity_id), {})
        out.append({
            "id": event.id,
            "entity_type": event.entity_type,
            "entity_id": event.entity_id,
            "entity_display_id": meta.get("entity_display_id") or event.entity_id,
            "entity_label": meta.get("entity_label"),
            "event_id": meta.get("event_id"),
            "event_number": meta.get("event_number"),
            "action": event.action,
            "actor_id": event.actor_id,
            "actor_name": actor_name,
            "actor_email": actor_email,
            "old_value": event.old_value,
            "new_value": event.new_value,
            "reason": event.reason,
            "timestamp": event.created_at.isoformat() if event.created_at else None,
        })

    return out
