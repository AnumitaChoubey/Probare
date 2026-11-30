import re
import uuid
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.api.deps.auth import require_project_access
from app.core.database import get_db
from app.models.calibration import (
    CalibrationCase,
    CalibrationEvaluation,
    CalibrationParticipant,
    CalibrationSession,
    CalibrationVariance,
)
from app.models.core import ProjectMember, User
from app.models.quality import QualityEvent
from app.schemas.auth import AuthContext

router = APIRouter(prefix="/projects/{project_id}/calibrations", tags=["Calibrations"])

_CAL_CODE_PATTERN = re.compile(r"^CAL-(\d+)$", re.IGNORECASE)


class CalibrationCreateRequest(BaseModel):
    title: str
    processArea: str = "Payment Verification"
    sampleCaseId: Optional[str] = None
    scheduledDate: Optional[str] = None
    participantIds: Optional[List[str]] = None


class CalibrationScoreRequest(BaseModel):
    score: float = Field(..., ge=0, le=100)
    notes: Optional[str] = None


class CalibrationConsensusRequest(BaseModel):
    decisionRationale: str


def _format_session_code(s: CalibrationSession) -> str:
    return s.session_code or f"CAL-{str(s.id)[:5].upper()}"


async def next_calibration_code(db: AsyncSession) -> str:
    """Return next sequential readable calibration code (CAL-10001, CAL-10002, ...)."""
    res = await db.execute(select(CalibrationSession.session_code))
    max_num = 10000
    for raw in res.scalars().all():
        if not raw:
            continue
        match = _CAL_CODE_PATTERN.match(str(raw).strip())
        if match:
            max_num = max(max_num, int(match.group(1)))
    return f"CAL-{max_num + 1}"


async def _serialize_sessions(
    db: AsyncSession, project_id: str, sessions: List[CalibrationSession]
) -> List[dict]:
    if not sessions:
        return []

    session_ids = [s.id for s in sessions]
    cases = (
        await db.execute(select(CalibrationCase).filter(CalibrationCase.session_id.in_(session_ids)))
    ).scalars().all()
    participants = (
        await db.execute(
            select(CalibrationParticipant).filter(CalibrationParticipant.session_id.in_(session_ids))
        )
    ).scalars().all()
    case_ids = [c.id for c in cases]
    evaluations = (
        (
            await db.execute(
                select(CalibrationEvaluation).filter(CalibrationEvaluation.case_id.in_(case_ids))
            )
        )
        .scalars()
        .all()
        if case_ids
        else []
    )
    variances = (
        (
            await db.execute(
                select(CalibrationVariance).filter(CalibrationVariance.case_id.in_(case_ids))
            )
        )
        .scalars()
        .all()
        if case_ids
        else []
    )

    user_ids = list({p.user_id for p in participants})
    users_map: Dict[str, str] = {}
    roles_map: Dict[str, str] = {}
    if user_ids:
        for u in (await db.execute(select(User).filter(User.id.in_(user_ids)))).scalars().all():
            users_map[u.id] = u.name
        for pm in (
            await db.execute(
                select(ProjectMember).filter(
                    ProjectMember.project_id == project_id, ProjectMember.user_id.in_(user_ids)
                )
            )
        ).scalars().all():
            roles_map[pm.user_id] = pm.role

    qe_ids = list({c.quality_event_id for c in cases if c.quality_event_id and c.quality_event_id != "GENERAL"})
    qe_map: Dict[str, Tuple[str, str]] = {}
    if qe_ids:
        for qid, ev_num, qtitle in (
            await db.execute(
                select(QualityEvent.id, QualityEvent.event_number, QualityEvent.title).filter(
                    QualityEvent.id.in_(qe_ids)
                )
            )
        ).all():
            qe_map[qid] = (ev_num or f"QE-{str(qid)[:5].upper()}", qtitle or "")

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
                "score": ev.score if ev and ev.submitted else None,
                "submitted": bool(ev and ev.submitted),
                "notes": ev.notes if ev else "",
            })

        sample_id = c.quality_event_id if c else ""
        sample_num, sample_title = qe_map.get(
            sample_id,
            (f"QE-{str(sample_id)[:5].upper()}" if sample_id and sample_id != "GENERAL" else "", ""),
        )

        out.append({
            "id": s.id,
            "sessionCode": _format_session_code(s),
            "title": s.title,
            "processArea": s.process_id,
            "scheduledDate": s.scheduled_date.strftime("%Y-%m-%d") if s.scheduled_date else "",
            "status": s.status,
            "sampleCaseId": sample_id,
            "sampleCaseNumber": sample_num,
            "sampleCaseTitle": sample_title,
            "finalCalibratedScore": v.final_calibrated_score if v and v.final_calibrated_score is not None else None,
            "scoreVariance": v.score_variance if v and v.score_variance is not None else None,
            "decisionRationale": v.decision_rationale if v else None,
            "participants": part_list,
        })
    return out


