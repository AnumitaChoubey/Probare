import asyncio
import html
import logging
import smtplib
import ssl
from email.message import EmailMessage
from typing import Optional, Tuple

import httpx

from app.core.config import settings

logger = logging.getLogger(__name__)

_SYNTHETIC_EMAIL_DOMAINS = ("@clerk.local", "@demo.internal", "@example.com")


def is_deliverable_email(email: Optional[str]) -> bool:
    """Return True only when the address is a real, non-synthetic email."""
    if not email or "@" not in email:
        return False
    lower = email.strip().lower()
    if any(lower.endswith(domain) for domain in _SYNTHETIC_EMAIL_DOMAINS):
        return False
    local, _, host = lower.partition("@")
    return bool(local and "." in host)


def build_evaluation_email(
    *,
    recipient_name: str,
    heading: str,
    intro: str,
    event_number: str,
    title: str,
    severity: str,
    process_area: str,
    sop_id: str,
    status: str,
    evaluator_name: str,
    sla_text: str,
    details: str,
    action_note: str,
    app_url: Optional[str] = None,
) -> Tuple[str, str]:
    """Build clean HTML and plain-text email bodies with strict HTML escaping."""
    safe_name = html.escape(recipient_name or "Team Member")
    safe_heading = html.escape(heading)
    safe_intro = html.escape(intro)
    safe_num = html.escape(event_number or "Quality Event")
    safe_title = html.escape(title or "")
    safe_severity = html.escape((severity or "MEDIUM").upper())
    safe_process = html.escape(process_area or "General")
    safe_sop = html.escape(sop_id or "SOP-GEN-001")
    safe_status = html.escape(status or "Logged")
    safe_evaluator = html.escape(evaluator_name or "QA Evaluator")
    safe_sla = html.escape(sla_text or "24 hours to review or rebut")
    safe_details = html.escape((details or "").strip()[:800]).replace("\n", "<br/>")
    safe_action = html.escape(action_note)
    clean_url = (app_url or settings.FRONTEND_APP_URL or "").strip()

    sev_colors = {
        "CRITICAL": ("#991B1B", "#FEE2E2"),
        "HIGH": ("#9A3412", "#FFEDD5"),
        "MEDIUM": ("#1E40AF", "#DBEAFE"),
        "LOW": ("#334155", "#F1F5F9"),
    }
    sev_fg, sev_bg = sev_colors.get((severity or "MEDIUM").upper(), ("#1E40AF", "#DBEAFE"))

    cta_html = ""
    if clean_url:
        safe_url = html.escape(clean_url, quote=True)
        cta_html = (
            f'<div style="margin-top:20px;">'
            f'<a href="{safe_url}" style="display:inline-block;background:#1e293b;color:#ffffff;'
            f'text-decoration:none;padding:10px 18px;border-radius:6px;font-size:13px;font-weight:600;">'
            f'Open Probare QEMS</a></div>'
        )

    details_html = ""
    if safe_details:
        details_html = (
            f'<div style="margin-top:16px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;'
            f'border-radius:6px;font-size:13px;line-height:1.5;color:#334155;">'
            f'<div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.04em;'
            f'color:#64748b;margin-bottom:6px;">Summary / Notes</div>'
            f'{safe_details}</div>'
        )

    html_body = f"""<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
    <div style="padding:18px 24px;background:#0f172a;color:#ffffff;">
      <div style="font-size:11px;letter-spacing:0.08em;text-transform:uppercase;color:#94a3b8;font-weight:600;">Probare Enterprise QEMS</div>
      <div style="font-size:17px;font-weight:700;margin-top:4px;">{safe_heading}</div>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 12px 0;font-size:14px;">Hi {safe_name},</p>
      <p style="margin:0 0 16px 0;font-size:14px;line-height:1.5;color:#334155;">{safe_intro}</p>

      <table style="width:100%;border-collapse:collapse;font-size:13px;border:1px solid #e2e8f0;border-radius:6px;">
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;width:36%;border-bottom:1px solid #e2e8f0;">Event ID</td>
          <td style="padding:8px 12px;font-family:monospace;font-weight:700;border-bottom:1px solid #e2e8f0;">{safe_num}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Title</td>
          <td style="padding:8px 12px;font-weight:600;border-bottom:1px solid #e2e8f0;">{safe_title}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Severity</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;">
            <span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:700;color:{sev_fg};background:{sev_bg};">{safe_severity}</span>
          </td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Process / SOP</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;">{safe_process} • {safe_sop}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Evaluated By</td>
          <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;">{safe_evaluator}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;border-bottom:1px solid #e2e8f0;">Status</td>
          <td style="padding:8px 12px;font-weight:600;border-bottom:1px solid #e2e8f0;">{safe_status}</td>
        </tr>
        <tr>
          <td style="padding:8px 12px;background:#f8fafc;color:#64748b;font-weight:600;">SLA Window</td>
          <td style="padding:8px 12px;">{safe_sla}</td>
        </tr>
      </table>

      {details_html}

      <p style="margin:16px 0 0 0;font-size:13px;line-height:1.5;color:#334155;"><strong>Next Step:</strong> {safe_action}</p>
      {cta_html}
    </div>
    <div style="padding:12px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;">
      This notification was sent exclusively to you because you are the Employee Evaluated for {safe_num}.
    </div>
  </div>
</body>
</html>"""

    text_body = (
        f"Hi {recipient_name or 'Team Member'},\n\n"
        f"{intro}\n\n"
        f"Event ID: {event_number}\n"
        f"Title: {title}\n"
        f"Severity: {(severity or 'MEDIUM').upper()}\n"
        f"Process / SOP: {process_area or 'General'} ({sop_id or 'SOP-GEN-001'})\n"
        f"Evaluated By: {evaluator_name or 'QA Evaluator'}\n"
        f"Status: {status}\n"
        f"SLA Window: {sla_text}\n\n"
        f"Summary:\n{(details or '').strip()[:800]}\n\n"
        f"Next Step: {action_note}\n"
        + (f"\nOpen Probare: {clean_url}\n" if clean_url else "")
    )
    return html_body, text_body


