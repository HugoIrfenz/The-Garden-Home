import { useCallback, useEffect, useState } from 'react';
import type {
  AgentMessageRecord,
  AgentProfile,
  AgentRuntimeState,
  AssetRecord,
  EntityRuntimeState,
  EventRule,
  RealtimeMessage,
  ScheduledEffectRecord,
  WorldEvent,
  WorldSnapshot,
} from '@garden-house/contracts';
import {
  createEntity,
  deleteEntity,
  fetchAgentDetail,
  fetchAgentTrajectory,
  fetchAssets,
  fetchRules,
  fetchRunEvents,
  fetchScheduledEffects,
  fetchWorldState,
  patchAgentProfile,
  patchEntity,
  patchRule,
  previewRule,
  sendAgentMessage,
  sendCancelTask,
  sendMoveAgent,
  sendRunControl,
  triggerWorldEvent,
  uploadGlbAsset,
} from './api/client';
import { connectRealtime, type ConnectionState } from './api/realtime';
import { MemoryPanel } from './components/MemoryPanel';
import { ObservatoryPanel } from './components/ObservatoryPanel';
import { GardenScene } from './garden/GardenScene';

function formatSimClock(simSeconds: number): string {
  const totalMinutes = Math.floor(simSeconds / 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function App() {
  const [snapshot, setSnapshot] = useState<WorldSnapshot | null>(null);
  const [events, setEvents] = useState<WorldEvent[]>([]);
  const [connState, setConnState] = useState<ConnectionState>('connecting');
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>('vivianne');
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'top'>('iso');
  const [showPaths, setShowPaths] = useState(true);
  const [walkMode, setWalkMode] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileDraft, setProfileDraft] = useState<AgentProfile | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'inspector' | 'chat' | 'world' | 'memory' | 'observatory'>('inspector');
  const [historyTrail, setHistoryTrail] = useState<Array<{ x: number; z: number }>>([]);
  const [chatLog, setChatLog] = useState<AgentMessageRecord[]>([]);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [rules, setRules] = useState<EventRule[]>([]);
  const [scheduledEffects, setScheduledEffects] = useState<ScheduledEffectRecord[]>([]);
  const [rulePreviewMsg, setRulePreviewMsg] = useState<string | null>(null);
  const [editEntityDraft, setEditEntityDraft] = useState<{
    id: string;
    x: number;
    z: number;
    tags: string;
  } | null>(null);

  const loadInitial = useCallback(async () => {
    try {
      const [snap, evs] = await Promise.all([fetchWorldState(), fetchRunEvents('current', 30)]);
      setSnapshot(snap);
      setEvents(evs);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load world state');
    }
  }, []);

  const loadWorldAndRules = useCallback(async () => {
    try {
      const [a, r, s] = await Promise.all([
        fetchAssets(),
        fetchRules(),
        fetchScheduledEffects('current'),
      ]);
      setAssets(a);
      setRules(r);
      setScheduledEffects(s);
    } catch {
      // Ignore transient load error
    }
  }, []);

  useEffect(() => {
    void loadInitial();
    void loadWorldAndRules();
  }, [loadInitial, loadWorldAndRules]);

  useEffect(() => {
    if (!selectedAgentId) {
      setProfileDraft(null);
      return;
    }
    let active = true;
    fetchAgentDetail(selectedAgentId)
      .then((detail) => {
        if (active && detail.profile) {
          setProfileDraft(detail.profile);
        }
      })
      .catch(() => {});
    if (showPaths) {
      fetchAgentTrajectory(selectedAgentId, 200)
        .then((pts) => {
          if (active) setHistoryTrail(pts.map((p) => ({ x: p.x, z: p.z })));
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [selectedAgentId, showPaths, snapshot?.worldRevision]);

  useEffect(() => {
    const disconnect = connectRealtime(
      (msg: RealtimeMessage) => {
        if (msg.type === 'world.snapshot') {
          setSnapshot(msg.payload);
          return;
        }
        if (msg.type === 'world.delta') {
          setSnapshot((prev) => {
            if (!prev || prev.runId !== msg.runId) return prev;
            return {
              ...prev,
              worldRevision: msg.worldRevision,
              navVersion: msg.navVersion,
              simTime: msg.simTime,
              status: msg.status,
              speedMultiplier: msg.speedMultiplier,
              weather: msg.weather ?? prev.weather,
              floodedZoneIds: msg.floodedZoneIds ?? prev.floodedZoneIds,
              agents: msg.payload.agents,
              entities: msg.payload.entities ?? prev.entities,
            };
          });
          return;
        }
        if (msg.type === 'run.changed') {
          setSnapshot((prev) => {
            if (!prev || prev.runId !== msg.runId) return prev;
            return {
              ...prev,
              status: msg.payload.status,
              speedMultiplier: msg.payload.speedMultiplier,
              simTime: msg.payload.simTime,
            };
          });
          return;
        }
        if (msg.type === 'world.event') {
          setEvents((prev) => [msg.payload, ...prev].slice(0, 40));
          return;
        }
        if (msg.type === 'agent.message') {
          setChatLog((prev) => [msg.payload, ...prev].slice(0, 80));
          return;
        }
        if (msg.type === 'command.result' && msg.payload.status !== 'COMPLETED') {
          setErrorMsg(msg.payload.error ?? 'Command rejected');
        }
      },
      setConnState
    );
    return disconnect;
  }, []);

  const handleControl = async (
    action: 'START' | 'PAUSE' | 'RESUME' | 'STEP' | 'SET_SPEED' | 'RESET',
    speed?: number
  ) => {
    try {
      setErrorMsg(null);
      await sendRunControl(action, speed);
      if (action === 'RESET') {
        await loadInitial();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Control command failed');
    }
  };

  const handleFloorClick = async (x: number, z: number) => {
    if (!selectedAgentId) return;
    try {
      setErrorMsg(null);
      await sendMoveAgent(selectedAgentId, { x, z }, 'walk');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Move failed');
    }
  };

  const handleZoneMove = async (zoneId: string) => {
    if (!snapshot || !selectedAgentId) return;
    const zone = snapshot.config.zones.find((z) => z.id === zoneId);
    if (!zone) return;
    const cx = (zone.bounds.minX + zone.bounds.maxX) / 2;
    const cz = (zone.bounds.minZ + zone.bounds.maxZ) / 2;
    try {
      setErrorMsg(null);
      await sendMoveAgent(selectedAgentId, { x: cx, z: cz }, 'walk');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Move failed');
    }
  };

  const handleCancelTask = async () => {
    if (!selectedAgentId) return;
    try {
      setErrorMsg(null);
      await sendCancelTask(selectedAgentId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cancel failed');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedAgentId || !messageText.trim()) return;
    try {
      setErrorMsg(null);
      await sendAgentMessage(selectedAgentId, messageText.trim());
      setMessageText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Message failed');
    }
  };

  const handleSaveProfile = async () => {
    if (!profileDraft) return;
    try {
      setErrorMsg(null);
      await patchAgentProfile(profileDraft.id, {
        expectedProfileVersion: profileDraft.profileVersion,
        traits: profileDraft.traits,
        decision: { mode: profileDraft.decision.mode },
      });
      const updated = await fetchAgentDetail(profileDraft.id);
      if (updated.profile) setProfileDraft(updated.profile);
      setEditingProfile(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save profile');
    }
  };

  if (!snapshot) {
    return (
      <div style={{ padding: 24 }}>
        <h2>Garden House</h2>
        <p>{errorMsg ?? 'Connecting to simulation server...'}</p>
      </div>
    );
  }

  const selectedAgent: AgentRuntimeState | undefined = snapshot.agents.find(
    (a) => a.id === selectedAgentId
  );
  const selectedEntity: EntityRuntimeState | undefined = snapshot.entities.find(
    (e) => e.id === selectedEntityId
  );

  const handleWeatherOrFlood = async (
    type: 'WEATHER_CHANGED' | 'FLOOD_ZONE' | 'CLEAR_FLOOD',
    weather?: 'clear' | 'rain' | 'storm'
  ) => {
    try {
      setErrorMsg(null);
      await triggerWorldEvent({
        type,
        payload:
          type === 'WEATHER_CHANGED'
            ? { weather }
            : type === 'FLOOD_ZONE'
            ? { zoneIds: ['garden'] }
            : { zoneIds: ['garden'] },
      });
      await loadWorldAndRules();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'World event failed');
    }
  };

  const handleAddMonas = async () => {
    try {
      setErrorMsg(null);
      await createEntity({
        expectedConfigVersion: snapshot.configVersion,
        id: `monas_${Date.now().toString(36)}`,
        assetId: 'prim_monas',
        name: 'Monas',
        type: 'landmark',
        zoneId: 'garden',
        transform: { x: 18.0, y: 0, z: 18.2, yaw: 0, scale: 1 },
        footprint: { width: 1.5, depth: 1.5, blocksNavigation: true },
        tags: ['landmark', 'novel', 'interesting'],
        capabilities: ['INSPECT', 'OBSERVE'],
        properties: { interestScore: 95 },
        initialState: {},
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add Monas');
    }
  };

  const handleGlbUpload = async (file: File) => {
    try {
      setErrorMsg(null);
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64Glb = btoa(binary);
      const uploaded = await uploadGlbAsset({
        name: file.name.replace(/\.glb$/i, ''),
        license: 'User-uploaded GLB',
        base64Glb,
      });
      await loadWorldAndRules();
      await createEntity({
        expectedConfigVersion: snapshot.configVersion,
        assetId: uploaded.id,
        name: uploaded.name,
        type: 'landmark',
        zoneId: 'garden',
        transform: { x: 20.5, y: 0, z: 18.2, yaw: 0, scale: 1 },
        footprint: { width: 1.4, depth: 1.4, blocksNavigation: true },
        tags: ['novel', 'interesting', 'imported'],
        capabilities: ['INSPECT', 'OBSERVE'],
        properties: {},
        initialState: {},
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GLB upload failed');
    }
  };

  const handleSaveEntityEdit = async () => {
    if (!editEntityDraft) return;
    try {
      setErrorMsg(null);
      await patchEntity(editEntityDraft.id, {
        expectedConfigVersion: snapshot.configVersion,
        transform: { x: editEntityDraft.x, z: editEntityDraft.z },
        tags: editEntityDraft.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setEditEntityDraft(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update entity');
    }
  };

  return (
    <>
      <header className="topbar">
        <div className="topbar-left">
          <span className="brand">Garden House</span>
          <span className="pill">Run {snapshot.runId.slice(0, 8)}</span>
          <span className="pill">{formatSimClock(snapshot.simTime)}</span>
          <span
            className="pill"
            style={
              snapshot.weather === 'storm'
                ? { background: '#fef3c7', color: '#92400e', borderColor: '#f59e0b' }
                : snapshot.weather === 'rain'
                ? { background: '#e0f2fe', color: '#075985', borderColor: '#7dd3fc' }
                : undefined
            }
          >
            {snapshot.weather === 'storm'
              ? 'STORM'
              : snapshot.weather === 'rain'
              ? 'RAIN'
              : 'clear'}
          </span>
          {snapshot.floodedZoneIds.length > 0 && (
            <span
              className="pill"
              style={{ background: '#dbeafe', color: '#1e40af', borderColor: '#3b82f6' }}
            >
              FLOODED: {snapshot.floodedZoneIds.join(', ')}
            </span>
          )}
          <span className={`pill ${snapshot.status === 'RUNNING' ? 'running' : ''}`}>
            {snapshot.status}
          </span>
          <span className={`pill ${connState}`}>{connState}</span>
        </div>

        <div className="topbar-right">
          {snapshot.status === 'RUNNING' ? (
            <button onClick={() => void handleControl('PAUSE')}>Pause</button>
          ) : (
            <button className="primary" onClick={() => void handleControl('START')}>
              Play
            </button>
          )}
          <button
            disabled={snapshot.status === 'RUNNING'}
            onClick={() => void handleControl('STEP')}
          >
            Step
          </button>
          {[1, 2, 5].map((spd) => (
            <button
              key={spd}
              className={snapshot.speedMultiplier === spd ? 'active' : ''}
              onClick={() => void handleControl('SET_SPEED', spd)}
            >
              {spd}x
            </button>
          ))}
          <button onClick={() => void handleControl('RESET')}>Reset</button>
          <button
            className={cameraPreset === 'top' ? 'active' : ''}
            onClick={() => setCameraPreset((p) => (p === 'iso' ? 'top' : 'iso'))}
          >
            {cameraPreset === 'top' ? 'Top-Down' : 'Isometric'}
          </button>
          <button className={showPaths ? 'active' : ''} onClick={() => setShowPaths((v) => !v)}>
            Paths
          </button>
          <button className={walkMode ? 'active' : ''} onClick={() => setWalkMode((v) => !v)}>
            Click-to-Walk
          </button>
          <button
            className={snapshot.weather === 'rain' ? 'active' : ''}
            onClick={() => void handleWeatherOrFlood('WEATHER_CHANGED', 'rain')}
          >
            Rain
          </button>
          <button
            className={snapshot.weather === 'storm' ? 'active' : ''}
            onClick={() => void handleWeatherOrFlood('WEATHER_CHANGED', 'storm')}
          >
            Storm
          </button>
          {snapshot.weather !== 'clear' && (
            <button onClick={() => void handleWeatherOrFlood('WEATHER_CHANGED', 'clear')}>
              Clear Sky
            </button>
          )}
          {snapshot.floodedZoneIds.length === 0 ? (
            <button onClick={() => void handleWeatherOrFlood('FLOOD_ZONE')}>Flood Garden</button>
          ) : (
            <button className="active" onClick={() => void handleWeatherOrFlood('CLEAR_FLOOD')}>
              Clear Flood
            </button>
          )}
        </div>
      </header>

      {errorMsg && <div className="error-banner">{errorMsg}</div>}

      <div className="main-layout">
        <div className="viewport-wrap">
          <GardenScene
            config={snapshot.config}
            entities={snapshot.entities}
            agents={snapshot.agents}
            weather={snapshot.weather}
            floodedZoneIds={snapshot.floodedZoneIds}
            selectedAgentId={selectedAgentId}
            selectedEntityId={selectedEntityId}
            cameraPreset={cameraPreset}
            showPaths={showPaths}
            walkMode={walkMode}
            historyTrail={historyTrail}
            onSelectAgent={(id) => {
              setSelectedAgentId(id);
              setSelectedEntityId(null);
            }}
            onSelectEntity={(id) => {
              setSelectedEntityId(id);
            }}
            onFloorClick={(x, z) => void handleFloorClick(x, z)}
          />
          <div className="viewport-hint">
            Drag to orbit · Scroll to zoom ·{' '}
            {walkMode && selectedAgent
              ? `Click floor to walk ${selectedAgent.displayName}`
              : 'Click an agent or object to inspect'}
          </div>
        </div>

        <aside className="inspector">
          <div className="tab-bar">
            <button
              className={inspectorTab === 'inspector' ? 'active' : ''}
              onClick={() => setInspectorTab('inspector')}
            >
              Inspector
            </button>
            <button
              className={inspectorTab === 'chat' ? 'active' : ''}
              onClick={() => setInspectorTab('chat')}
            >
              Chat ({chatLog.length})
            </button>
            <button
              className={inspectorTab === 'world' ? 'active' : ''}
              onClick={() => {
                setInspectorTab('world');
                void loadWorldAndRules();
              }}
            >
              World
            </button>
            <button
              className={inspectorTab === 'memory' ? 'active' : ''}
              onClick={() => setInspectorTab('memory')}
            >
              Memory
            </button>
            <button
              className={inspectorTab === 'observatory' ? 'active' : ''}
              onClick={() => setInspectorTab('observatory')}
            >
              Observatory
            </button>
          </div>

          {inspectorTab === 'memory' ? (
            <MemoryPanel
              selectedAgent={selectedAgent ?? null}
              worldRevision={snapshot.worldRevision}
              onError={setErrorMsg}
            />
          ) : inspectorTab === 'observatory' ? (
            <ObservatoryPanel
              selectedAgent={selectedAgent ?? null}
              worldRevision={snapshot.worldRevision}
              onError={setErrorMsg}
            />
          ) : inspectorTab === 'world' ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="card">
                <h3 className="section-title">Objects & GLB Import</h3>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="primary" onClick={() => void handleAddMonas()}>
                    + Add Monas
                  </button>
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      padding: '6px 10px',
                      borderRadius: 6,
                      border: '1px solid var(--border)',
                      background: 'var(--panel)',
                      fontSize: 12,
                      cursor: 'pointer',
                    }}
                  >
                    Upload .glb
                    <input
                      type="file"
                      accept=".glb"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleGlbUpload(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
                {assets.length > 0 && (
                  <div style={{ marginTop: 8, fontSize: 12, color: 'var(--muted)' }}>
                    Assets registered: {assets.length}
                  </div>
                )}
              </div>

              {selectedEntity && (
                <div className="card">
                  <h3 className="section-title">Edit: {selectedEntity.name}</h3>
                  {editEntityDraft?.id === selectedEntity.id ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div className="kv-row">
                        <span>X</span>
                        <input
                          type="number"
                          step="0.5"
                          style={{ width: 80 }}
                          value={editEntityDraft.x}
                          onChange={(e) =>
                            setEditEntityDraft({ ...editEntityDraft, x: Number(e.target.value) })
                          }
                        />
                      </div>
                      <div className="kv-row">
                        <span>Z</span>
                        <input
                          type="number"
                          step="0.5"
                          style={{ width: 80 }}
                          value={editEntityDraft.z}
                          onChange={(e) =>
                            setEditEntityDraft({ ...editEntityDraft, z: Number(e.target.value) })
                          }
                        />
                      </div>
                      <div className="kv-row">
                        <span>Tags</span>
                        <input
                          type="text"
                          style={{ width: 150 }}
                          value={editEntityDraft.tags}
                          onChange={(e) =>
                            setEditEntityDraft({ ...editEntityDraft, tags: e.target.value })
                          }
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="primary" onClick={() => void handleSaveEntityEdit()}>
                          Save
                        </button>
                        <button onClick={() => setEditEntityDraft(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button
                        onClick={() =>
                          setEditEntityDraft({
                            id: selectedEntity.id,
                            x: selectedEntity.transform.x,
                            z: selectedEntity.transform.z,
                            tags: selectedEntity.tags.join(', '),
                          })
                        }
                      >
                        Move / Edit Tags
                      </button>
                      <button
                        onClick={() =>
                          void deleteEntity(selectedEntity.id, snapshot.configVersion).catch((err) =>
                            setErrorMsg(err instanceof Error ? err.message : 'Delete failed')
                          )
                        }
                      >
                        Delete
                      </button>
                    </div>
                  )}
                </div>
              )}

              <div className="card">
                <h3 className="section-title">Event Rules ({rules.length})</h3>
                {rules.map((rule) => (
                  <div key={rule.id} style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ fontWeight: 600, fontSize: 12 }}>{rule.name ?? rule.id}</div>
                    <div className="kv-row">
                      <span>Enabled</span>
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) =>
                          void patchRule(rule.id, { enabled: e.target.checked }).then(() =>
                            loadWorldAndRules()
                          )
                        }
                      />
                    </div>
                    <div className="kv-row">
                      <span>Delay (min) / Prob</span>
                      <span>
                        {rule.delaySimMinutes}m · {Math.round(rule.probability * 100)}%
                      </span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                      <button
                        onClick={() =>
                          void previewRule(rule.id).then((res) =>
                            setRulePreviewMsg(
                              `Preview (non-mutating): matches=${res.matchingEntityIds.join(', ') || 'none'}, passing=${res.conditionPassIds.join(', ') || 'none'}`
                            )
                          )
                        }
                      >
                        Preview
                      </button>
                      <button
                        onClick={() =>
                          void patchRule(rule.id, {
                            delaySimMinutes: rule.delaySimMinutes === 30 ? 5 : 30,
                          }).then(() => loadWorldAndRules())
                        }
                      >
                        Toggle 5m/30m
                      </button>
                    </div>
                  </div>
                ))}
                {rulePreviewMsg && (
                  <div style={{ marginTop: 6, fontSize: 11, color: 'var(--accent)' }}>
                    {rulePreviewMsg}
                  </div>
                )}
              </div>

              <div className="card">
                <h3 className="section-title">Scheduled Effects ({scheduledEffects.length})</h3>
                {scheduledEffects.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                    No scheduled effects yet. Trigger a Storm to schedule window checks.
                  </div>
                ) : (
                  scheduledEffects.slice(-5).map((se) => (
                    <div key={se.id} className="kv-row">
                      <span>{se.targetId}</span>
                      <span>
                        {se.status} @ {formatSimClock(se.dueSimTime)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : inspectorTab === 'chat' ? (
            <div className="chat-list">
              {chatLog.length === 0 ? (
                <div className="card" style={{ color: 'var(--muted)' }}>
                  No conversations yet. Press Play or send a message to a resident!
                </div>
              ) : (
                chatLog.map((m) => (
                  <div key={m.id} className="chat-bubble">
                    <div className="chat-meta">
                      <strong>
                        {m.senderName} → {m.recipientId.charAt(0).toUpperCase() + m.recipientId.slice(1)}
                      </strong>
                      <span>{formatSimClock(m.simTime)}</span>
                    </div>
                    <div>{m.text}</div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <div>
                <h3 className="section-title">Residents</h3>
            <div className="agent-roster">
              {snapshot.agents.map((agent) => (
                <button
                  key={agent.id}
                  className={`agent-chip ${selectedAgentId === agent.id ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedAgentId(agent.id);
                    setSelectedEntityId(null);
                  }}
                >
                  <span className="dot" style={{ background: agent.accentColor }} />
                  {agent.displayName}
                </button>
              ))}
            </div>
          </div>

          {selectedAgent && (
            <div className="card">
              <h3 className="section-title">Selected Agent</h3>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>{selectedAgent.displayName}</div>
              <div className="kv-row">
                <span>Zone</span>
                <span>{selectedAgent.zoneId ?? 'outside'}</span>
              </div>
              <div className="kv-row">
                <span>Position</span>
                <span>
                  ({selectedAgent.x.toFixed(2)}, {selectedAgent.z.toFixed(2)})
                </span>
              </div>
              <div className="kv-row">
                <span>Task</span>
                <span>
                  {selectedAgent.activeTask
                    ? `${selectedAgent.activeTask.action} (${selectedAgent.activeTask.state})`
                    : 'IDLE'}
                </span>
              </div>
              <div className="kv-row">
                <span>Provider</span>
                <span>{selectedAgent.providerMode}</span>
              </div>

              <div style={{ marginTop: 8 }}>
                {(
                  [
                    ['Energy', selectedAgent.needs.energy],
                    ['Social', selectedAgent.needs.social],
                    ['Stimulation', selectedAgent.needs.stimulation],
                    ['Comfort', selectedAgent.needs.comfort],
                  ] as const
                ).map(([label, val]) => (
                  <div key={label} className="need-row">
                    <div className="need-label">
                      <span>{label}</span>
                      <span>{Math.round(val)}</span>
                    </div>
                    <div className="need-bar">
                      <div className="need-fill" style={{ width: `${Math.round(val)}%` }} />
                    </div>
                  </div>
                ))}
              </div>

              {selectedAgent.lastDecision && (
                <div style={{ marginTop: 8, fontSize: 12, color: 'var(--muted)' }}>
                  <strong>Last choice ({selectedAgent.lastDecision.providerActual}):</strong>{' '}
                  {selectedAgent.lastDecision.action} — {selectedAgent.lastDecision.rationale}
                </div>
              )}

              <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                {selectedAgent.activeTask && (
                  <button style={{ flex: 1 }} onClick={() => void handleCancelTask()}>
                    Cancel Task
                  </button>
                )}
                <button
                  style={{ flex: 1 }}
                  className={editingProfile ? 'active' : ''}
                  onClick={() => setEditingProfile((v) => !v)}
                >
                  {editingProfile ? 'Close Profile' : 'Edit Profile'}
                </button>
              </div>
            </div>
          )}

          {selectedAgent && (
            <form className="msg-form" onSubmit={(e) => void handleSendMessage(e)}>
              <input
                type="text"
                placeholder={`Message ${selectedAgent.displayName}...`}
                value={messageText}
                onChange={(e) => setMessageText(e.target.value)}
                maxLength={160}
              />
              <button type="submit">Send</button>
            </form>
          )}

          {selectedAgent && editingProfile && profileDraft && (
            <div className="card">
              <h3 className="section-title">
                Profile v{profileDraft.profileVersion}
              </h3>
              <div className="kv-row">
                <span>Decision Mode</span>
                <select
                  value={profileDraft.decision.mode}
                  onChange={(e) =>
                    setProfileDraft({
                      ...profileDraft,
                      decision: {
                        ...profileDraft.decision,
                        mode: e.target.value as AgentProfile['decision']['mode'],
                      },
                    })
                  }
                >
                  <option value="local">local</option>
                  <option value="auto">auto</option>
                  <option value="paused">paused</option>
                </select>
              </div>
              {(
                [
                  ['orderliness', 'Orderliness'],
                  ['caution', 'Caution'],
                  ['curiosity', 'Curiosity'],
                  ['solitude', 'Solitude'],
                  ['playfulness', 'Playfulness'],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="slider-row">
                  <label>
                    <span>{label}</span>
                    <span>{profileDraft.traits[key]}</span>
                  </label>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={profileDraft.traits[key]}
                    onChange={(e) =>
                      setProfileDraft({
                        ...profileDraft,
                        traits: {
                          ...profileDraft.traits,
                          [key]: Number(e.target.value),
                        },
                      })
                    }
                  />
                </div>
              ))}
              <button
                className="primary"
                style={{ width: '100%', marginTop: 6 }}
                onClick={() => void handleSaveProfile()}
              >
                Save Profile
              </button>
            </div>
          )}

          {selectedAgent && (
            <div>
              <h3 className="section-title">Send {selectedAgent.displayName} To Room</h3>
              <div className="room-grid">
                {snapshot.config.zones.map((zone) => (
                  <button
                    key={zone.id}
                    className="room-btn"
                    onClick={() => void handleZoneMove(zone.id)}
                  >
                    {zone.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {selectedEntity && (
            <div className="card">
              <h3 className="section-title">Selected Object</h3>
              <div style={{ fontWeight: 600, marginBottom: 6 }}>{selectedEntity.name}</div>
              <div className="kv-row">
                <span>Type</span>
                <span>{selectedEntity.type}</span>
              </div>
              <div className="kv-row">
                <span>Zone</span>
                <span>{selectedEntity.zoneId}</span>
              </div>
              <div className="kv-row">
                <span>Tags</span>
                <span>{selectedEntity.tags.join(', ')}</span>
              </div>
              <div className="kv-row">
                <span>Nav blocking</span>
                <span>{selectedEntity.footprint.blocksNavigation ? 'Yes' : 'No'}</span>
              </div>
              {Object.entries(selectedEntity.state).map(([k, v]) => (
                <div key={k} className="kv-row">
                  <span>{k}</span>
                  <span>{String(v)}</span>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <h3 className="section-title">World Revision</h3>
            <div className="kv-row">
              <span>Config version</span>
              <span>v{snapshot.configVersion}</span>
            </div>
            <div className="kv-row">
              <span>Nav version</span>
              <span>v{snapshot.navVersion}</span>
            </div>
            <div className="kv-row">
              <span>World rev</span>
              <span>#{snapshot.worldRevision}</span>
            </div>
          </div>
            </>
          )}
        </aside>
      </div>

      <footer className="timeline">
        <strong>Events:</strong>
        {events.length === 0 ? (
          <span>No events recorded yet.</span>
        ) : (
          events.slice(0, 12).map((ev) => (
            <span key={ev.id} className="timeline-item">
              <span>[{formatSimClock(ev.simTime)}]</span>
              <span>{ev.type}</span>
              {typeof ev.payload.agentId === 'string' && <span>({ev.payload.agentId})</span>}
            </span>
          ))
        )}
      </footer>
    </>
  );
}
