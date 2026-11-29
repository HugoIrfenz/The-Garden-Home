import { useCallback, useEffect, useState } from 'react';
import type { AgentRuntimeState, DecisionRecord, RunMetrics } from '@garden-house/contracts';
import {
  fetchAgentDecisions,
  fetchRunMetrics,
  getRunExportUrl,
  runControlledScenarioApi,
  type ScenarioRunSummary,
} from '../api/client';

export interface ObservatoryPanelProps {
  selectedAgent: AgentRuntimeState | null;
  worldRevision: number;
  onError: (msg: string) => void;
}

export function ObservatoryPanel({ selectedAgent, worldRevision, onError }: ObservatoryPanelProps) {
  const [metrics, setMetrics] = useState<RunMetrics | null>(null);
  const [decisions, setDecisions] = useState<DecisionRecord[]>([]);
  const [scenarioResult, setScenarioResult] = useState<ScenarioRunSummary | null>(null);
  const [runningScenario, setRunningScenario] = useState(false);

  const agentId = selectedAgent?.id ?? null;

  const refresh = useCallback(async () => {
    try {
      const [m, decs] = await Promise.all([
        fetchRunMetrics('current'),
        agentId ? fetchAgentDecisions(agentId, 12) : Promise.resolve([]),
      ]);
      setMetrics(m);
      setDecisions(decs);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load observatory metrics');
    }
  }, [agentId, onError]);

  useEffect(() => {
    void refresh();
  }, [refresh, worldRevision]);

  const handleRunScenario = async (
    scenarioId: 'storm_learning_v1' | 'social_sharing_v1'
  ) => {
    setRunningScenario(true);
    try {
      const res = await runControlledScenarioApi({
        scenarioId,
        providerMode: 'local',
        seed: 42,
        targetAgentId: selectedAgent?.id ?? 'vivianne',
      });
      setScenarioResult(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Scenario execution failed');
    } finally {
      setRunningScenario(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="agent-header">
          <h3 className="section-title" style={{ margin: 0 }}>
            Observatory Metrics
          </h3>
          <button onClick={() => void refresh()}>Refresh</button>
        </div>
        {!metrics ? (
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>Loading...</div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8, fontSize: 12 }}>
            <div className="kv-row">
              <span>Decisions</span>
              <strong>{metrics.decisionsProposed}</strong>
            </div>
            <div className="kv-row">
              <span>Completed Tasks</span>
              <strong>{metrics.tasksCompleted}</strong>
            </div>
            <div className="kv-row">
              <span>Rejection Rate</span>
              <strong>
                {metrics.rejectionRate != null ? `${(metrics.rejectionRate * 100).toFixed(1)}%` : 'N/A'}
              </strong>
            </div>
            <div className="kv-row">
              <span>Nav Success</span>
              <strong>
                {metrics.navigationSuccessRate != null
                  ? `${(metrics.navigationSuccessRate * 100).toFixed(0)}%`
                  : 'N/A'}
              </strong>
            </div>
            <div className="kv-row">
              <span>Distance (m)</span>
              <strong>{metrics.distanceTraveledMeters}</strong>
            </div>
            <div className="kv-row">
              <span>Replans</span>
              <strong>{metrics.replans}</strong>
            </div>
            <div className="kv-row">
              <span>Preventive Close</span>
              <strong>{metrics.preventiveActionsCompleted}</strong>
            </div>
            <div className="kv-row">
              <span>Window Damage</span>
              <strong>{metrics.windowDamageIncidents}</strong>
            </div>
            <div className="kv-row">
              <span>Rule Skips</span>
              <strong>{metrics.ruleEffectsSkipped}</strong>
            </div>
            <div className="kv-row">
              <span>Mem Retrievals</span>
              <strong>{metrics.relevantMemoryRetrievals}</strong>
            </div>
            <div className="kv-row">
              <span>Latency p50/p95</span>
              <strong>
                {metrics.decisionLatencyMs.p50 ?? 'N/A'}/{metrics.decisionLatencyMs.p95 ?? 'N/A'} ms
              </strong>
            </div>
            <div className="kv-row">
              <span>API Fallbacks</span>
              <strong>{metrics.apiUsage.fallbacks}</strong>
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          <a
            href={getRunExportUrl('current', 'json')}
            download
            style={{
              flex: 1,
              textAlign: 'center',
              padding: '6px 8px',
              border: '1px solid var(--border)',
              borderRadius: 6,
              fontSize: 12,
              textDecoration: 'none',
              color: 'inherit',
            }}
          >
            Export JSON
          </a>
          <a
            href={getRunExportUrl('current', 'ndjson')}
            download
            style={{
              flex: 1,
              textAlign: 'center',
              padding: '6px 8px',
              border: '1px solid var(--border)',
              borderRadius: 6,
              fontSize: 12,
              textDecoration: 'none',
              color: 'inherit',
            }}
          >
            Export NDJSON
          </a>
        </div>
      </div>

      <div className="card">
        <h3 className="section-title">Controlled Scenarios & Counterfactual</h3>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            className="primary"
            disabled={runningScenario}
            onClick={() => void handleRunScenario('storm_learning_v1')}
          >
            {runningScenario ? 'Running...' : 'Run Storm Learning vs Counterfactual'}
          </button>
          <button
            disabled={runningScenario}
            onClick={() => void handleRunScenario('social_sharing_v1')}
          >
            Run Social Sharing
          </button>
        </div>
        {scenarioResult && (
          <div style={{ marginTop: 8, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ color: 'var(--muted)' }}>
              <strong>{scenarioResult.scenarioId}</strong> · mode: {scenarioResult.mode} · agent:{' '}
              {scenarioResult.targetAgentId}
            </div>
            {scenarioResult.comparison && (
              <div
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: 8,
                  background: '#fcfdf9',
                }}
              >
                <div>
                  <strong>With Memory:</strong> {scenarioResult.comparison.withMemoryAction ?? 'N/A'} · CLOSE score{' '}
                  {scenarioResult.comparison.withMemoryCloseScore ?? 'N/A'} (mem benefit +
                  {scenarioResult.comparison.withMemoryBenefit ?? 0}) · window cond{' '}
                  {scenarioResult.comparison.withMemoryConditionAfter ?? 'N/A'}
                </div>
                <div style={{ marginTop: 4 }}>
                  <strong>Counterfactual (No Memory):</strong>{' '}
                  {scenarioResult.comparison.counterfactualAction ?? 'N/A'} · CLOSE score{' '}
                  {scenarioResult.comparison.counterfactualCloseScore ?? 'N/A'} (mem benefit +
                  {scenarioResult.comparison.counterfactualBenefit ?? 0}) · window cond{' '}
                  {scenarioResult.comparison.counterfactualConditionAfter ?? 'N/A'}
                </div>
              </div>
            )}
            {scenarioResult.stages.map((st) => (
              <div key={st.id} style={{ fontSize: 11, color: 'var(--muted)' }}>
                • [{st.id}] {st.label}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3 className="section-title">
          Decision Trace ({selectedAgent?.displayName ?? 'None'})
        </h3>
        {decisions.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--muted)' }}>No decisions recorded yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 260, overflowY: 'auto' }}>
            {decisions.map((d) => {
              const chosen = d.candidates.find((c) => c.candidateId === d.selectedCandidateId);
              return (
                <div
                  key={d.id}
                  style={{ border: '1px solid var(--border)', borderRadius: 6, padding: 8, fontSize: 12 }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <strong>
                      {d.action}
                      {d.targetId ? ` → ${d.targetId}` : ''}
                    </strong>
                    <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                      {d.providerActual} · {d.latencyMs}ms
                    </span>
                  </div>
                  <div style={{ marginTop: 3, color: 'var(--muted)' }}>{d.rationale}</div>
                  {chosen && (
                    <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 3 }}>
                      score {chosen.score.total} (need {chosen.score.needBenefit}, mem +
                      {chosen.score.relevantMemoryBenefit}, social {chosen.score.socialCoordinationBenefit})
                    </div>
                  )}
                  {(d.referencedMemoryIds?.length ?? 0) > 0 && (
                    <div style={{ fontSize: 11, color: '#0369a1', marginTop: 2 }}>
                      Refs: {d.referencedMemoryIds!.map((id) => id.slice(0, 8)).join(', ')}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
