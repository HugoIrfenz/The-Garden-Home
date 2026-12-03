import { describe, expect, it } from 'vitest';
import type { AgentRuntimeState, WorldConfig } from '@garden-house/contracts';
import { parseOperatorCommand } from '../simulation/agents/command-parser.js';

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
      topic: 'zaria for leaving the window open',
    });
  });
});
