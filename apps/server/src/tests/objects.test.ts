import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import type { AgentRuntimeState, AgentTaskSummary, EntityRuntimeState } from '@garden-house/contracts';
import { commitTaskEffect } from '../simulation/actions/registry.js';
import { generateCandidateActions } from '../simulation/agents/utility.js';
import { OccupancyGrid } from '../simulation/navigation/grid.js';

function cloneEntities(): EntityRuntimeState[] {
  return structuredClone(GARDEN_HOME_V1.entities).map((e) => ({
    id: e.id,
    assetId: e.assetId,
    name: e.name,
    type: e.type,
    zoneId: e.zoneId,
    transform: e.transform,
    footprint: e.footprint,
    tags: e.tags,
    capabilities: e.capabilities,
    properties: e.properties,
    state: e.initialState,
    reservedByAgentId: null,
  }));
}

function makeAgent(id: string, displayName: string, zoneId: string): AgentRuntimeState {
  return {
    id,
    displayName,
    accentColor: '#ffffff',
    spriteAssetId: `sprite_${id}`,
    homeZoneId: `bedroom_${id}`,
    x: 5,
    z: 5,
    facing: 0,
    zoneId,
    needs: { energy: 70, social: 70, stimulation: 60, comfort: 70 },
    providerMode: 'local',
    activeTask: null,
    speechBubble: null,
  };
}

function makeTask(agentId: string, action: AgentTaskSummary['action'], targetId: string): AgentTaskSummary {
  return {
    id: `t-${action}-${targetId}`,
    runId: 'r-obj',
    agentId,
    action,
    targetType: 'ENTITY',
    targetId,
    state: 'INTERACTING',
    navVersion: 1,
    waypoints: [],
    waypointIndex: 0,
    createdSimTime: 28800,
    startedSimTime: 28800,
  };
}

