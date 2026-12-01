import json
from pathlib import Path
from app.core.roles import ALLOWED_ROLES, ALLOWED_ROLE_SET, normalize_role


def test_allowed_roles_exact_set():
    assert ALLOWED_ROLES == (
        "Frontline Employee",
        "QA Auditor",
        "QA Manager",
        "Quality Governance",
        "System Administrator",
    )


def test_normalize_role_rejects_removed_roles():
    for removed in ("Team Lead", "QA Reviewer", "Executive / Leadership", "Administrator", "Platform Admin", ""):
        assert normalize_role(removed) == "Frontline Employee"
    assert normalize_role("QA Manager") == "QA Manager"


def test_state_machine_uses_only_allowed_roles():
    sm_path = Path(__file__).resolve().parents[2] / "app" / "core" / "state_machine.json"
    data = json.loads(sm_path.read_text(encoding="utf-8"))
    for action, action_roles in data.get("roles", {}).items():
        assert action_roles, f"{action} should have at least one allowed role"
        for role in action_roles:
            assert role in ALLOWED_ROLE_SET, f"Unexpected role '{role}' in state_machine.json for '{action}'"
