import { describe, expect, it, vi } from 'vitest';
import { CAMPING_TRIP_V1, DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import type { AgentMessageRecord, AgentRuntimeState, DecisionInput } from '@garden-house/contracts';
import { InMemoryPersistence } from '../db/repositories.js';
import { generateCandidateActions, isConversationClosing } from '../simulation/agents/utility.js';
import {
  LocalDecisionProvider,
  OpenAIDecisionProvider,
} from '../simulation/decision/providers.js';
import { SimulationRuntime } from '../simulation/runtime.js';

function makeAgent(id: string, displayName: string, zoneId = 'kitchen_dining'): AgentRuntimeState {
  return {
    id,
    displayName,
    accentColor: '#ff88aa',
    spriteAssetId: `sprite_${id}`,
    homeZoneId: `bedroom_${id}`,
    x: 11,
    z: 3,
    facing: 0,
    zoneId,
    needs: { energy: 85, social: 45, stimulation: 60, comfort: 80 },
    providerMode: 'local',
    activeTask: null,
    speechBubble: null,
  };
}

function makeMsg(
  id: string,
  senderId: string,
  senderName: string,
  recipientId: string,
  text: string,
  simTime: number
): AgentMessageRecord {
  return {
    id,
    runId: 'r-convo',
    senderId,
    senderName,
    recipientId,
    text,
    simTime,
    createdAt: new Date().toISOString(),
  };
}

describe('Normal Resident Conversations (Anti-Loop & Natural Replies)', () => {
  it('answers a baking question with a concrete suggestion instead of bouncing the question back', async () => {
    const nixiaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'nixia')!
    );
    const provider = new LocalDecisionProvider(42);
    const nixia = makeAgent('nixia', 'Nixia');
    const angela = { ...makeAgent('angela', 'Angela'), x: 11.8, z: 3.2 };

    // Chronological order: older unrelated msg first, newest baking question second
    const recentMessages: AgentMessageRecord[] = [
      makeMsg('m-old', 'angela', 'Angela', 'nixia', 'Hey Nixia, nice weather!', 28850),
      makeMsg('m-bake', 'angela', 'Angela', 'nixia', 'Hey Nixia, what do you wanna bake?', 28990),
    ];

    const observation = {
      simTime: 29000,
      zoneId: 'kitchen_dining',
      weather: 'clear' as const,
      nearbyEntities: [],
      nearbyAgents: [
        {
          id: 'angela',
          displayName: 'Angela',
          zoneId: 'kitchen_dining',
          x: angela.x,
          z: angela.z,
          distanceMeters: 0.8,
          taskState: 'IDLE' as const,
        },
      ],
      recentMessages,
    };

    const candidates = generateCandidateActions({
      agent: nixia,
      profile: nixiaProfile,
      observation,
      allAgents: [nixia, angela],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    expect(candidates[0].action).toBe('COMMUNICATE');
    expect(candidates[0].targetId).toBe('angela');

    const outcome = await provider.decide({
      runId: 'r-convo',
      decisionId: 'd-bake-reply',
      agentId: 'nixia',
      snapshotRevision: 1,
      taskGeneration: 1,
      simTime: 29000,
      profile: nixiaProfile,
      needs: nixia.needs,
      observation,
      candidateActions: candidates,
    });

    const reply = outcome.proposal.dialogue ?? '';
    expect(reply.toLowerCase()).toContain('cinnamon rolls');
    expect(reply).not.toMatch(/what do you (wanna|want to) bake/i);
    expect(reply).not.toContain('?');
  });

  it('replies naturally to everyday favors, compliments, mood checks, and movie questions', async () => {
    const provider = new LocalDecisionProvider(7);

    const cases: Array<{
      speakerId: string;
      fromId: string;
      fromName: string;
      incoming: string;
      expectedSubstring: string;
    }> = [
      {
        speakerId: 'angela',
        fromId: 'nixia',
        fromName: 'Nixia',
        incoming: 'KYAHAHAHA! Angela, your hair looks kinda cute today!',
        expectedSubstring: 'thanks',
      },
      {
        speakerId: 'virelia',
        fromId: 'zaria',
        fromName: 'Zaria',
        incoming: 'Hey Virelia, could you grab me some water?',
        expectedSubstring: 'right away',
      },
      {
        speakerId: 'zaria',
        fromId: 'angela',
        fromName: 'Angela',
        incoming: 'Hey Zaria, how are you feeling today?',
        expectedSubstring: 'chill',
      },
      {
        speakerId: 'vivianne',
        fromId: 'angela',
        fromName: 'Angela',
        incoming: 'What movie should we watch tonight?',
        expectedSubstring: 'mystery',
      },
    ];

    for (const tc of cases) {
      const profile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === tc.speakerId)!);
      const speaker = makeAgent(tc.speakerId, profile.displayName, 'living_room');
      const sender = { ...makeAgent(tc.fromId, tc.fromName, 'living_room'), x: 11.5, z: 3.1 };
      const observation = {
        simTime: 29000,
        zoneId: 'living_room',
        weather: 'clear' as const,
        nearbyEntities: [],
        nearbyAgents: [
          {
            id: sender.id,
            displayName: sender.displayName,
            zoneId: 'living_room',
            x: sender.x,
            z: sender.z,
            distanceMeters: 0.5,
            taskState: 'IDLE' as const,
          },
        ],
        recentMessages: [
          makeMsg(`m-${tc.speakerId}`, sender.id, sender.displayName, speaker.id, tc.incoming, 28995),
        ],
      };

      const candidates = generateCandidateActions({
        agent: speaker,
        profile,
        observation,
        allAgents: [speaker, sender],
        allEntities: [],
        zones: GARDEN_HOME_V1.zones,
        recentActionKeys: [],
      });

      const outcome = await provider.decide({
        runId: 'r-convo',
        decisionId: `d-${tc.speakerId}`,
        agentId: speaker.id,
        snapshotRevision: 1,
        taskGeneration: 1,
        simTime: 29000,
        profile,
        needs: speaker.needs,
        observation,
        candidateActions: candidates,
      });

      expect(outcome.proposal.dialogue?.toLowerCase()).toContain(tc.expectedSubstring);
    }
  });

  it('prevents back-to-back COMMUNICATE spam when the latest action in recentActionKeys was COMMUNICATE', () => {
    const angelaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'angela')!
    );
    const angela = makeAgent('angela', 'Angela');
    const nixia = { ...makeAgent('nixia', 'Nixia'), x: 11.5, z: 3.1 };

    const observation = {
      simTime: 29000,
      zoneId: 'kitchen_dining',
      weather: 'clear' as const,
      nearbyEntities: [],
      nearbyAgents: [
        {
          id: 'nixia',
          displayName: 'Nixia',
          zoneId: 'kitchen_dining',
          x: nixia.x,
          z: nixia.z,
          distanceMeters: 0.5,
          taskState: 'IDLE' as const,
        },
      ],
      recentMessages: [
        makeMsg('m1', 'nixia', 'Nixia', 'angela', 'Hey Angela, what do you want to bake?', 28990),
      ],
    };

    // Wait then COMMUNICATE -> last element is COMMUNICATE:nixia, so justSpoke must be true
    const candsAfterSpeaking = generateCandidateActions({
      agent: angela,
      profile: angelaProfile,
      observation,
      allAgents: [angela, nixia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: ['WAIT', 'COMMUNICATE:nixia'],
    });
    const commAfter = candsAfterSpeaking.find(
      (c) => c.action === 'COMMUNICATE' && c.targetId === 'nixia'
    )!;

    // Different recent action order where COMMUNICATE was NOT the latest -> shouldReply applies
    const candsFresh = generateCandidateActions({
      agent: angela,
      profile: angelaProfile,
      observation,
      allAgents: [angela, nixia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: ['WAIT'],
    });
    const commFresh = candsFresh.find(
      (c) => c.action === 'COMMUNICATE' && c.targetId === 'nixia'
    )!;

    expect(commFresh.score.total).toBeGreaterThan(commAfter.score.total + 40);
  });

  it('completes a real two-resident conversation turn in SimulationRuntime without looping', async () => {
    const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: {
        ...p.decision,
        mode: p.id === 'nixia' ? ('local' as const) : ('paused' as const),
        minIntervalSeconds: 0,
        idleIntervalSeconds: 0,
      },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42);
    await runtime.initialize();

    // Seed Angela's question to Nixia before starting ticks
    const snapshot = runtime.getSnapshot();
    await persistence.saveMessage({
      id: 'msg-bake-q',
      runId: runtime.getRunId(),
      senderId: 'angela',
      senderName: 'Angela',
      recipientId: 'nixia',
      text: 'Hey Nixia, what do you want to bake?',
      simTime: snapshot.simTime,
      createdAt: new Date().toISOString(),
    });

    runtime.enqueueCommand({
      id: 'reloc-a',
      type: 'MOVE_AGENT',
      agentId: 'angela',
      target: { x: 11.2, z: 3.0 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({
      id: 'reloc-n',
      type: 'MOVE_AGENT',
      agentId: 'nixia',
      target: { x: 11.8, z: 3.0 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({ id: 'start', type: 'START' });

    for (let i = 0; i < 40; i++) {
      await runtime.stepTick();
      await new Promise((r) => setTimeout(r, 10));
    }

    const angelaInbox = await persistence.listMessages(runtime.getRunId(), 'angela', 10);
    const nixiaReply = angelaInbox.find((m) => m.senderId === 'nixia');
    expect(nixiaReply).toBeDefined();
    expect(nixiaReply!.text.toLowerCase()).toContain('cinnamon rolls');
  });

  it('sends anti-echo guidelines, higher temperature, and chronological messages to OpenAI', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [
          {
            message: {
              content: JSON.stringify({
                candidateId: 'cand_communicate_angela',
                rationale: 'Answer Angela directly about baking.',
                dialogue: 'Let us make strawberry shortcake!',
                referencedMemoryIds: [],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 25 },
      }),
    } as Response);

    try {
      const nixiaProfile = structuredClone(
        DEFAULT_AGENT_PROFILES.find((p) => p.id === 'nixia')!
      );
      const provider = new OpenAIDecisionProvider('test-key', 'gpt-4o-mini');
      const input: DecisionInput = {
        runId: 'r-oai',
        decisionId: 'd-oai',
        agentId: 'nixia',
        snapshotRevision: 1,
        taskGeneration: 1,
        simTime: 29000,
        profile: nixiaProfile,
        needs: { energy: 80, social: 60, stimulation: 70, comfort: 80 },
        observation: {
          simTime: 29000,
          zoneId: 'kitchen_dining',
          weather: 'clear',
          nearbyEntities: [],
          nearbyAgents: [],
          recentMessages: [
            makeMsg('m1', 'angela', 'Angela', 'nixia', 'Morning Nixia!', 28950),
            makeMsg('m2', 'angela', 'Angela', 'nixia', 'What do you want to bake?', 28990),
          ],
        },
        candidateActions: [
          {
            candidateId: 'cand_communicate_angela',
            action: 'COMMUNICATE',
            targetType: 'AGENT',
            targetId: 'angela',
            targetName: 'Angela',
            estimatedDistanceMeters: 1,
            score: {
              needBenefit: 20,
              preferenceMatch: 10,
              noveltyBenefit: 0,
              relevantMemoryBenefit: 0,
              socialCoordinationBenefit: 30,
              estimatedTravelCost: 1,
              interruptionCost: 0,
              repetitionPenalty: 0,
              environmentalDiscomfort: 0,
              total: 59,
            },
            summary: 'Talk with Angela',
          },
        ],
      };

      const outcome = await provider.decide(input, new AbortController().signal);
      expect(outcome.proposal.dialogue).toBe('Let us make strawberry shortcake!');

      const [, init] = fetchSpy.mock.calls[0];
      const body = JSON.parse(String(init?.body));
      expect(body.temperature).toBeGreaterThanOrEqual(0.7);
      expect(body.max_tokens).toBeGreaterThanOrEqual(300);
      expect(body.messages[0].content).toContain('NEVER answer a question with the same question');
      expect(body.messages[0].content).toContain('Stay strongly in character according to agent.identity');
      const userPayload = JSON.parse(body.messages[1].content);
      expect(userPayload.conversationLog).toEqual([
        'Angela -> nixia: Morning Nixia!',
        'Angela -> nixia: What do you want to bake?',
      ]);
      expect(userPayload.observation.recentMessages.map((m: AgentMessageRecord) => m.id)).toEqual([
        'm1',
        'm2',
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('supports a multi-turn back-and-forth exchange (ask -> answer -> follow-up) and avoids repeating lastSentText', async () => {
    const angelaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'angela')!
    );
    const provider = new LocalDecisionProvider(42);
    const angela = makeAgent('angela', 'Angela');
    const nixia = { ...makeAgent('nixia', 'Nixia'), x: 11.6, z: 3.1 };

    // Angela asked Nixia earlier (t=28980), then waited, and Nixia answered (t=28995)
    const msgAngelaSent = makeMsg(
      'm-q',
      'angela',
      'Angela',
      'nixia',
      'Hey Nixia, what do you want to bake?',
      28980
    );
    const msgNixiaReply = makeMsg(
      'm-a',
      'nixia',
      'Nixia',
      'angela',
      'Cinnamon rolls with extra frosting, Angela!',
      28995
    );

    const observation = {
      simTime: 29005,
      zoneId: 'kitchen_dining',
      weather: 'clear' as const,
      nearbyEntities: [],
      nearbyAgents: [
        {
          id: 'nixia',
          displayName: 'Nixia',
          zoneId: 'kitchen_dining',
          x: nixia.x,
          z: nixia.z,
          distanceMeters: 0.6,
          taskState: 'IDLE' as const,
        },
      ],
      recentMessages: [msgAngelaSent, msgNixiaReply],
      lastSentText: msgAngelaSent.text,
    };

    // Angela already had COMMUNICATE:nixia in recentActionKeys, followed by WAIT,
    // and Nixia's reply arrived AFTER Angela's lastSentMessage -> Angela can naturally follow up!
    const candidates = generateCandidateActions({
      agent: angela,
      profile: angelaProfile,
      observation,
      allAgents: [angela, nixia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: ['COMMUNICATE:nixia', 'WAIT'],
      lastSentMessage: {
        recipientId: 'nixia',
        text: msgAngelaSent.text,
        simTime: msgAngelaSent.simTime,
      },
    });

    expect(candidates[0].action).toBe('COMMUNICATE');
    expect(candidates[0].targetId).toBe('nixia');

    const followUp = await provider.decide({
      runId: 'r-convo',
      decisionId: 'd-followup',
      agentId: 'angela',
      snapshotRevision: 1,
      taskGeneration: 1,
      simTime: 29005,
      profile: angelaProfile,
      needs: angela.needs,
      observation,
      candidateActions: candidates,
    });

    expect(followUp.proposal.dialogue?.toLowerCase()).toContain('sounds great');
    expect(followUp.proposal.dialogue).not.toBe(msgAngelaSent.text);
  });

  it('handles everyday greetings, thanks, tiredness, and hobbies naturally', async () => {
    const provider = new LocalDecisionProvider(11);
    const checks: Array<{ speakerId: string; incoming: string; contains: string }> = [
      { speakerId: 'angela', incoming: 'Thanks for helping out earlier!', contains: 'happy to help' },
      { speakerId: 'virelia', incoming: 'Sorry, I am really tired today.', contains: 'take a break' },
      { speakerId: 'zaria', incoming: 'I am going to paint at the easel for a bit.', contains: 'enjoy' },
      { speakerId: 'vivianne', incoming: 'Good morning! Peaceful morning so far.', contains: 'quiet' },
    ];

    for (const chk of checks) {
      const profile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === chk.speakerId)!);
      const speaker = makeAgent(chk.speakerId, profile.displayName, 'living_room');
      const peer = makeAgent('nixia', 'Nixia', 'living_room');
      const observation = {
        simTime: 29000,
        zoneId: 'living_room',
        weather: 'clear' as const,
        nearbyEntities: [],
        nearbyAgents: [
          {
            id: 'nixia',
            displayName: 'Nixia',
            zoneId: 'living_room',
            x: peer.x,
            z: peer.z,
            distanceMeters: 0.5,
            taskState: 'IDLE' as const,
          },
        ],
        recentMessages: [makeMsg('m-1', 'nixia', 'Nixia', speaker.id, chk.incoming, 28995)],
      };

      const candidates = generateCandidateActions({
        agent: speaker,
        profile,
        observation,
        allAgents: [speaker, peer],
        allEntities: [],
        zones: GARDEN_HOME_V1.zones,
        recentActionKeys: [],
      });

      const out = await provider.decide({
        runId: 'r-convo',
        decisionId: `d-chk-${chk.speakerId}`,
        agentId: speaker.id,
        snapshotRevision: 1,
        taskGeneration: 1,
        simTime: 29000,
        profile,
        needs: speaker.needs,
        observation,
        candidateActions: candidates,
      });

      expect(out.proposal.dialogue?.toLowerCase()).toContain(chk.contains);
    }
  });

  it('replies in-character mid-task when spoken to while busy so nobody gets ignored', async () => {
    const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: {
        ...p.decision,
        mode: p.id === 'nixia' ? ('local' as const) : ('paused' as const),
        minIntervalSeconds: 0,
        idleIntervalSeconds: 0,
      },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42);
    await runtime.initialize();

    runtime.enqueueCommand({
      id: 'reloc-a',
      type: 'MOVE_AGENT',
      agentId: 'angela',
      target: { x: 11.2, z: 3.0 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({
      id: 'reloc-n',
      type: 'MOVE_AGENT',
      agentId: 'nixia',
      target: { x: 11.8, z: 3.0 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({ id: 'start', type: 'START' });
    await runtime.stepTick();

    // Put Nixia in the middle of a busy WAIT/REST-like or OBSERVE task (e.g. REST on couch)
    const nixia = runtime.getAgent('nixia')!;
    nixia.activeTask = {
      id: 'task-busy-nixia',
      runId: runtime.getRunId(),
      agentId: 'nixia',
      action: 'REST',
      targetType: 'ENTITY',
      targetId: 'living_sofa',
      targetPoint: { x: 11.8, z: 3.0 },
      state: 'INTERACTING',
      navVersion: 1,
      waypoints: [],
      waypointIndex: 0,
      createdSimTime: 28800,
      startedSimTime: 28800,
      resultSummary: 'Resting on the sofa',
    };

    // Angela talks to busy Nixia
    runtime.enqueueCommand({
      id: 'dec-angela-talk',
      type: 'DECISION_RESULT',
      trigger: 'test',
      result: {
        input: {
          runId: runtime.getRunId(),
          decisionId: 'd-angela-talk',
          agentId: 'angela',
          snapshotRevision: 1,
          taskGeneration: 2,
          simTime: 28801,
          profile: profiles[0],
          needs: profiles[0].initialNeeds,
          observation: {
            simTime: 28801,
            zoneId: 'kitchen_dining',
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
            candidateId: 'cand_communicate_nixia',
            rationale: 'Chat with Nixia',
            dialogue: 'Hey Nixia, how are you feeling today?',
            referencedMemoryIds: [],
          },
          latencyMs: 1,
        },
        providerRequested: 'local',
        selectedCandidate: {
          candidateId: 'cand_communicate_nixia',
          action: 'COMMUNICATE',
          targetType: 'AGENT',
          targetId: 'nixia',
          targetName: 'Nixia',
          estimatedDistanceMeters: 0.6,
          score: {
            needBenefit: 20,
            preferenceMatch: 10,
            noveltyBenefit: 0,
            relevantMemoryBenefit: 0,
            socialCoordinationBenefit: 30,
            estimatedTravelCost: 0,
            interruptionCost: 0,
            repetitionPenalty: 0,
            environmentalDiscomfort: 0,
            total: 60,
          },
          summary: 'Talk with Nixia',
        },
        status: 'ACCEPTED',
      },
    });

    for (let i = 0; i < 20; i++) {
      await runtime.stepTick();
      await new Promise((r) => setTimeout(r, 10));
    }

    const angelaInbox = await persistence.listMessages(runtime.getRunId(), 'angela', 10);
    const midTaskReply = angelaInbox.find((m) => m.senderId === 'nixia');
    expect(midTaskReply).toBeDefined();
    expect(midTaskReply!.text.length).toBeGreaterThan(5);
  });

  it('ensures high-curiosity Zaria prioritizes replying to Virelia even when yieldFloor is true', () => {
    const zariaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'zaria')!
    );
    const zaria = makeAgent('zaria', 'Zaria', 'living_room');
    const virelia = { ...makeAgent('virelia', 'Virelia', 'living_room'), x: 11.4, z: 3.2 };

    const observation = {
      simTime: 29000,
      zoneId: 'living_room',
      weather: 'clear' as const,
      nearbyEntities: [
        {
          id: 'easel_1',
          name: 'Painting Easel',
          type: 'easel',
          zoneId: 'living_room',
          x: 11.2,
          z: 3.1,
          tags: ['creative', 'novel', 'interesting'],
          capabilities: ['INSPECT', 'OBSERVE'] as Array<'INSPECT' | 'OBSERVE'>,
          state: {},
          distanceMeters: 0.3,
        },
      ],
      nearbyAgents: [
        {
          id: 'virelia',
          displayName: 'Virelia',
          zoneId: 'living_room',
          x: virelia.x,
          z: virelia.z,
          distanceMeters: 0.5,
          taskState: 'IDLE' as const,
        },
      ],
      recentMessages: [
        makeMsg('m-vir', 'virelia', 'Virelia', 'zaria', 'H-hi Zaria! How are you feeling today?', 28998),
      ],
    };

    const cands = generateCandidateActions({
      agent: zaria,
      profile: zariaProfile,
      observation,
      allAgents: [zaria, virelia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
      yieldFloor: true,
    });

    expect(cands[0].action).toBe('COMMUNICATE');
    expect(cands[0].targetId).toBe('virelia');
  });

  it('keeps residents from walking away mid-conversation until the chat wraps up', () => {
    const angelaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'angela')!
    );
    const angela = makeAgent('angela', 'Angela', 'kitchen_dining');
    const nixia = { ...makeAgent('nixia', 'Nixia', 'kitchen_dining'), x: 11.6, z: 3.1 };

    const openConvoObs = {
      simTime: 29000,
      zoneId: 'kitchen_dining',
      weather: 'clear' as const,
      nearbyEntities: [],
      nearbyAgents: [
        {
          id: 'nixia',
          displayName: 'Nixia',
          zoneId: 'kitchen_dining',
          x: nixia.x,
          z: nixia.z,
          distanceMeters: 0.6,
          taskState: 'IDLE' as const,
        },
      ],
      recentMessages: [
        makeMsg('m-open', 'angela', 'Angela', 'nixia', 'Hey Nixia, what do you want to bake?', 28990),
      ],
    };

    const duringConvoCands = generateCandidateActions({
      agent: angela,
      profile: angelaProfile,
      observation: openConvoObs,
      allAgents: [angela, nixia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: ['COMMUNICATE:nixia'],
      lastSentMessage: {
        recipientId: 'nixia',
        text: 'Hey Nixia, what do you want to bake?',
        simTime: 28990,
      },
    });

    const waitDuring = duringConvoCands.find((c) => c.action === 'WAIT')!;
    const moveDuring = duringConvoCands.find((c) => c.action === 'MOVE_TO' && c.targetId === 'garden')!;
    expect(waitDuring.score.total).toBeGreaterThan(moveDuring.score.total);

    // Once Nixia wraps up with a closing phrase, moving on is no longer penalized
    const closedConvoObs = {
      ...openConvoObs,
      simTime: 29010,
      recentMessages: [
        ...openConvoObs.recentMessages,
        makeMsg('m-close', 'nixia', 'Nixia', 'angela', 'Cinnamon rolls! Catch you in a bit!', 29005),
      ],
    };
    const afterConvoCands = generateCandidateActions({
      agent: angela,
      profile: angelaProfile,
      observation: closedConvoObs,
      allAgents: [angela, nixia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: ['COMMUNICATE:nixia'],
    });
    const moveAfter = afterConvoCands.find((c) => c.action === 'MOVE_TO' && c.targetId === 'garden')!;
    expect(moveAfter.score.total).toBeGreaterThan(moveDuring.score.total + 30);
  });

  it('delivers spoken dialogue on non-COMMUNICATE actions and never drops direct replies via zoneBusy', async () => {
    const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
      ...structuredClone(p),
      decision: { ...p.decision, mode: 'paused' as const },
    }));
    const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
    const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42);
    await runtime.initialize();

    runtime.enqueueCommand({
      id: 'reloc-v',
      type: 'MOVE_AGENT',
      agentId: 'virelia',
      target: { x: 10.6, z: 9.8 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({
      id: 'reloc-z',
      type: 'MOVE_AGENT',
      agentId: 'zaria',
      target: { x: 11.2, z: 9.8 },
      mode: 'relocate',
    });
    runtime.enqueueCommand({ id: 'start', type: 'START' });
    await runtime.stepTick();

    // 1. Virelia inspects Zaria's easel and speaks to Zaria in dialogue
    runtime.enqueueCommand({
      id: 'dec-v-inspect',
      type: 'DECISION_RESULT',
      trigger: 'test',
      result: {
        input: {
          runId: runtime.getRunId(),
          decisionId: 'd-v-insp',
          agentId: 'virelia',
          snapshotRevision: 1,
          taskGeneration: 2,
          simTime: 28800,
          profile: profiles.find((p) => p.id === 'virelia')!,
          needs: profiles.find((p) => p.id === 'virelia')!.initialNeeds,
          observation: {
            simTime: 28800,
            zoneId: 'bedroom_zaria',
            weather: 'clear',
            nearbyEntities: [],
            nearbyAgents: [],
            recentMessages: [],
          },
          candidateActions: [],
        },
        outcome: {
          providerActual: 'openai',
          model: 'gpt-4o-mini',
          proposal: {
            candidateId: 'cand_observe_easel',
            rationale: 'Look at easel and greet Zaria',
            dialogue: 'H-h-hi Zaria! What are you painting? It looks so cool!',
            referencedMemoryIds: [],
          },
          latencyMs: 1,
        },
        providerRequested: 'openai',
        selectedCandidate: {
          candidateId: 'cand_observe_easel',
          action: 'OBSERVE',
          targetType: 'ENTITY',
          targetId: 'easel_zaria',
          targetName: 'Painting Easel',
          estimatedDistanceMeters: 0.5,
          score: {
            needBenefit: 15,
            preferenceMatch: 10,
            noveltyBenefit: 0,
            relevantMemoryBenefit: 0,
            socialCoordinationBenefit: 0,
            estimatedTravelCost: 0,
            interruptionCost: 0,
            repetitionPenalty: 0,
            environmentalDiscomfort: 0,
            total: 25,
          },
          summary: 'Observe Painting Easel',
        },
        status: 'ACCEPTED',
      },
    });

    for (let i = 0; i < 60; i++) {
      await runtime.stepTick();
    }

    const zariaInbox = await persistence.listMessages(runtime.getRunId(), 'zaria', 10);
    const vireliaRemark = zariaInbox.find((m) => m.senderId === 'virelia');
    expect(vireliaRemark).toBeDefined();
    expect(vireliaRemark!.text).toContain('What are you painting');

    // 2. Zaria replies via COMMUNICATE immediately after (even within zoneLastSpokenWallMs) -> must NOT be dropped by zoneBusy!
    const zariaTaskGen = runtime.getSnapshot().agents.find((a) => a.id === 'zaria')!;
    expect(zariaTaskGen).toBeDefined();
    runtime.enqueueCommand({
      id: 'dec-z-reply',
      type: 'DECISION_RESULT',
      trigger: 'test',
      result: {
        input: {
          runId: runtime.getRunId(),
          decisionId: 'd-z-reply',
          agentId: 'zaria',
          snapshotRevision: 1,
          taskGeneration: 3,
          simTime: 29100,
          profile: profiles.find((p) => p.id === 'zaria')!,
          needs: profiles.find((p) => p.id === 'zaria')!.initialNeeds,
          observation: {
            simTime: 29100,
            zoneId: 'bedroom_zaria',
            weather: 'clear',
            nearbyEntities: [],
            nearbyAgents: [],
            recentMessages: [vireliaRemark!],
          },
          candidateActions: [
            {
              candidateId: 'cand_comm_virelia',
              action: 'COMMUNICATE',
              targetType: 'AGENT',
              targetId: 'virelia',
              targetName: 'Virelia',
              estimatedDistanceMeters: 0.6,
              score: {
                needBenefit: 20,
                preferenceMatch: 10,
                noveltyBenefit: 0,
                relevantMemoryBenefit: 0,
                socialCoordinationBenefit: 85,
                estimatedTravelCost: 0,
                interruptionCost: 0,
                repetitionPenalty: 0,
                environmentalDiscomfort: 0,
                total: 115,
              },
              summary: 'Talk with Virelia',
            },
            {
              candidateId: 'cand_wait',
              action: 'WAIT',
              targetType: 'NONE',
              estimatedDistanceMeters: 0,
              score: {
                needBenefit: 5,
                preferenceMatch: 0,
                noveltyBenefit: 0,
                relevantMemoryBenefit: 0,
                socialCoordinationBenefit: 0,
                estimatedTravelCost: 0,
                interruptionCost: 0,
                repetitionPenalty: 0,
                environmentalDiscomfort: 0,
                total: 5,
              },
              summary: 'Wait',
            },
          ],
        },
        outcome: {
          providerActual: 'openai',
          model: 'gpt-4o-mini',
          proposal: {
            candidateId: 'cand_comm_virelia',
            rationale: 'Answer Virelia directly',
            dialogue: 'Yo Virelia! Just sketching a sunset landscape.',
            referencedMemoryIds: [],
          },
          latencyMs: 1,
        },
        providerRequested: 'openai',
        selectedCandidate: {
          candidateId: 'cand_comm_virelia',
          action: 'COMMUNICATE',
          targetType: 'AGENT',
          targetId: 'virelia',
          targetName: 'Virelia',
          estimatedDistanceMeters: 0.6,
          score: {
            needBenefit: 20,
            preferenceMatch: 10,
            noveltyBenefit: 0,
            relevantMemoryBenefit: 0,
            socialCoordinationBenefit: 85,
            estimatedTravelCost: 0,
            interruptionCost: 0,
            repetitionPenalty: 0,
            environmentalDiscomfort: 0,
            total: 115,
          },
          summary: 'Talk with Virelia',
        },
        status: 'ACCEPTED',
      },
    });

    for (let i = 0; i < 60; i++) {
      await runtime.stepTick();
    }

    const vireliaInbox = await persistence.listMessages(runtime.getRunId(), 'virelia', 10);
    const zariaReply = vireliaInbox.find((m) => m.senderId === 'zaria');
    expect(zariaReply).toBeDefined();
    expect(zariaReply!.text).toContain('sunset landscape');
  });

  it('replies about getting water rather than invite-acceptance when asked for water near the kitchen', async () => {
    const vireliaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'virelia')!
    );
    const provider = new LocalDecisionProvider(42);
    const virelia = makeAgent('virelia', 'Virelia');
    const angela = { ...makeAgent('angela', 'Angela'), x: 11.6, z: 3.2 };

    const recentMessages: AgentMessageRecord[] = [
      makeMsg(
        'm-water',
        'angela',
        'Angela',
        'virelia',
        'Could you grab me some water if you head to the kitchen?',
        30100
      ),
    ];

    const input: DecisionInput = {
      runId: 'r-convo',
      decisionId: 'd-water-reply',
      agentId: 'virelia',
      snapshotRevision: 1,
      taskGeneration: 1,
      simTime: 30110,
      profile: vireliaProfile,
      needs: virelia.needs,
      observation: {
        simTime: 30110,
        zoneId: 'kitchen_dining',
        weather: 'clear',
        nearbyEntities: [],
        nearbyAgents: [
          {
            id: 'angela',
            displayName: 'Angela',
            zoneId: 'kitchen_dining',
            x: angela.x,
            z: angela.z,
            distanceMeters: 0.63,
            taskState: 'IDLE',
          },
        ],
        recentMessages,
      },
      candidateActions: [
        {
          candidateId: 'cand_comm_angela',
          action: 'COMMUNICATE',
          targetType: 'AGENT',
          targetId: 'angela',
          targetName: 'Angela',
          estimatedDistanceMeters: 0.63,
          score: {
            needBenefit: 15,
            preferenceMatch: 10,
            noveltyBenefit: 0,
            relevantMemoryBenefit: 0,
            socialCoordinationBenefit: 85,
            estimatedTravelCost: 0,
            interruptionCost: 0,
            repetitionPenalty: 0,
            environmentalDiscomfort: 0,
            total: 110,
          },
          summary: 'Talk with Angela',
        },
      ],
    };

    const outcome = await provider.decide(input);
    expect(outcome.proposal.dialogue).toBeDefined();
    expect(outcome.proposal.dialogue!.toLowerCase()).toContain('get you some');
    expect(outcome.proposal.dialogue!.toLowerCase()).not.toContain('yes please');
  });

  it('recognizes wrapping-up phrases like "Let\'s roll!" as conversation closings', () => {
    expect(isConversationClosing("Yo Nixia, I'm down for the fountain! Let's roll!")).toBe(true);
    expect(isConversationClosing('Sounds fun, see you out there!')).toBe(true);
    expect(isConversationClosing("Alright, let's dive into the CCTV footage!")).toBe(true);
    expect(isConversationClosing('Hey Angela, want to go see the garden?')).toBe(false);
  });

  it('caps excessive back-and-forth pair exchanges after 4+ messages so residents do activities instead', () => {
    const nixiaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'nixia')!
    );
    const nixia = makeAgent('nixia', 'Nixia');
    const virelia = { ...makeAgent('virelia', 'Virelia'), x: 11.4, z: 3.1 };

    const recentMessages: AgentMessageRecord[] = [
      makeMsg('m1', 'virelia', 'Virelia', 'nixia', 'Ooh let us check the desk!', 29000),
      makeMsg('m2', 'nixia', 'Nixia', 'virelia', 'Sure what should we check?', 29060),
      makeMsg('m3', 'virelia', 'Virelia', 'nixia', 'Wait should we look at the screen?', 29120),
      makeMsg('m4', 'nixia', 'Nixia', 'virelia', 'Maybe look closer at the desk!', 29180),
      makeMsg('m5', 'virelia', 'Virelia', 'nixia', 'Okay which monitor first?', 29240),
    ];

    const candidates = generateCandidateActions({
      agent: nixia,
      profile: nixiaProfile,
      observation: {
        simTime: 29260,
        zoneId: 'kitchen_dining',
        weather: 'clear',
        nearbyEntities: [
          {
            id: 'stove_kitchen',
            name: 'Cooking Island',
            type: 'stove',
            zoneId: 'kitchen_dining',
            x: 11.5,
            z: 3.5,
            tags: ['food', 'creative'],
            capabilities: ['INSPECT', 'OBSERVE'],
            state: {},
            distanceMeters: 0.7,
          },
        ],
        nearbyAgents: [
          {
            id: 'virelia',
            displayName: 'Virelia',
            zoneId: 'kitchen_dining',
            x: virelia.x,
            z: virelia.z,
            distanceMeters: 0.45,
            taskState: 'IDLE',
          },
        ],
        recentMessages,
      },
      allAgents: [nixia, virelia],
      allEntities: [],
      zones: GARDEN_HOME_V1.zones,
      recentActionKeys: [],
    });

    expect(candidates[0].action).not.toBe('COMMUNICATE');
  });

  it('seeks sheltered tent/canopy instead of lingering outdoors during a campsite storm', () => {
    const zariaProfile = structuredClone(
      DEFAULT_AGENT_PROFILES.find((p) => p.id === 'zaria')!
    );
    const zaria = {
      ...makeAgent('zaria', 'Zaria', 'pine_trail'),
      x: 14,
      z: 17,
    };

    const candidates = generateCandidateActions({
      agent: zaria,
      profile: zariaProfile,
      observation: {
        simTime: 32500,
        zoneId: 'pine_trail',
        weather: 'storm',
        worldContext: {
          worldId: CAMPING_TRIP_V1.id,
          worldName: CAMPING_TRIP_V1.name,
          theme: CAMPING_TRIP_V1.theme ?? 'camping',
          tripContext: CAMPING_TRIP_V1.tripContext,
          sharedZoneIds: CAMPING_TRIP_V1.safeZoneIds,
        },
        nearbyEntities: [
          {
            id: 'trail_lookout',
            name: 'Pine Ridge Stargazing Lookout',
            type: 'landmark',
            zoneId: 'pine_trail',
            x: 15.6,
            z: 17.4,
            tags: ['nature', 'outdoor', 'novel', 'interesting', 'trip'],
            capabilities: ['INSPECT', 'OBSERVE'],
            state: {},
            distanceMeters: 1.65,
          },
        ],
        nearbyAgents: [],
        recentMessages: [],
      },
      allAgents: [zaria],
      allEntities: [],
      zones: CAMPING_TRIP_V1.zones,
      recentActionKeys: [],
    });

    expect(candidates[0].action).toBe('MOVE_TO');
    const targetZone = CAMPING_TRIP_V1.zones.find((z) => z.id === candidates[0].targetId);
    expect(targetZone?.sheltered).toBe(true);
  });

  it('constrains OpenAI candidateId via JSON Schema enum and surfaces smores entities when mentioned', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  candidateId: 'cand_inspect_camp_food_plate',
                  rationale: 'Checking the smores tray.',
                  dialogue: null,
                  referencedMemoryIds: [],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      const nixiaProfile = structuredClone(
        DEFAULT_AGENT_PROFILES.find((p) => p.id === 'nixia')!
      );
      const nixia = makeAgent('nixia', 'Nixia', 'supply_pavilion');
      const zaria = makeAgent('zaria', 'Zaria', 'supply_pavilion');
      const allEntities = CAMPING_TRIP_V1.entities.map((e) => ({
        id: e.id,
        assetId: e.assetId,
        name: e.name,
        type: e.type,
        zoneId: e.zoneId,
        transform: structuredClone(e.transform),
        footprint: structuredClone(e.footprint),
        tags: [...e.tags],
        capabilities: [...e.capabilities],
        properties: { ...e.properties },
        state: { ...e.initialState },
        interactionPoints: e.interactionPoints ? structuredClone(e.interactionPoints) : undefined,
        reservedByAgentId: null,
      }));
      const recentMessages = [
        makeMsg('m-smores', 'zaria', 'Zaria', 'nixia', "Ready for s'mores once it clears?", 32500),
      ];
      const candidates = generateCandidateActions({
        agent: nixia,
        profile: nixiaProfile,
        observation: {
          simTime: 32520,
          zoneId: 'supply_pavilion',
          weather: 'clear',
          nearbyEntities: [],
          nearbyAgents: [],
          recentMessages,
        },
        allAgents: [nixia, zaria],
        allEntities,
        zones: CAMPING_TRIP_V1.zones,
        recentActionKeys: [],
      });

      expect(candidates.some((c) => c.targetId === 'camp_food_plate')).toBe(true);

      const provider = new OpenAIDecisionProvider('test-key', 'gpt-4o-mini');
      await provider.decide(
        {
          runId: 'r-enum',
          decisionId: 'd-enum',
          agentId: 'nixia',
          snapshotRevision: 1,
          taskGeneration: 1,
          simTime: 32520,
          profile: nixiaProfile,
          needs: nixia.needs,
          observation: {
            simTime: 32520,
            zoneId: 'supply_pavilion',
            weather: 'clear',
            nearbyEntities: [],
            nearbyAgents: [],
            recentMessages,
          },
          candidateActions: candidates,
        },
        new AbortController().signal
      );

      const [, init] = fetchSpy.mock.calls[0];
      const body = JSON.parse(String(init?.body));
      expect(body.response_format.json_schema.schema.properties.candidateId.enum).toEqual(
        candidates.map((c) => c.candidateId)
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('produces varied non-repeating storm & storm-reply dialogue in LocalDecisionProvider', async () => {
    const provider = new LocalDecisionProvider(42);
    const zariaProfile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === 'zaria')!);
    const zaria = makeAgent('zaria', 'Zaria', 'supply_pavilion');
    const candidateActions = [
      {
        candidateId: 'cand_communicate_nixia',
        action: 'COMMUNICATE' as const,
        targetType: 'AGENT' as const,
        targetId: 'nixia',
        targetName: 'Nixia',
        estimatedDistanceMeters: 1,
        score: {
          needBenefit: 20,
          preferenceMatch: 10,
          noveltyBenefit: 0,
          relevantMemoryBenefit: 0,
          socialCoordinationBenefit: 30,
          estimatedTravelCost: 1,
          interruptionCost: 0,
          repetitionPenalty: 0,
          environmentalDiscomfort: 0,
          total: 59,
        },
        summary: 'Talk with Nixia',
      },
    ];

    const first = await provider.decide({
      runId: 'r-storm-var',
      decisionId: 'd-1',
      agentId: 'zaria',
      snapshotRevision: 1,
      taskGeneration: 1,
      simTime: 40000,
      profile: zariaProfile,
      needs: zaria.needs,
      observation: {
        simTime: 40000,
        zoneId: 'supply_pavilion',
        weather: 'storm',
        worldContext: {
          worldId: CAMPING_TRIP_V1.id,
          worldName: CAMPING_TRIP_V1.name,
          theme: 'camping',
          sharedZoneIds: CAMPING_TRIP_V1.safeZoneIds,
        },
        nearbyEntities: [],
        nearbyAgents: [],
        recentMessages: [],
      },
      candidateActions,
    });

    const second = await provider.decide({
      runId: 'r-storm-var',
      decisionId: 'd-2',
      agentId: 'zaria',
      snapshotRevision: 2,
      taskGeneration: 1,
      simTime: 40500,
      profile: zariaProfile,
      needs: zaria.needs,
      observation: {
        simTime: 40500,
        zoneId: 'supply_pavilion',
        weather: 'storm',
        lastSentText: first.proposal.dialogue,
        worldContext: {
          worldId: CAMPING_TRIP_V1.id,
          worldName: CAMPING_TRIP_V1.name,
          theme: 'camping',
          sharedZoneIds: CAMPING_TRIP_V1.safeZoneIds,
        },
        nearbyEntities: [],
        nearbyAgents: [],
        recentMessages: [],
      },
      candidateActions,
    });

    expect(first.proposal.dialogue).toBeTruthy();
    expect(second.proposal.dialogue).toBeTruthy();
    expect(second.proposal.dialogue).not.toBe(first.proposal.dialogue);

    const vireliaProfile = structuredClone(DEFAULT_AGENT_PROFILES.find((p) => p.id === 'virelia')!);
    const virelia = makeAgent('virelia', 'Virelia', 'supply_pavilion');
    const stormReply = await provider.decide({
      runId: 'r-storm-var',
      decisionId: 'd-3',
      agentId: 'virelia',
      snapshotRevision: 3,
      taskGeneration: 1,
      simTime: 40560,
      profile: vireliaProfile,
      needs: virelia.needs,
      observation: {
        simTime: 40560,
        zoneId: 'supply_pavilion',
        weather: 'storm',
        nearbyEntities: [],
        nearbyAgents: [],
        recentMessages: [
          makeMsg('m-st', 'zaria', 'Zaria', 'virelia', first.proposal.dialogue!, 40500),
        ],
      },
      candidateActions: [
        {
          ...candidateActions[0],
          candidateId: 'cand_communicate_zaria',
          targetId: 'zaria',
          targetName: 'Zaria',
        },
      ],
    });

    expect(stormReply.proposal.dialogue).not.toBe('H-hi Zaria! Thanks for chatting with me!');
    expect(stormReply.proposal.dialogue?.toLowerCase()).toMatch(/storm|thunder|rain|shelter|dry|clearing|clears|snacks/);
  });

  it('auto-clears a storm back to clear weather after 4 simulated hours', async () => {
    const persistence = new InMemoryPersistence();
    const runtime = new SimulationRuntime(
      CAMPING_TRIP_V1,
      DEFAULT_AGENT_PROFILES,
      persistence,
      42
    );
    await runtime.initialize();
    runtime.enqueueCommand({ id: 'cmd-start', type: 'START' });
    runtime.enqueueCommand({
      id: 'cmd-storm',
      type: 'TRIGGER_EVENT',
      payload: { type: 'WEATHER_CHANGED', payload: { weather: 'storm' } },
    });
    await runtime.stepTick();
    expect(runtime.getSnapshot().weather).toBe('storm');

    // Advance 4+ simulated hours (speed 60x, realDt 0.2s => 12 simSeconds/tick; 1240 ticks = 14,880 simSeconds)
    runtime.enqueueCommand({ id: 'cmd-speed', type: 'SET_SPEED', speedMultiplier: 60 });
    await runtime.stepTick();
    for (let i = 0; i < 1240; i++) {
      await runtime.stepTick();
    }

    expect(runtime.getSnapshot().weather).toBe('clear');
  });
});
