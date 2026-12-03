from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.database import get_db
from app.api.deps.auth import get_current_user
from app.schemas.auth import AuthContext
from app.api.deps.idempotency import get_idempotency_key
from app.schemas.workflows import RebuttalCreate, DecisionCreate, IdempotencyResponse
from app.services.workflow_service import WorkflowService
from app.services.quality_event_service import QualityEventService
from app.services.audit_service import AuditService
from app.services.timeline_service import TimelineService
from app.services.outbox_service import OutboxService
from app.services.notification_service import NotificationService, send_email_background_task

router = APIRouter(prefix="/projects/{project_id}/quality-events/{event_id}/rebuttal", tags=["Rebuttals"])

def get_workflow_service():
    # Helper to instantiate WorkflowService
    event_service = QualityEventService()
    audit_service = AuditService()
    timeline_service = TimelineService()
    outbox_service = OutboxService()
    return WorkflowService(event_service, audit_service, timeline_service, outbox_service)

@router.post("", response_model=IdempotencyResponse, status_code=status.HTTP_201_CREATED)
async def submit_rebuttal(
    project_id: str,
    event_id: str,
    payload: RebuttalCreate,
    auth: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    idempotency_key: str = Depends(get_idempotency_key),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    if project_id not in auth.accessible_projects:
        raise HTTPException(status_code=403, detail="Project access denied")
        
    from app.repositories.quality_event_repository import QualityEventRepository
    event_repo = QualityEventRepository()
    event = await event_repo.get(db, event_id, project_id=project_id)
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found")

    result = await workflow_service.submit_rebuttal(
        session=db,
        event=event,
        category=payload.category,
        explanation=payload.explanation,
        evidence_files=payload.evidence_files,
        actor_id=auth.qems_user_id,
        idempotency_key=idempotency_key
    )
    
    await db.commit()
    return IdempotencyResponse(data=result)

@router.post("/decision", response_model=IdempotencyResponse, status_code=status.HTTP_201_CREATED)
async def submit_decision(
    project_id: str,
    event_id: str,
    payload: DecisionCreate,
    background_tasks: BackgroundTasks,
    auth: AuthContext = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    idempotency_key: str = Depends(get_idempotency_key),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    if project_id not in auth.accessible_projects:
        raise HTTPException(status_code=403, detail="Project access denied")

    from app.repositories.quality_event_repository import QualityEventRepository
    event_repo = QualityEventRepository()
    event = await event_repo.get(db, event_id, project_id=project_id)
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found")

    result = await workflow_service.submit_decision(
        session=db,
        event=event,
        decision=payload.decision,
        rationale=payload.rationale,
        actor_id=auth.qems_user_id,
        expected_version=payload.expected_version,
        idempotency_key=idempotency_key
    )
    
    await db.commit()

    # Notify ONLY the Employee Evaluated about the QA adjudication outcome
    try:
        evaluator_name = auth.user_name or auth.user_email or "QA Evaluator"
        notif_service = NotificationService(outbox_service=workflow_service.outbox_service)
        new_status = result.get("new_status", event.status)
        email_payload = await notif_service.notify_evaluated_employee(
            session=db,
            event=event,
            tenant_id=auth.qems_tenant_id,
            evaluator_name=evaluator_name,
            heading=f"Evaluation Decision Recorded: {payload.decision}",
            intro=f"{evaluator_name} recorded an adjudication decision ({payload.decision}) on Quality Event {event.event_number}.",
            action_note=f"Current status is now '{new_status}'. Open Probare to review the QA rationale and any next steps.",
            in_app_title=f"Decision Recorded • {event.event_number} ({payload.decision})",
            in_app_body=(
                f"Decision by {evaluator_name}: {payload.decision} (Status: {new_status}). "
                f"Rationale: {(payload.rationale or '')[:180]}"
            ),
            notification_type="EVALUATION_DECISION",
            details=f"Decision: {payload.decision}\nRationale: {payload.rationale}",
            email_subject=f"[Probare] Decision on {event.event_number}: {payload.decision}",
        )
        await db.commit()
        if email_payload:
            background_tasks.add_task(send_email_background_task, email_payload)
    except Exception as notif_err:
        import logging
        logging.getLogger(__name__).warning(f"Decision notification failed (non-fatal): {notif_err}")

    return IdempotencyResponse(data=result)
