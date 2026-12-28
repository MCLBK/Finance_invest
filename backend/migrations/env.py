from alembic import context

from app import models
from app.db import Base, engine


def render_item(kind, obj, _):
    """Migrations use the plain column type, so they do not depend on application code."""
    return "sa.DateTime(timezone=True)" if kind == "type" and isinstance(obj, models.UTCDateTime) else False


with engine.begin() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata, compare_type=True, render_item=render_item,
                      render_as_batch=connection.dialect.name == "sqlite")
    with context.begin_transaction():
        context.run_migrations()
