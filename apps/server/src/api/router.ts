import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import {
  CreateEntityRequestSchema,
  CreateMemoryRequestSchema,
  EventRuleSchema,
  MoveAgentRequestSchema,
  PatchAgentProfileSchema,
  PatchEntityRequestSchema,
  PatchMemoryRequestSchema,
  RunControlRequestSchema,
  RunScenarioRequestSchema,
  SendAgentMessageSchema,
  TriggerWorldEventSchema,
} from '@garden-house/contracts';
import { getWorldPresetById, WORLD_PRESETS } from '@garden-house/presets';
import {
  DEFAULT_MAX_ASSET_BYTES,
  readStoredGlb,
  saveValidatedGlb,
  validateGlbBuffer,
} from '../assets/glb-validator.js';
import type { SimulationPersistence } from '../db/repositories.js';
import { OccupancyGrid } from '../simulation/navigation/grid.js';
import type { SimulationRuntime } from '../simulation/runtime.js';
import { findAnySafeWalkableCell } from '../simulation/safety/relocation.js';
import { runControlledScenario } from '../simulation/scenarios/runner.js';

export interface RouterDeps {
  runtime: SimulationRuntime;
  persistence: SimulationPersistence;
  checkReady: () => Promise<{ ok: boolean; error?: string }>;
  providerConfig: {
    aiProvider: string;
    aiEnabled: boolean;
  };
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  res.status(status).json({
    error: {
      code,
      message,
      details,
      requestId: crypto.randomUUID(),
    },
  });
}