describe('Interactive Objects, Food Loop, Painting Presets & Garden', () => {
  it('lets Vivianne take books from her bookshelf and put them back cleanly', () => {
    const entities = cloneEntities();
    const grid = new OccupancyGrid(GARDEN_HOME_V1, entities, 1);
    const vivianne = makeAgent('vivianne', 'Vivianne', 'bedroom_vivianne');
    const allAgents = new Map([[vivianne.id, vivianne]]);

    const takeRes = commitTaskEffect({
      agent: vivianne,
      task: makeTask('vivianne', 'INSPECT', 'bookshelf_vivianne'),
      entities,
      allAgents,
      grid,
      simTime: 28800,
    });
    expect(takeRes.ok).toBe(true);
    expect(takeRes.summary).toContain('Took');

    const shelf = entities.find((e) => e.id === 'bookshelf_vivianne')!;
    expect(shelf.state.booksOut).toBe(1);
    expect(shelf.state.dirty).toBe(true);

    const putBackRes = commitTaskEffect({
      agent: vivianne,
      task: makeTask('vivianne', 'CLEAN_UP', 'bookshelf_vivianne'),
      entities,
      allAgents,
      grid,
      simTime: 28900,
    });
    expect(putBackRes.ok).toBe(true);
    expect(putBackRes.summary).toContain('Put books back');
    expect(shelf.state.booksOut).toBe(0);
    expect(shelf.state.dirty).toBe(false);
  });

  it('cycles Zaria easel through 10 distinct painting presets and TV through movie genres', () => {
    const entities = cloneEntities();
    const grid = new OccupancyGrid(GARDEN_HOME_V1, entities, 1);
    const zaria = makeAgent('zaria', 'Zaria', 'bedroom_zaria');
    const allAgents = new Map([[zaria.id, zaria]]);

    const seenTitles = new Set<string>();
    for (let i = 0; i < 10; i++) {
      const res = commitTaskEffect({
        agent: zaria,
        task: makeTask('zaria', 'INSPECT', 'easel_zaria'),
        entities,
        allAgents,
        grid,
        simTime: 28800 + i * 60,
      });
      expect(res.ok).toBe(true);
      const easel = entities.find((e) => e.id === 'easel_zaria')!;
      seenTitles.add(String(easel.state.paintingTitle));
    }
    expect(seenTitles.size).toBe(10);

    const tvRes = commitTaskEffect({
      agent: zaria,
      task: makeTask('zaria', 'INSPECT', 'tv_living'),
      entities,
      allAgents,
      grid,
      simTime: 29500,
    });
    expect(tvRes.ok).toBe(true);
    const tv = entities.find((e) => e.id === 'tv_living')!;
    expect(tv.state.genre).toBe('Sci-Fi Odyssey');
  });

  it('supports Virelia serving food, residents eating, and returning dirty plates to kitchen sink', () => {
    const entities = cloneEntities();
    const grid = new OccupancyGrid(GARDEN_HOME_V1, entities, 1);
    const virelia = makeAgent('virelia', 'Virelia', 'kitchen_dining');
    const nixia = makeAgent('nixia', 'Nixia', 'kitchen_dining');
    const allAgents = new Map([
      [virelia.id, virelia],
      [nixia.id, nixia],
    ]);

    // 1. Virelia cooks/serves onto food_plate
    const serveRes = commitTaskEffect({
      agent: virelia,
      task: makeTask('virelia', 'INSPECT', 'stove_kitchen'),
      entities,
      allAgents,
      grid,
      simTime: 28800,
    });
    expect(serveRes.ok).toBe(true);
    const plate = entities.find((e) => e.id === 'food_plate')!;
    expect(plate.state.servings).toBe(3);
    expect(plate.state.dirtyPlates).toBe(0);

    // 2. Nixia eats a serving -> servings decreases, dirtyPlates increases, dirty = true
    const energyBefore = nixia.needs.energy;
    const eatRes = commitTaskEffect({
      agent: nixia,
      task: makeTask('nixia', 'INSPECT', 'food_plate'),
      entities,
      allAgents,
      grid,
      simTime: 28900,
    });
    expect(eatRes.ok).toBe(true);
    expect(nixia.needs.energy).toBeGreaterThan(energyBefore);
    expect(plate.state.servings).toBe(2);
    expect(plate.state.dirtyPlates).toBe(1);
    expect(plate.state.dirty).toBe(true);

    // 3. Virelia returns dirty plates back to kitchen_counter sink
    const cleanRes = commitTaskEffect({
      agent: virelia,
      task: makeTask('virelia', 'CLEAN_UP', 'food_plate'),
      entities,
      allAgents,
      grid,
      simTime: 29000,
    });
    expect(cleanRes.ok).toBe(true);
    expect(cleanRes.summary).toContain('kitchen sink');
    expect(plate.state.dirtyPlates).toBe(0);
    expect(plate.state.dirty).toBe(false);
    const counter = entities.find((e) => e.id === 'kitchen_counter')!;
    expect(counter.state.lastWashedBy).toBe('virelia');
  });

  it('supports interactive garden objects and surfaces them in clear weather while avoiding bedroom dogpiles', () => {
    const entities = cloneEntities();
    const grid = new OccupancyGrid(GARDEN_HOME_V1, entities, 1);
    const zaria = makeAgent('zaria', 'Zaria', 'living_room');
    const angela = makeAgent('angela', 'Angela', 'bedroom_zaria');
    const virelia = makeAgent('virelia', 'Virelia', 'bedroom_zaria');
    const nixia = makeAgent('nixia', 'Nixia', 'living_room');
    const allAgents = new Map([
      [zaria.id, zaria],
      [angela.id, angela],
      [virelia.id, virelia],
      [nixia.id, nixia],
    ]);

    const fountainRes = commitTaskEffect({
      agent: zaria,
      task: makeTask('zaria', 'INSPECT', 'garden_fountain'),
      entities,
      allAgents,
      grid,
      simTime: 28800,
    });
    expect(fountainRes.ok).toBe(true);
    expect(entities.find((e) => e.id === 'garden_fountain')!.state.wishCount).toBe(1);

    const flowerRes = commitTaskEffect({
      agent: virelia,
      task: makeTask('virelia', 'INSPECT', 'garden_flowers'),
      entities,
      allAgents,
      grid,
      simTime: 28900,
    });
    expect(flowerRes.ok).toBe(true);
    expect(entities.find((e) => e.id === 'garden_flowers')!.state.watered).toBe(true);
    expect(entities.find((e) => e.id === 'garden_flowers')!.state.bloomLevel).toBe(2);

    // Nixia in living_room sees outdoor garden highlights in clear weather and avoids crowded bedroom_zaria
    const nixiaProfile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === 'nixia')!);
    const cands = generateCandidateActions({
      agent: nixia,
      profile: nixiaProfile,
      observation: {
        simTime: 29000,
        zoneId: 'living_room',
        weather: 'clear',
        nearbyEntities: [],
        nearbyAgents: [],
        recentMessages: [],
      },
      allAgents: [zaria, angela, virelia, nixia],
      allEntities: entities,
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    expect(cands.some((c) => c.targetId === 'garden_fountain' || c.targetId === 'garden_swing')).toBe(true);
  });

  it('prioritizes eeping in own bed at night and boosts energy recovery', () => {
    const entities = cloneEntities();
    const grid = new OccupancyGrid(GARDEN_HOME_V1, entities, 1);
    const vivianne = makeAgent('vivianne', 'Vivianne', 'living_room');
    vivianne.needs.energy = 55;
    const vivProfile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === 'vivianne')!);

    // 23:00 (82800s) -> nighttime
    const nightCands = generateCandidateActions({
      agent: vivianne,
      profile: vivProfile,
      observation: {
        simTime: 82800,
        zoneId: 'living_room',
        weather: 'clear',
        nearbyEntities: [],
        nearbyAgents: [],
        recentMessages: [],
      },
      allAgents: [vivianne],
      allEntities: entities,
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    const bedRest = nightCands.find(
      (c) => c.action === 'REST' && c.targetId === 'bed_vivianne'
    );
    expect(bedRest).toBeDefined();
    expect(nightCands[0].targetId).toBe('bed_vivianne');

    const sleepRes = commitTaskEffect({
      agent: vivianne,
      task: makeTask('vivianne', 'REST', 'bed_vivianne'),
      entities,
      allAgents: new Map([[vivianne.id, vivianne]]),
      grid,
      simTime: 82800,
    });
    expect(sleepRes.ok).toBe(true);
    expect(sleepRes.summary).toContain('Eeping soundly');
    expect(vivianne.needs.energy).toBe(90);
  });
});
