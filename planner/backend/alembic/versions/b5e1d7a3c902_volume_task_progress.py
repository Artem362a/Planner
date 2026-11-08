"""Volume week tasks: unit and per-day progress."""
from alembic import op
import sqlalchemy as sa

revision = "b5e1d7a3c902"
down_revision = "f19c4a82b607"
branch_labels = None
depends_on = None


def upgrade():
    # Единица объёма («стр.», «км», «мин»…) у недельной задачи типа volume.
    op.add_column("week_tasks", sa.Column("volume_unit", sa.String(length=24), nullable=True), schema="planning")
    # Сколько сделано в конкретный день по экземпляру объёмной задачи.
    op.add_column("day_tasks", sa.Column("volume_done", sa.Integer(), nullable=True), schema="planning")


def downgrade():
    op.drop_column("day_tasks", "volume_done", schema="planning")
    op.drop_column("week_tasks", "volume_unit", schema="planning")
