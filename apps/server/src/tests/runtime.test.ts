import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { InMemoryPersistence } from '../db/repositories.js';
import { SimulationRuntime } from '../simulation/runtime.js';

describe('SimulationRuntime', () => {
  it('boots paused with five agents in valid positions', async () => {
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES, persistence, 42);
    await runtime.initialize();

    const snap = runtime.getSnapshot();
    expect(snap.status).toBe('PAUSED');
    expect(snap.agents).toHaveLength(5);

    const grid = runtime.getGrid();
    for (const agent of snap.agents) {
      const cell = grid.worldToCell(agent.x, agent.z);
      expect(grid.isWalkable(cell.col, cell.row)).toBe(true);
    }
  });

  it('completes walk task and records trajectory samples', async () => {
    const manualProfiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...p,
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, manualProfiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, manualProfiles, persistence, 42);
    await runtime.initialize();

    runtime.enqueueCommand({ id: 'c1', type: 'START' });
    runtime.enqueueCommand({
      id: 'c2',
      type: 'MOVE_AGENT',
      agentId: 'angela',
      target: { x: 19.0, z: 6.75 }, // Angela bedroom -> hallway
      mode: 'walk',
    });

    for (let i = 0; i < 60; i++) {
      await runtime.stepTick();
    }

    const angela = runtime.getAgent('angela')!;
    expect(angela.activeTask).toBeNull();
    expect(angela.zoneId).toBe('hallway');

    const traj = await persistence.listTrajectory(runtime.getRunId(), 'angela');
    expect(traj.some((t) => t.sampleType === 'START')).toBe(true);
    expect(traj.some((t) => t.sampleType === 'END')).toBe(true);
  });

  it('logs operator relocation separately from walk navigation', async () => {
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES, persistence, 42);
    await runtime.initialize();

    runtime.enqueueCommand({
      id: 'reloc-1',
      type: 'MOVE_AGENT',
      agentId: 'nixia',
      target: { x: 18.0, z: 10.0 },
      mode: 'relocate',
    });
    await runtime.stepTick();

    const nixia = runtime.getAgent('nixia')!;
    expect(nixia.zoneId).toBe('living_room');

    const traj = await persistence.listTrajectory(runtime.getRunId(), 'nixia');
    expect(traj.some((t) => t.sampleType === 'RELOCATE')).toBe(true);
  });

  it('creates a new runId on RESET and restores agent positions', async () => {
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, DEFAULT_AGENT_PROFILES, persistence, 42);
    await runtime.initialize();
    const firstRunId = runtime.getRunId();

    runtime.enqueueCommand({
      id: 'reloc-1',
      type: 'MOVE_AGENT',
      agentId: 'zaria',
      target: { x: 18.0, z: 10.0 },
      mode: 'relocate',
    });
    await runtime.stepTick();
    expect(runtime.getAgent('zaria')!.zoneId).toBe('living_room');

    runtime.enqueueCommand({ id: 'reset-1', type: 'RESET' });
    await runtime.stepTick();

    expect(runtime.getRunId()).not.toBe(firstRunId);
    expect(runtime.getAgent('zaria')!.zoneId).toBe('bedroom_zaria');
    expect(runtime.getStatus()).toBe('PAUSED');
  });
});
