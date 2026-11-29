import type {
  AgentProfile,
  CandidateAction,
  DecisionInput,
  DecisionRecord,
  ProviderKind,
} from '@garden-house/contracts';
import type { BudgetGuard } from '../decision/budget.js';
import {
  LocalDecisionProvider,
  type DecisionProvider,
  type ProviderOutcome,
} from '../decision/providers.js';

export interface ScheduledDecisionResult {
  input: DecisionInput;
  outcome: ProviderOutcome;
  providerRequested: ProviderKind | 'auto';
  selectedCandidate: CandidateAction;
  status: 'ACCEPTED' | 'FALLBACK';
  fallbackReason?: string;
}

export class DecisionScheduler {
  private readonly inFlightAgents = new Set<string>();
  private readonly lastDecisionWallMs = new Map<string, number>();
  private readonly nextEligibleWallMs = new Map<string, number>();
  private globalInFlight = 0;

  constructor(
    private readonly localProvider: LocalDecisionProvider,
    private readonly openAiProvider: DecisionProvider | null,
    private readonly budget: BudgetGuard,
    private readonly maxConcurrency = 2,
    private readonly requestTimeoutMs = 12_000
  ) {}

  reset(): void {
    this.inFlightAgents.clear();
    this.lastDecisionWallMs.clear();
    this.nextEligibleWallMs.clear();
    this.globalInFlight = 0;
    this.budget.resetRun();
  }

  canSchedule(agentId: string, profile: AgentProfile, nowMs = Date.now()): boolean {
    if (profile.decision.mode === 'paused') return false;
    if (this.inFlightAgents.has(agentId)) return false;
    if (this.globalInFlight >= this.maxConcurrency) return false;

    const last = this.lastDecisionWallMs.get(agentId) ?? 0;
    if (nowMs - last < profile.decision.minIntervalSeconds * 1000) return false;

    const nextEligible = this.nextEligibleWallMs.get(agentId) ?? 0;
    return nowMs >= nextEligible;
  }

  scheduleNextIdleDelay(agentId: string, delayMs: number, nowMs = Date.now()): void {
    this.nextEligibleWallMs.set(agentId, nowMs + delayMs);
  }

  triggerNow(agentId: string): void {
    this.lastDecisionWallMs.delete(agentId);
    this.nextEligibleWallMs.delete(agentId);
  }

  async dispatchDecision(
    input: DecisionInput,
    onComplete: (result: ScheduledDecisionResult) => void
  ): Promise<void> {
    const agentId = input.agentId;
    const nowMs = Date.now();
    this.inFlightAgents.add(agentId);
    this.globalInFlight++;
    this.lastDecisionWallMs.set(agentId, nowMs);

    const requested = input.profile.decision.mode === 'fixture' ? 'local' : input.profile.decision.mode;
    const wantsOpenAi =
      (requested === 'openai' || requested === 'auto') && this.openAiProvider !== null;

    try {
      let outcome: ProviderOutcome;
      let status: 'ACCEPTED' | 'FALLBACK' = 'ACCEPTED';
      let fallbackReason: string | undefined;

      if (wantsOpenAi && this.openAiProvider) {
        const res = this.budget.reserve(nowMs);
        if (!res.ok) {
          fallbackReason = res.reason ?? 'Budget unavailable';
          status = 'FALLBACK';
          outcome = await this.localProvider.decide(input);
        } else {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
          try {
            outcome = await this.openAiProvider.decide(input, controller.signal);
            this.budget.reconcile(res.reservedMicroUsd, null);
          } catch (err) {
            this.budget.recordFailure(Date.now());
            fallbackReason = err instanceof Error ? err.message : 'OpenAI request failed';
            status = 'FALLBACK';
            outcome = await this.localProvider.decide(input);
          } finally {
            clearTimeout(timer);
          }
        }
      } else {
        outcome = await this.localProvider.decide(input);
      }

      const selectedCandidate =
        input.candidateActions.find((c) => c.candidateId === outcome.proposal.candidateId) ??
        input.candidateActions[0];

      onComplete({
        input,
        outcome,
        providerRequested: requested === 'paused' ? 'local' : requested,
        selectedCandidate,
        status,
        fallbackReason,
      });
    } finally {
      this.inFlightAgents.delete(agentId);
      this.globalInFlight = Math.max(0, this.globalInFlight - 1);
      // Stagger next autonomous check slightly
      const jitterMs = 2000 + Math.floor(Math.random() * 2500);
      this.nextEligibleWallMs.set(agentId, Date.now() + jitterMs);
    }
  }
}

export function buildDecisionRecord(params: {
  result: ScheduledDecisionResult;
  trigger: string;
  simTime: number;
  statusOverride?: DecisionRecord['status'];
  rejectionReason?: string;
}): DecisionRecord {
  const { result, trigger, simTime, statusOverride, rejectionReason } = params;
  return {
    id: result.input.decisionId,
    runId: result.input.runId,
    agentId: result.input.agentId,
    trigger,
    providerRequested: result.providerRequested,
    providerActual: result.outcome.providerActual,
    model: result.outcome.model,
    status: statusOverride ?? result.status,
    selectedCandidateId: result.selectedCandidate.candidateId,
    action: result.selectedCandidate.action,
    targetId: result.selectedCandidate.targetId,
    rationale: result.outcome.proposal.rationale.slice(0, 240),
    dialogue: result.outcome.proposal.dialogue
      ? result.outcome.proposal.dialogue.slice(0, 160)
      : null,
    latencyMs: result.outcome.latencyMs,
    inputTokens: result.outcome.inputTokens,
    outputTokens: result.outcome.outputTokens,
    fallbackReason: result.fallbackReason,
    rejectionReason,
    referencedMemoryIds: result.outcome.proposal.referencedMemoryIds ?? [],
    candidates: result.input.candidateActions,
    simTime,
    createdAt: new Date().toISOString(),
  };
}
