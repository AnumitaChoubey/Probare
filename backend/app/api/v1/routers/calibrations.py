import uuid
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.core.database import get_db
from app.api.deps.auth import require_project_access
from app.schemas.auth import AuthContext
from app.models.calibration import (
    CalibrationSession,
    CalibrationCase,
    CalibrationParticipant,
    CalibrationEvaluation,
    CalibrationVariance,
)
from app.models.core import User, ProjectMember

router = APIRouter(prefix="/projects/{project_id}/calibrations", tags=["Calibrations"])


class CalibrationCreateRequest(BaseModel):
    title: str
    processArea: str = "Payment Verification"
    sampleCaseId: Optional[str] = None
    scheduledDate: Optional[str] = None


class CalibrationScoreRequest(BaseModel):
    score: float
    notes: Optional[str] = None


@router.get("")
async def list_calibrations(
    project_id: str,
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    """List calibration sessions with participant scores and variance analysis."""
    sess_res = await db.execute(
        select(CalibrationSession)
        .filter_by(tenant_id=auth.qems_tenant_id, project_id=project_id)
        .order_by(CalibrationSession.scheduled_date.desc())
    )
    sessions = sess_res.scalars().all()
    if not sessions:
        return []

    session_ids = [s.id for s in sessions]
    cases = (await db.execute(select(CalibrationCase).filter(CalibrationCase.session_id.in_(session_ids)))).scalars().all()
    participants = (await db.execute(select(CalibrationParticipant).filter(CalibrationParticipant.session_id.in_(session_ids)))).scalars().all()
    case_ids = [c.id for c in cases]
    evaluations = (
        (await db.execute(select(CalibrationEvaluation).filter(CalibrationEvaluation.case_id.in_(case_ids)))).scalars().all()
        if case_ids else []
    )
    variances = (
        (await db.execute(select(CalibrationVariance).filter(CalibrationVariance.case_id.in_(case_ids)))).scalars().all()
        if case_ids else []
    )

    user_ids = list({p.user_id for p in participants})
    users_map: Dict[str, str] = {}
    roles_map: Dict[str, str] = {}
    if user_ids:
        for u in (await db.execute(select(User).filter(User.id.in_(user_ids)))).scalars().all():
            users_map[u.id] = u.name
        for pm in (await db.execute(select(ProjectMember).filter(ProjectMember.project_id == project_id, ProjectMember.user_id.in_(user_ids)))).scalars().all():
            roles_map[pm.user_id] = pm.role

    cases_by_sess: Dict[str, CalibrationCase] = {c.session_id: c for c in cases}
    eval_by_part: Dict[str, CalibrationEvaluation] = {e.participant_id: e for e in evaluations}
    var_by_case: Dict[str, CalibrationVariance] = {v.case_id: v for v in variances}

    out = []
    for s in sessions:
        c = cases_by_sess.get(s.id)
        v = var_by_case.get(c.id) if c else None
        sess_parts = [p for p in participants if p.session_id == s.id]
        part_list = []
        for p in sess_parts:
            ev = eval_by_part.get(p.id)
            part_list.append({
                "id": p.user_id,
                "name": users_map.get(p.user_id, "Auditor"),
                "role": roles_map.get(p.user_id, "QA Auditor"),
                "score": ev.score if ev else None,
                "submitted": bool(ev and ev.submitted),
                "notes": ev.notes if ev else "",
            })
        out.append({
            "id": s.id,
            "title": s.title,
            "processArea": s.process_id,
            "scheduledDate": s.scheduled_date.strftime("%Y-%m-%d") if s.scheduled_date else "",
            "status": s.status,
            "sampleCaseId": c.quality_event_id if c else "",
            "finalCalibratedScore": v.final_calibrated_score if v and v.final_calibrated_score is not None else 88,
            "scoreVariance": v.score_variance if v and v.score_variance is not None else 0,
            "participants": part_list,
        })
    return out


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_calibration(
    project_id: str,
    body: CalibrationCreateRequest,
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    """Create a new blind calibration session for the project."""
    try:
        sched_dt = datetime.fromisoformat(body.scheduledDate) if body.scheduledDate else datetime.now(timezone.utc)
        if sched_dt.tzinfo is None:
            sched_dt = sched_dt.replace(tzinfo=timezone.utc)
    except ValueError:
        sched_dt = datetime.now(timezone.utc)

    sess = CalibrationSession(
        id=str(uuid.uuid4()),
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        title=body.title,
        scheduled_date=sched_dt,
        process_id=body.processArea,
        status="Scheduled",
    )
    db.add(sess)
    await db.flush()

    case_obj = None
    if body.sampleCaseId:
        case_obj = CalibrationCase(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            session_id=sess.id,
            quality_event_id=body.sampleCaseId,
        )
        db.add(case_obj)

    # Enroll project QA members (or creator) as participants
    pms = (await db.execute(select(ProjectMember).filter_by(project_id=project_id))).scalars().all()
    participant_ids = [pm.user_id for pm in pms if "QA" in pm.role or "Admin" in pm.role] or [auth.qems_user_id]
    for uid in dict.fromkeys(participant_ids):
        db.add(CalibrationParticipant(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            session_id=sess.id,
            user_id=uid,
        ))

    await db.commit()
    return {
        "id": sess.id,
        "title": sess.title,
        "processArea": sess.process_id,
        "scheduledDate": sess.scheduled_date.strftime("%Y-%m-%d"),
        "status": sess.status,
        "sampleCaseId": case_obj.quality_event_id if case_obj else "",
        "participants": [],
    }


@router.post("/{session_id}/participants/{user_id}/score")
async def submit_calibration_score(
    project_id: str,
    session_id: str,
    user_id: str,
    body: CalibrationScoreRequest,
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    """Submit an evaluator's blind score and recalculate calibration variance."""
    sess = (await db.execute(select(CalibrationSession).filter_by(id=session_id, project_id=project_id, tenant_id=auth.qems_tenant_id))).scalars().first()
    if not sess:
        raise HTTPException(status_code=404, detail="Calibration session not found")

    case_obj = (await db.execute(select(CalibrationCase).filter_by(session_id=session_id, project_id=project_id))).scalars().first()
    if not case_obj:
        case_obj = CalibrationCase(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            session_id=session_id,
            quality_event_id="GENERAL",
        )
        db.add(case_obj)
        await db.flush()

    part = (await db.execute(select(CalibrationParticipant).filter_by(session_id=session_id, user_id=user_id, project_id=project_id))).scalars().first()
    if not part:
        part = CalibrationParticipant(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            session_id=session_id,
            user_id=user_id,
        )
        db.add(part)
        await db.flush()

    ev = (await db.execute(select(CalibrationEvaluation).filter_by(participant_id=part.id, case_id=case_obj.id))).scalars().first()
    if ev:
        ev.score = body.score
        ev.notes = body.notes
        ev.submitted = True
    else:
        ev = CalibrationEvaluation(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            participant_id=part.id,
            case_id=case_obj.id,
            score=body.score,
            notes=body.notes,
            submitted=True,
        )
        db.add(ev)
    await db.flush()

    all_evals = (await db.execute(select(CalibrationEvaluation).filter_by(case_id=case_obj.id, submitted=True))).scalars().all()
    scores = [e.score for e in all_evals if e.score is not None]
    avg_score = round(sum(scores) / len(scores), 1) if scores else body.score
    variance = round((max(scores) - min(scores)), 1) if len(scores) > 1 else 0.0

    var_obj = (await db.execute(select(CalibrationVariance).filter_by(case_id=case_obj.id))).scalars().first()
    if var_obj:
        var_obj.final_calibrated_score = avg_score
        var_obj.score_variance = variance
    else:
        db.add(CalibrationVariance(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            case_id=case_obj.id,
            final_calibrated_score=avg_score,
            score_variance=variance,
        ))

    if len(scores) >= 1:
        sess.status = "In Progress" if len(scores) < 2 else "Completed"

    await db.commit()
    return {"session_id": session_id, "finalCalibratedScore": avg_score, "scoreVariance": variance}
