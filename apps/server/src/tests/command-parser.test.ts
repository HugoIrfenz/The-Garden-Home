import { describe, expect, it } from 'vitest';
import type { AgentRuntimeState, WorldConfig } from '@garden-house/contracts';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { InMemoryPersistence } from '../db/repositories.js';
import { parseOperatorCommand } from '../simulation/agents/command-parser.js';
import { SimulationRuntime } from '../simulation/runtime.js';

const zones: WorldConfig['zones'] = [
  {
    id: 'living_room',
    name: 'Living Room',
    bounds: { minX: 0, minZ: 0, maxX: 8, maxZ: 8 },
    indoor: true,
    sheltered: true,
    comfort: 80,
    noise: 20,
    novelty: 30,
    tags: [],
  },
  {
    id: 'kitchen',
    name: 'Kitchen',
    bounds: { minX: 8, minZ: 0, maxX: 14, maxZ: 6 },
    indoor: true,
    sheltered: true,
    comfort: 70,
    noise: 30,
    novelty: 30,
    tags: [],
  },
  {
    id: 'garden',
    name: 'Garden',
    bounds: { minX: 0, minZ: 16.5, maxX: 14, maxZ: 20 },
    indoor: false,
    sheltered: false,
    comfort: 85,
    noise: 15,
    novelty: 45,
    tags: ['outdoor'],
  },
];

const makeAgent = (id: string, displayName: string): AgentRuntimeState => ({
  id,
  displayName,
  x: 2,
  z: 2,
  facing: 0,
  zoneId: 'living_room',
  needs: { energy: 80, social: 70, stimulation: 70, comfort: 80 },
  activeTask: null,
  speechBubble: null,
  accentColor: '#ffffff',
  spriteAssetId: 'default',
  homeZoneId: 'living_room',
  providerMode: 'local',
});

const agents: AgentRuntimeState[] = [
  makeAgent('angela', 'Angela'),
  makeAgent('nixia', 'Nixia'),
  makeAgent('zaria', 'Zaria'),
];

describe('parseOperatorCommand', () => {
  it('parses zone navigation commands like "go to the living room"', () => {
    const res = parseOperatorCommand('go to the living room', zones, agents, 'angela');
    expect(res).toEqual({
      kind: 'MOVE_TO_ZONE',
      zoneId: 'living_room',
      zoneName: 'Living Room',
    });
  });

  it('parses multi-step social commands like "See nixia and hug her"', () => {
    const res = parseOperatorCommand('See nixia and hug her', zones, agents, 'angela');
    expect(res).toEqual({
      kind: 'INTERACT_AGENT',
      action: 'HUG',
      targetAgentId: 'nixia',
      targetName: 'Nixia',
      topic: 'See nixia and hug her',
    });
  });

  it('parses general scold commands like "Scold bla bla bla"', () => {
    const res = parseOperatorCommand('Scold bla bla bla', zones, agents, 'angela');
    expect(res).toEqual({
      kind: 'INTERACT_AGENT',
      action: 'SCOLD',
      targetAgentId: null,
      targetName: null,
      topic: 'bla bla bla',
    });
  });

  it('parses targeted scold commands like "Scold zaria for leaving the window open"', () => {
    const res = parseOperatorCommand(
      'Scold zaria for leaving the window open',
      zones,
      agents,
      'angela'
    );
    expect(res).toEqual({
      kind: 'INTERACT_AGENT',
      action: 'SCOLD',
      targetAgentId: 'zaria',
      targetName: 'Zaria',
      topic: 'leaving the window open',
    });
  });

  it('parses "Vivianne can you sit at the garden?" as MOVE_TO_ZONE with preferRest', () => {
    const res = parseOperatorCommand(
      'Vivianne can you sit at the garden?',
      zones,
      agents,
      'vivianne'
    );
    expect(res).toEqual({
      kind: 'MOVE_TO_ZONE',
      zoneId: 'garden',
      zoneName: 'Garden',
      preferRest: true,
    });
  });

  it('parses "Virelia dear, can you take pastries and give it to nixia?" as GIVE action', () => {
    const res = parseOperatorCommand(
      'Virelia dear, can you take pastries and give it to nixia?',
      zones,
      agents,
      'virelia'
    );
    expect(res).toEqual({
      kind: 'INTERACT_AGENT',
      action: 'GIVE',
      targetAgentId: 'nixia',
      targetName: 'Nixia',
      topic: 'pastries',
    });
  });

  it('tracks moving Nixia in SimulationRuntime when Vivianne is ordered to "scold nixia" and remembers it', async () => {
    const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42);
    await runtime.initialize();

    // Place Vivianne on the left side of the hallway and Nixia further east, then walk Nixia further east
    runtime.enqueueCommand({
      id: 'reloc-v',
      type: 'MOVE_AGENT',
      agentId: 'vivianne',
      target: { x: 4.5, z: 6.75 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({
      id: 'reloc-n',
      type: 'MOVE_AGENT',
      agentId: 'nixia',
      target: { x: 8.5, z: 6.75 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({ id: 'start', type: 'START' });
    await runtime.stepTick();

    runtime.enqueueCommand({
      id: 'walk-n',
      type: 'MOVE_AGENT',
      agentId: 'nixia',
      target: { x: 14.5, z: 6.75 },
      mode: 'walk',
    });
    runtime.enqueueCommand({
      id: 'cmd-scold',
      type: 'SEND_OPERATOR_MESSAGE',
      agentId: 'vivianne',
      text: 'scold nixia',
      senderName: 'Hugo',
    });

    for (let i = 0; i < 120; i++) {
      await runtime.stepTick();
    }

    const vivianne = runtime.getAgent('vivianne')!;
    const nixia = runtime.getAgent('nixia')!;
    expect(Math.hypot(vivianne.x - nixia.x, vivianne.z - nixia.z)).toBeLessThanOrEqual(2.5);

    const nixiaInbox = await persistence.listMessages(runtime.getRunId(), 'nixia', 10);
    const scoldMsg = nixiaInbox.find((m) => m.senderId === 'vivianne');
    expect(scoldMsg).toBeDefined();
    expect(scoldMsg!.text.toLowerCase()).toContain('behave');

    const vivMemories = await persistence.listMemories(runtime.getRunId(), 'vivianne', {
      includeArchived: false,
      limit: 50,
    });
    expect(vivMemories.some((m) => m.tags.includes('scold') && m.tags.includes('operator'))).toBe(true);
  });
});
