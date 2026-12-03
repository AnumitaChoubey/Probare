from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select
from typing import Optional, Any, Dict, List
import uuid
import logging
from datetime import datetime, timezone

from app.models.integration import (
    Notification,
    NotificationEvent,
    NotificationDelivery,
    NotificationPreference,
    NotificationRule,
    NotificationTemplate,
)
from app.models.core import User, ProjectMember
from app.services.email_service import EmailService, build_evaluation_email, is_deliverable_email

logger = logging.getLogger(__name__)

class NotificationService:
    """
    V2 Notification Engine: Handles in-app persistence and fan-out of NotificationEvents to NotificationDeliveries.
    Channels: 'in_app', 'email', 'teams', 'desktop'
    """
    def __init__(self, outbox_service=None):
        self.outbox_service = outbox_service

    async def create_notification(
        self,
        session: AsyncSession,
        user_id: str,
        tenant_id: str,
        title: str,
        body: str,
        notification_type: str,
        event_id: str,
        link: str
    ):
        """Create an in-app notification row and emit a V2 NotificationEvent."""
        notif = Notification(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            user_id=user_id,
            title=title,
            body=body,
            is_read=False,
            link=link
        )
        session.add(notif)
        payload = {
            "title": title,
            "body": body,
            "link": link,
            "user_id": user_id
        }
        await self.create_event(
            session=session,
            tenant_id=tenant_id,
            event_type=notification_type,
            entity_type="QualityEvent",
            entity_id=event_id,
            payload=payload
        )
        return notif

    async def notify_evaluated_employee(
        self,
        session: AsyncSession,
        *,
        event: Any,
        tenant_id: str,
        evaluator_name: str,
        heading: str,
        intro: str,
        action_note: str,
        in_app_title: str,
        in_app_body: str,
        notification_type: str = "EVALUATED_EMPLOYEE_ALERT",
        details: Optional[str] = None,
        email_subject: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Create an in-app notification and prepare an email payload ONLY for the single
        User selected as `event.employee_id` (Employee Evaluated). Never broadcasts to
        creators, owners, or unrelated project members.
        """
        recipient_id = getattr(event, "employee_id", None)
        if not recipient_id:
            return None

        user_res = await session.execute(
            select(User).filter_by(id=recipient_id, tenant_id=tenant_id)
        )
        recipient = user_res.scalars().first()
        if not recipient:
            return None

        pref_res = await session.execute(
            select(NotificationPreference).filter_by(user_id=recipient.id, tenant_id=tenant_id)
        )
        pref = pref_res.scalars().first()
        in_app_enabled = True if pref is None else bool(pref.in_app_enabled)
        email_enabled = True if pref is None else bool(pref.email_enabled)

        if in_app_enabled:
            await self.create_notification(
                session=session,
                user_id=recipient.id,
                tenant_id=tenant_id,
                title=in_app_title,
                body=in_app_body,
                notification_type=notification_type,
                event_id=event.id,
                link=event.id,
            )

        if not email_enabled:
            return None

        sla_due = getattr(event, "sla_due_at", None)
        sla_text = (
            f"Due by {sla_due.strftime('%d %b %Y, %H:%M UTC')} (24h rebuttal window)"
            if sla_due
            else "24-hour window to review or submit a rebuttal"
        )
        summary_details = details if details is not None else (getattr(event, "description", "") or "")
        html_body, text_body = build_evaluation_email(
            recipient_name=recipient.name or "Team Member",
            heading=heading,
            intro=intro,
            event_number=getattr(event, "event_number", None) or event.id,
            title=getattr(event, "title", ""),
            severity=getattr(event, "severity", "MEDIUM"),
            process_area=getattr(event, "process_id", "General"),
            sop_id=getattr(event, "sop_id", "SOP-GEN-001"),
            status=getattr(event, "status", "Logged"),
            evaluator_name=evaluator_name,
            sla_text=sla_text,
            details=summary_details,
            action_note=action_note,
        )
        subject = email_subject or f"[Probare] {in_app_title}"
        return {
            "user_id": recipient.id,
            "tenant_id": tenant_id,
            "to_email": recipient.email,
            "entra_id_sub": recipient.entra_id_sub,
            "subject": subject,
            "html_body": html_body,
            "text_body": text_body,
        }

    async def get_notifications(
        self,
        session: AsyncSession,
        user_id: str,
        tenant_id: str,
        limit: int = 50
    ) -> List[Notification]:
        stmt = (
            select(Notification)
            .filter_by(user_id=user_id, tenant_id=tenant_id)
            .order_by(Notification.created_at.desc())
            .limit(limit)
        )
        return list((await session.execute(stmt)).scalars().all())

    async def mark_read(
        self,
        session: AsyncSession,
        notification_id: str,
        user_id: str,
        tenant_id: str
    ) -> None:
        stmt = select(Notification).filter_by(id=notification_id, user_id=user_id, tenant_id=tenant_id)
        notif = (await session.execute(stmt)).scalars().first()
        if notif:
            notif.is_read = True

    async def mark_all_read(
        self,
        session: AsyncSession,
        user_id: str,
        tenant_id: str
    ) -> None:
        from sqlalchemy import update
        stmt = (
            update(Notification)
            .where(Notification.user_id == user_id, Notification.tenant_id == tenant_id, Notification.is_read == False)
            .values(is_read=True)
        )
        await session.execute(stmt)
    
    @classmethod
    async def create_event(
        cls,
        session: AsyncSession,
        tenant_id: str,
        event_type: str,
        entity_type: str,
        entity_id: str,
        payload: Dict[str, Any]
    ) -> NotificationEvent:
        event = NotificationEvent(
            id=str(uuid.uuid4()),
            tenant_id=tenant_id,
            event_type=event_type,
            entity_type=entity_type,
            entity_id=entity_id,
            payload=payload
        )
        session.add(event)
        await session.flush()
        
        # Fan out
        await cls._fan_out(session, event)
        return event
        
    @classmethod
    async def _fan_out(cls, session: AsyncSession, event: NotificationEvent):
        # Find applicable rules for this tenant and event_type
        stmt = select(NotificationRule).filter_by(
            tenant_id=event.tenant_id,
            event_type=event.event_type,
            active=True
        )
        rules = (await session.execute(stmt)).scalars().all()
        
        for rule in rules:
            target_user_ids = set()
            
            # If rule targets a specific user
            if rule.user_id:
                target_user_ids.add(rule.user_id)
            
            # If rule targets a role
            if rule.role_id:
                # Find users with this role in the tenant
                # Simple implementation assumes ProjectMember Maps user -> role in the tenant
                role_stmt = select(ProjectMember.user_id).filter_by(role=rule.role_id)
                users_with_role = (await session.execute(role_stmt)).scalars().all()
                target_user_ids.update(users_with_role)
                
            for user_id in target_user_ids:
                for channel in rule.channels:
                    delivery = NotificationDelivery(
                        id=str(uuid.uuid4()),
                        tenant_id=event.tenant_id,
                        notification_event_id=event.id,
                        recipient_user_id=user_id,
                        channel=channel,
                        status="pending"
                    )
                    session.add(delivery)

    @classmethod
    async def process_deliveries(cls, session: AsyncSession):
        """
        Background worker entrypoint to process pending deliveries across channels.
        """
        from app.core.config import settings
        from app.integrations.microsoft import get_ms_graph_adapter
        from app.integrations.microsoft.ms_graph_adapter import TeamsDestination, TeamsDestinationType

        stmt = select(NotificationDelivery).filter_by(status="pending")
        deliveries = (await session.execute(stmt)).scalars().all()
        if not deliveries:
            return

        event_ids = list({d.notification_event_id for d in deliveries})
        user_ids = list({d.recipient_user_id for d in deliveries})

        events_map = {
            ev.id: ev
            for ev in (
                await session.execute(
                    select(NotificationEvent).filter(NotificationEvent.id.in_(event_ids))
                )
            ).scalars().all()
        }
        users_map = {
            u.id: u
            for u in (
                await session.execute(select(User).filter(User.id.in_(user_ids)))
            ).scalars().all()
        }

        now = datetime.now(timezone.utc)

        for delivery in deliveries:
            notif_event = events_map.get(delivery.notification_event_id)
            recipient = users_map.get(delivery.recipient_user_id)
            payload = (notif_event.payload if notif_event and isinstance(notif_event.payload, dict) else {})
            title = payload.get("title") or (notif_event.event_type if notif_event else "Probare Notification")
            body = payload.get("body") or f"Notification for {notif_event.entity_type if notif_event else 'record'}"

            try:
                if delivery.channel in ("in_app", "desktop"):
                    # In-app rows are already persisted in notifications; desktop polls /notifications.
                    delivery.status = "sent"
                    delivery.sent_at = now
                elif delivery.channel == "email":
                    to_email = (recipient.email if recipient else "") or payload.get("recipient_email", "")
                    if not is_deliverable_email(to_email):
                        delivery.status = "skipped"
                        continue
                    sent, provider = await EmailService.send_email(
                        to_email=to_email.strip(),
                        subject=f"[Probare] {title}",
                        html_body=payload.get("html_body") or f"<p>{body}</p>",
                        text_body=body,
                    )
                    if sent:
                        delivery.status = "sent"
                        delivery.sent_at = now
                    elif provider == "skipped_synthetic_email":
                        delivery.status = "skipped"
                    else:
                        raise RuntimeError(f"Email delivery unsuccessful via {provider}")
                elif delivery.channel == "teams":
                    if not settings.TEAMS_WEBHOOK_URL:
                        delivery.status = "skipped"
                        continue
                    dest = TeamsDestination(
                        destination_type=TeamsDestinationType.WORKFLOW_WEBHOOK,
                        webhook_url=settings.TEAMS_WEBHOOK_URL,
                    )
                    ok = await get_ms_graph_adapter().send_teams_message(
                        destination=dest,
                        title=title,
                        body=body,
                        metadata=payload,
                    )
                    if not ok:
                        raise RuntimeError("Teams adapter returned failure")
                    delivery.status = "sent"
                    delivery.sent_at = now
                else:
                    delivery.status = "skipped"
            except Exception as e:
                logger.error(f"Failed to deliver notification {delivery.id}: {e}")
                delivery.attempt_count += 1
                if delivery.attempt_count >= 3:
                    delivery.status = "failed"


async def send_email_background_task(email_payload: Dict[str, Any]) -> None:
    """Resolve real email (including via Clerk UserIdentity) and deliver a single targeted email."""
    if not email_payload:
        return

    to_email = (email_payload.get("to_email") or "").strip()
    user_id = email_payload.get("user_id")
    clerk_sub = email_payload.get("entra_id_sub") or ""

    if not is_deliverable_email(to_email) and user_id:
        try:
            from app.models.core import UserIdentity
            from app.services.auth_service import AuthService
            from app.core.database import AsyncSessionLocal

            async with AsyncSessionLocal() as db:
                if not clerk_sub.startswith("user_"):
                    ident_res = await db.execute(
                        select(UserIdentity.provider_subject).filter_by(
                            user_id=user_id, provider="clerk"
                        )
                    )
                    clerk_sub = ident_res.scalars().first() or clerk_sub

                if clerk_sub.startswith("user_"):
                    clerk_email, clerk_name = await AuthService.fetch_clerk_profile(clerk_sub)
                    if clerk_email and is_deliverable_email(clerk_email):
                        to_email = clerk_email.strip()
                        user_obj = (await db.execute(select(User).filter_by(id=user_id))).scalars().first()
                        if user_obj:
                            if not is_deliverable_email(user_obj.email):
                                user_obj.email = to_email
                            if clerk_name and user_obj.name in ("New User", "", None):
                                user_obj.name = clerk_name
                            await db.commit()
        except Exception as exc:
            logger.warning(f"Clerk email lookup failed for user {user_id}: {exc}")

    sent, provider, err = await EmailService.send_email_detailed(
        to_email=to_email,
        subject=email_payload.get("subject", "Probare QEMS Notification"),
        html_body=email_payload.get("html_body", ""),
        text_body=email_payload.get("text_body", ""),
    )
    if not sent:
        logger.warning(f"Background email not delivered to '{to_email}' ({provider}): {err}")

