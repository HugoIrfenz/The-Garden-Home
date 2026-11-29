import { DEFAULT_AGENT_PROFILES, GARDEN_HOME_V1 } from '@garden-house/presets';
import { loadEnv } from '../config/env.js';
import { InMemoryPersistence } from '../db/repositories.js';
import { BudgetGuard } from '../simulation/decision/budget.js';
import { OpenAIDecisionProvider } from '../simulation/decision/providers.js';
import { SimulationRuntime } from '../simulation/runtime.js';

async function main(): Promise<void> {
  const useOpenAi = process.argv.includes('--openai');
  const durationSeconds = Number(process.argv.find((a) => a.startsWith('--seconds='))?.split('=')[1] ?? 45);
  const env = loadEnv();

  // Slightly faster decision intervals for 5x soak observation
  const profiles = DEFAULT_AGENT_PROFILES.map((p) => ({
    ...structuredClone(p),
    decision: {
      ...p.decision,
      mode: useOpenAi ? ('auto' as const) : ('local' as const),
      minIntervalSeconds: 2,
      idleIntervalSeconds: 6,
    },
  }));

  const persistence = new InMemoryPersistence(GARDEN_HOME_V1, profiles);
  const openAiProvider =
    useOpenAi && env.OPENAI_API_KEY
      ? new OpenAIDecisionProvider(env.OPENAI_API_KEY, env.OPENAI_MODEL)
      : null;

  const budget = new BudgetGuard({
    paidAiEnabled: useOpenAi && Boolean(env.OPENAI_API_KEY),
    provider: useOpenAi ? 'openai' : 'local',
    model: env.OPENAI_MODEL,
    maxCallsPerRun: 40,
    runBudgetMicroUsd: 250_000,
    totalBudgetMicroUsd: 1_000_000,
    estimatedCallMicroUsd: 1_500,
  });

  const runtime = new SimulationRuntime(GARDEN_HOME_V1, profiles, persistence, 42, {
    openAiProvider,
    budgetGuard: budget,
    maxConcurrency: 2,
    requestTimeoutMs: 12_000,
  });

  await runtime.initialize();
  runtime.enqueueCommand({ id: 'spd', type: 'SET_SPEED', speedMultiplier: 5 });
  runtime.enqueueCommand({ id: 'start', type: 'START' });

  // Inject an operator message mid-soak to test relay/compliance too
  let injectedMsg = false;

  const totalTicks = durationSeconds * 10;
  for (let t = 0; t < totalTicks; t++) {
    if (!injectedMsg && t === 50) {
      injectedMsg = true;
      runtime.enqueueCommand({
        id: 'op-msg',
        type: 'SEND_OPERATOR_MESSAGE',
        agentId: 'angela',
        text: 'Can you invite everyone to the living room to watch TV?',
        senderName: 'Hugo',
      });
    }
    await runtime.stepTick();
    // 25ms real pacing lets async decisions & timers resolve naturally without waiting 3 real minutes
    await new Promise((r) => setTimeout(r, 25));
  }

  const runId = runtime.getRunId();
  const events = persistence.events.filter((e) => e.runId === runId);
  const messages = persistence.messages.filter((m) => m.runId === runId);
  const decisions = persistence.decisions.filter((d) => d.runId === runId);
  const failedTasks = Array.from(persistence.tasks.values()).filter(
    (t) => t.runId === runId && t.state === 'FAILED'
  );

  console.log(`\n=== SOAK SUMMARY (${useOpenAi ? 'OpenAI' : 'Local'}, ${totalTicks} ticks @ 5x) ===`);
  console.log(`Decisions: ${decisions.length} | Messages: ${messages.length} | Failed tasks: ${failedTasks.length}`);
  console.log(`Fallbacks: ${events.filter((e) => e.type === 'PROVIDER_FALLBACK').length}`);

  console.log('\n--- Conversations ---');
  for (const m of messages) {
    console.log(`[sim ${m.simTime}] ${m.senderName} -> ${m.recipientId}: "${m.text}"`);
  }

  if (failedTasks.length > 0) {
    console.log('\n--- Failed Tasks ---');
    for (const ft of failedTasks) {
      console.log(`${ft.agentId} ${ft.action} (${ft.targetId ?? 'none'}): ${ft.failureCode} - ${ft.resultSummary}`);
    }
  }

  console.log('\n--- Final Agent Zones & Needs ---');
  for (const a of runtime.getAgents()) {
    console.log(
      `${a.displayName.padEnd(9)} | zone=${String(a.zoneId).padEnd(16)} | task=${a.activeTask?.action ?? 'IDLE'} | E=${Math.round(a.needs.energy)} S=${Math.round(a.needs.social)}`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
