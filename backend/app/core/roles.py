"""Canonical QEMS user roles."""

ALLOWED_ROLES: tuple[str, ...] = (
    "Frontline Employee",
    "QA Auditor",
    "QA Manager",
    "Quality Governance",
    "System Administrator",
)

ALLOWED_ROLE_SET: frozenset[str] = frozenset(ALLOWED_ROLES)


def normalize_role(role: str | None, fallback: str = "Frontline Employee") -> str:
    """Return the role if it is in ALLOWED_ROLES, otherwise fallback."""
    if role and role in ALLOWED_ROLE_SET:
        return role
    return fallback
