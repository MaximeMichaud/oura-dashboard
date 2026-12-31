.PHONY: setup demo demo-down up up-full down logs status psql backup migrate upgrade-postgres oauth-setup lint format format-check test test-quick audit ci pre-commit clean

.DEFAULT_GOAL := up

DEMO_COMPOSE = docker compose --env-file /dev/null -f compose.demo.yaml -p oura-dashboard-demo

setup:
	@python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null || \
		{ echo 'Guided setup needs Python 3.10 or newer. See docs/setup.md for manual setup with Docker.' >&2; exit 1; }
	@python3 scripts/setup_local.py

demo:
	$(DEMO_COMPOSE) up -d --build --wait
	@echo "Open Streamlit at http://127.0.0.1:18502 or Grafana at http://127.0.0.1:13002"

demo-down:
	$(DEMO_COMPOSE) down --volumes

up:
	docker compose up -d --build

up-full:
	docker compose --profile ingestion up -d --build

down:
	docker compose --profile ingestion down

logs:
	docker compose --profile ingestion logs -f

status:
	@docker compose --profile ingestion ps --all
	@echo ""
	@echo "--- Sync Log ---"
	@docker compose exec -T postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" -c "SELECT endpoint, last_sync_date, record_count, last_success_at, consecutive_failures FROM sync_log ORDER BY endpoint;"'

psql:
	docker compose exec postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

# Save and verify the database outside the repository. Set BACKUP_DIR to change the destination.
backup:
	@bash scripts/backup.sh

migrate:
	docker compose run --rm migrate

upgrade-postgres:
	@running=$$(docker compose --profile ingestion ps --status running -q postgres migrate ingestion grafana streamlit) || exit 1; \
	if [ -n "$$running" ]; then echo "Stop the stack first with docker compose --profile ingestion stop" >&2; exit 1; fi
	docker compose create --no-recreate postgres
	docker compose run --rm --no-deps -T --build postgres-upgrade upgrade

# One-shot local OAuth setup. The callback is published on 127.0.0.1:8765 only.
# To use a different port, set OURA_REDIRECT_URI (e.g. http://localhost:9000/callback)
# AND update the -p mapping below to match, otherwise Docker won't publish that port.
oauth-setup:
	docker compose build ingestion
	docker compose run --rm --no-deps --user "$$(id -u):$$(id -g)" -p 127.0.0.1:8765:8765 -v "$(CURDIR):/workspace" -w /workspace -e PYTHONPATH=/workspace/ingestion ingestion python -m oura_ingest.cli --oauth-setup --oauth-host 0.0.0.0

# ---------------------------------------------------------------------------
# CI / quality targets
# ---------------------------------------------------------------------------

PYTHON_SOURCES = ingestion/ streamlit/ tests/ scripts/*.py

lint:
	ruff check $(PYTHON_SOURCES)

format:
	ruff format $(PYTHON_SOURCES)

format-check:
	ruff format --check $(PYTHON_SOURCES)

test:
	pytest tests/ --cov=oura_ingest --cov-branch --cov-report=term-missing --cov-fail-under=93

test-quick:
	pytest

audit:
	pip-audit -r ingestion/requirements.txt
	pip-audit --strict --vulnerability-service osv -r streamlit/requirements.txt
	npm audit --prefix scripts --audit-level=high

ci: lint format-check test

pre-commit:
	pre-commit install

clean:
	find . -type d -name __pycache__ -exec rm -rf {} +
	find . -type d -name .pytest_cache -exec rm -rf {} +
	find . -type d -name .ruff_cache -exec rm -rf {} +
