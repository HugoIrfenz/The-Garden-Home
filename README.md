# The Garden (Garden House)

A local-first multi-agent spatial simulation sandbox where five autonomous AI residents live, talk, form memories and beliefs, and react to weather and household disasters inside an interactive 3D house.

![Garden House Screenshot](./docs/screenshot.png)

## Features

- **Authoritative 2D/3D World & A* Navigation**: Continuous simulation tick loop (`SimulationRuntime`) with deterministic A* grid pathfinding, obstacle avoidance, dynamic replanning, and safe zone invariants (`no injury/death`; stranded residents relocate safely out of flooded zones).
- **Five Distinct Residents**: Angela, Virelia, Nixia, Zaria, and Vivianne—each with personality traits, speech styles, needs (`energy`, `social`, `stimulation`, `comfort`), character initiative scores, anti-overlap turn-taking, and room overhearing.
- **Interactive 3D Garden View**: Built with Three.js—view residents moving in real time, open/closed/storm-damaged windows, rain/storm particles, shallow flood water volumes, planned paths, and walked trajectory trails.
- **Event & Rule Engine**: Data-driven typed rules (such as delayed storm damage to open fragile windows), operator weather/flood triggers, dynamic furniture & `.glb` asset import, and preview-without-mutation.
- **Scoped Memory, Social Sharing & Beliefs**: Per-agent episodic, procedural, and social memory acquisition and retrieval (`confidence: 1.0` direct observation vs. `0.7` social report), evidence-linked beliefs (`TENTATIVE`, `SUPPORTED`, `CONTESTED`, `ARCHIVED`), and generic `relevantMemoryBenefit` decision scoring.
- **Garden Observatory & Experiments**: Inspect per-agent scoped memories, evidence links, decision score breakdowns, live run metrics, JSON/NDJSON exports, and controlled Storm-Learning vs. No-Memory Counterfactual scenarios.

## Architecture

- `apps/server` — Express REST API (`/api/v1`), WebSocket realtime gateway, simulation runtime, A* navigation, memory & belief engine, rule engine, and MySQL persistence (`InMemoryPersistence` fallback available)
- `apps/web` — Vite + React + TypeScript + Three.js Garden View, Inspector, Chat, World Editor, Memory Explorer, and Observatory panels
- `packages/contracts` — Shared Zod schemas and TypeScript contracts
- `packages/presets` — Default `garden_home_v1` world layout, 5 resident profiles, and event rules
- `db/migrations` — MySQL 8.x schema migrations

## Prerequisites

- Node.js 20+
- Docker Desktop (for MySQL 8.4) or a local MySQL 8.x instance

## Quick Start

```powershell
Copy-Item .env.example .env
npm install
docker compose up -d db
npm run db:migrate
npm run db:seed
npm run doctor
npm run dev:server
# In a second terminal:
npm run dev:web
```

Open `http://localhost:5173` in your browser and press **Play**.

> **Running without MySQL:** Set `PERSISTENCE=memory` in `.env` before running `npm run dev:server`.

## Useful Commands

- `npm run build` — build all workspaces (`contracts`, `presets`, `server`, `web`)
- `npm run typecheck` — TypeScript check across all workspaces
- `npm test` — run Vitest unit and Supertest API tests (`25` tests across `7` test files)
- `npm run doctor` — verify Node, MySQL connectivity, migrations, and seed counts
