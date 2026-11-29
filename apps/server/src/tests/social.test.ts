import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { InMemoryPersistence } from '../db/repositories.js';
import { generateCandidateActions } from '../simulation/agents/utility.js';
import { LocalDecisionProvider } from '../simulation/decision/providers.js';
import { SimulationRuntime } from '../simulation/runtime.js';

describe('Social Interactions, Invites & Replies', () => {
  it('accepts a living-room invite when energized and declines politely when tired', async () => {
    const vivianneProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'vivianne')!
    );
    const provider = new LocalDecisionProvider(42);

    const baseInput = {
      runId: 'r1',
      decisionId: 'd-reply',
      agentId: 'vivianne',
      snapshotRevision: 1,
      taskGeneration: 1,
      simTime: 29000,
      profile: vivianneProfile,
      observation: {
        simTime: 29000,
        zoneId: 'bedroom_vivianne',
        weather: 'clear' as const,
        nearbyEntities: [],
        nearbyAgents: [
          {
            id: 'angela',
            displayName: 'Angela',
            zoneId: 'bedroom_vivianne',
            x: 3.8,
            z: 3.2,
            distanceMeters: 0.4,
            taskState: 'IDLE',
          },
        ],
        recentMessages: [
          {
            id: 'm1',
            runId: 'r1',
            senderId: 'angela',
            senderName: 'Angela',
            recipientId: 'vivianne',
            text: 'Hey Vivianne, want to watch TV together in the living room?',
            simTime: 28990,
            createdAt: new Date().toISOString(),
          },
        ],
      },
    };

    // 1. Energized Vivianne replies and accepts
    const energizedAgent = {
      id: 'vivianne',
      displayName: 'Vivianne',
      accentColor: '#b9485f',
      spriteAssetId: 'sprite_vivianne',
      homeZoneId: 'bedroom_vivianne',
      x: 3.5,
      z: 3.0,
      facing: 0,
      zoneId: 'bedroom_vivianne',
      needs: { energy: 85, social: 60, stimulation: 60, comfort: 80 },
      providerMode: 'local' as const,
      activeTask: null,
      speechBubble: null,
    };

    const angelaAgent = {
      ...energizedAgent,
      id: 'angela',
      displayName: 'Angela',
      x: 3.8,
      z: 3.2,
    };

    const energizedCands = generateCandidateActions({
      agent: energizedAgent,
      profile: vivianneProfile,
      observation: baseInput.observation,
      allAgents: [energizedAgent, angelaAgent],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    expect(energizedCands[0].action).toBe('COMMUNICATE');
    expect(energizedCands[0].targetId).toBe('angela');

    const acceptOutcome = await provider.decide({
      ...baseInput,
      needs: energizedAgent.needs,
      candidateActions: energizedCands,
    });
    expect(acceptOutcome.proposal.dialogue?.toLowerCase()).toContain('fine');

    // After replying once, energized Vivianne prioritizes the invited living room
    const followUpCands = generateCandidateActions({
      agent: energizedAgent,
      profile: vivianneProfile,
      observation: baseInput.observation,
      allAgents: [energizedAgent, angelaAgent],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: ['COMMUNICATE:angela'],
    });
    const livingMove = followUpCands.find(
      (c) => c.action === 'MOVE_TO' && c.targetId === 'living_room'
    );
    expect(livingMove).toBeDefined();
    expect(livingMove!.score.total).toBeGreaterThan(20);

    // 2. Tired Vivianne still replies, but declines politely and does NOT boost living_room
    const tiredAgent = {
      ...energizedAgent,
      needs: { energy: 28, social: 50, stimulation: 50, comfort: 70 },
    };
    const tiredCands = generateCandidateActions({
      agent: tiredAgent,
      profile: vivianneProfile,
      observation: baseInput.observation,
      allAgents: [tiredAgent],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });
    const declineOutcome = await provider.decide({
      ...baseInput,
      needs: tiredAgent.needs,
      candidateActions: tiredCands,
    });
    expect(declineOutcome.proposal.dialogue?.toLowerCase()).toContain('tired');
  });

  it('tracks a moving recipient during COMMUNICATE and delivers without failing', async () => {
    const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42);
    await runtime.initialize();

    // Place Angela and Virelia both in the hallway, then start Virelia walking east
    runtime.enqueueCommand({
      id: 'reloc-a',
      type: 'MOVE_AGENT',
      agentId: 'angela',
      target: { x: 4.5, z: 6.75 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({
      id: 'reloc-v',
      type: 'MOVE_AGENT',
      agentId: 'virelia',
      target: { x: 7.5, z: 6.75 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({ id: 'start', type: 'START' });
    await runtime.stepTick();

    runtime.enqueueCommand({
      id: 'walk-v',
      type: 'MOVE_AGENT',
      agentId: 'virelia',
      target: { x: 14.5, z: 6.75 },
      mode: 'walk',
    });

    // Angela decides to COMMUNICATE with Virelia
    runtime.enqueueCommand({
      id: 'dec-a',
      type: 'DECISION_RESULT',
      trigger: 'test',
      result: {
        input: {
          runId: runtime.getRunId(),
          decisionId: 'd-comm',
          agentId: 'angela',
          snapshotRevision: 1,
          taskGeneration: 2,
          simTime: 28800,
          profile: profiles[0],
          needs: profiles[0].initialNeeds,
          observation: {
            simTime: 28800,
            zoneId: 'hallway',
            weather: 'clear',
            nearbyEntities: [],
            nearbyAgents: [],
            recentMessages: [],
          },
          candidateActions: [],
        },
        outcome: {
          providerActual: 'local',
          model: 'local-utility-v1',
          proposal: {
            candidateId: 'cand_communicate_virelia',
            rationale: 'Say hi to Virelia',
            dialogue: 'Hey Virelia, wait up a sec!',
            referencedMemoryIds: [],
          },
          latencyMs: 1,
        },
        providerRequested: 'local',
        selectedCandidate: {
          candidateId: 'cand_communicate_virelia',
          action: 'COMMUNICATE',
          targetType: 'AGENT',
          targetId: 'virelia',
          targetName: 'Virelia',
          estimatedDistanceMeters: 3,
          score: {
            needBenefit: 20,
            preferenceMatch: 9,
            noveltyBenefit: 0,
            relevantMemoryBenefit: 0,
            socialCoordinationBenefit: 14,
            estimatedTravelCost: 4,
            interruptionCost: 0,
            repetitionPenalty: 0,
            environmentalDiscomfort: 0,
            total: 39,
          },
          summary: 'Talk with Virelia',
        },
        status: 'ACCEPTED',
      },
    });

    for (let i = 0; i < 80; i++) {
      await runtime.stepTick();
    }

    const msgs = await persistence.listMessages(runtime.getRunId(), 'virelia');
    expect(msgs.some((m) => m.senderId === 'angela')).toBe(true);
  });
});
