# ADR-001: Modular Monolith & Authoritative Simulation Runtime

**Status:** Accepted  
**Date:** 2026-11-29

## Context

Garden House is a local-first, five-agent spatial simulation designed for inspectable behavior, deterministic navigation/safety, and MySQL persistence.

## Decision

1. **Modular monolith in TypeScript (`npm` workspaces):**
   - `packages/contracts`: shared types and Zod request/event schemas.
   - `packages/presets`: starter world layout (`garden_home_v1`) and five resident profiles.
   - `apps/server`: Node.js + Express + WebSocket + MySQL runtime.
   - `apps/web`: React + Vite + Three.js viewport.
2. **Authoritative backend runtime:**
   - All world mutations enter through a serialized command queue (`CommandQueue`) and are processed on a 10 Hz server tick.
   - Navigation uses a 4-neighbor A* solver over a 0.5 m occupancy grid rebuilt on topology changes (`navVersion`).
   - The frontend renders server snapshots and deltas with smooth visual interpolation, never authoritative game logic.
3. **Local-first persistence:**
   - MySQL 8.x stores world configs, agent profiles, runs, snapshots, events, tasks, trajectories, and idempotency receipts.
   - No Redis, vector database, or cloud account is required.
