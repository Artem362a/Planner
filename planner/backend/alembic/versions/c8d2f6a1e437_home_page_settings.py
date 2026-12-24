"""Home page settings: hidden card titles and clickable cards."""
from alembic import op
import sqlalchemy as sa

revision = "c8d2f6a1e437"
down_revision = "b5e1d7a3c902"
branch_labels = None
depends_on = None

_COLUMNS = ("home_titles_hidden", "home_cards_clickable")


def upgrade():
    for name in _COLUMNS:
        op.add_column(
            "users",
            sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.text("false")),
            schema="auth",
        )


def downgrade():
    for name in reversed(_COLUMNS):
        op.drop_column("users", name, schema="auth")
