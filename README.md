# ChaosArchitect

A crash-test simulator for distributed software architectures. Import a `docker-compose.yml` or draw your stack on a minimalist visual canvas, trigger deterministic failure cascades and adversarial red-team scenarios, observe live telemetry tick by tick, and apply verified remediation patches before deploying.

## Architecture

- **Backend (`/backend`)**: FastAPI + Pydantic v2 + NetworkX + SQLModel + PyYAML + native `EventSourceResponse` SSE streaming.
  - `app/parsers/compose_parser.py`: Deterministic `docker-compose.yml` parser and hardened Compose diff exporter.
  - `app/engine/graph_analyzer.py`: NetworkX structural security and single-point-of-failure rules.
  - `app/engine/chaos_engine.py`: 8-tick discrete-event failure cascade engine (cache stampedes, unbounded sync hangs, rate-limiter shedding, cost amplification).
  - `app/agents/red_team.py`: Structured adversarial attack-chain and `GraphPatch` generator (uses `OPENAI_API_KEY` when configured, with deterministic offline synthesis fallback).
- **Frontend (`/frontend`)**: Next.js App Router + TypeScript + React Flow (`@xyflow/react`) + Zustand + `@phosphor-icons/react` + `openapi-typescript`, styled with the `minimalist-ui` editorial warm-monochrome system.

## Running Locally

### 1. Backend (FastAPI)

```bash
cd backend
uv sync
uv run uvicorn app.main:app --reload --port 8000
```

Run backend tests:

```bash
cd backend
uv run pytest -v
```

### 2. Frontend (Next.js)

```bash
cd frontend
cp .env.local.example .env.local # optional, defaults to http://localhost:8000
npm run dev
```

Regenerate TypeScript API contracts from FastAPI OpenAPI:

```bash
cd frontend
npx openapi-typescript http://localhost:8000/openapi.json -o src/types/api.ts
```
# chaos-architect
