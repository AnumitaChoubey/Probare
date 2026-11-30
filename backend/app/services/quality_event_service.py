from sqlalchemy.ext.asyncio import AsyncSession
from typing import Any, Dict, Optional
from datetime import datetime, timezone
import re
import secrets
import uuid

from app.models.quality import QualityEvent
from app.repositories.quality_event_repository import QualityEventRepository
from app.domain.exceptions import ConcurrentModificationError
from app.services.sla_service import SLAService

from app.schemas.auth import AuthContext
from app.api.deps.auth import authorize_quality_event_access

class QualityEventService:
    def __init__(self):
        self.repository = QualityEventRepository()

    async def get_event(
        self, 
        session: AsyncSession, 
        event_id: str, 
        tenant_id: str = None, 
        project_id: str = None,
        auth_context: AuthContext = None
    ) -> Optional[QualityEvent]:
        # Enforce Data Scope at the SQL level unless the caller has broad project-wide permissions
        has_broad_access = bool(
            auth_context and any(
                p in auth_context.permissions
                for p in ("VIEW_ALL_QUALITY_EVENTS", "REVIEW_QUALITY_EVENT", "MANAGE_PROJECT")
            )
        )
        if auth_context and not has_broad_access:
            event = await self.repository.get_with_scopes(session, id=event_id, user_id=auth_context.qems_user_id, tenant_id=tenant_id, project_id=project_id)
        else:
            event = await self.repository.get_with_relations(session, id=event_id, tenant_id=tenant_id, project_id=project_id)
            
        if event and auth_context:
            authorize_quality_event_access(event, auth_context)
        return event

    async def list_events(
        self,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
        filters: Dict[str, Any] = None,
        skip: int = 0, # Kept for backward compatibility
        limit: int = 50,
        cursor: Optional[datetime] = None,
        auth_context: AuthContext = None
    ) -> tuple[list[QualityEvent], int, Optional[datetime]]:
        from sqlalchemy.future import select
        from sqlalchemy import or_, func
        
        # Start base query
        stmt = select(QualityEvent).filter_by(tenant_id=tenant_id, project_id=project_id)
        
        user_id = filters.pop("user_id", None) if filters else None
        
        # Mandatory Data Scope Rule Enforcement for scoped roles (e.g., Frontline Employee)
        has_broad_access = bool(
            auth_context and any(
                p in auth_context.permissions
                for p in ("VIEW_ALL_QUALITY_EVENTS", "REVIEW_QUALITY_EVENT", "MANAGE_PROJECT")
            )
        )
        if auth_context and not has_broad_access:
            stmt = await self.repository._apply_data_scope(session, stmt, auth_context.qems_user_id)
        
        if filters:
            assigned_to_me = filters.pop("assigned_to_me", None)
            created_by_me = filters.pop("created_by_me", None)
            involving_me = filters.pop("involving_me", None)
            awaiting_my_review = filters.pop("awaiting_my_review", None)
            updated_since = filters.pop("updated_since", None)

            if assigned_to_me and user_id:
                stmt = stmt.filter(QualityEvent.owner_id == user_id)
            if created_by_me and user_id:
                stmt = stmt.filter(QualityEvent.created_by_id == user_id)
            if involving_me and user_id:
                stmt = stmt.filter(
                    or_(
                        QualityEvent.owner_id == user_id,
                        QualityEvent.employee_id == user_id,
                        QualityEvent.created_by_id == user_id
                    )
                )
            if awaiting_my_review and user_id:
                stmt = stmt.filter(
                    QualityEvent.status.in_(["QA Review", "Manager Review"])
                )
            if updated_since:
                stmt = stmt.filter(QualityEvent.updated_at > updated_since)
                
            # Generic remaining filters (safe now that special keys are popped)
            for k, v in filters.items():
                if hasattr(QualityEvent, k):
                    stmt = stmt.filter(getattr(QualityEvent, k) == v)
                    
        # Get total count before pagination (optional optimization: skip this for deep cursor queries)
        count_stmt = select(func.count()).select_from(stmt.subquery())
        total_result = await session.execute(count_stmt)
        total_count = total_result.scalar() or 0
        
        # Cursor pagination logic
        if cursor:
            stmt = stmt.filter(QualityEvent.created_at < cursor)
            
        stmt = stmt.order_by(QualityEvent.created_at.desc())
        
        if not cursor and skip > 0:
            stmt = stmt.offset(skip)
            
        stmt = stmt.limit(limit)
        result = await session.execute(stmt)
        items = list(result.scalars().all())
        
        next_cursor = items[-1].created_at if len(items) == limit else None
        
        return items, total_count, next_cursor

    async def next_event_number(self, session: AsyncSession) -> str:
        """Generate the next sequential human-readable event number (e.g., QE-10001)."""
        from sqlalchemy.future import select
        res = await session.execute(select(QualityEvent.event_number))
        max_num = 10000
        for raw in res.scalars().all():
            if raw:
                m = re.fullmatch(r"QE-(\d+)", raw.strip())
                if m:
                    max_num = max(max_num, int(m.group(1)))
        return f"QE-{max_num + 1}"

    def create_event(
        self,
        session: AsyncSession,
        tenant_id: str,
        project_id: str,
        title: str,
        description: str,
        employee_id: str,
        team_id: str,
        process_id: str,
        sub_process_id: str,
        error_type_id: str,
        sop_id: str,
        severity: str,
        owner_id: str,
        created_by_id: str,
        customer_impact: str,
        status: str = "Draft",
        financial_impact: Optional[str] = None,
        compliance_impact: Optional[str] = None,
        expected_outcome: Optional[str] = None,
        actual_outcome: Optional[str] = None,
        event_number: Optional[str] = None,
    ) -> QualityEvent:
        """Create a new QualityEvent. No SLA calculation until Logged state."""
        resolved_number = event_number or f"QE-{10000 + secrets.randbelow(90000)}"
        
        event = self.repository.create_obj(
            tenant_id=tenant_id,
            project_id=project_id,
            event_number=resolved_number,
            title=title,
            description=description,
            employee_id=employee_id,
            team_id=team_id,
            process_id=process_id,
            sub_process_id=sub_process_id,
            error_type_id=error_type_id,
            sop_id=sop_id,
            severity=severity,
            owner_id=owner_id,
            created_by_id=created_by_id,
            customer_impact=customer_impact,
            financial_impact=financial_impact,
            compliance_impact=compliance_impact,
            expected_outcome=expected_outcome,
            actual_outcome=actual_outcome,
            status=status,
            version=1
        )
        session.add(event)
        return event

    async def enrich_events(self, session: AsyncSession, events: list[QualityEvent]) -> list[Dict[str, Any]]:
        """Batch-hydrate display names and child workflow entities for API responses."""
        if not events:
            return []

        from sqlalchemy.future import select
        from app.models.core import User, Team
        from app.models.quality import Evidence, Rebuttal, Decision, RootCause, CorrectiveAction, EffectivenessReview
        from app.models.integration import AuditEvent

        event_ids = [e.id for e in events]
        user_ids = set()
        team_ids = set()
        for e in events:
            if e.employee_id: user_ids.add(e.employee_id)
            if e.owner_id: user_ids.add(e.owner_id)
            if e.created_by_id: user_ids.add(e.created_by_id)
            if e.team_id: team_ids.add(e.team_id)

        evidences_by_event: Dict[str, list] = {eid: [] for eid in event_ids}
        for row in (await session.execute(select(Evidence).filter(Evidence.quality_event_id.in_(event_ids), Evidence.status == "active"))).scalars().all():
            evidences_by_event.setdefault(row.quality_event_id, []).append(row)
            if row.uploaded_by_id: user_ids.add(row.uploaded_by_id)

        rebuttals_by_event: Dict[str, Rebuttal] = {}
        for row in (await session.execute(select(Rebuttal).filter(Rebuttal.quality_event_id.in_(event_ids)))).scalars().all():
            rebuttals_by_event[row.quality_event_id] = row
            if row.submitted_by_id: user_ids.add(row.submitted_by_id)
            if row.qa_assessed_by_id: user_ids.add(row.qa_assessed_by_id)

        decisions_by_event: Dict[str, Decision] = {}
        for row in (await session.execute(select(Decision).filter(Decision.quality_event_id.in_(event_ids)).order_by(Decision.created_at.desc()))).scalars().all():
            decisions_by_event.setdefault(row.quality_event_id, row)
            if row.decided_by_id: user_ids.add(row.decided_by_id)

        rcas_by_event: Dict[str, RootCause] = {}
        for row in (await session.execute(select(RootCause).filter(RootCause.quality_event_id.in_(event_ids)))).scalars().all():
            rcas_by_event[row.quality_event_id] = row
            if row.completed_by_id: user_ids.add(row.completed_by_id)

        capas_by_event: Dict[str, list] = {eid: [] for eid in event_ids}
        for row in (await session.execute(select(CorrectiveAction).filter(CorrectiveAction.quality_event_id.in_(event_ids)))).scalars().all():
            capas_by_event.setdefault(row.quality_event_id, []).append(row)
            if row.owner_id: user_ids.add(row.owner_id)

        effs_by_event: Dict[str, EffectivenessReview] = {}
        for row in (await session.execute(select(EffectivenessReview).filter(EffectivenessReview.quality_event_id.in_(event_ids)))).scalars().all():
            effs_by_event[row.quality_event_id] = row
            if row.reviewed_by_id: user_ids.add(row.reviewed_by_id)

        audits_by_event: Dict[str, list] = {eid: [] for eid in event_ids}
        for row in (await session.execute(select(AuditEvent).filter(AuditEvent.entity_id.in_(event_ids)).order_by(AuditEvent.created_at.desc()))).scalars().all():
            audits_by_event.setdefault(row.entity_id, []).append(row)
            if row.actor_id: user_ids.add(row.actor_id)

        users_map: Dict[str, str] = {}
        if user_ids:
            for u in (await session.execute(select(User).filter(User.id.in_(list(user_ids))))).scalars().all():
                users_map[u.id] = u.name

        teams_map: Dict[str, str] = {}
        if team_ids:
            for t in (await session.execute(select(Team).filter(Team.id.in_(list(team_ids))))).scalars().all():
                teams_map[t.id] = t.name

        enriched = []
        for e in events:
            rca_obj = rcas_by_event.get(e.id)
            reb_obj = rebuttals_by_event.get(e.id)
            dec_obj = decisions_by_event.get(e.id)
            eff_obj = effs_by_event.get(e.id)

            rebuttal_dict = None
            if reb_obj:
                qa_resp = None
                if reb_obj.qa_decision or dec_obj:
                    qa_resp = {
                        "assessedBy": users_map.get(reb_obj.qa_assessed_by_id or (dec_obj.decided_by_id if dec_obj else ""), "QA Reviewer"),
                        "assessedAt": (reb_obj.updated_at or reb_obj.created_at).isoformat() if (reb_obj.updated_at or reb_obj.created_at) else "",
                        "decision": reb_obj.qa_decision or (dec_obj.outcome if dec_obj else ""),
                        "assessmentRationale": reb_obj.qa_rationale or (dec_obj.rationale if dec_obj else ""),
                        "applicableSOP": e.sop_id or "",
                    }
                rebuttal_dict = {
                    "id": reb_obj.id,
                    "errorId": e.id,
                    "category": reb_obj.category,
                    "explanation": reb_obj.explanation,
                    "evidence": [],
                    "submittedBy": users_map.get(reb_obj.submitted_by_id, reb_obj.submitted_by_id),
                    "submittedAt": reb_obj.created_at.isoformat() if reb_obj.created_at else "",
                    "slaDeadline": reb_obj.sla_deadline.isoformat() if reb_obj.sla_deadline else "",
                    "status": reb_obj.status,
                    "qaResponse": qa_resp,
                    "discussions": [],
                }

            rca_dict = None
            if rca_obj:
                fb_cat = rca_obj.fishbone.get("selectedCategory") if isinstance(rca_obj.fishbone, dict) else None
                rca_dict = {
                    "id": rca_obj.id,
                    "errorId": e.id,
                    "problemStatement": rca_obj.problem_statement,
                    "fiveWhys": rca_obj.five_whys or [],
                    "fishbone": rca_obj.fishbone if isinstance(rca_obj.fishbone, dict) and "people" in rca_obj.fishbone else None,
                    "fishboneCategory": fb_cat or "System",
                    "primaryCategory": rca_obj.primary_category,
                    "contributingFactors": rca_obj.contributing_factors or [],
                    "recurrenceRisk": rca_obj.confidence or "3",
                    "completedBy": users_map.get(rca_obj.completed_by_id, rca_obj.completed_by_id),
                    "completedAt": rca_obj.created_at.isoformat() if rca_obj.created_at else "",
                }

            eff_dict = None
            if eff_obj:
                eff_dict = {
                    "id": eff_obj.id,
                    "errorId": e.id,
                    "reviewedBy": users_map.get(eff_obj.reviewed_by_id, eff_obj.reviewed_by_id),
                    "reviewedAt": eff_obj.created_at.isoformat() if eff_obj.created_at else "",
                    "reviewer": users_map.get(eff_obj.reviewed_by_id, eff_obj.reviewed_by_id),
                    "completedDate": eff_obj.created_at.strftime("%Y-%m-%d") if eff_obj.created_at else "",
                    "errorRateBefore": eff_obj.error_rate_before,
                    "errorRateAfter": eff_obj.error_rate_after,
                    "recurrenceRate": eff_obj.recurrence_rate,
                    "comparisonPeriod": eff_obj.comparison_period,
                    "supportingEvidence": "",
                    "decision": eff_obj.decision,
                    "rationale": eff_obj.rationale,
                }

            capas_list = [
                {
                    "id": c.id,
                    "errorId": e.id,
                    "title": c.title,
                    "description": c.description,
                    "type": "Preventative" if "prevent" in f"{c.title or ''} {c.description or ''}".lower() else "Corrective",
                    "owner": users_map.get(c.owner_id, c.owner_id),
                    "ownerId": c.owner_id,
                    "ownerRole": "Owner",
                    "priority": c.priority,
                    "dueDate": c.due_date.strftime("%Y-%m-%d") if c.due_date else "",
                    "status": c.status,
                    "verificationMethod": c.description,
                    "evidenceRequired": [],
                    "completionNotes": c.completion_notes,
                    "completedAt": c.completed_at.strftime("%Y-%m-%d") if c.completed_at else None,
                }
                for c in capas_by_event.get(e.id, [])
            ]

            ev_list = [
                {
                    "id": ev.id,
                    "title": ev.title,
                    "type": "audio" if (ev.mime_type or "").startswith("audio/") else ("pdf" if ev.mime_type == "application/pdf" else ("screenshot" if (ev.mime_type or "").startswith("image/") else "document")),
                    "fileName": ev.file_name,
                    "fileSize": f"{round((ev.file_size or 0) / 1024, 1)} KB",
                    "uploadedBy": users_map.get(ev.uploaded_by_id, ev.uploaded_by_id),
                    "uploadedAt": ev.created_at.isoformat() if ev.created_at else "",
                    "description": ev.description or "",
                    "highlightTimestamp": ev.highlight_timestamp,
                }
                for ev in evidences_by_event.get(e.id, [])
            ]

            history_list = [
                {
                    "id": a.id,
                    "errorId": e.id,
                    "who": users_map.get(a.actor_id, a.actor_id),
                    "role": "Actor",
                    "what": a.action,
                    "when": a.created_at.isoformat() if a.created_at else "",
                    "previousValue": str(a.old_value.get("status")) if isinstance(a.old_value, dict) and "status" in a.old_value else None,
                    "newValue": str(a.new_value.get("status")) if isinstance(a.new_value, dict) and "status" in a.new_value else None,
                    "reason": a.reason,
                }
                for a in audits_by_event.get(e.id, [])
            ]

            enriched.append({
                "id": e.id,
                "event_number": e.event_number,
                "tenant_id": e.tenant_id,
                "project_id": e.project_id,
                "title": e.title,
                "description": e.description,
                "customer_impact": e.customer_impact,
                "financial_impact": e.financial_impact,
                "compliance_impact": e.compliance_impact,
                "expected_outcome": e.expected_outcome,
                "actual_outcome": e.actual_outcome,
                "severity": e.severity,
                "status": e.status,
                "process_id": e.process_id,
                "sub_process_id": e.sub_process_id,
                "error_type_id": e.error_type_id,
                "sop_id": e.sop_id,
                "team_id": e.team_id,
                "owner_id": e.owner_id,
                "employee_id": e.employee_id,
                "created_by_id": e.created_by_id,
                "created_at": e.created_at,
                "updated_at": e.updated_at,
                "sla_due_at": e.sla_due_at,
                "sla_status": e.sla_status,
                "version": e.version,
                "employee_name": users_map.get(e.employee_id),
                "team_name": teams_map.get(e.team_id),
                "owner_name": users_map.get(e.owner_id),
                "created_by_name": users_map.get(e.created_by_id),
                "root_cause": rca_obj.primary_category if rca_obj else None,
                "evidence": ev_list,
                "rebuttal": rebuttal_dict,
                "rca": rca_dict,
                "corrective_actions": capas_list,
                "effectiveness": eff_dict,
                "history": history_list,
            })

        return enriched

    def update_event(
        self,
        session: AsyncSession,
        event: QualityEvent,
        expected_version: int,
        updates: Dict[str, Any]
    ) -> QualityEvent:
        """
        Update QualityEvent using Optimistic Concurrency Control.
        Must provide the expected version.
        """
        if event.version != expected_version:
            raise ConcurrentModificationError(
                entity_id=event.id,
                entity_type="QualityEvent",
                expected_version=expected_version,
                actual_version=event.version
            )

        # Apply updates
        for key, value in updates.items():
            if hasattr(event, key):
                setattr(event, key, value)
        
        # Bump version
        event.version += 1
        return event
