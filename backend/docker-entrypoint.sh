#!/bin/sh
# Container start: refuse unsafe production config, migrate, seed reference data, serve.
set -e
python -c "from app.core.config import get_settings; get_settings().assert_production_ready()"
alembic upgrade head
python -m app.cli seed
# One worker per container: the login/registration rate limiter is in-process.
# Scale horizontally only after moving the limiter to a shared store (see docs/INTEGRATIONS.md).
exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1 --no-server-header