function hashPayload(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

export function createApiRouter(deps: RouterDeps): express.Router {
  const router = express.Router();

  router.get('/health/live', (_req: Request, res: Response) => {
    res.json({ data: { status: 'ok', time: new Date().toISOString() } });
  });

  router.get('/health/ready', async (_req: Request, res: Response) => {
    const db = await deps.checkReady();
    if (!db.ok) {
      sendError(res, 503, 'DB_UNAVAILABLE', db.error ?? 'Database not ready');
      return;
    }
    res.json({ data: { status: 'ready', runId: deps.runtime.getRunId() } });
  });

  router.get('/api/v1/system', async (_req: Request, res: Response) => {
    const db = await deps.checkReady();
    const snap = deps.runtime.getSnapshot();
    res.json({
      data: {
        version: '0.1.0',
        status: snap.status,
        runId: snap.runId,
        worldId: snap.worldId,
        simTime: snap.simTime,
        navVersion: snap.navVersion,
        configVersion: snap.configVersion,
        dbHealthy: db.ok,
        provider: deps.providerConfig.aiProvider,
        paidAiEnabled: deps.providerConfig.aiEnabled,
        budget: deps.runtime.getBudgetStatus(),
      },
    });
  });

  router.get('/api/v1/worlds', (_req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    res.json({
      data: WORLD_PRESETS.map((preset) => {
        const isActive = preset.id === snap.worldId;
        return {
          id: preset.id,
          name: isActive ? snap.config.name : preset.name,
          subtitle: isActive ? (snap.config.subtitle ?? preset.subtitle) : preset.subtitle,
          theme: isActive ? (snap.config.theme ?? preset.theme) : preset.theme,
          isMain: preset.id === 'garden_home_v1',
          active: isActive,
          configVersion: isActive ? snap.configVersion : preset.configVersion,
          bounds: isActive ? snap.config.bounds : preset.bounds,
        };
      }),
    });
  });

  router.post('/api/v1/worlds/select', async (req: Request, res: Response) => {
    try {
      const worldId =
        req.body && typeof (req.body as { worldId?: unknown }).worldId === 'string'
          ? (req.body as { worldId: string }).worldId
          : '';
      const preset = getWorldPresetById(worldId);
      if (!preset) {
        sendError(res, 404, 'WORLD_NOT_FOUND', `Unknown world preset: ${worldId}`);
        return;
      }
      const saved = await deps.persistence.loadWorldConfig(preset.id);
      const chosenConfig =
        saved && saved.configVersion >= preset.configVersion ? saved : preset;
      const snap = await deps.runtime.switchWorld(chosenConfig);
      res.json({ data: snap });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to switch world preset';
      sendError(res, 500, 'WORLD_SWITCH_FAILED', msg);
    }
  });

  router.get('/api/v1/worlds/:worldId', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== 'current' && req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }
    res.json({ data: snap.config });
  });

  router.get('/api/v1/worlds/:worldId/state', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== 'current' && req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }
    res.json({ data: snap });
  });

  router.get('/api/v1/worlds/:worldId/zones', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== 'current' && req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }
    res.json({ data: snap.config.zones });
  });

  router.post('/api/v1/worlds/:worldId/entities', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }

    const parsed = CreateEntityRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid entity payload', parsed.error.flatten());
      return;
    }

    if (parsed.data.expectedConfigVersion !== snap.configVersion) {
      sendError(
        res,
        409,
        'VERSION_CONFLICT',
        `Expected configVersion ${parsed.data.expectedConfigVersion}, current is ${snap.configVersion}`,
        { currentConfigVersion: snap.configVersion }
      );
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'UPSERT_ENTITY',
      payload: parsed.data,
    });

    res.status(202).json({
      data: {
        commandId: record.id,
        runId: snap.runId,
        status: record.status,
      },
    });
  });

  router.patch('/api/v1/worlds/:worldId/entities/:id', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }

    const parsed = PatchEntityRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid entity patch', parsed.error.flatten());
      return;
    }

    if (parsed.data.expectedConfigVersion !== snap.configVersion) {
      sendError(
        res,
        409,
        'VERSION_CONFLICT',
        `Expected configVersion ${parsed.data.expectedConfigVersion}, current is ${snap.configVersion}`,
        { currentConfigVersion: snap.configVersion }
      );
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'PATCH_ENTITY',
      entityId: String(req.params.id),
      payload: parsed.data,
    });

    res.status(202).json({
      data: { commandId: record.id, runId: snap.runId, status: record.status },
    });
  });

  router.post('/api/v1/worlds/:worldId/events', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }

    const parsed = TriggerWorldEventSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid event payload', parsed.error.flatten());
      return;
    }

    // Synchronous pre-check for impossible flood rejection so API returns 400 immediately
    if (parsed.data.type === 'FLOOD_ZONE') {
      const zoneIds =
        parsed.data.payload.zoneIds && parsed.data.payload.zoneIds.length > 0
          ? parsed.data.payload.zoneIds
          : ['garden'];
      const candidateFlooded = new Set([...snap.floodedZoneIds, ...zoneIds]);
      const candidateGrid = new OccupancyGrid(
        snap.config,
        snap.entities,
        snap.navVersion + 1,
        undefined,
        candidateFlooded
      );
      if (!findAnySafeWalkableCell(snap.config, candidateGrid)) {
        sendError(
          res,
          400,
          'SAFETY_INVARIANT_VIOLATION',
          'Cannot block all safe indoor zones'
        );
        return;
      }
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'TRIGGER_EVENT',
      payload: parsed.data,
    });

    res.status(202).json({
      data: { commandId: record.id, runId: snap.runId, status: record.status },
    });
  });

  router.get('/api/v1/assets', async (_req: Request, res: Response) => {
    const assets = await deps.persistence.listAssets();
    res.json({ data: assets });
  });

  router.post('/api/v1/assets', async (req: Request, res: Response) => {
    const { name, license, base64Glb, metadata } = (req.body ?? {}) as {
      name?: string;
      license?: string;
      base64Glb?: string;
      metadata?: Record<string, unknown>;
    };

    if (!name || typeof name !== 'string' || name.length > 120) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Asset name is required (max 120 chars)');
      return;
    }
    if (!base64Glb || typeof base64Glb !== 'string') {
      sendError(res, 400, 'VALIDATION_ERROR', 'base64Glb payload is required');
      return;
    }

    const buffer = Buffer.from(base64Glb, 'base64');
    const validation = validateGlbBuffer(buffer, DEFAULT_MAX_ASSET_BYTES);
    if (!validation.ok) {
      sendError(
        res,
        validation.statusCode ?? 400,
        validation.statusCode === 413 ? 'ASSET_TOO_LARGE' : 'INVALID_GLB',
        validation.error ?? 'Invalid GLB file'
      );
      return;
    }

    const storageKey = await saveValidatedGlb(buffer);
    const asset = {
      id: `asset_${crypto.randomUUID().slice(0, 8)}`,
      name: name.trim(),
      storageKey,
      format: 'glb' as const,
      checksum: validation.checksum!,
      license: typeof license === 'string' && license.trim() ? license.trim() : 'User-supplied GLB',
      sizeBytes: buffer.byteLength,
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      createdAt: new Date().toISOString(),
    };
    await deps.persistence.saveAsset(asset);
    res.status(201).json({ data: asset });
  });

  router.get('/api/v1/assets/:id/content', async (req: Request, res: Response) => {
    const asset = await deps.persistence.getAsset(String(req.params.id));
    if (!asset || asset.format !== 'glb') {
      sendError(res, 404, 'ASSET_NOT_FOUND', `GLB asset ${req.params.id} not found`);
      return;
    }
    const buf = await readStoredGlb(asset.storageKey);
    if (!buf) {
      sendError(res, 404, 'ASSET_CONTENT_MISSING', 'Stored GLB file missing');
      return;
    }
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.send(buf);
  });

  router.delete('/api/v1/assets/:id', async (req: Request, res: Response) => {
    const assetId = String(req.params.id);
    const snap = deps.runtime.getSnapshot();
    const inUse = snap.entities.some((e) => e.assetId === assetId);
    if (inUse) {
      sendError(res, 409, 'ASSET_IN_USE', 'Cannot delete asset while referenced by world entities');
      return;
    }
    await deps.persistence.deleteAsset(assetId);
    res.json({ data: { deleted: true, id: assetId } });
  });

  router.get('/api/v1/rules', (_req: Request, res: Response) => {
    res.json({ data: deps.runtime.getRules() });
  });

  router.post('/api/v1/rules', (req: Request, res: Response) => {
    const parsed = EventRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid rule schema', parsed.error.flatten());
      return;
    }
    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'UPSERT_RULE',
      rule: parsed.data,
    });
    res.status(202).json({
      data: { commandId: record.id, runId: deps.runtime.getRunId(), status: record.status },
    });
  });

  router.patch('/api/v1/rules/:id', (req: Request, res: Response) => {
    const existing = deps.runtime.getRules().find((r) => r.id === req.params.id);
    if (!existing) {
      sendError(res, 404, 'RULE_NOT_FOUND', `Rule ${req.params.id} not found`);
      return;
    }
    const merged = { ...existing, ...req.body, id: existing.id, version: existing.version + 1 };
    const parsed = EventRuleSchema.safeParse(merged);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid rule update', parsed.error.flatten());
      return;
    }
    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'UPSERT_RULE',
      rule: parsed.data,
    });
    res.status(202).json({
      data: { commandId: record.id, runId: deps.runtime.getRunId(), status: record.status },
    });
  });

  router.post('/api/v1/rules/:id/preview', (req: Request, res: Response) => {
    const existing = deps.runtime.getRules().find((r) => r.id === req.params.id);
    if (!existing) {
      sendError(res, 404, 'RULE_NOT_FOUND', `Rule ${req.params.id} not found`);
      return;
    }
    const preview = deps.runtime.previewRule(existing);
    res.json({ data: { ruleId: existing.id, ...preview } });
  });

  router.get('/api/v1/runs/:id/scheduled-effects', async (req: Request, res: Response) => {
    const runId = req.params.id === 'current' ? deps.runtime.getRunId() : String(req.params.id);
    const effects =
      runId === deps.runtime.getRunId()
        ? deps.runtime.getScheduledEffects()
        : await deps.persistence.listScheduledEffects(runId);
    res.json({ data: effects });
  });

  router.delete('/api/v1/worlds/:worldId/entities/:id', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }

    const expectedVersion = Number(req.query.expectedConfigVersion ?? snap.configVersion);
    if (!Number.isInteger(expectedVersion) || expectedVersion !== snap.configVersion) {
      sendError(
        res,
        409,
        'VERSION_CONFLICT',
        `Config version conflict; current is ${snap.configVersion}`,
        { currentConfigVersion: snap.configVersion }
      );
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'DELETE_ENTITY',
      entityId: String(req.params.id),
      expectedConfigVersion: expectedVersion,
    });

    res.status(202).json({
      data: {
        commandId: record.id,
        runId: snap.runId,
        status: record.status,
      },
    });
  });

  router.patch('/api/v1/worlds/:worldId/entities/:id', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }

    const parsed = PatchEntityRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid entity patch', parsed.error.flatten());
      return;
    }

    if (parsed.data.expectedConfigVersion !== snap.configVersion) {
      sendError(
        res,
        409,
        'VERSION_CONFLICT',
        `Expected configVersion ${parsed.data.expectedConfigVersion}, current is ${snap.configVersion}`,
        { currentConfigVersion: snap.configVersion }
      );
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'PATCH_ENTITY',
      entityId: String(req.params.id),
      payload: parsed.data,
    });

    res.status(202).json({
      data: { commandId: record.id, runId: snap.runId, status: record.status },
    });
  });

  router.post('/api/v1/worlds/:worldId/events', (req: Request, res: Response) => {
    const snap = deps.runtime.getSnapshot();
    if (req.params.worldId !== snap.worldId) {
      sendError(res, 404, 'WORLD_NOT_FOUND', `World ${req.params.worldId} not found`);
      return;
    }

    const parsed = TriggerWorldEventSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid event payload', parsed.error.flatten());
      return;
    }

    // Synchronous pre-check for impossible flood rejection so API returns 400 immediately
    if (parsed.data.type === 'FLOOD_ZONE') {
      const zoneIds =
        parsed.data.payload.zoneIds && parsed.data.payload.zoneIds.length > 0
          ? parsed.data.payload.zoneIds
          : ['garden'];
      const candidateFlooded = new Set([...snap.floodedZoneIds, ...zoneIds]);
      const candidateGrid = new OccupancyGrid(
        snap.config,
        snap.entities,
        snap.navVersion + 1,
        undefined,
        candidateFlooded
      );
      if (!findAnySafeWalkableCell(snap.config, candidateGrid)) {
        sendError(
          res,
          400,
          'SAFETY_INVARIANT_VIOLATION',
          'Cannot block all safe indoor zones'
        );
        return;
      }
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'TRIGGER_EVENT',
      payload: parsed.data,
    });

    res.status(202).json({
      data: { commandId: record.id, runId: snap.runId, status: record.status },
    });
  });

  router.get('/api/v1/assets', async (_req: Request, res: Response) => {
    const assets = await deps.persistence.listAssets();
    res.json({ data: assets });
  });

  router.post('/api/v1/assets', async (req: Request, res: Response) => {
    const { name, license, base64Glb, metadata } = (req.body ?? {}) as {
      name?: string;
      license?: string;
      base64Glb?: string;
      metadata?: Record<string, unknown>;
    };

    if (!name || typeof name !== 'string' || name.length > 120) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Asset name is required (max 120 chars)');
      return;
    }
    if (!base64Glb || typeof base64Glb !== 'string') {
      sendError(res, 400, 'VALIDATION_ERROR', 'base64Glb payload is required');
      return;
    }

    const buffer = Buffer.from(base64Glb, 'base64');
    const validation = validateGlbBuffer(buffer, DEFAULT_MAX_ASSET_BYTES);
    if (!validation.ok) {
      sendError(
        res,
        validation.statusCode ?? 400,
        validation.statusCode === 413 ? 'ASSET_TOO_LARGE' : 'INVALID_GLB',
        validation.error ?? 'Invalid GLB file'
      );
      return;
    }

    const storageKey = await saveValidatedGlb(buffer);
    const asset = {
      id: `asset_${crypto.randomUUID().slice(0, 8)}`,
      name: name.trim(),
      storageKey,
      format: 'glb' as const,
      checksum: validation.checksum!,
      license: typeof license === 'string' && license.trim() ? license.trim() : 'User-supplied GLB',
      sizeBytes: buffer.byteLength,
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      createdAt: new Date().toISOString(),
    };
    await deps.persistence.saveAsset(asset);
    res.status(201).json({ data: asset });
  });

  router.get('/api/v1/assets/:id/content', async (req: Request, res: Response) => {
    const asset = await deps.persistence.getAsset(String(req.params.id));
    if (!asset || asset.format !== 'glb') {
      sendError(res, 404, 'ASSET_NOT_FOUND', `GLB asset ${req.params.id} not found`);
      return;
    }
    const buf = await readStoredGlb(asset.storageKey);
    if (!buf) {
      sendError(res, 404, 'ASSET_CONTENT_MISSING', 'Stored GLB file missing');
      return;
    }
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.send(buf);
  });

  router.delete('/api/v1/assets/:id', async (req: Request, res: Response) => {
    const assetId = String(req.params.id);
    const snap = deps.runtime.getSnapshot();
    const inUse = snap.entities.some((e) => e.assetId === assetId);
    if (inUse) {
      sendError(res, 409, 'ASSET_IN_USE', 'Cannot delete asset while referenced by world entities');
      return;
    }
    await deps.persistence.deleteAsset(assetId);
    res.json({ data: { deleted: true, id: assetId } });
  });

  router.get('/api/v1/rules', (_req: Request, res: Response) => {
    res.json({ data: deps.runtime.getRules() });
  });

  router.post('/api/v1/rules', (req: Request, res: Response) => {
    const parsed = EventRuleSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid rule schema', parsed.error.flatten());
      return;
    }
    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'UPSERT_RULE',
      rule: parsed.data,
    });
    res.status(202).json({
      data: { commandId: record.id, runId: deps.runtime.getRunId(), status: record.status },
    });
  });

  router.patch('/api/v1/rules/:id', (req: Request, res: Response) => {
    const existing = deps.runtime.getRules().find((r) => r.id === req.params.id);
    if (!existing) {
      sendError(res, 404, 'RULE_NOT_FOUND', `Rule ${req.params.id} not found`);
      return;
    }
    const merged = { ...existing, ...req.body, id: existing.id, version: existing.version + 1 };
    const parsed = EventRuleSchema.safeParse(merged);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid rule update', parsed.error.flatten());
      return;
    }
    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'UPSERT_RULE',
      rule: parsed.data,
    });
    res.status(202).json({
      data: { commandId: record.id, runId: deps.runtime.getRunId(), status: record.status },
    });
  });

  router.post('/api/v1/rules/:id/preview', (req: Request, res: Response) => {
    const existing = deps.runtime.getRules().find((r) => r.id === req.params.id);
    if (!existing) {
      sendError(res, 404, 'RULE_NOT_FOUND', `Rule ${req.params.id} not found`);
      return;
    }
    const preview = deps.runtime.previewRule(existing);
    res.json({ data: { ruleId: existing.id, ...preview } });
  });

  router.get('/api/v1/runs/:id/scheduled-effects', async (req: Request, res: Response) => {
    const runId = req.params.id === 'current' ? deps.runtime.getRunId() : String(req.params.id);
    const effects =
      runId === deps.runtime.getRunId()
        ? deps.runtime.getScheduledEffects()
        : await deps.persistence.listScheduledEffects(runId);
    res.json({ data: effects });
  });

  router.get('/api/v1/agents', (_req: Request, res: Response) => {
    res.json({ data: deps.runtime.getAgents() });
  });

  router.get('/api/v1/agents/:id', (req: Request, res: Response) => {
    const agent = deps.runtime.getAgent(String(req.params.id));
    if (!agent) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${req.params.id} not found`);
      return;
    }
    const profile = deps.runtime.getAgentProfile(agent.id);
    res.json({ data: { ...agent, profile } });
  });

  router.patch('/api/v1/agents/:id/profile', (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const profile = deps.runtime.getAgentProfile(agentId);
    if (!profile) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }

    const parsed = PatchAgentProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid profile patch', parsed.error.flatten());
      return;
    }

    if (parsed.data.expectedProfileVersion !== profile.profileVersion) {
      sendError(
        res,
        409,
        'VERSION_CONFLICT',
        `Expected profileVersion ${parsed.data.expectedProfileVersion}, current is ${profile.profileVersion}`,
        { currentProfileVersion: profile.profileVersion }
      );
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'PATCH_AGENT_PROFILE',
      agentId,
      payload: parsed.data,
    });
    res.status(202).json({
      data: { commandId: record.id, runId: deps.runtime.getRunId(), status: record.status },
    });
  });

  router.get('/api/v1/agents/:id/decisions', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const runId = String(req.query.runId ?? deps.runtime.getRunId());
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 30)));
    const decisions = await deps.persistence.listDecisions(runId, agentId, limit);
    res.json({ data: decisions });
  });

  router.post('/api/v1/agents/:id/messages', (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const agent = deps.runtime.getAgent(agentId);
    if (!agent) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }

    const parsed = SendAgentMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid message payload', parsed.error.flatten());
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'SEND_OPERATOR_MESSAGE',
      agentId,
      text: parsed.data.text,
      senderName: parsed.data.senderName,
    });
    res.status(202).json({
      data: { commandId: record.id, runId: deps.runtime.getRunId(), status: record.status },
    });
  });

  router.post('/api/v1/agents/:id/move', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const agent = deps.runtime.getAgent(agentId);
    if (!agent) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }

    const parsed = MoveAgentRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid move payload', parsed.error.flatten());
      return;
    }

    const runId = deps.runtime.getRunId();
    if (parsed.data.idempotencyKey) {
      const payloadHash = hashPayload({ agentId, ...parsed.data });
      const existing = await deps.persistence.checkIdempotency(
        runId,
        `move:${agentId}`,
        parsed.data.idempotencyKey,
        payloadHash
      );
      if (existing.conflict) {
        sendError(res, 409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key reused with different payload');
        return;
      }
      if (existing.exists) {
        res.status(202).json({ data: existing.result });
        return;
      }

      const commandId = crypto.randomUUID();
      const record = deps.runtime.enqueueCommand({
        id: commandId,
        type: 'MOVE_AGENT',
        agentId,
        target: parsed.data.target,
        mode: parsed.data.mode,
      });
      const responseData = {
        commandId: record.id,
        runId,
        status: record.status,
      };
      await deps.persistence.recordIdempotency(
        crypto.randomUUID(),
        runId,
        `move:${agentId}`,
        parsed.data.idempotencyKey,
        payloadHash,
        record.status,
        responseData
      );
      res.status(202).json({ data: responseData });
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'MOVE_AGENT',
      agentId,
      target: parsed.data.target,
      mode: parsed.data.mode,
    });

    res.status(202).json({
      data: {
        commandId: record.id,
        runId,
        status: record.status,
      },
    });
  });

  router.post('/api/v1/agents/:id/cancel-task', (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const agent = deps.runtime.getAgent(agentId);
    if (!agent) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }

    const commandId = crypto.randomUUID();
    const record = deps.runtime.enqueueCommand({
      id: commandId,
      type: 'CANCEL_TASK',
      agentId,
    });

    res.status(202).json({
      data: {
        commandId: record.id,
        runId: deps.runtime.getRunId(),
        status: record.status,
      },
    });
  });

  router.get('/api/v1/agents/:id/trajectory', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const runId = String(req.query.runId ?? deps.runtime.getRunId());
    const limit = Math.min(500, Math.max(1, Number(req.query.limit ?? 200)));
    const samples = await deps.persistence.listTrajectory(runId, agentId, limit);
    res.json({ data: samples });
  });

  router.get('/api/v1/agents/:id/memories', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const snap = deps.runtime.getSnapshot();
    if (!snap.agents.some((a) => a.id === agentId)) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }
    const includeArchived = req.query.includeArchived === 'true';
    const kindFilter = req.query.kind ? String(req.query.kind) : null;
    const sourceFilter = req.query.sourceType ? String(req.query.sourceType) : null;
    const tagFilter = req.query.tag ? String(req.query.tag).toLowerCase() : null;
    const entityFilter = req.query.entityId ? String(req.query.entityId) : null;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 100)));

    let memories = await deps.runtime.getAgentMemories(agentId, includeArchived);
    if (kindFilter) memories = memories.filter((m) => m.kind === kindFilter);
    if (sourceFilter) memories = memories.filter((m) => m.sourceType === sourceFilter);
    if (tagFilter) memories = memories.filter((m) => m.tags.some((t) => t.toLowerCase().includes(tagFilter)));
    if (entityFilter) memories = memories.filter((m) => m.entityIds.includes(entityFilter));
    res.json({ data: memories.slice(0, limit) });
  });

  router.post('/api/v1/agents/:id/memories', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const parsed = CreateMemoryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid memory payload', parsed.error.flatten());
      return;
    }
    const created = await deps.runtime.addOperatorMemory(agentId, parsed.data);
    if (!created) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }
    res.status(201).json({ data: created });
  });

  router.patch('/api/v1/agents/:id/memories/:memoryId', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const memoryId = String(req.params.memoryId);
    const parsed = PatchMemoryRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid patch payload', parsed.error.flatten());
      return;
    }
    const updated = await deps.runtime.setMemoryArchived(agentId, memoryId, parsed.data.archived);
    if (!updated) {
      sendError(res, 404, 'MEMORY_NOT_FOUND', `Memory ${memoryId} not found for ${agentId}`);
      return;
    }
    res.json({ data: updated });
  });

  router.get('/api/v1/agents/:id/beliefs', async (req: Request, res: Response) => {
    const agentId = String(req.params.id);
    const snap = deps.runtime.getSnapshot();
    if (!snap.agents.some((a) => a.id === agentId)) {
      sendError(res, 404, 'AGENT_NOT_FOUND', `Agent ${agentId} not found`);
      return;
    }
    const beliefs = await deps.runtime.getAgentBeliefs(agentId);
    res.json({ data: beliefs });
  });

  router.get('/api/v1/runs', async (req: Request, res: Response) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));
    const runs = await deps.persistence.listRuns(limit);
    res.json({ data: runs });
  });

  router.post('/api/v1/runs/:id/control', (req: Request, res: Response) => {
    const runId = deps.runtime.getRunId();
    if (req.params.id !== 'current' && req.params.id !== runId) {
      sendError(res, 404, 'RUN_NOT_FOUND', `Active run is ${runId}`);
      return;
    }

    const parsed = RunControlRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid control payload', parsed.error.flatten());
      return;
    }

    const commandId = crypto.randomUUID();
    const action = parsed.data.action;

    const record =
      action === 'SET_SPEED'
        ? deps.runtime.enqueueCommand({
            id: commandId,
            type: 'SET_SPEED',
            speedMultiplier: parsed.data.speedMultiplier ?? 1,
          })
        : deps.runtime.enqueueCommand({
            id: commandId,
            type: action,
          });

    res.status(202).json({
      data: {
        commandId: record.id,
        runId,
        status: record.status,
      },
    });
  });

  router.get('/api/v1/runs/:id/events', async (req: Request, res: Response) => {
    const runId = req.params.id === 'current' ? deps.runtime.getRunId() : String(req.params.id);
    const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
    const typeFilter = req.query.type ? String(req.query.type) : null;
    let events = await deps.persistence.listEvents(runId, limit);
    if (typeFilter) events = events.filter((e) => e.type === typeFilter);
    res.json({ data: events });
  });

  router.get('/api/v1/runs/:id/metrics', async (req: Request, res: Response) => {
    const runId = req.params.id === 'current' ? deps.runtime.getRunId() : String(req.params.id);
    const metrics = await deps.runtime.getRunMetrics(runId);
    res.json({ data: metrics });
  });

  router.get('/api/v1/runs/:id/export', async (req: Request, res: Response) => {
    const runId = req.params.id === 'current' ? deps.runtime.getRunId() : String(req.params.id);
    const format = req.query.format === 'ndjson' ? 'ndjson' : 'json';
    const bundle = await deps.runtime.getRunExportBundle(runId);
    if (format === 'ndjson') {
      const lines = [
        JSON.stringify({ recordType: 'meta', schemaVersion: bundle.schemaVersion, exportedAt: bundle.exportedAt, run: bundle.run, metrics: bundle.metrics }),
        ...bundle.events.map((e) => JSON.stringify({ recordType: 'event', ...e })),
        ...bundle.decisions.map((d) => JSON.stringify({ recordType: 'decision', ...d })),
        ...bundle.memories.map((m) => JSON.stringify({ recordType: 'memory', ...m })),
        ...bundle.beliefs.map((b) => JSON.stringify({ recordType: 'belief', ...b })),
      ];
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="garden-run-${runId.slice(0, 8)}.ndjson"`);
      res.send(lines.join('\n') + '\n');
      return;
    }
    res.setHeader('Content-Disposition', `attachment; filename="garden-run-${runId.slice(0, 8)}.json"`);
    res.json({ data: bundle });
  });

  router.get('/api/v1/scenarios', (_req: Request, res: Response) => {
    res.json({
      data: [
        {
          id: 'storm_learning_v1',
          name: 'S05 Storm Memory + S06 Counterfactual',
          description:
            'Runs two observed storm damage episodes, consolidates SUPPORTED belief, tests tired anticipatory CLOSE vs memory-ablated counterfactual.',
        },
        {
          id: 'storm_counterfactual_v1',
          name: 'S06 No-Memory Counterfactual',
          description: 'Identical initial layout, seed, needs, and storm rule without prior memories.',
        },
        {
          id: 'social_sharing_v1',
          name: 'S07 Social Knowledge Sharing',
          description:
            'Vivianne shares storm-window experience with Angela (SOCIAL memory confidence 0.7) while Nixia stays uninformed.',
        },
      ],
    });
  });

  router.post('/api/v1/scenarios/run', async (req: Request, res: Response) => {
    const parsed = RunScenarioRequestSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      sendError(res, 400, 'VALIDATION_ERROR', 'Invalid scenario request', parsed.error.flatten());
      return;
    }
    const snap = deps.runtime.getSnapshot();
    const profiles = await deps.persistence.loadAgentProfiles();
    const rules = deps.runtime.getRules();
    const result = await runControlledScenario({
      req: parsed.data,
      worldConfig: snap.config,
      profiles,
      rules,
    });
    res.json({ data: result });
  });

  router.get('/api/v1/commands/:id', (req: Request, res: Response) => {
    const rec = deps.runtime.getCommandRecord(String(req.params.id));
    if (!rec) {
      sendError(res, 404, 'COMMAND_NOT_FOUND', `Command ${req.params.id} not found`);
      return;
    }
    res.json({ data: rec });
  });

  return router;
}
