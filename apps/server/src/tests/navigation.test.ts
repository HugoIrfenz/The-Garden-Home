import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { InMemoryPersistence } from '../db/repositories.js';
import { findPathAStar } from '../simulation/navigation/astar.js';
import { OccupancyGrid } from '../simulation/navigation/grid.js';
import {
  findEntityInteractionPath,
  findZoneWalkablePoint,
} from '../simulation/navigation/interaction-points.js';
import { SimulationRuntime } from '../simulation/runtime.js';

describe('Navigation & OccupancyGrid', () => {
  const entities = GARDEN_HOME_V1.entities.map((e) => ({
    ...e,
    state: { ...e.initialState },
  }));
  const grid = new OccupancyGrid(GARDEN_HOME_V1, entities, 1);

  it('NAV-01: finds shortest A* path without crossing blocked cells', () => {
    const start = { x: 1.25, z: 6.75 }; // hallway west
    const end = { x: 22.25, z: 6.75 }; // hallway east
    const res = findPathAStar(grid, start, end);

    expect(res.status).toBe('FOUND');
    expect(res.waypoints.length).toBeGreaterThan(10);
    for (const cell of res.cells) {
      expect(grid.isWalkable(cell.col, cell.row)).toBe(true);
    }
  });

  it('NAV-02: reaches safe zones and garden from all five agent bedrooms', () => {
    const livingRoom = GARDEN_HOME_V1.zones.find((z) => z.id === 'living_room')!;
    const kitchen = GARDEN_HOME_V1.zones.find((z) => z.id === 'kitchen_dining')!;
    const garden = GARDEN_HOME_V1.zones.find((z) => z.id === 'garden')!;

    const livingPt = findZoneWalkablePoint(grid, livingRoom)!;
    const kitchenPt = findZoneWalkablePoint(grid, kitchen)!;
    const gardenPt = findZoneWalkablePoint(grid, garden)!;

    expect(livingPt).not.toBeNull();
    expect(kitchenPt).not.toBeNull();
    expect(gardenPt).not.toBeNull();

    for (const profile of DEFAULT_AGENT_PROFILES) {
      const toLiving = findPathAStar(grid, profile.spawn, livingPt);
      const toKitchen = findPathAStar(grid, profile.spawn, kitchenPt);
      const toGarden = findPathAStar(grid, profile.spawn, gardenPt);

      expect(toLiving.status, `${profile.id} -> living_room`).toBe('FOUND');
      expect(toKitchen.status, `${profile.id} -> kitchen_dining`).toBe('FOUND');
      expect(toGarden.status, `${profile.id} -> garden`).toBe('FOUND');
    }
  });

  it('NAV-03: resolves solid entity target to a walkable interaction point', () => {
    const windowEntity = entities.find((e) => e.id === 'window_vivianne')!;
    const vivianne = DEFAULT_AGENT_PROFILES.find((p) => p.id === 'vivianne')!;

    const resolved = findEntityInteractionPath(grid, vivianne.spawn, windowEntity);
    expect(resolved).not.toBeNull();
    expect(resolved!.path.status).toBe('FOUND');
    const targetCell = grid.worldToCell(resolved!.point.x, resolved!.point.z);
    expect(grid.isWalkable(targetCell.col, targetCell.row)).toBe(true);
  });

  it('NAV-04: replans active path when an obstacle is inserted mid-movement', async () => {
    const manualProfiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...p,
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, manualProfiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, manualProfiles, persistence, 42);
    await runtime.initialize();

    runtime.enqueueCommand({ id: 'cmd-start', type: 'START' });
    runtime.enqueueCommand({
      id: 'cmd-move',
      type: 'MOVE_AGENT',
      agentId: 'vivianne',
      target: { x: 18.5, z: 6.75 }, // walk into hallway east
      mode: 'walk',
    });

    // Advance a few ticks so Vivianne enters the hallway
    for (let i = 0; i < 35; i++) {
      await runtime.stepTick();
    }

    const beforeAgent = runtime.getAgent('vivianne')!;
    expect(beforeAgent.activeTask?.state).toBe('MOVING');

    // Place a blocking table directly ahead in the hallway
    const snap = runtime.getSnapshot();
    runtime.enqueueCommand({
      id: 'cmd-obstacle',
      type: 'UPSERT_ENTITY',
      payload: {
        expectedConfigVersion: snap.configVersion,
        id: 'hallway_obstacle',
        assetId: 'prim_table',
        name: 'Hallway Table',
        type: 'table',
        zoneId: 'hallway',
        transform: { x: 12.0, y: 0, z: 6.25, yaw: 0, scale: 1 },
        footprint: { width: 1.0, depth: 0.8, blocksNavigation: true },
        tags: ['obstacle'],
        capabilities: ['INSPECT'],
        properties: {},
        initialState: {},
      },
    });

    await runtime.stepTick();
    const afterSnap = runtime.getSnapshot();
    expect(afterSnap.navVersion).toBeGreaterThan(snap.navVersion);

    const events = await persistence.listEvents(runtime.getRunId(), 50);
    const replanned = events.find((e) => e.type === 'PATH_REPLANNED');
    expect(replanned).toBeDefined();
  });

  it('NAV-05: rejects unreachable target cleanly', () => {
    // Wall coordinate (0, 0) is inside outer wall inflation
    const res = findPathAStar(grid, { x: 3.5, z: 3.0 }, { x: 0.1, z: 0.1 });
    expect(res.status).toBe('INVALID_TARGET');
  });
});
