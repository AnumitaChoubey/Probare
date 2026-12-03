import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.future import select

from app.models.integration import (
    AuditEvent,
    IntegrationEvent,
    MicrosoftResourceMapping,
    MicrosoftSubscription,
)

logger = logging.getLogger(__name__)


class InboxWorker:
    MAX_RETRIES = 5

    async def process_inbox_queue(self, session: AsyncSession, worker_id: str = "inbox-worker-1") -> None:
        """
        Process the inbound integration events queue safely using SKIP LOCKED.
        """
        logger.info("Starting inbox processing cycle...")
        batch_size = 50
        current_time = datetime.now(timezone.utc)

        stmt = (
            select(IntegrationEvent)
            .filter(
                IntegrationEvent.status == "PENDING",
                (IntegrationEvent.next_attempt_at == None) | (IntegrationEvent.next_attempt_at <= current_time),
            )
            .order_by(IntegrationEvent.created_at.asc())
            .limit(batch_size)
            .with_for_update(skip_locked=True)
        )

        result = await session.execute(stmt)
        events = result.scalars().all()
        if not events:
            return

        logger.info(f"[{worker_id}] Claimed {len(events)} inbox events for processing.")

        for event in events:
            try:
                if event.source == "MICROSOFT_GRAPH":
                    await self._handle_ms_graph_event(session, event)
                else:
                    logger.warning(f"Unknown inbox event source '{event.source}' for event {event.id}")
                    event.error_info = f"Unsupported source: {event.source}"

                event.status = "PROCESSED"
            except Exception as e:
                logger.error(f"Error processing inbox event {event.id}: {e}")
                event.retry_count = (event.retry_count or 0) + 1
                event.error_info = str(e)
                if event.retry_count >= self.MAX_RETRIES:
                    event.status = "FAILED"
                else:
                    backoff_seconds = min(3600, 60 * (2 ** (event.retry_count - 1)))
                    event.next_attempt_at = current_time + timedelta(seconds=backoff_seconds)

        logger.info("Inbox processing cycle complete.")

    async def _handle_ms_graph_event(self, session: AsyncSession, event: IntegrationEvent) -> None:
        payload = event.payload if isinstance(event.payload, dict) else {}
        subscription_id = event.subscription_id or payload.get("subscriptionId")
        lifecycle_event = payload.get("lifecycleEvent")
        change_type = payload.get("changeType")
        resource = payload.get("resource")
        resource_id = (payload.get("resourceData") or {}).get("id") if isinstance(payload.get("resourceData"), dict) else None

        subscription = None
        if subscription_id:
            subscription = (
                await session.execute(
                    select(MicrosoftSubscription).filter_by(subscription_id=subscription_id)
                )
            ).scalars().first()

        tenant_id = event.tenant_id or (subscription.tenant_id if subscription else None)

        if lifecycle_event == "subscriptionRemoved" and subscription:
            await session.delete(subscription)
            logger.info(f"Removed expired/revoked Microsoft subscription {subscription_id}")
        elif lifecycle_event == "reauthorizationRequired" and subscription and payload.get("subscriptionExpirationDateTime"):
            try:
                subscription.expiration_date = datetime.fromisoformat(
                    str(payload["subscriptionExpirationDateTime"]).replace("Z", "+00:00")
                )
            except ValueError:
                pass

        mapping = None
        lookup_key = resource_id or resource
        if lookup_key:
            mapping = (
                await session.execute(
                    select(MicrosoftResourceMapping).filter_by(microsoft_resource_id=str(lookup_key))
                )
            ).scalars().first()

        if mapping and tenant_id:
            session.add(
                AuditEvent(
                    tenant_id=tenant_id,
                    project_id=event.project_id,
                    entity_type=mapping.internal_entity_type,
                    entity_id=mapping.internal_entity_id,
                    action="MS_GRAPH_WEBHOOK",
                    actor_id="system",
                    new_value={
                        "change_type": change_type,
                        "lifecycle_event": lifecycle_event,
                        "resource": resource,
                        "external_event_id": event.external_event_id,
                    },
                )
            )