class EmailService:
    """Delivers transactional emails using Resend HTTPS API, SMTP, or MS Graph."""

    @staticmethod
    def _resolve_from_address(for_smtp: bool = False) -> str:
        raw_from = (settings.EMAIL_FROM or "").strip()
        smtp_user = (settings.SMTP_USER or "").strip()

        if raw_from:
            if "@" in raw_from:
                return raw_from
            # Display-name-only EMAIL_FROM (e.g. "Probare QEMS") must still have an address
            addr = smtp_user if (for_smtp and "@" in smtp_user) else "onboarding@resend.dev"
            return f"{raw_from} <{addr}>"

        if smtp_user and "@" in smtp_user:
            return f"Probare QEMS <{smtp_user}>"
        return "Probare QEMS <onboarding@resend.dev>"

    @classmethod
    async def send_via_resend(
        cls,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str,
    ) -> Tuple[bool, Optional[str]]:
        api_key = (settings.RESEND_API_KEY or "").strip()
        if not api_key:
            return False, "RESEND_API_KEY not set"

        from_addr = cls._resolve_from_address(for_smtp=False)
        async with httpx.AsyncClient(timeout=12.0) as client:
            resp = await client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": from_addr,
                    "to": [to_email],
                    "subject": subject,
                    "html": html_body,
                    "text": text_body,
                },
            )
            if resp.status_code >= 400:
                detail = f"Resend API rejected email ({resp.status_code}): {resp.text[:300]}"
                logger.error(detail)
                return False, detail
            return True, None

    @classmethod
    def _send_via_smtp_sync(
        cls,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str,
    ) -> bool:
        smtp_user = (settings.SMTP_USER or "").strip()
        smtp_password = (settings.SMTP_PASSWORD or "").strip()
        smtp_host = (settings.SMTP_HOST or ("smtp.gmail.com" if smtp_user and smtp_password else "")).strip()
        if not smtp_host or not smtp_user or not smtp_password:
            return False

        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = cls._resolve_from_address(for_smtp=True)
        msg["To"] = to_email
        msg.set_content(text_body)
        msg.add_alternative(html_body, subtype="html")

        port = int(settings.SMTP_PORT or 587)
        context = ssl.create_default_context()

        if settings.SMTP_USE_SSL or port == 465:
            with smtplib.SMTP_SSL(smtp_host, port, timeout=15, context=context) as server:
                server.login(smtp_user, smtp_password)
                server.send_message(msg)
        else:
            with smtplib.SMTP(smtp_host, port, timeout=15) as server:
                server.ehlo()
                if settings.SMTP_USE_TLS:
                    server.starttls(context=context)
                    server.ehlo()
                server.login(smtp_user, smtp_password)
                server.send_message(msg)
        return True

    @classmethod
    async def send_email_detailed(
        cls,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str = "",
    ) -> Tuple[bool, str, Optional[str]]:
        """Send email and return (sent, provider_or_reason, error_detail)."""
        clean_to = (to_email or "").strip()
        if not is_deliverable_email(clean_to):
            reason = f"Non-deliverable or synthetic email address: '{clean_to}'"
            logger.info(f"Skipping email delivery: {reason}")
            return False, "skipped_synthetic_email", reason

        errors: list[str] = []

        if (settings.RESEND_API_KEY or "").strip():
            try:
                ok, err = await cls.send_via_resend(
                    to_email=clean_to,
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body or subject,
                )
                if ok:
                    logger.info(f"Email delivered via Resend to {clean_to}.")
                    return True, "resend", None
                if err:
                    errors.append(err)
            except Exception as exc:
                err = f"Resend delivery error: {exc}"
                logger.error(f"Resend delivery error for {clean_to}: {exc}")
                errors.append(err)

        smtp_user = (settings.SMTP_USER or "").strip()
        smtp_password = (settings.SMTP_PASSWORD or "").strip()
        smtp_host = (settings.SMTP_HOST or ("smtp.gmail.com" if smtp_user and smtp_password else "")).strip()
        if smtp_host and smtp_user and smtp_password:
            try:
                sent = await asyncio.to_thread(
                    cls._send_via_smtp_sync,
                    to_email=clean_to,
                    subject=subject,
                    html_body=html_body,
                    text_body=text_body or subject,
                )
                if sent:
                    logger.info(f"Email delivered via SMTP ({smtp_host}) to {clean_to}.")
                    return True, "smtp", None
            except Exception as exc:
                err = f"SMTP delivery error: {exc}"
                logger.error(f"SMTP delivery error for {clean_to}: {exc}")
                errors.append(err)

        if settings.MS_GRAPH_PROVIDER.lower() != "mock":
            try:
                from app.integrations.microsoft import get_ms_graph_adapter

                adapter = get_ms_graph_adapter()
                if await adapter.send_outlook_email(
                    recipient_email=clean_to,
                    subject=subject,
                    body=html_body,
                    is_html=True,
                ):
                    logger.info(f"Email delivered via MS Graph to {clean_to}.")
                    return True, "ms_graph", None
                errors.append("MS Graph returned False")
            except Exception as exc:
                err = f"MS Graph email error: {exc}"
                logger.error(f"MS Graph email error for {clean_to}: {exc}")
                errors.append(err)

        if errors:
            return False, "failed", "; ".join(errors)

        logger.warning(
            "Email not sent because no email provider is configured "
            "(set RESEND_API_KEY or SMTP_USER/SMTP_PASSWORD)."
        )
        return False, "unconfigured", "No email provider configured (set RESEND_API_KEY or SMTP_USER/SMTP_PASSWORD)."

    @classmethod
    async def send_email(
        cls,
        *,
        to_email: str,
        subject: str,
        html_body: str,
        text_body: str = "",
    ) -> Tuple[bool, str]:
        """Send email using the first configured real transport (Resend -> SMTP -> MS Graph)."""
        sent, provider, _ = await cls.send_email_detailed(
            to_email=to_email,
            subject=subject,
            html_body=html_body,
            text_body=text_body,
        )
        return sent, provider
