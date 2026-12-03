from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from datetime import datetime, timezone
import uuid
import hashlib
import json
import os
from typing import Any, Dict

from app.models.quality import QualityEvent
from app.domain.exceptions import (
    InvalidStateTransitionError,
    WorkflowPrerequisiteFailedError,
    UnauthorizedWorkflowActionError
)
from app.services.quality_event_service import QualityEventService
from app.services.audit_service import AuditService
from app.services.timeline_service import TimelineService
from app.services.outbox_service import OutboxService
from app.services.sla_service import SLAService

# Load declarative state machine
config_path = os.path.join(os.path.dirname(__file__), '..', 'core', 'state_machine.json')
with open(config_path, 'r') as f:
    STATE_MACHINE_CONFIG = json.load(f)

class WorkflowService:
    VALID_TRANSITIONS = STATE_MACHINE_CONFIG["transitions"]
    ROLES = STATE_MACHINE_CONFIG["roles"]

    def __init__(
        self,
        event_service: QualityEventService,
        audit_service: AuditService,
        timeline_service: TimelineService,
        outbox_service: OutboxService
    ):
        self.event_service = event_service
        self.audit_service = audit_service
        self.timeline_service = timeline_service
        self.outbox_service = outbox_service

    async def transition_event(
        self,
        session: AsyncSession,
        event: QualityEvent,
        target_state: str,
        actor_id: str,
        expected_version: int,
        reason: str = None
    ) -> QualityEvent:
        """
        Transitions a Quality Event to a new state atomically, recording audit, timeline, and outbox events.
        """
        current_state = event.status
        allowed_states = self.VALID_TRANSITIONS.get(current_state, [])

        if target_state not in allowed_states:
            raise InvalidStateTransitionError(
                current_state=current_state,
                target_state=target_state,
                allowed_transitions=allowed_states
            )

        # Basic role/prerequisite enforcement
        if target_state == "QA Review":
            if actor_id in [event.employee_id, event.created_by_id]:
                raise UnauthorizedWorkflowActionError(
                    actor_id=actor_id,
                    action="QA Review",
                    reason="Creator or Employee cannot perform QA Review"
                )
                
        if target_state == "Effectiveness Review":
            if actor_id in [event.employee_id, event.created_by_id]:
                raise UnauthorizedWorkflowActionError(
                    actor_id=actor_id,
                    action="Effectiveness Review",
                    reason="Creator or Employee cannot perform Effectiveness Review"
                )

        if target_state == "Logged" and current_state == "Draft":
            # Enforce required fields
            missing_fields = []
            if not event.process_id: missing_fields.append("process_id")
            if not event.sub_process_id: missing_fields.append("sub_process_id")
            if not event.error_type_id: missing_fields.append("error_type_id")
            if not event.sop_id: missing_fields.append("sop_id")
            if not getattr(event, "description", None) or not event.description.strip(): missing_fields.append("description")
            if not getattr(event, "customer_impact", None) or not event.customer_impact.strip(): missing_fields.append("customer_impact")
            
            if missing_fields:
                raise WorkflowPrerequisiteFailedError(
                    entity_id=event.id,
                    reason=f"Missing required fields for state Logged: {', '.join(missing_fields)}"
                )

        if current_state == "Root Cause Analysis" and target_state in ("Corrective Action", "CAPA In Progress"):
            from app.models.quality import RootCause
            rca_res = await session.execute(select(RootCause).filter_by(quality_event_id=event.id))
            rca = rca_res.scalars().first()
            if not rca:
                raise WorkflowPrerequisiteFailedError(
                    entity_id=event.id,
                    reason="Root Cause Analysis must be completed before Corrective Action."
                )

        if target_state == "Effectiveness Review" and current_state in ("Corrective Action", "CAPA In Progress"):
            from app.models.quality import CorrectiveAction
            capa_res = await session.execute(select(CorrectiveAction).filter_by(quality_event_id=event.id))
            capas = capa_res.scalars().all()
            if not capas:
                raise WorkflowPrerequisiteFailedError(
                    entity_id=event.id,
                    reason="At least one Corrective Action must exist before Effectiveness Review."
                )
            if any(capa.status != "Completed" for capa in capas):
                raise WorkflowPrerequisiteFailedError(
                    entity_id=event.id,
                    reason="All linked Corrective Actions must be Completed before Effectiveness Review."
                )

        if target_state == "Logged" and current_state == "Draft":
            # Start SLA
            due_at, is_fallback = await SLAService.calculate_due_date(
                session=session,
                created_at=datetime.now(timezone.utc),
                tenant_id=event.tenant_id,
                process_id=event.process_id,
                severity=event.severity
            )
            self.event_service.update_event(
                session, event, expected_version, {"status": target_state, "sla_due_at": due_at}
            )
        elif target_state == "Closed":
            self.event_service.update_event(
                session, event, expected_version, {"status": target_state, "closed_at": datetime.now(timezone.utc)}
            )
        else:
            self.event_service.update_event(
                session, event, expected_version, {"status": target_state}
            )

        # Audit
        await self.audit_service.record_action(
            session=session,
            entity_type="QualityEvent",
            entity_id=event.id,
            action="STATUS_CHANGED",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            old_value={"status": current_state},
            new_value={"status": target_state},
            reason=reason
        )

        # Timeline
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="STATUS_CHANGED",
            description=f"Status changed from {current_state} to {target_state}",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            metadata_payload={"old_status": current_state, "new_status": target_state}
        )

        # Outbox (Notify subscribers)
        await self.outbox_service.dispatch(
            session=session,
            event_type="QualityEventStatusChanged",
            aggregate_type="QualityEvent",
            aggregate_id=event.id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            payload={
                "event_number": event.event_number,
                "old_status": current_state,
                "new_status": target_state,
                "actor_id": actor_id
            },
            idempotency_key=f"transition-{event.id}-{expected_version}-{target_state}"
        )

        return event

    def _generate_hash(self, payload: dict) -> str:
        return hashlib.sha256(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()

    async def _check_idempotency(self, session: AsyncSession, idempotency_key: str, payload_hash: str):
        from app.models.integration import IdempotencyRecord
        res = await session.execute(select(IdempotencyRecord).filter_by(idempotency_key=idempotency_key))
        record = res.scalars().first()
        if record:
            if record.request_hash != payload_hash:
                from fastapi import HTTPException
                raise HTTPException(status_code=409, detail="IDEMPOTENCY_CONFLICT: Same key with different payload")
            return record
        return None
        
    async def _save_idempotency(self, session: AsyncSession, idempotency_key: str, payload_hash: str, status: int, body: dict):
        from app.models.integration import IdempotencyRecord
        record = IdempotencyRecord(
            id=str(uuid.uuid4()),
            idempotency_key=idempotency_key,
            request_hash=payload_hash,
            response_status=status,
            response_body=body
        )
        session.add(record)
        return record

    @staticmethod
    def _is_valid_uuid(val: Any) -> bool:
        try:
            uuid.UUID(str(val))
            return True
        except (ValueError, TypeError):
            return False

    async def submit_rebuttal(self, session: AsyncSession, event: QualityEvent, category: str, explanation: str, evidence_files: list, actor_id: str, idempotency_key: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash({"category": category, "explanation": explanation, "evidence_files": evidence_files})
            scoped_key = f"{event.tenant_id}:{event.project_id}:rebuttal:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body

        if event.status not in ("Logged", "Under Review"):
            from fastapi import HTTPException
            raise HTTPException(status_code=400, detail="Rebuttal can only be submitted when event is Logged or Under Review")

        if event.status == "Logged":
            await self.transition_event(session, event, "Under Review", actor_id, event.version, "Auto-moved to Under Review for rebuttal")

        from app.models.quality import Rebuttal
        existing_res = await session.execute(select(Rebuttal).filter_by(quality_event_id=event.id))
        rebuttal = existing_res.scalars().first()
        if rebuttal:
            rebuttal.category = category
            rebuttal.explanation = explanation
            rebuttal.submitted_by_id = actor_id
            rebuttal.status = "Pending QA"
        else:
            rebuttal = Rebuttal(
                id=str(uuid.uuid4()),
                tenant_id=event.tenant_id,
                project_id=event.project_id,
                quality_event_id=event.id,
                category=category,
                explanation=explanation,
                submitted_by_id=actor_id,
                status="Pending QA"
            )
            session.add(rebuttal)
        
        # Transition event
        await self.transition_event(session, event, "Rebuttal Pending", actor_id, event.version, "Rebuttal submitted")

        await self.audit_service.record_action(
            session=session,
            entity_type="Rebuttal",
            entity_id=rebuttal.id,
            action="CREATE",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            new_value={"category": category}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="REBUTTAL_SUBMITTED",
            description="Rebuttal submitted for review",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id
        )

        result = {"id": rebuttal.id, "status": rebuttal.status, "category": rebuttal.category}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 201, result)
        
        return result

    async def submit_decision(self, session: AsyncSession, event: QualityEvent, decision: str, rationale: str, actor_id: str, expected_version: int, idempotency_key: str = None, requires_capa_override: bool = None, override_reason: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash({"decision": decision, "rationale": rationale, "override": requires_capa_override})
            scoped_key = f"{event.tenant_id}:{event.project_id}:decision:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body
            
        if event.status not in ("Under Review", "Rebuttal Pending", "QA Review", "Escalated"):
            from fastapi import HTTPException
            raise HTTPException(status_code=400, detail="Decision can only be made when Under Review, Rebuttal Pending, QA Review, or Escalated")

        from app.models.quality import Decision, Rebuttal
        reb_status_map = {
            "Overturn": "Overturned",
            "Overturned": "Overturned",
            "Accept Error": "Upheld",
            "Upheld": "Upheld",
            "Partially Accept": "Partially Accepted",
            "Partially Upheld": "Partially Accepted",
            "Escalate": "Escalated",
        }
        reb_res = await session.execute(select(Rebuttal).filter_by(quality_event_id=event.id))
        rebuttal = reb_res.scalars().first()
        if rebuttal:
            rebuttal.qa_decision = decision
            rebuttal.qa_rationale = rationale
            rebuttal.qa_assessed_by_id = actor_id
            rebuttal.status = reb_status_map.get(decision, decision)

        # Default RequiresCAPA logic
        default_requires_capa = decision in ("Accept Error", "Upheld", "Partially Accept", "Partially Upheld")
        final_requires_capa = default_requires_capa
        
        if requires_capa_override is not None:
            if requires_capa_override != default_requires_capa and not override_reason:
                from fastapi import HTTPException
                raise HTTPException(status_code=400, detail="A reason must be provided when overriding the default CAPA requirement.")
            final_requires_capa = requires_capa_override

        decision_rec = Decision(
            id=str(uuid.uuid4()),
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            quality_event_id=event.id,
            decision_type="Rebuttal Decision",
            outcome=decision,
            rationale=rationale,
            decided_by_id=actor_id,
            requires_capa=final_requires_capa,
            requires_capa_override_reason=override_reason
        )
        session.add(decision_rec)

        if decision == "Escalate":
            target_state = "Escalated"
        elif final_requires_capa:
            target_state = "Corrective Action"
        else:
            target_state = "Closed"

        await self.transition_event(session, event, target_state, actor_id, expected_version, rationale)

        await self.audit_service.record_action(
            session=session,
            entity_type="Decision",
            entity_id=decision_rec.id,
            action="CREATE",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            new_value={"outcome": decision, "requires_capa": final_requires_capa}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="DECISION_MADE",
            description=f"QA Decision: {decision}",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id
        )

        result = {"id": decision_rec.id, "outcome": decision, "new_status": target_state}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 201, result)
        return result

    async def submit_rca(self, session: AsyncSession, event: QualityEvent, rca_data: dict, actor_id: str, idempotency_key: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash(rca_data)
            scoped_key = f"{event.tenant_id}:{event.project_id}:rca:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body

        problem_statement = rca_data.get("problem_statement") or rca_data.get("problemStatement")
        five_whys = rca_data.get("five_whys") if rca_data.get("five_whys") is not None else rca_data.get("fiveWhys")
        fishbone = rca_data.get("fishbone")
        if not fishbone and (rca_data.get("fishboneCategory") or rca_data.get("fishbone_category")):
            fishbone = {"selectedCategory": rca_data.get("fishboneCategory") or rca_data.get("fishbone_category")}
        raw_primary = str(rca_data.get("primary_category") or rca_data.get("primaryCategory") or "Process Gap").strip()
        primary_category = (raw_primary[:97].rstrip() + "...") if len(raw_primary) > 100 else (raw_primary or "Process Gap")
        contributing_factors = rca_data.get("contributing_factors") if rca_data.get("contributing_factors") is not None else rca_data.get("contributingFactors")
        raw_confidence = rca_data.get("confidence") or rca_data.get("recurrenceRisk") or rca_data.get("recurrence_risk")
        confidence = str(raw_confidence).strip()[:50] if raw_confidence is not None else None

        from app.models.quality import RootCause
        existing_res = await session.execute(select(RootCause).filter_by(quality_event_id=event.id))
        rca = existing_res.scalars().first()
        if rca:
            rca.problem_statement = problem_statement
            rca.five_whys = five_whys
            rca.fishbone = fishbone
            rca.primary_category = primary_category
            rca.contributing_factors = contributing_factors
            rca.confidence = confidence
            rca.completed_by_id = actor_id
            action_name = "UPDATE"
        else:
            rca = RootCause(
                id=str(uuid.uuid4()),
                tenant_id=event.tenant_id,
                project_id=event.project_id,
                quality_event_id=event.id,
                problem_statement=problem_statement,
                five_whys=five_whys,
                fishbone=fishbone,
                primary_category=primary_category,
                contributing_factors=contributing_factors,
                confidence=confidence,
                completed_by_id=actor_id
            )
            session.add(rca)
            action_name = "CREATE"

        await self.audit_service.record_action(
            session=session,
            entity_type="RootCause",
            entity_id=rca.id,
            action=action_name,
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            new_value={"primary_category": rca.primary_category}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="RCA_SUBMITTED",
            description="Root Cause Analysis submitted",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id
        )

        result = {"id": rca.id, "primary_category": rca.primary_category}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 201, result)
        return result

    async def add_capa(self, session: AsyncSession, event: QualityEvent, capa_data: dict, actor_id: str, idempotency_key: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash(capa_data)
            scoped_key = f"{event.tenant_id}:{event.project_id}:capa:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body

        owner_raw = capa_data.get("owner") or capa_data.get("owner_id")
        owner_id = owner_raw if self._is_valid_uuid(owner_raw) else None
        if not owner_id and owner_raw:
            from app.models.core import User
            user_res = await session.execute(
                select(User).filter(User.tenant_id == event.tenant_id, User.name == str(owner_raw))
            )
            matched_user = user_res.scalars().first()
            owner_id = matched_user.id if matched_user else actor_id
        if not owner_id:
            owner_id = actor_id

        due_raw = capa_data.get("dueDate") or capa_data.get("due_date")
        try:
            due_date = datetime.fromisoformat(due_raw.replace('Z', '+00:00')) if due_raw else datetime.now(timezone.utc)
        except Exception:
            due_date = datetime.now(timezone.utc)

        from app.models.quality import CorrectiveAction
        raw_capa_title = str(capa_data.get("title") or "Corrective Action").strip()
        capa = CorrectiveAction(
            id=str(uuid.uuid4()),
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            quality_event_id=event.id,
            title=raw_capa_title[:255],
            description=capa_data.get("description") or "",
            owner_id=owner_id,
            priority=str(capa_data.get("priority") or event.severity)[:50],
            due_date=due_date,
            status="Not Started"
        )
        session.add(capa)

        await self.audit_service.record_action(
            session=session,
            entity_type="CorrectiveAction",
            entity_id=capa.id,
            action="CREATE",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            new_value={"title": capa.title}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="CAPA_CREATED",
            description=f"CAPA created: {capa.title}",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id
        )

        result = {"id": capa.id, "title": capa.title, "status": capa.status}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 201, result)
        return result
        
    async def update_capa(self, session: AsyncSession, capa: Any, update_data: dict, actor_id: str, tenant_id: str, idempotency_key: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash(update_data)
            scoped_key = f"{tenant_id}:{capa.project_id}:capa_update:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body

        old_status = capa.status
        capa.status = update_data.get("status", capa.status)
        capa.completion_notes = update_data.get("notes", capa.completion_notes)
        if capa.status == "Completed" and old_status != "Completed":
            capa.completed_at = datetime.now(timezone.utc)

        await self.audit_service.record_action(
            session=session,
            entity_type="CorrectiveAction",
            entity_id=capa.id,
            action="UPDATE",
            actor_id=actor_id,
            tenant_id=tenant_id,
            project_id=capa.project_id,
            old_value={"status": old_status},
            new_value={"status": capa.status}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=capa.quality_event_id,
            event_type="CAPA_UPDATED",
            description=f"CAPA updated to {capa.status}",
            actor_id=actor_id,
            tenant_id=tenant_id,
            project_id=capa.project_id
        )

        result = {"id": capa.id, "status": capa.status}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 200, result)
        return result

    async def submit_effectiveness(self, session: AsyncSession, event: QualityEvent, eff_data: dict, actor_id: str, idempotency_key: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash(eff_data)
            scoped_key = f"{event.tenant_id}:{event.project_id}:eff:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body

        error_rate_before = eff_data.get("errorRateBefore") if eff_data.get("errorRateBefore") is not None else eff_data.get("error_rate_before", 0.0)
        error_rate_after = eff_data.get("errorRateAfter") if eff_data.get("errorRateAfter") is not None else eff_data.get("error_rate_after", 0.0)
        recurrence_rate = eff_data.get("recurrenceRate") if eff_data.get("recurrenceRate") is not None else eff_data.get("recurrence_rate", 0.0)
        comparison_period = eff_data.get("comparisonPeriod") or eff_data.get("comparison_period") or "30-Day Post-CAPA Window"
        decision = eff_data.get("decision") or "Effective"
        if decision == "Ineffective":
            decision = "Not Effective"
        rationale = eff_data.get("rationale") or ""

        from app.models.quality import EffectivenessReview
        existing_res = await session.execute(select(EffectivenessReview).filter_by(quality_event_id=event.id))
        review = existing_res.scalars().first()
        if review:
            review.reviewed_by_id = actor_id
            review.error_rate_before = error_rate_before
            review.error_rate_after = error_rate_after
            review.recurrence_rate = recurrence_rate
            review.comparison_period = comparison_period
            review.decision = decision
            review.rationale = rationale
        else:
            review = EffectivenessReview(
                id=str(uuid.uuid4()),
                tenant_id=event.tenant_id,
                project_id=event.project_id,
                quality_event_id=event.id,
                reviewed_by_id=actor_id,
                error_rate_before=error_rate_before,
                error_rate_after=error_rate_after,
                recurrence_rate=recurrence_rate,
                comparison_period=comparison_period,
                decision=decision,
                rationale=rationale
            )
            session.add(review)

        # If submitting from Corrective Action / CAPA In Progress, first advance to Effectiveness Review if valid
        if event.status in ("Corrective Action", "CAPA In Progress"):
            await self.transition_event(session, event, "Effectiveness Review", actor_id, event.version, "Moved to Effectiveness Review")

        target_state = "Closed"
        if decision == "Not Effective":
            target_state = "Corrective Action"

        await self.transition_event(session, event, target_state, actor_id, event.version, f"Effectiveness: {decision}")

        await self.audit_service.record_action(
            session=session,
            entity_type="EffectivenessReview",
            entity_id=review.id,
            action="CREATE",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            new_value={"decision": review.decision}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="EFFECTIVENESS_REVIEW_SUBMITTED",
            description=f"Effectiveness Review submitted: {decision}",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id
        )

        result = {"id": review.id, "decision": review.decision, "new_status": target_state}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 201, result)
        return result

    async def submit_reopen(self, session: AsyncSession, event: QualityEvent, reason: str, actor_id: str, expected_version: int, idempotency_key: str = None) -> dict:
        payload_hash = ""
        if idempotency_key:
            payload_hash = self._generate_hash({"reason": reason})
            scoped_key = f"{event.tenant_id}:{event.project_id}:reopen:{idempotency_key}"
            cached = await self._check_idempotency(session, scoped_key, payload_hash)
            if cached: return cached.response_body
            
        if event.status != "Closed":
            from fastapi import HTTPException
            raise HTTPException(status_code=400, detail="Only Closed events can be reopened.")
            
        if not reason or len(reason.strip()) == 0:
            from fastapi import HTTPException
            raise HTTPException(status_code=400, detail="A mandatory reason must be provided to reopen.")
            
        from app.models.quality import ReopenEvent
        reopen_rec = ReopenEvent(
            id=str(uuid.uuid4()),
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            quality_event_id=event.id,
            reopened_by_id=actor_id,
            reason=reason,
            previous_status=event.status
        )
        session.add(reopen_rec)
        
        # Reopening always returns the event to "Under Review" to start a new decision cycle
        await self.transition_event(session, event, "Under Review", actor_id, expected_version, f"Reopened: {reason}")
        
        await self.audit_service.record_action(
            session=session,
            entity_type="ReopenEvent",
            entity_id=reopen_rec.id,
            action="CREATE",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id,
            new_value={"reason": reason, "previous_status": reopen_rec.previous_status}
        )
        await self.timeline_service.record_event(
            session=session,
            quality_event_id=event.id,
            event_type="EVENT_REOPENED",
            description=f"Event reopened: {reason}",
            actor_id=actor_id,
            tenant_id=event.tenant_id,
            project_id=event.project_id
        )

        result = {"id": reopen_rec.id, "reason": reason, "new_status": "Under Review"}
        if idempotency_key:
            await self._save_idempotency(session, scoped_key, payload_hash, 201, result)
        return result
