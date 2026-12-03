import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  WorldPresetSummary,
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
  fetchWorldPresets,
  fetchWorldState,
  patchAgentProfile,
  patchEntity,
  patchRule,
  previewRule,
  selectWorldPreset,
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
import { getThemedSpriteDataUrl } from './garden/chibiSprites';
import { GardenScene } from './garden/GardenScene';

const CHARACTER_TITLES: Record<string, string> = {
  angela: 'The House Strategist ♡',
  vivianne: 'Quiet Moonlit Reader',
  nixia: 'Playful Chaos Scout',
  virelia: 'Sweet Tidy Caretaker',
  zaria: 'Studio Sunset Painter',
};

function formatSimClock(simSeconds: number): string {
  const totalMinutes = Math.floor(simSeconds / 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm} WIB`;
}

function getDayPhaseLabel(simSeconds: number): string {
  const hour = (((simSeconds % 86400) + 86400) % 86400) / 3600;
  if (hour >= 5.5 && hour < 11.5) return 'Morning';
  if (hour >= 11.5 && hour < 17) return 'Afternoon';
  if (hour >= 17 && hour < 20) return 'Evening';
  return 'Night';
}

function getWorldIcon(theme?: string): string {
  if (theme === 'camping') return '⛺';
  if (theme === 'beach') return '🏖️';
  if (theme === 'fishing') return '🎣';
  return '🏡';
}

function getResidentStatusLine(agent: AgentRuntimeState, zoneNames: Map<string, string>): string {
  if (agent.activeTask) {
    if (agent.activeTask.resultSummary) return agent.activeTask.resultSummary;
    const rawTarget = agent.activeTask.targetId;
    const targetLabel = rawTarget ? rawTarget.replace(/_/g, ' ') : null;
    if (agent.activeTask.action === 'COMMUNICATE' && targetLabel) {
      const cap = targetLabel.charAt(0).toUpperCase() + targetLabel.slice(1);
      return `Chatting with ${cap}`;
    }
    if (agent.activeTask.action === 'REST') return 'Resting quietly';
    if (targetLabel) {
      return `${agent.activeTask.action.toLowerCase()} ${targetLabel}`;
    }
    return agent.activeTask.action;
  }
  const zone = agent.zoneId ? zoneNames.get(agent.zoneId) ?? agent.zoneId : 'Outdoors';
  return `In ${zone}`;
}

function getAgentMood(agent: AgentRuntimeState): { label: string; emoji: string } {
  if (agent.needs.energy < 35) return { label: 'Sleepy', emoji: '🌙' };
  if (agent.needs.social > 70 && agent.needs.comfort > 70) return { label: 'Happy', emoji: '✨' };
  if (agent.needs.stimulation < 40) return { label: 'Restless', emoji: '⚡' };
  return { label: 'Peaceful', emoji: '🍃' };
}

type TopMode = 'living' | 'architect' | 'developer';
type BottomTab = 'home' | 'conversations' | 'memories' | 'diary' | 'relationships' | 'world';
type HeroTab = 'overview' | 'memory' | 'relationship';

export function App() {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const talkInputRef = useRef<HTMLInputElement | null>(null);
  const settingsRef = useRef<HTMLDivElement | null>(null);

  const [snapshot, setSnapshot] = useState<WorldSnapshot | null>(null);
  const [presets, setPresets] = useState<WorldPresetSummary[]>([]);
  const [events, setEvents] = useState<WorldEvent[]>([]);
  const [connState, setConnState] = useState<ConnectionState>('connecting');
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>('angela');
  const [followAgentId, setFollowAgentId] = useState<string | null>(null);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [cameraPreset, setCameraPreset] = useState<'iso' | 'top'>('iso');
  const [showPaths, setShowPaths] = useState(true);
  const [walkMode, setWalkMode] = useState(true);
  const [photoMode, setPhotoMode] = useState(false);
  const [leftCollapsed, setLeftCollapsed] = useState(false);
  const [rightCollapsed, setRightCollapsed] = useState(false);
  const [topMode, setTopMode] = useState<TopMode>('living');
  const [bottomTab, setBottomTab] = useState<BottomTab>('home');
  const [heroTab, setHeroTab] = useState<HeroTab>('overview');
  const [showTalkBox, setShowTalkBox] = useState(true);
  const [showInteractPanel, setShowInteractPanel] = useState(false);
  const [showSettingsMenu, setShowSettingsMenu] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [messageText, setMessageText] = useState('');
  const [profileDraft, setProfileDraft] = useState<AgentProfile | null>(null);
  const [historyTrail, setHistoryTrail] = useState<Array<{ x: number; z: number }>>([]);
  const [chatLog, setChatLog] = useState<AgentMessageRecord[]>([]);
  const [assets, setAssets] = useState<AssetRecord[]>([]);
  const [rules, setRules] = useState<EventRule[]>([]);
  const [scheduledEffects, setScheduledEffects] = useState<ScheduledEffectRecord[]>([]);
  const [rulePreviewMsg, setRulePreviewMsg] = useState<string | null>(null);
  const [switchingWorld, setSwitchingWorld] = useState(false);
  const [themedSprites, setThemedSprites] = useState<Record<string, string>>({});

  const activeTheme = snapshot?.config.theme ?? 'house';
  const agentKey = snapshot?.agents.map((a) => a.id).join(',') ?? '';

  useEffect(() => {
    if (!agentKey) return;
    let active = true;
    const ids = agentKey.split(',');
    Promise.all(
      ids.map(async (id) => [id, await getThemedSpriteDataUrl(id, activeTheme)] as const)
    )
      .then((entries) => {
        if (active) setThemedSprites(Object.fromEntries(entries));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [agentKey, activeTheme]);

  const spriteSrc = (id: string) => themedSprites[id] ?? `/sprites/${id}.png`;

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setShowSettingsMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSettingsMenu(false);
        setTopMode('living');
        setBottomTab('home');
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);
  const [editEntityDraft, setEditEntityDraft] = useState<{
    id: string;
    x: number;
    z: number;
    tags: string;
  } | null>(null);

  const loadInitial = useCallback(async () => {
    try {
      const [snap, evs, worldList] = await Promise.all([
        fetchWorldState('current'),
        fetchRunEvents('current', 40),
        fetchWorldPresets().catch(() => [] as WorldPresetSummary[]),
      ]);
      setSnapshot(snap);
      setEvents(evs);
      if (worldList.length > 0) setPresets(worldList);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load world state');
    }
  }, []);

  const loadWorldAndRules = useCallback(async () => {
    try {
      const [a, r, s, worldList] = await Promise.all([
        fetchAssets(),
        fetchRules(),
        fetchScheduledEffects('current'),
        fetchWorldPresets().catch(() => [] as WorldPresetSummary[]),
      ]);
      setAssets(a);
      setRules(r);
      setScheduledEffects(s);
      if (worldList.length > 0) setPresets(worldList);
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
          setEvents((prev) => [msg.payload, ...prev].slice(0, 50));
          return;
        }
        if (msg.type === 'agent.message') {
          setChatLog((prev) => [msg.payload, ...prev].slice(0, 100));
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

  const zoneNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const z of snapshot?.config.zones ?? []) {
      map.set(z.id, z.name);
    }
    return map;
  }, [snapshot?.config.zones]);

  const handleControl = async (
    action: 'START' | 'PAUSE' | 'RESUME' | 'STEP' | 'SET_SPEED' | 'RESET',
    speed?: number
  ) => {
    try {
      setErrorMsg(null);
      await sendRunControl(action, speed);
      if (action === 'RESET') {
        setChatLog([]);
        await loadInitial();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Control command failed');
    }
  };

  const handleSelectWorld = async (worldId: string) => {
    if (!snapshot || worldId === snapshot.worldId) return;
    setSwitchingWorld(true);
    try {
      setErrorMsg(null);
      const nextSnap = await selectWorldPreset(worldId);
      setSnapshot(nextSnap);
      setChatLog([]);
      setSelectedEntityId(null);
      setFollowAgentId(null);
      await loadInitial();
      await loadWorldAndRules();
      setBottomTab('home');
      setTopMode('living');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to switch map preset');
    } finally {
      setSwitchingWorld(false);
    }
  };

  const handleFloorClick = async (x: number, z: number) => {
    if (!selectedAgentId || !walkMode) return;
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save profile');
    }
  };

  if (!snapshot) {
    return (
      <div className="app-shell" style={{ justifyContent: 'center', alignItems: 'center' }}>
        <div className="cream-card" style={{ padding: 28, textAlign: 'center', maxWidth: 360 }}>
          <h2 style={{ margin: '0 0 8px' }}>Garden House</h2>
          <p style={{ margin: 0, color: 'var(--muted)' }}>
            {errorMsg ?? 'Connecting to simulation server...'}
          </p>
        </div>
      </div>
    );
  }

  const activeWorldId = snapshot.worldId;
  const selectedAgent: AgentRuntimeState | undefined =
    snapshot.agents.find((a) => a.id === selectedAgentId) ?? snapshot.agents[0];
  const selectedEntity: EntityRuntimeState | undefined = snapshot.entities.find(
    (e) => e.id === selectedEntityId
  );

  const avgSocial =
    snapshot.agents.reduce((sum, a) => sum + a.needs.social, 0) / Math.max(1, snapshot.agents.length);
  const avgComfort =
    snapshot.agents.reduce((sum, a) => sum + a.needs.comfort, 0) / Math.max(1, snapshot.agents.length);
  const avgEnergy =
    snapshot.agents.reduce((sum, a) => sum + a.needs.energy, 0) / Math.max(1, snapshot.agents.length);
  const harmonyPct = Math.round((avgSocial + avgComfort) / 2);
  const comfortPct = Math.round(avgComfort);
  const energyPct = Math.round(avgEnergy);
  const isTrip = Boolean(snapshot.config.theme && snapshot.config.theme !== 'house');

  const todayHighlights: string[] = [];
  for (const m of chatLog.slice(0, 2)) {
    todayHighlights.push(`${m.senderName} chatted with ${m.recipientId}`);
  }
  for (const ev of events.slice(0, 6)) {
    const agent = typeof ev.payload.agentId === 'string' ? ev.payload.agentId : null;
    const summary = typeof ev.payload.summary === 'string' ? ev.payload.summary : null;
    if (agent && summary) {
      const capAgent = agent.charAt(0).toUpperCase() + agent.slice(1);
      todayHighlights.push(`${capAgent}: ${summary}`);
    }
    if (todayHighlights.length >= 3) break;
  }
  if (todayHighlights.length === 0) {
    todayHighlights.push(
      isTrip
        ? `${snapshot.config.name} just began!`
        : 'Residents settled in cleanly today'
    );
  }

  const handleWeatherOrFlood = async (
    type: 'WEATHER_CHANGED' | 'FLOOD_ZONE' | 'CLEAR_FLOOD',
    weather?: 'clear' | 'rain' | 'storm'
  ) => {
    const defaultOutdoor =
      snapshot.config.zones.find((z) => z.id === 'garden' || !z.indoor)?.id ?? 'garden';
    try {
      setErrorMsg(null);
      await triggerWorldEvent(
        {
          type,
          payload:
            type === 'WEATHER_CHANGED'
              ? { weather }
              : { zoneIds: [defaultOutdoor] },
        },
        activeWorldId
      );
      await loadWorldAndRules();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'World event failed');
    }
  };

  const handleAddMonas = async () => {
    const targetZone =
      snapshot.config.zones.find((z) => z.id === 'garden' || !z.indoor) ?? snapshot.config.zones[0];
    const tx = targetZone ? (targetZone.bounds.minX + targetZone.bounds.maxX) / 2 : 12;
    const tz = targetZone ? (targetZone.bounds.minZ + targetZone.bounds.maxZ) / 2 : 17;
    try {
      setErrorMsg(null);
      await createEntity(
        {
          expectedConfigVersion: snapshot.configVersion,
          id: `monas_${Date.now().toString(36)}`,
          assetId: 'prim_monas',
          name: 'Monas',
          type: 'landmark',
          zoneId: targetZone?.id ?? 'garden',
          transform: { x: tx, y: 0, z: tz, yaw: 0, scale: 1 },
          footprint: { width: 1.5, depth: 1.5, blocksNavigation: true },
          tags: ['landmark', 'novel', 'interesting'],
          capabilities: ['INSPECT', 'OBSERVE'],
          properties: { interestScore: 95 },
          initialState: {},
        },
        activeWorldId
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to add Monas');
    }
  };

  const handleGlbUpload = async (file: File) => {
    const targetZone =
      snapshot.config.zones.find((z) => z.id === 'garden' || !z.indoor) ?? snapshot.config.zones[0];
    try {
      setErrorMsg(null);
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const uploaded = await uploadGlbAsset({
        name: file.name.replace(/\.glb$/i, ''),
        license: 'User-uploaded GLB',
        base64Glb: btoa(binary),
      });
      await loadWorldAndRules();
      await createEntity(
        {
          expectedConfigVersion: snapshot.configVersion,
          assetId: uploaded.id,
          name: uploaded.name,
          type: 'landmark',
          zoneId: targetZone?.id ?? 'garden',
          transform: { x: 14.5, y: 0, z: 16.5, yaw: 0, scale: 1 },
          footprint: { width: 1.4, depth: 1.4, blocksNavigation: true },
          tags: ['novel', 'interesting', 'imported'],
          capabilities: ['INSPECT', 'OBSERVE'],
          properties: {},
          initialState: {},
        },
        activeWorldId
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'GLB upload failed');
    }
  };

  const handleSaveEntityEdit = async () => {
    if (!editEntityDraft) return;
    try {
      setErrorMsg(null);
      await patchEntity(
        editEntityDraft.id,
        {
          expectedConfigVersion: snapshot.configVersion,
          transform: { x: editEntityDraft.x, z: editEntityDraft.z },
          tags: editEntityDraft.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean),
        },
        activeWorldId
      );
      setEditEntityDraft(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update entity');
    }
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement && shellRef.current) {
      void shellRef.current.requestFullscreen();
    } else if (document.fullscreenElement) {
      void document.exitFullscreen();
    }
  };

  const showCenterDrawer =
    topMode !== 'living' || bottomTab !== 'home';

  const mood = selectedAgent ? getAgentMood(selectedAgent) : { label: 'Happy', emoji: '✨' };

  return (
    <div ref={shellRef} className={`app-shell ${photoMode ? 'photo-mode' : ''}`}>
      <main className="viewport-wrap">
        <GardenScene
          config={snapshot.config}
          entities={snapshot.entities}
          agents={snapshot.agents}
          weather={snapshot.weather}
          simTime={snapshot.simTime}
          floodedZoneIds={snapshot.floodedZoneIds}
          selectedAgentId={selectedAgent?.id ?? null}
          followAgentId={followAgentId}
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
      </main>

      {photoMode ? (
        <button className="photo-exit-btn" onClick={() => setPhotoMode(false)}>
          Exit Photo Mode
        </button>
      ) : (
        <div className="hud-layer">
          <header className="topbar">
            <div className="brand-card">
              <div className="brand-icon">{getWorldIcon(snapshot.config.theme)}</div>
              <div>
                <div className="brand-title">{snapshot.config.name}</div>
                <div className="brand-subtitle">
                  {snapshot.config.subtitle ?? 'Our Shared Home'}
                </div>
              </div>
              {presets.length > 1 && (
                <select
                  className="preset-select-pill"
                  aria-label="Map Preset"
                  disabled={switchingWorld}
                  value={activeWorldId}
                  onChange={(e) => void handleSelectWorld(e.target.value)}
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.isMain ? `★ ${p.name} (Main)` : `${getWorldIcon(p.theme)} ${p.name}`}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="mode-switch">
              <button
                className={`mode-pill ${topMode === 'living' ? 'active' : ''}`}
                onClick={() => {
                  setShowSettingsMenu(false);
                  setTopMode('living');
                  setBottomTab('home');
                }}
              >
                🏠 Living
              </button>
              <button
                className={`mode-pill ${topMode === 'architect' ? 'active' : ''}`}
                onClick={() => {
                  setShowSettingsMenu(false);
                  setTopMode((m) => (m === 'architect' ? 'living' : 'architect'));
                  void loadWorldAndRules();
                }}
              >
                🛠️ Architect
              </button>
              <button
                className={`mode-pill ${topMode === 'developer' ? 'active' : ''}`}
                onClick={() => {
                  setShowSettingsMenu(false);
                  setTopMode((m) => (m === 'developer' ? 'living' : 'developer'));
                  void loadWorldAndRules();
                }}
              >
                &lt;/&gt; Developer
              </button>
            </div>

            <div className="topbar-right" ref={settingsRef}>
              <div className="glass-pill">
                <span>📅 {getDayPhaseLabel(snapshot.simTime)}</span>
                <span>{formatSimClock(snapshot.simTime)}</span>
              </div>

              <select
                className="glass-select"
                aria-label="Weather"
                value={snapshot.weather}
                onChange={(e) =>
                  void handleWeatherOrFlood(
                    'WEATHER_CHANGED',
                    e.target.value as 'clear' | 'rain' | 'storm'
                  )
                }
              >
                <option value="clear">☀️ Clear</option>
                <option value="rain">🌧️ Rain</option>
                <option value="storm">⛈️ Storm</option>
              </select>

              {snapshot.status === 'RUNNING' ? (
                <button
                  className="circle-btn"
                  title="Pause simulation"
                  onClick={() => void handleControl('PAUSE')}
                >
                  ⏸
                </button>
              ) : (
                <button
                  className="circle-btn"
                  title="Play simulation"
                  onClick={() => void handleControl('START')}
                >
                  ▶
                </button>
              )}

              <button
                className="glass-pill"
                title="Cycle simulation speed"
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  const next =
                    snapshot.speedMultiplier === 1 ? 2 : snapshot.speedMultiplier === 2 ? 5 : 1;
                  void handleControl('SET_SPEED', next);
                }}
              >
                {snapshot.speedMultiplier}x ⌄
              </button>

              <button
                className="circle-btn dark"
                title="Simulation & Camera Settings"
                onClick={() => setShowSettingsMenu((v) => !v)}
              >
                ⚙
              </button>

              <div className={`settings-popover ${showSettingsMenu ? '' : 'closed'}`}>
                <div className="kv-row">
                  <span>Run Status</span>
                  <strong>{snapshot.status} ({connState})</strong>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    style={{ flex: 1 }}
                    disabled={snapshot.status === 'RUNNING'}
                    onClick={() => void handleControl('STEP')}
                  >
                    Step
                  </button>
                  <button
                    style={{ flex: 1 }}
                    onClick={() => {
                      setShowSettingsMenu(false);
                      void handleControl('RESET');
                    }}
                  >
                    Reset Run
                  </button>
                </div>
                <button
                  className={cameraPreset === 'top' ? 'active' : ''}
                  onClick={() => setCameraPreset((p) => (p === 'iso' ? 'top' : 'iso'))}
                >
                  Camera: {cameraPreset === 'top' ? 'Top-Down' : 'Isometric'}
                </button>
                <button className={showPaths ? 'active' : ''} onClick={() => setShowPaths((v) => !v)}>
                  Paths Overlay: {showPaths ? 'On' : 'Off'}
                </button>
                <button className={walkMode ? 'active' : ''} onClick={() => setWalkMode((v) => !v)}>
                  Click-to-Walk: {walkMode ? 'On' : 'Off'}
                </button>
                {snapshot.floodedZoneIds.length === 0 ? (
                  <button onClick={() => void handleWeatherOrFlood('FLOOD_ZONE')}>
                    Trigger Outdoor Flood
                  </button>
                ) : (
                  <button className="active" onClick={() => void handleWeatherOrFlood('CLEAR_FLOOD')}>
                    Clear Flood
                  </button>
                )}
              </div>
            </div>
          </header>

          {errorMsg && <div className="error-banner">{errorMsg}</div>}

          <div className="hud-middle">
            <div className={`rail-slot left ${leftCollapsed ? 'collapsed' : ''}`}>
              <button
                className="rail-minimized-pill left"
                title="Expand Residents & Status"
                onClick={() => setLeftCollapsed(false)}
              >
                👥 Residents ({snapshot.agents.length}/5) ▸
              </button>
              <aside className="rail-panel">
                <div className="cream-card">
                  <div className="card-header">
                    <h3 className="card-title">Residents</h3>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span className="card-count">{snapshot.agents.length}/5</span>
                      <button
                        className="collapse-btn"
                        title="Minimize left panel"
                        onClick={() => setLeftCollapsed(true)}
                      >
                        ◂
                      </button>
                    </div>
                  </div>
                  <div className="resident-list">
                    {snapshot.agents.map((agent) => {
                      const isBusy = Boolean(agent.activeTask);
                      return (
                        <button
                          key={agent.id}
                          className={`resident-row ${selectedAgent?.id === agent.id ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedAgentId(agent.id);
                            setSelectedEntityId(null);
                          }}
                        >
                          <img
                            src={spriteSrc(agent.id)}
                            alt={agent.displayName}
                            className="avatar-circle"
                            style={{ borderColor: agent.accentColor }}
                          />
                          <div className="resident-meta">
                            <div className="resident-name">
                              <span
                                className="status-dot"
                                style={{ background: isBusy ? '#f59e0b' : '#58b46a' }}
                              />
                              <span>
                                {agent.displayName}
                                {agent.id === 'angela' ? ' ♡' : ''}
                              </span>
                            </div>
                            <div className="resident-activity">
                              {getResidentStatusLine(agent, zoneNames)}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="cream-card">
                  <div className="card-header">
                    <h3 className="card-title">{isTrip ? 'Trip Status' : 'House Status'}</h3>
                    <span className="card-count">📈</span>
                  </div>
                  <div className="status-bar-row">
                    <div className="status-bar-label">
                      <span>🩷 Harmony</span>
                      <span>{harmonyPct}%</span>
                    </div>
                    <div className="status-track">
                      <div className="status-fill-green" style={{ width: `${harmonyPct}%` }} />
                    </div>
                  </div>
                  <div className="status-bar-row">
                    <div className="status-bar-label">
                      <span>🍃 Comfort</span>
                      <span>{comfortPct}%</span>
                    </div>
                    <div className="status-track">
                      <div className="status-fill-green" style={{ width: `${comfortPct}%` }} />
                    </div>
                  </div>
                  <div className="status-bar-row">
                    <div className="status-bar-label">
                      <span>⚡ Energy</span>
                      <span>{energyPct}%</span>
                    </div>
                    <div className="status-track">
                      <div className="status-fill-green" style={{ width: `${energyPct}%` }} />
                    </div>
                  </div>
                </div>

                <div className="cream-card">
                  <div className="card-header">
                    <h3 className="card-title">
                      {isTrip ? 'Today on Trip' : 'Today in Garden'}
                    </h3>
                    <span className="card-count">⌄</span>
                  </div>
                  <div className="today-list">
                    {todayHighlights.slice(0, 3).map((item, idx) => (
                      <div key={idx} className="today-item">
                        <span className="today-check">✓</span>
                        <span>{item}</span>
                      </div>
                    ))}
                    <button
                      className="today-more"
                      onClick={() => {
                        setTopMode('living');
                        setBottomTab('diary');
                      }}
                    >
                      — More...
                    </button>
                  </div>
                </div>
              </aside>
            </div>

            <div className="center-slot">
              <section className={`center-drawer ${showCenterDrawer ? '' : 'closed'}`}>
              <div className="center-drawer-head">
                <strong style={{ fontSize: 14 }}>
                  {topMode === 'architect'
                    ? '🛠️ Architect Studio — Map & Objects'
                    : topMode === 'developer'
                      ? '</> Developer Observatory & Rules'
                      : bottomTab === 'conversations'
                        ? `💬 Conversations (${chatLog.length})`
                        : bottomTab === 'memories'
                          ? `📖 Memories — ${selectedAgent?.displayName ?? ''}`
                          : bottomTab === 'diary'
                            ? '📅 Activity Diary & Events'
                            : bottomTab === 'relationships'
                              ? '💞 Resident Traits & Relationships'
                              : '🌿 Map Presets & World Settings'}
                </strong>
                <button
                  onClick={() => {
                    setTopMode('living');
                    setBottomTab('home');
                  }}
                >
                  ✕ Back to 3D View
                </button>
              </div>

              <div className="center-drawer-body">
                {(topMode === 'architect' || bottomTab === 'world') && (
                  <>
                    <div className="card">
                      <h3 className="section-title">Map Presets (Main + Trip Worlds)</h3>
                      <div className="preset-grid">
                        {presets.map((p) => (
                          <div
                            key={p.id}
                            className={`preset-card ${p.id === activeWorldId ? 'active' : ''}`}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <strong>
                                {getWorldIcon(p.theme)} {p.name}
                              </strong>
                              {p.isMain && <span className="preset-badge">Main</span>}
                            </div>
                            <div style={{ fontSize: 11.5, color: 'var(--muted)' }}>
                              {p.subtitle ?? 'Custom map preset'}
                            </div>
                            <button
                              className={p.id === activeWorldId ? 'active' : 'primary'}
                              disabled={switchingWorld || p.id === activeWorldId}
                              onClick={() => void handleSelectWorld(p.id)}
                            >
                              {p.id === activeWorldId
                                ? '✓ Currently Active'
                                : switchingWorld
                                  ? 'Switching...'
                                  : 'Travel to This Map'}
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="card">
                      <h3 className="section-title">Objects & GLB Import</h3>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <button className="primary" onClick={() => void handleAddMonas()}>
                          + Add Monas Monument
                        </button>
                        <label
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            padding: '6px 12px',
                            borderRadius: 10,
                            border: '1px solid var(--border)',
                            background: 'var(--panel)',
                            fontSize: 12,
                            cursor: 'pointer',
                          }}
                        >
                          Upload .glb Asset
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
                      <div style={{ marginTop: 8, fontSize: 12, color: 'var(--muted)' }}>
                        Registered GLB assets: {assets.length} · Click any object in 3D view to edit.
                      </div>
                    </div>

                    {selectedEntity && (
                      <div className="card">
                        <h3 className="section-title">Selected Object: {selectedEntity.name}</h3>
                        {editEntityDraft?.id === selectedEntity.id ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div className="kv-row">
                              <span>X</span>
                              <input
                                type="number"
                                step="0.5"
                                value={editEntityDraft.x}
                                onChange={(e) =>
                                  setEditEntityDraft({
                                    ...editEntityDraft,
                                    x: Number(e.target.value),
                                  })
                                }
                              />
                            </div>
                            <div className="kv-row">
                              <span>Z</span>
                              <input
                                type="number"
                                step="0.5"
                                value={editEntityDraft.z}
                                onChange={(e) =>
                                  setEditEntityDraft({
                                    ...editEntityDraft,
                                    z: Number(e.target.value),
                                  })
                                }
                              />
                            </div>
                            <div className="kv-row">
                              <span>Tags</span>
                              <input
                                type="text"
                                value={editEntityDraft.tags}
                                onChange={(e) =>
                                  setEditEntityDraft({
                                    ...editEntityDraft,
                                    tags: e.target.value,
                                  })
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
                          <div style={{ display: 'flex', gap: 8 }}>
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
                                void deleteEntity(
                                  selectedEntity.id,
                                  snapshot.configVersion,
                                  activeWorldId
                                ).catch((err) =>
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
                  </>
                )}

                {topMode === 'developer' && (
                  <>
                    <ObservatoryPanel
                      selectedAgent={selectedAgent ?? null}
                      worldRevision={snapshot.worldRevision}
                      onError={setErrorMsg}
                    />
                    <div className="card">
                      <h3 className="section-title">Event Rules ({rules.length})</h3>
                      {rules.map((rule) => (
                        <div
                          key={rule.id}
                          style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}
                        >
                          <div style={{ fontWeight: 600, fontSize: 12 }}>
                            {rule.name ?? rule.id}
                          </div>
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
                            <span>Delay / Prob</span>
                            <span>
                              {rule.delaySimMinutes}m · {Math.round(rule.probability * 100)}%
                            </span>
                          </div>
                          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                            <button
                              onClick={() =>
                                void previewRule(rule.id).then((res) =>
                                  setRulePreviewMsg(
                                    `Preview: matches=${res.matchingEntityIds.join(', ') || 'none'}, passing=${res.conditionPassIds.join(', ') || 'none'}`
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
                      <h3 className="section-title">
                        Scheduled Effects ({scheduledEffects.length}) · Rev v{snapshot.configVersion} / #
                        {snapshot.worldRevision}
                      </h3>
                      {scheduledEffects.length === 0 ? (
                        <div style={{ fontSize: 12, color: 'var(--muted)' }}>
                          No scheduled effects yet.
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
                  </>
                )}

                {topMode === 'living' && bottomTab === 'conversations' && (
                  <div className="chat-list">
                    {chatLog.length === 0 ? (
                      <div className="card" style={{ color: 'var(--muted)' }}>
                        No conversations yet. Press Play or talk to a resident!
                      </div>
                    ) : (
                      chatLog.map((m) => (
                        <div key={m.id} className="chat-bubble">
                          <div className="chat-meta">
                            <strong>
                              {m.senderName} →{' '}
                              {m.recipientId.charAt(0).toUpperCase() + m.recipientId.slice(1)}
                            </strong>
                            <span>{formatSimClock(m.simTime)}</span>
                          </div>
                          <div>{m.text}</div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {topMode === 'living' && bottomTab === 'memories' && (
                  <MemoryPanel
                    selectedAgent={selectedAgent ?? null}
                    worldRevision={snapshot.worldRevision}
                    onError={setErrorMsg}
                  />
                )}

                {topMode === 'living' && bottomTab === 'diary' && (
                  <div className="chat-list">
                    {events.length === 0 ? (
                      <div className="card" style={{ color: 'var(--muted)' }}>
                        No events recorded yet.
                      </div>
                    ) : (
                      events.map((ev) => (
                        <div key={ev.id} className="chat-bubble">
                          <div className="chat-meta">
                            <strong>{ev.type}</strong>
                            <span>{formatSimClock(ev.simTime)}</span>
                          </div>
                          <div>
                            {typeof ev.payload.agentId === 'string' && `${ev.payload.agentId}: `}
                            {typeof ev.payload.summary === 'string'
                              ? ev.payload.summary
                              : JSON.stringify(ev.payload)}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                )}

                {topMode === 'living' && bottomTab === 'relationships' && profileDraft && (
                  <div className="card">
                    <h3 className="section-title">
                      {profileDraft.displayName} — Profile v{profileDraft.profileVersion}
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
                      style={{ marginTop: 8 }}
                      onClick={() => void handleSaveProfile()}
                    >
                      Save Traits
                    </button>
                  </div>
                )}
              </div>
              </section>
            </div>

            {selectedAgent && (
              <div className={`rail-slot right ${rightCollapsed ? 'collapsed' : ''}`}>
                <button
                  className="rail-minimized-pill right"
                  title="Expand Character Inspector"
                  onClick={() => setRightCollapsed(false)}
                >
                  ◂
                  <img
                    src={spriteSrc(selectedAgent.id)}
                    alt={selectedAgent.displayName}
                    className="avatar-circle"
                    style={{ width: 22, height: 22, borderColor: selectedAgent.accentColor }}
                  />
                  <span>{selectedAgent.displayName}</span>
                </button>
                <aside className="rail-panel">
                  <div className="hero-card">
                    <div className="hero-banner">
                      <img
                        src={spriteSrc(selectedAgent.id)}
                        alt={selectedAgent.displayName}
                        className="hero-banner-art"
                      />
                      <button
                        className="hero-collapse-btn"
                        title="Minimize character panel"
                        onClick={() => setRightCollapsed(true)}
                      >
                        ▸ Minimize
                      </button>
                    </div>

              <div className="hero-identity">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <img
                    src={spriteSrc(selectedAgent.id)}
                    alt={selectedAgent.displayName}
                    className="hero-avatar-lg"
                  />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{selectedAgent.displayName}</div>
                    <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                      {CHARACTER_TITLES[selectedAgent.id] ?? 'Garden House Resident'}
                    </div>
                  </div>
                </div>
                <span className="hero-active-pill">
                  ● {selectedAgent.activeTask ? 'Active' : 'Ready'}
                </span>
              </div>

              <div className="hero-tabs">
                <button
                  className={`hero-tab-btn ${heroTab === 'overview' ? 'active' : ''}`}
                  onClick={() => setHeroTab('overview')}
                >
                  Overview
                </button>
                <button
                  className={`hero-tab-btn ${heroTab === 'memory' ? 'active' : ''}`}
                  onClick={() => setHeroTab('memory')}
                >
                  Memory
                </button>
                <button
                  className={`hero-tab-btn ${heroTab === 'relationship' ? 'active' : ''}`}
                  onClick={() => setHeroTab('relationship')}
                >
                  Relationship
                </button>
              </div>

              <div className="hero-body">
                {heroTab === 'overview' ? (
                  <>
                    <div className="sub-card">
                      <h4 className="section-title">Current Activity</h4>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5 }}>
                        <span>{getResidentStatusLine(selectedAgent, zoneNames)}</span>
                        <span style={{ color: 'var(--muted)', fontSize: 11 }}>
                          {selectedAgent.activeTask?.state ?? 'IDLE'}
                        </span>
                      </div>
                    </div>

                    <div className="sub-card">
                      <h4 className="section-title">Mood</h4>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{mood.label}</span>
                        <span>{mood.emoji}</span>
                      </div>
                    </div>

                    <div className="sub-card">
                      <h4 className="section-title">Needs</h4>
                      {(
                        [
                          ['⚡ Energy', selectedAgent.needs.energy],
                          ['💬 Social', selectedAgent.needs.social],
                          ['🛋️ Comfort', selectedAgent.needs.comfort],
                          ['✨ Stimulation', selectedAgent.needs.stimulation],
                        ] as const
                      ).map(([label, val]) => (
                        <div key={label} className="status-bar-row">
                          <div className="status-bar-label">
                            <span>{label}</span>
                            <span>{Math.round(val)}%</span>
                          </div>
                          <div className="status-track">
                            <div
                              className="status-fill-purple"
                              style={{ width: `${Math.round(val)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <button
                      className="primary"
                      style={{ width: '100%', padding: '9px 12px', fontSize: 13 }}
                      onClick={() => {
                        setShowTalkBox(true);
                        setTimeout(() => talkInputRef.current?.focus(), 20);
                      }}
                    >
                      💬 Talk
                    </button>

                    {showTalkBox && (
                      <form className="msg-form" onSubmit={(e) => void handleSendMessage(e)}>
                        <input
                          ref={talkInputRef}
                          type="text"
                          placeholder={`Message ${selectedAgent.displayName}...`}
                          value={messageText}
                          onChange={(e) => setMessageText(e.target.value)}
                          maxLength={160}
                        />
                        <button type="submit" className="primary">
                          Send
                        </button>
                      </form>
                    )}

                    <div className="hero-action-pair">
                      <button
                        className={followAgentId === selectedAgent.id ? 'active' : ''}
                        onClick={() =>
                          setFollowAgentId((cur) =>
                            cur === selectedAgent.id ? null : selectedAgent.id
                          )
                        }
                      >
                        📍 {followAgentId === selectedAgent.id ? 'Following' : 'Follow'}
                      </button>
                      <button
                        className={showInteractPanel ? 'active' : ''}
                        onClick={() => setShowInteractPanel((v) => !v)}
                      >
                        ✨ Interact
                      </button>
                    </div>

                    <div className={`collapse-section ${showInteractPanel ? 'open' : 'closed'}`}>
                      <div className="sub-card">
                        <h4 className="section-title">Send {selectedAgent.displayName} To</h4>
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
                        {selectedAgent.activeTask && (
                          <button
                            style={{ width: '100%', marginTop: 8 }}
                            onClick={() => void handleCancelTask()}
                          >
                            Cancel Current Task
                          </button>
                        )}
                      </div>
                    </div>
                  </>
                ) : heroTab === 'memory' ? (
                  <MemoryPanel
                    selectedAgent={selectedAgent}
                    worldRevision={snapshot.worldRevision}
                    onError={setErrorMsg}
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {snapshot.agents
                      .filter((other) => other.id !== selectedAgent.id)
                      .map((other) => {
                        const sharedChats = chatLog.filter(
                          (m) =>
                            (m.senderId === selectedAgent.id && m.recipientId === other.id) ||
                            (m.senderId === other.id && m.recipientId === selectedAgent.id)
                        );
                        return (
                          <div key={other.id} className="sub-card">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <img
                                src={spriteSrc(other.id)}
                                alt={other.displayName}
                                className="avatar-circle"
                                style={{ width: 28, height: 28, borderColor: other.accentColor }}
                              />
                              <div style={{ flex: 1 }}>
                                <div style={{ fontWeight: 700, fontSize: 12 }}>
                                  {other.displayName}
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--muted)' }}>
                                  {sharedChats.length > 0
                                    ? `${sharedChats.length} recent chats`
                                    : 'Friendly companion'}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>
          </aside>
        </div>
        )}
          </div>

          <div className="hud-bottom">
            <div className={`viewport-hint ${showCenterDrawer ? 'hidden' : ''}`}>
              Drag to orbit · Scroll to zoom ·{' '}
              {followAgentId
                ? `Following ${selectedAgent?.displayName}`
                : walkMode && selectedAgent
                  ? `Click floor to walk ${selectedAgent.displayName}`
                  : 'Click a resident or object'}
            </div>
            <nav className="bottom-bar" aria-label="Primary sections">
              <div className="bottom-nav-group">
                <button
                  className={`bottom-tab-btn ${topMode === 'living' && bottomTab === 'home' ? 'active' : ''}`}
                  onClick={() => {
                    setShowSettingsMenu(false);
                    setTopMode('living');
                    setBottomTab('home');
                  }}
                >
                  🏠 Home
                </button>
                <button
                  className={`bottom-tab-btn ${topMode === 'living' && bottomTab === 'conversations' ? 'active' : ''}`}
                  onClick={() => {
                    setShowSettingsMenu(false);
                    setTopMode('living');
                    setBottomTab((cur) => (cur === 'conversations' ? 'home' : 'conversations'));
                  }}
                >
                  💬 Conversations
                  {chatLog.length > 0 && <span className="badge-count">{chatLog.length}</span>}
                </button>
                <button
                  className={`bottom-tab-btn ${topMode === 'living' && bottomTab === 'memories' ? 'active' : ''}`}
                  onClick={() => {
                    setShowSettingsMenu(false);
                    setTopMode('living');
                    setBottomTab((cur) => (cur === 'memories' ? 'home' : 'memories'));
                  }}
                >
                  📖 Memories
                </button>
                <button
                  className={`bottom-tab-btn ${topMode === 'living' && bottomTab === 'diary' ? 'active' : ''}`}
                  onClick={() => {
                    setShowSettingsMenu(false);
                    setTopMode('living');
                    setBottomTab((cur) => (cur === 'diary' ? 'home' : 'diary'));
                  }}
                >
                  📅 Diary
                </button>
                <button
                  className={`bottom-tab-btn ${topMode === 'living' && bottomTab === 'relationships' ? 'active' : ''}`}
                  onClick={() => {
                    setShowSettingsMenu(false);
                    setTopMode('living');
                    setBottomTab((cur) => (cur === 'relationships' ? 'home' : 'relationships'));
                  }}
                >
                  💞 Relationships
                </button>
                <button
                  className={`bottom-tab-btn ${topMode === 'living' && bottomTab === 'world' ? 'active' : ''}`}
                  onClick={() => {
                    setShowSettingsMenu(false);
                    setTopMode('living');
                    setBottomTab((cur) => (cur === 'world' ? 'home' : 'world'));
                    void loadWorldAndRules();
                  }}
                >
                  🌿 World
                </button>
              </div>

              <div className="bottom-nav-group">
                <button className="bottom-tab-btn" onClick={() => setPhotoMode(true)}>
                  📷 Photo Mode
                </button>
                <button
                  className="bottom-tab-btn"
                  title="Toggle fullscreen"
                  onClick={toggleFullscreen}
                >
                  ⛶
                </button>
              </div>
            </nav>
          </div>
        </div>
      )}
    </div>
  );
}
