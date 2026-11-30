"""add_calibration_session_code

Revision ID: i9d0e1f2a3b4
Revises: h8c9d0e1f2a3
Create Date: 2026-11-30 23:30:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = 'i9d0e1f2a3b4'
down_revision: Union[str, None] = 'h8c9d0e1f2a3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_cols = {c['name'] for c in insp.get_columns('calibration_sessions')}

    if 'session_code' not in existing_cols:
        op.add_column('calibration_sessions', sa.Column('session_code', sa.String(length=50), nullable=True))
        op.create_index(op.f('ix_calibration_sessions_session_code'), 'calibration_sessions', ['session_code'], unique=True)
        op.execute(sa.text("""
            WITH numbered AS (
                SELECT id, 'CAL-' || (10000 + ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC)) AS new_code
                FROM calibration_sessions
            )
            UPDATE calibration_sessions c
            SET session_code = n.new_code
            FROM numbered n
            WHERE c.id = n.id AND c.session_code IS NULL
        """))


def downgrade() -> None:
    op.drop_index(op.f('ix_calibration_sessions_session_code'), table_name='calibration_sessions')
    op.drop_column('calibration_sessions', 'session_code')
