"""sync_missing_columns

Revision ID: g7b8c9d0e1f2
Revises: f6a7b8c9d0e1
Create Date: 2026-11-28 01:55:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = 'g7b8c9d0e1f2'
down_revision: Union[str, None] = 'f6a7b8c9d0e1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)

    def has_col(table: str, col: str) -> bool:
        return any(c['name'] == col for c in insp.get_columns(table))

    if not has_col('sla_policies', 'warning_threshold_pct'):
        op.add_column('sla_policies', sa.Column('warning_threshold_pct', sa.Integer(), nullable=False, server_default='80'))
        op.alter_column('sla_policies', 'warning_threshold_pct', server_default=None)

    if not has_col('decisions', 'prior_decision_id'):
        op.add_column('decisions', sa.Column('prior_decision_id', sa.String(length=36), nullable=True))
        op.create_foreign_key('fk_decisions_prior_decision_id', 'decisions', 'decisions', ['prior_decision_id'], ['id'], ondelete='SET NULL')

    for tbl in ('evidence_access_logs', 'reopen_events', 'sla_clocks'):
        if not has_col(tbl, 'tenant_id'):
            op.add_column(tbl, sa.Column('tenant_id', sa.String(length=36), nullable=True))
            op.execute(sa.text(
                f"UPDATE {tbl} t SET tenant_id = p.tenant_id FROM projects p WHERE t.project_id = p.id AND t.tenant_id IS NULL"
            ))
            op.alter_column(tbl, 'tenant_id', nullable=False)
            op.create_foreign_key(f'fk_{tbl}_tenant_id', tbl, 'tenants', ['tenant_id'], ['id'], ondelete='CASCADE')
            op.create_index(op.f(f'ix_{tbl}_tenant_id'), tbl, ['tenant_id'], unique=False)


def downgrade() -> None:
    for tbl in ('sla_clocks', 'reopen_events', 'evidence_access_logs'):
        op.drop_index(op.f(f'ix_{tbl}_tenant_id'), table_name=tbl)
        op.drop_constraint(f'fk_{tbl}_tenant_id', tbl, type_='foreignkey')
        op.drop_column(tbl, 'tenant_id')
    op.drop_constraint('fk_decisions_prior_decision_id', 'decisions', type_='foreignkey')
    op.drop_column('decisions', 'prior_decision_id')
    op.drop_column('sla_policies', 'warning_threshold_pct')
