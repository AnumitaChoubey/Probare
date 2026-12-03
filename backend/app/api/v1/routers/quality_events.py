from fastapi import APIRouter, BackgroundTasks, Depends, Query, Path, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional, List
from datetime import datetime

from app.core.database import get_db
from app.api.deps.auth import get_current_user, require_permissions, require_project_access
from app.schemas.auth import AuthContext
from app.schemas.quality_event import (
    QualityEventCreate, 
    QualityEventUpdate, 
    QualityEventResponse, 
    QualityEventList, 
    QualityEventTransition,
    NLSearchRequest,
    NLSearchResponse,
)
from app.services.quality_event_service import QualityEventService
from app.services.workflow_service import WorkflowService
from app.services.notification_service import NotificationService, send_email_background_task
from app.services.audit_service import AuditService
from app.services.timeline_service import TimelineService
from app.services.outbox_service import OutboxService
from app.api.deps.rate_limiter import RateLimiter

router = APIRouter()

# Dependency to construct the WorkflowService
def get_workflow_service() -> WorkflowService:
    return WorkflowService(
        event_service=QualityEventService(),
        audit_service=AuditService(),
        timeline_service=TimelineService(),
        outbox_service=OutboxService()
    )

@router.post(
    "/{project_id}/quality-events",
    response_model=QualityEventResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[
        Depends(require_permissions(["CREATE_QUALITY_EVENT"])),
        Depends(RateLimiter(times=10, seconds=60))
    ]
)
async def create_quality_event(
    event_in: QualityEventCreate,
    background_tasks: BackgroundTasks,
    project_id: str = Path(...),
    auth_context: AuthContext = Depends(require_project_access),
    session: AsyncSession = Depends(get_db),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    """
    Create a new Quality Event in Draft state.
    """
    import uuid
    from sqlalchemy.future import select
    from app.models.core import Team
    from datetime import datetime, timezone, timedelta

    def is_valid_uuid(val):
        try:
            uuid.UUID(str(val))
            return True
        except (ValueError, TypeError):
            return False

    explicit_evaluated_user_id = event_in.employee_id if is_valid_uuid(event_in.employee_id) else None
    employee_id = explicit_evaluated_user_id or auth_context.qems_user_id
    owner_id = event_in.owner_id if is_valid_uuid(event_in.owner_id) else auth_context.qems_user_id
    
    # Resolve team_id by UUID or by team name, falling back to tenant default team
    team_id = event_in.team_id
    if not is_valid_uuid(team_id):
        if team_id and isinstance(team_id, str) and team_id.strip():
            team_res = await session.execute(select(Team).filter_by(tenant_id=auth_context.qems_tenant_id, name=team_id.strip()))
            team = team_res.scalars().first()
            if not team:
                team = Team(id=str(uuid.uuid4()), tenant_id=auth_context.qems_tenant_id, name=team_id.strip())
                session.add(team)
                await session.flush()
            team_id = team.id
        else:
            team_res = await session.execute(select(Team).filter_by(tenant_id=auth_context.qems_tenant_id))
            team = team_res.scalars().first()
            if not team:
                team = Team(id=str(uuid.uuid4()), tenant_id=auth_context.qems_tenant_id, name="Default Team")
                session.add(team)
                await session.flush()
            team_id = team.id

    # Default sub_process_id if not provided
    sub_process_id = event_in.sub_process_id or "General"
    process_id = event_in.process_id or "General"
    error_type_id = event_in.error_type_id or "Unclassified"
    sop_id = event_in.sop_id or "SOP-GEN-001"

    event_number = await workflow_service.event_service.next_event_number(session)

    event = workflow_service.event_service.create_event(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        project_id=project_id,
        title=event_in.title,
        description=event_in.description or "",
        employee_id=employee_id,
        team_id=team_id,
        process_id=process_id,
        sub_process_id=sub_process_id,
        error_type_id=error_type_id,
        sop_id=sop_id,
        severity=event_in.severity,
        owner_id=owner_id,
        created_by_id=auth_context.qems_user_id,
        customer_impact=event_in.customer_impact or "None",
        financial_impact=event_in.financial_impact,
        compliance_impact=event_in.compliance_impact,
        expected_outcome=event_in.expected_outcome,
        actual_outcome=event_in.actual_outcome,
        event_number=event_number,
    )
    
    await session.flush()

    # If client requests immediate Logged status (e.g. Fast Entry modal), transition Draft -> Logged so SLA starts
    if event_in.status == "Logged":
        await workflow_service.transition_event(
            session=session,
            event=event,
            target_state="Logged",
            actor_id=auth_context.qems_user_id,
            expected_version=event.version,
            reason="Initial quality event submission"
        )

    await session.commit()
    await session.refresh(event)
    
    # Notify ONLY the Employee Evaluated (in-app + email), never the creator/owner or others
    if explicit_evaluated_user_id:
        try:
            evaluator_name = auth_context.user_name or auth_context.user_email or "QA Evaluator"
            notif_service = NotificationService(outbox_service=workflow_service.outbox_service)
            email_payload = await notif_service.notify_evaluated_employee(
                session=session,
                event=event,
                tenant_id=auth_context.qems_tenant_id,
                evaluator_name=evaluator_name,
                heading="New Quality Evaluation Finding",
                intro=f"{evaluator_name} logged a new quality evaluation finding with you listed as the Employee Evaluated.",
                action_note="Open this Quality Event in Probare to review the finding details or submit a formal rebuttal within the 24-hour SLA window.",
                in_app_title=f"Quality Error Logged • {event.event_number} ({event.severity})",
                in_app_body=(
                    f"Evaluated by {evaluator_name}: \"{event.title}\" "
                    f"in {event.process_id} ({event.sop_id}). Status: {event.status}. "
                    f"Open to review details or submit a rebuttal within 24h."
                ),
                notification_type="EVALUATION_LOGGED",
                email_subject=f"[Probare] Quality Error Evaluation ({event.event_number}): {event.title}",
            )
            await session.commit()
            if email_payload:
                background_tasks.add_task(send_email_background_task, email_payload)
        except Exception as notif_err:
            import logging
            logging.getLogger(__name__).warning(f"Notification creation failed (non-fatal): {notif_err}")

    enriched = await workflow_service.event_service.enrich_events(session, [event])
    return enriched[0]

@router.get(
    "/{project_id}/quality-events",
    response_model=QualityEventList,
    dependencies=[Depends(require_permissions(["VIEW_QUALITY_EVENT"]))]
)
async def list_quality_events(
    project_id: str = Path(...),
    skip: int = Query(0, ge=0), # Keep for backward compatibility
    limit: int = Query(50, ge=1, le=100),
    cursor: Optional[datetime] = Query(None, description="Cursor for pagination (created_at)"),
    status_filter: Optional[str] = Query(None, alias="status"),
    severity: Optional[str] = None,
    assigned_to_me: Optional[bool] = Query(False),
    created_by_me: Optional[bool] = Query(False),
    involving_me: Optional[bool] = Query(False),
    awaiting_my_review: Optional[bool] = Query(False),
    auth_context: AuthContext = Depends(require_project_access),
    session: AsyncSession = Depends(get_db),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    """
    List quality events with pagination and filtering.
    Prefers cursor pagination for scale, falls back to skip/limit if cursor is omitted.
    """
    filters = {}
    if status_filter:
        filters["status"] = status_filter
    if severity:
        filters["severity"] = severity
    
    # Workspace role filters
    filters["user_id"] = auth_context.qems_user_id
    if assigned_to_me:
        filters["assigned_to_me"] = True
    if created_by_me:
        filters["created_by_me"] = True
    if involving_me:
        filters["involving_me"] = True
    if awaiting_my_review:
        filters["awaiting_my_review"] = True
        
    events, total, next_cursor = await workflow_service.event_service.list_events(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        project_id=project_id,
        filters=filters,
        skip=skip,
        limit=limit,
        cursor=cursor,
        auth_context=auth_context
    )
    
    enriched_items = await workflow_service.event_service.enrich_events(session, events)
    return QualityEventList(
        items=enriched_items,
        total=total,
        page=(skip // limit) + 1,
        size=len(enriched_items),
        next_cursor=next_cursor
    )


@router.post(
    "/{project_id}/quality-events/nl-search",
    response_model=NLSearchResponse,
    dependencies=[Depends(require_permissions(["VIEW_QUALITY_EVENT"]))]
)
async def natural_language_search_quality_events(
    search_in: NLSearchRequest,
    project_id: str = Path(...),
    auth_context: AuthContext = Depends(require_project_access),
    session: AsyncSession = Depends(get_db),
    workflow_service: WorkflowService = Depends(get_workflow_service),
):
    """
    Interpret a plain-English query into structured criteria + keyword relevance ranking,
    strictly scoped to the current project and the caller's RBAC data scope.
    """
    from sqlalchemy.future import select
    from app.models.core import Project
    from app.core.config import settings
    from app.services.nl_search_service import interpret_nl_search, rank_and_filter_events

    events, _, _ = await workflow_service.event_service.list_events(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        project_id=project_id,
        filters={"user_id": auth_context.qems_user_id},
        skip=0,
        limit=100,
        auth_context=auth_context,
    )
    enriched_items = await workflow_service.event_service.enrich_events(session, events)

    proj_res = await session.execute(select(Project).filter_by(id=project_id, tenant_id=auth_context.qems_tenant_id))
    project = proj_res.scalars().first()
    tax = (project.taxonomy_config if project and isinstance(project.taxonomy_config, dict) else {})

    process_areas = sorted({
        *(tax.get("processes", {}).keys() if isinstance(tax.get("processes"), dict) else []),
        *(e.get("process_id") for e in enriched_items if e.get("process_id")),
    })
    sops = sorted({
        *(
            p.get("defaultSop", {}).get("id")
            for p in (tax.get("processes", {}).values() if isinstance(tax.get("processes"), dict) else [])
            if isinstance(p, dict) and isinstance(p.get("defaultSop"), dict) and p.get("defaultSop", {}).get("id")
        ),
        *(e.get("sop_id") for e in enriched_items if e.get("sop_id")),
    })
    teams = sorted({
        *(tax.get("teams", []) if isinstance(tax.get("teams"), list) else []),
        *(e.get("team_name") for e in enriched_items if e.get("team_name")),
    })

    provider = None
    if getattr(settings, "AI_PROVIDER", "mock").lower() == "gemini" and getattr(settings, "AI_API_KEY", None):
        from app.integrations.ai.gemini_provider import GeminiProvider
        provider = GeminiProvider()

    parsed, used_ai = await interpret_nl_search(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        user_id=auth_context.qems_user_id,
        query=search_in.query,
        process_areas=process_areas,
        sops=sops,
        teams=teams,
        provider_instance=provider,
    )
    if used_ai:
        await session.commit()

    ranked = rank_and_filter_events(enriched_items, parsed, raw_query=search_in.query)
    limited = ranked[: search_in.limit]

    return NLSearchResponse(
        query=search_in.query,
        interpreted_filters=parsed,
        interpretation_summary=parsed.get("interpretation_summary", ""),
        used_ai=used_ai,
        total_matches=len(ranked),
        items=limited,
    )

@router.get(
    "/{project_id}/quality-events/{event_id}",
    response_model=QualityEventResponse,
    dependencies=[Depends(require_permissions(["VIEW_QUALITY_EVENT"]))]
)
async def get_quality_event(
    project_id: str = Path(...),
    event_id: str = Path(...),
    auth_context: AuthContext = Depends(require_project_access),
    session: AsyncSession = Depends(get_db),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    """
    Get a specific Quality Event by ID.
    """
    event = await workflow_service.event_service.get_event(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        project_id=project_id,
        event_id=event_id,
        auth_context=auth_context
    )
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found")
    enriched = await workflow_service.event_service.enrich_events(session, [event])
    return enriched[0]

@router.patch(
    "/{project_id}/quality-events/{event_id}",
    response_model=QualityEventResponse,
    dependencies=[
        Depends(require_permissions(["EDIT_QUALITY_EVENT"])),
        Depends(RateLimiter(times=20, seconds=60))
    ]
)
async def update_quality_event(
    event_in: QualityEventUpdate,
    background_tasks: BackgroundTasks,
    project_id: str = Path(...),
    event_id: str = Path(...),
    auth_context: AuthContext = Depends(require_project_access),
    session: AsyncSession = Depends(get_db),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    """
    Update allowed fields on a Quality Event. 
    State transitions and protected fields are NOT allowed here.
    """
    event = await workflow_service.event_service.get_event(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        project_id=project_id,
        event_id=event_id
    )
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found")
        
    update_data = event_in.model_dump(exclude_unset=True)
    expected_version = update_data.pop("expected_version", None)
    if expected_version is None:
        expected_version = event.version
    if not update_data:
        enriched = await workflow_service.event_service.enrich_events(session, [event])
        return enriched[0]

    prev_employee_id = event.employee_id
    updated_event = workflow_service.event_service.update_event(
        session=session,
        event=event,
        expected_version=expected_version,
        updates=update_data
    )
    
    await session.commit()
    await session.refresh(updated_event)

    if "employee_id" in update_data and updated_event.employee_id and updated_event.employee_id != prev_employee_id:
        try:
            evaluator_name = auth_context.user_name or auth_context.user_email or "QA Evaluator"
            notif_service = NotificationService(outbox_service=workflow_service.outbox_service)
            email_payload = await notif_service.notify_evaluated_employee(
                session=session,
                event=updated_event,
                tenant_id=auth_context.qems_tenant_id,
                evaluator_name=evaluator_name,
                heading="Quality Evaluation Assigned to You",
                intro=f"{evaluator_name} updated Quality Event {updated_event.event_number} with you listed as the Employee Evaluated.",
                action_note="Open this Quality Event in Probare to review the finding and any required follow-up.",
                in_app_title=f"Evaluation Assigned • {updated_event.event_number} ({updated_event.severity})",
                in_app_body=(
                    f"Updated by {evaluator_name}: \"{updated_event.title}\" "
                    f"in {updated_event.process_id} ({updated_event.sop_id}). Status: {updated_event.status}."
                ),
                notification_type="EVALUATION_REASSIGNED",
                email_subject=f"[Probare] Quality Evaluation Assigned ({updated_event.event_number}): {updated_event.title}",
            )
            await session.commit()
            if email_payload:
                background_tasks.add_task(send_email_background_task, email_payload)
        except Exception as notif_err:
            import logging
            logging.getLogger(__name__).warning(f"Notification update failed (non-fatal): {notif_err}")

    enriched = await workflow_service.event_service.enrich_events(session, [updated_event])
    return enriched[0]

@router.post(
    "/{project_id}/quality-events/{event_id}/transitions",
    response_model=QualityEventResponse,
    dependencies=[Depends(RateLimiter(times=10, seconds=60))]
)
async def transition_quality_event(
    transition_in: QualityEventTransition,
    project_id: str = Path(...),
    event_id: str = Path(...),
    auth_context: AuthContext = Depends(require_project_access),
    session: AsyncSession = Depends(get_db),
    workflow_service: WorkflowService = Depends(get_workflow_service)
):
    """
    Perform a state machine transition on a Quality Event.
    """
    event = await workflow_service.event_service.get_event(
        session=session,
        tenant_id=auth_context.qems_tenant_id,
        project_id=project_id,
        event_id=event_id
    )
    if not event:
        raise HTTPException(status_code=404, detail="Quality Event not found")
        
    # Roles mapped to workflow actions dynamically in real apps. 
    # The workflow_service enforces the creator/resolver rules, we pass the actor_id
    
    updated_event = await workflow_service.transition_event(
        session=session,
        event=event,
        target_state=transition_in.target_state,
        actor_id=auth_context.qems_user_id,
        expected_version=transition_in.expected_version,
        reason=transition_in.reason
    )
    
    await session.commit()
    await session.refresh(updated_event)
    enriched = await workflow_service.event_service.enrich_events(session, [updated_event])
    return enriched[0]
