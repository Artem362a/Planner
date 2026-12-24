"""Category words that pick the category of a new day task."""
from alembic import op
import sqlalchemy as sa

revision = "d3a9e5b7c214"
down_revision = "c8d2f6a1e437"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "task_categories",
        sa.Column("keywords", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        schema="planning",
    )
    # Те же слова, что bootstrap.DEFAULT_CATEGORIES даёт новым аккаунтам.
    categories = sa.table(
        "task_categories", sa.column("key", sa.String), sa.column("keywords", sa.JSON), schema="planning"
    )
    op.execute(
        categories.update().where(categories.c.key == "university").values(keywords=["лаба", "конспект"])
    )


def downgrade():
    op.drop_column("task_categories", "keywords", schema="planning")
