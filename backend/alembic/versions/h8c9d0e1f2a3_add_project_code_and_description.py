"""add_project_code_and_description

Revision ID: h8c9d0e1f2a3
Revises: g7b8c9d0e1f2
Create Date: 2026-11-30 22:25:00.000000

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = 'h8c9d0e1f2a3'
down_revision: Union[str, None] = 'g7b8c9d0e1f2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_cols = {c['name'] for c in insp.get_columns('projects')}

    if 'project_code' not in existing_cols:
        op.add_column('projects', sa.Column('project_code', sa.String(length=50), nullable=True))
        op.create_index(op.f('ix_projects_project_code'), 'projects', ['project_code'], unique=True)
        op.execute(sa.text("""
            WITH numbered AS (
                SELECT id, 'PRJ-' || (10000 + ROW_NUMBER() OVER (ORDER BY created_at ASC, id ASC)) AS new_code
                FROM projects
            )
            UPDATE projects p
            SET project_code = n.new_code
            FROM numbered n
            WHERE p.id = n.id AND p.project_code IS NULL
        """))

    if 'description' not in existing_cols:
        op.add_column('projects', sa.Column('description', sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column('projects', 'description')
    op.drop_index(op.f('ix_projects_project_code'), table_name='projects')
    op.drop_column('projects', 'project_code')
