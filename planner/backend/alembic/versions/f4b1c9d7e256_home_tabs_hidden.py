"""Home page setting: hidden timeline/important switch."""
from alembic import op
import sqlalchemy as sa

revision = "f4b1c9d7e256"
down_revision = "d3a9e5b7c214"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "users",
        sa.Column("home_tabs_hidden", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        schema="auth",
    )


def downgrade():
    op.drop_column("users", "home_tabs_hidden", schema="auth")
