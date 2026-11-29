import { useCallback, useEffect, useState } from 'react';
import type { AgentBelief, AgentMemory, AgentRuntimeState } from '@garden-house/contracts';
import {
  createAgentMemory,
  fetchAgentBeliefs,
  fetchAgentMemories,
  patchAgentMemory,
} from '../api/client';

export interface MemoryPanelProps {
  selectedAgent: AgentRuntimeState | null;
  worldRevision: number;
  onError: (msg: string) => void;
}

export function MemoryPanel({ selectedAgent, worldRevision, onError }: MemoryPanelProps) {
  const [memories, setMemories] = useState<AgentMemory[]>([]);
  const [beliefs, setBeliefs] = useState<AgentBelief[]>([]);
  const [kindFilter, setKindFilter] = useState<string>('');
  const [sourceFilter, setSourceFilter] = useState<string>('');
  const [tagFilter, setTagFilter] = useState<string>('');
  const [includeArchived, setIncludeArchived] = useState(false);

  const [newSummary, setNewSummary] = useState('');
  const [newKind, setNewKind] = useState<'EPISODIC' | 'SOCIAL' | 'PROCEDURAL'>('EPISODIC');
  const [newTags, setNewTags] = useState('storm, window, fragile, damage');
  const [newEntities, setNewEntities] = useState('window_vivianne');

  const agentId = selectedAgent?.id ?? null;

  const refresh = useCallback(async () => {
    if (!agentId) return;
    try {
      const [mems, bels] = await Promise.all([
        fetchAgentMemories(agentId, {
          includeArchived,
          kind: kindFilter || undefined,
          sourceType: sourceFilter || undefined,
          tag: tagFilter || undefined,
        }),
        fetchAgentBeliefs(agentId),
      ]);
      setMemories(mems);
      setBeliefs(bels);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to load memory');
    }
  }, [agentId, includeArchived, kindFilter, sourceFilter, tagFilter, onError]);

  useEffect(() => {
    void refresh();
  }, [refresh, worldRevision]);

  if (!selectedAgent) {
    return (
      <div className="card" style={{ fontSize: 12, color: 'var(--muted)' }}>
        Select a resident to inspect their scoped memories and beliefs.
      </div>
    );
  }

  const handleToggleArchive = async (mem: AgentMemory) => {
    try {
      await patchAgentMemory(selectedAgent.id, mem.id, !mem.archived);
      await refresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update memory');
    }
  };

  const handleInject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSummary.trim()) return;
    try {
      await createAgentMemory(selectedAgent.id, {
        kind: newKind,
        sourceType: 'OPERATOR',
        summary: newSummary.trim(),
        tags: newTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        entityIds: newEntities
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean),
      });
      setNewSummary('');
      await refresh();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to inject memory');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="card">
        <div className="agent-header">
          <h3 className="section-title" style={{ margin: 0 }}>
            {selectedAgent.displayName} Beliefs ({beliefs.length})
          </h3>
          <button onClick={() => void refresh()}>Refresh</button>
        </div>
        {beliefs.length === 0 ? (
          <div style={{ fontSize: 12, color: 'var(--muted)', marginTop: 6 }}>
            No consolidated beliefs yet for this resident.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
            {beliefs.map((b) => (
              <div
                key={b.id}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: 8,
                  fontSize: 12,
                  background: '#fcfdf9',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>{b.associationKey}</strong>
                  <span
                    className={`pill ${
                      b.status === 'SUPPORTED'
                        ? 'running'
                        : b.status === 'CONTESTED'
                          ? 'offline'
                          : ''
                    }`}
                  >
                    {b.status}
                  </span>
                </div>
                <div style={{ color: 'var(--muted)', marginTop: 4 }}>
                  Action: <strong>{b.suggestedAction ?? 'N/A'}</strong> · Confidence:{' '}
                  <strong>{Math.round(b.confidence * 100)}%</strong> · Support:{' '}
                  {b.supportingMemoryIds.length} · Contradict: {b.contradictingMemoryIds.length}
                </div>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>
                  Evidence IDs: {b.supportingMemoryIds.map((id) => id.slice(0, 8)).join(', ') || 'none'}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h3 className="section-title">Scoped Memories ({memories.length})</h3>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          <select value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
            <option value="">All Kinds</option>
            <option value="EPISODIC">EPISODIC</option>
            <option value="PROCEDURAL">PROCEDURAL</option>
            <option value="SOCIAL">SOCIAL</option>
          </select>
          <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
            <option value="">All Sources</option>
            <option value="OBSERVATION">OBSERVATION</option>
            <option value="ACTION_RESULT">ACTION_RESULT</option>
            <option value="MESSAGE">MESSAGE</option>
            <option value="OPERATOR">OPERATOR</option>
            <option value="FIXTURE">FIXTURE</option>
          </select>
          <input
            type="text"
            placeholder="Tag filter..."
            value={tagFilter}
            onChange={(e) => setTagFilter(e.target.value)}
            style={{ width: 95 }}
          />
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}>
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
            />
            Archived
          </label>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 280, overflowY: 'auto' }}>
          {memories.length === 0 ? (
            <div style={{ fontSize: 12, color: 'var(--muted)' }}>No memories match filters.</div>
          ) : (
            memories.map((m) => (
              <div
                key={m.id}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: 6,
                  padding: 8,
                  fontSize: 12,
                  opacity: m.archived ? 0.6 : 1,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4, alignItems: 'center' }}>
                  <span>
                    <strong>{m.kind}</strong> · {m.sourceType}
                    {m.sourceAgentId ? ` (${m.sourceAgentId})` : ''}
                  </span>
                  <button onClick={() => void handleToggleArchive(m)}>
                    {m.archived ? 'Restore' : 'Archive'}
                  </button>
                </div>
                <div style={{ marginTop: 4 }}>{m.summary}</div>
                <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 4 }}>
                  conf {m.confidence.toFixed(2)} · imp {m.importance.toFixed(2)} · tags: {m.tags.join(', ')}
                  {m.entityIds.length > 0 ? ` · entities: ${m.entityIds.join(', ')}` : ''}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="card">
        <h3 className="section-title">Inject Operator Memory</h3>
        <form onSubmit={(e) => void handleInject(e)} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <input
            type="text"
            placeholder="Memory summary..."
            value={newSummary}
            onChange={(e) => setNewSummary(e.target.value)}
            maxLength={320}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <select value={newKind} onChange={(e) => setNewKind(e.target.value as 'EPISODIC' | 'SOCIAL' | 'PROCEDURAL')}>
              <option value="EPISODIC">EPISODIC</option>
              <option value="PROCEDURAL">PROCEDURAL</option>
              <option value="SOCIAL">SOCIAL</option>
            </select>
            <input
              type="text"
              placeholder="Tags (comma)"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              style={{ flex: 1 }}
            />
          </div>
          <input
            type="text"
            placeholder="Entity IDs (comma)"
            value={newEntities}
            onChange={(e) => setNewEntities(e.target.value)}
          />
          <button className="primary" type="submit">
            Add Operator Memory
          </button>
        </form>
      </div>
    </div>
  );
}
