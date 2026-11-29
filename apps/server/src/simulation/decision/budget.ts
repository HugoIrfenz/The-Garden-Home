import type { BudgetStatus } from '@garden-house/contracts';

export interface BudgetConfig {
  paidAiEnabled: boolean;
  provider: string;
  model: string;
  maxCallsPerRun: number;
  runBudgetMicroUsd: number;
  totalBudgetMicroUsd: number;
  estimatedCallMicroUsd: number;
}

export class BudgetGuard {
  private callsThisRun = 0;
  private spentRunMicroUsd = 0;
  private spentTotalMicroUsd = 0;
  private consecutiveFailures = 0;
  private circuitOpenUntilMs = 0;

  constructor(private readonly cfg: BudgetConfig) {}

  resetRun(): void {
    this.callsThisRun = 0;
    this.spentRunMicroUsd = 0;
  }

  isCircuitOpen(nowMs = Date.now()): boolean {
    return nowMs < this.circuitOpenUntilMs;
  }

  canReserve(nowMs = Date.now()): { ok: boolean; reason?: string } {
    if (!this.cfg.paidAiEnabled) {
      return { ok: false, reason: 'Paid AI calls disabled by configuration' };
    }
    if (this.isCircuitOpen(nowMs)) {
      return { ok: false, reason: 'Provider circuit breaker open' };
    }
    if (this.callsThisRun >= this.cfg.maxCallsPerRun) {
      return { ok: false, reason: 'Run call cap reached' };
    }
    if (this.spentRunMicroUsd + this.cfg.estimatedCallMicroUsd > this.cfg.runBudgetMicroUsd) {
      return { ok: false, reason: 'Run USD budget cap reached' };
    }
    if (this.spentTotalMicroUsd + this.cfg.estimatedCallMicroUsd > this.cfg.totalBudgetMicroUsd) {
      return { ok: false, reason: 'Total dev USD budget cap reached' };
    }
    return { ok: true };
  }

  reserve(nowMs = Date.now()): { ok: boolean; reservedMicroUsd: number; reason?: string } {
    const check = this.canReserve(nowMs);
    if (!check.ok) {
      return { ok: false, reservedMicroUsd: 0, reason: check.reason };
    }
    this.callsThisRun += 1;
    this.spentRunMicroUsd += this.cfg.estimatedCallMicroUsd;
    this.spentTotalMicroUsd += this.cfg.estimatedCallMicroUsd;
    return { ok: true, reservedMicroUsd: this.cfg.estimatedCallMicroUsd };
  }

  reconcile(reservedMicroUsd: number, actualMicroUsd: number | null): void {
    if (actualMicroUsd !== null) {
      const diff = actualMicroUsd - reservedMicroUsd;
      this.spentRunMicroUsd = Math.max(0, this.spentRunMicroUsd + diff);
      this.spentTotalMicroUsd = Math.max(0, this.spentTotalMicroUsd + diff);
    }
    this.consecutiveFailures = 0;
  }

  recordFailure(nowMs = Date.now()): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= 3) {
      this.circuitOpenUntilMs = nowMs + 60_000;
    }
  }

  getStatus(nowMs = Date.now()): BudgetStatus {
    return {
      paidAiEnabled: this.cfg.paidAiEnabled,
      provider: this.cfg.provider,
      model: this.cfg.model,
      callsThisRun: this.callsThisRun,
      maxCallsPerRun: this.cfg.maxCallsPerRun,
      spentRunMicroUsd: this.spentRunMicroUsd,
      runBudgetMicroUsd: this.cfg.runBudgetMicroUsd,
      spentTotalMicroUsd: this.spentTotalMicroUsd,
      totalBudgetMicroUsd: this.cfg.totalBudgetMicroUsd,
      circuitOpen: this.isCircuitOpen(nowMs),
    };
  }
}