@router.get("")
async def list_calibrations(
    project_id: str,
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    """List calibration sessions with participant scores, readable codes, and variance analysis."""
    sess_res = await db.execute(
        select(CalibrationSession)
        .filter_by(tenant_id=auth.qems_tenant_id, project_id=project_id)
        .order_by(CalibrationSession.created_at.desc(), CalibrationSession.scheduled_date.desc())
    )
    sessions = list(sess_res.scalars().all())
    return await _serialize_sessions(db, project_id, sessions)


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

    session_code = await next_calibration_code(db)
    sess = CalibrationSession(
        id=str(uuid.uuid4()),
        session_code=session_code,
        tenant_id=auth.qems_tenant_id,
        project_id=project_id,
        title=(body.title or "").strip() or f"{body.processArea} Blind Calibration",
        scheduled_date=sched_dt,
        process_id=body.processArea,
        status="Scheduled",
    )
    db.add(sess)
    await db.flush()

    if body.sampleCaseId:
        case_obj = CalibrationCase(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            session_id=sess.id,
            quality_event_id=body.sampleCaseId,
        )
        db.add(case_obj)

    pms = (await db.execute(select(ProjectMember).filter_by(project_id=project_id))).scalars().all()
    if body.participantIds:
        allowed_ids = {pm.user_id for pm in pms}
        participant_ids = [uid for uid in body.participantIds if uid in allowed_ids] or [auth.qems_user_id]
    else:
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
    serialized = await _serialize_sessions(db, project_id, [sess])
    return serialized[0]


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
    sess = (
        await db.execute(
            select(CalibrationSession).filter_by(
                id=session_id, project_id=project_id, tenant_id=auth.qems_tenant_id
            )
        )
    ).scalars().first()
    if not sess:
        raise HTTPException(status_code=404, detail="Calibration session not found")

    case_obj = (
        await db.execute(select(CalibrationCase).filter_by(session_id=session_id, project_id=project_id))
    ).scalars().first()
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

    part = (
        await db.execute(
            select(CalibrationParticipant).filter_by(
                session_id=session_id, user_id=user_id, project_id=project_id
            )
        )
    ).scalars().first()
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

    ev = (
        await db.execute(
            select(CalibrationEvaluation).filter_by(participant_id=part.id, case_id=case_obj.id)
        )
    ).scalars().first()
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

    all_parts = (
        await db.execute(select(CalibrationParticipant).filter_by(session_id=session_id, project_id=project_id))
    ).scalars().all()
    all_evals = (
        await db.execute(select(CalibrationEvaluation).filter_by(case_id=case_obj.id, submitted=True))
    ).scalars().all()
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

    if len(scores) > 0:
        sess.status = "Completed" if len(scores) >= len(all_parts) else "In Progress"

    await db.commit()
    return {
        "session_id": session_id,
        "status": sess.status,
        "finalCalibratedScore": avg_score,
        "scoreVariance": variance,
    }


@router.patch("/{session_id}/consensus")
async def save_calibration_consensus(
    project_id: str,
    session_id: str,
    body: CalibrationConsensusRequest,
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    """Save the team's alignment consensus rationale for a calibration session."""
    sess = (
        await db.execute(
            select(CalibrationSession).filter_by(
                id=session_id, project_id=project_id, tenant_id=auth.qems_tenant_id
            )
        )
    ).scalars().first()
    if not sess:
        raise HTTPException(status_code=404, detail="Calibration session not found")

    case_obj = (
        await db.execute(select(CalibrationCase).filter_by(session_id=session_id, project_id=project_id))
    ).scalars().first()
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

    var_obj = (await db.execute(select(CalibrationVariance).filter_by(case_id=case_obj.id))).scalars().first()
    rationale = body.decisionRationale.strip()
    if var_obj:
        var_obj.decision_rationale = rationale
    else:
        db.add(CalibrationVariance(
            id=str(uuid.uuid4()),
            tenant_id=auth.qems_tenant_id,
            project_id=project_id,
            case_id=case_obj.id,
            decision_rationale=rationale,
        ))

    await db.commit()
    return {"session_id": session_id, "decisionRationale": rationale}


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_calibration(
    project_id: str,
    session_id: str,
    auth: AuthContext = Depends(require_project_access),
    db: AsyncSession = Depends(get_db),
):
    """Delete a calibration session."""
    if "System Administrator" not in auth.roles and "Platform Admin" not in auth.roles and "QA Manager" not in auth.roles:
        raise HTTPException(status_code=403, detail="Admin or QA Manager role required to delete sessions")

    sess = (
        await db.execute(
            select(CalibrationSession).filter_by(
                id=session_id, project_id=project_id, tenant_id=auth.qems_tenant_id
            )
        )
    ).scalars().first()
    if not sess:
        raise HTTPException(status_code=404, detail="Calibration session not found")

    await db.delete(sess)
    await db.commit()
    return None
