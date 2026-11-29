import type {
  EntityRuntimeState,
  EventRule,
  RuleCondition,
  ScheduledEffectRecord,
  ZoneDefinition,
} from '@garden-house/contracts';

export interface RuleWorldContext {
  runId: string;
  simTime: number;
  weather: 'clear' | 'rain' | 'storm';
  entities: EntityRuntimeState[];
  zones: ZoneDefinition[];
}

export interface CommittedRuleOutcome {
  scheduledId: string;
  ruleId: string;
  ruleVersion: number;
  targetId: string;
  status: 'APPLIED' | 'SKIPPED';
  skipReason?: string;
  damageApplied?: {
    entityId: string;
    before: number;
    after: number;
  };
  stateChanged?: {
    entityId: string;
    field: string;
    value: string | number | boolean;
  };
  notification?: string;
}

export class RuleEngine {
  private rules: EventRule[] = [];
  private readonly scheduled = new Map<string, ScheduledEffectRecord>();
  private readonly lastFired = new Map<string, number>();
  private prngState: number;

  constructor(initialRules: EventRule[], seed = 42) {
    this.rules = structuredClone(initialRules).slice(0, 20);
    this.prngState = seed >>> 0 || 1;
  }

  reset(seed = 42): void {
    this.scheduled.clear();
    this.lastFired.clear();
    this.prngState = seed >>> 0 || 1;
  }

  getRules(): EventRule[] {
    return structuredClone(this.rules);
  }

  upsertRule(rule: EventRule): EventRule {
    const idx = this.rules.findIndex((r) => r.id === rule.id);
    const saved = structuredClone(rule);
    if (idx >= 0) {
      this.rules[idx] = saved;
    } else {
      if (this.rules.length >= 20) {
        throw new Error('Maximum of 20 rules reached');
      }
      this.rules.push(saved);
    }
    return structuredClone(saved);
  }

  getScheduledEffects(): ScheduledEffectRecord[] {
    return Array.from(this.scheduled.values()).map((s) => structuredClone(s));
  }

  previewRule(
    rule: EventRule,
    ctx: RuleWorldContext
  ): { matchingEntityIds: string[]; conditionPassIds: string[] } {
    const matchingEntityIds: string[] = [];
    const conditionPassIds: string[] = [];

    for (const entity of ctx.entities) {
      if (!matchesTags(entity, rule.targetSelector.entityTagsAll)) continue;
      matchingEntityIds.push(entity.id);
      const zone = ctx.zones.find((z) => z.id === entity.zoneId);
      if (evaluateAllConditions(rule.conditions, ctx.weather, entity, zone)) {
        conditionPassIds.push(entity.id);
      }
    }

    return { matchingEntityIds, conditionPassIds };
  }

  onWorldEvent(
    eventType: EventRule['trigger']['eventType'],
    eventPayload: Record<string, unknown>,
    triggerEventId: string,
    ctx: RuleWorldContext
  ): ScheduledEffectRecord[] {
    const created: ScheduledEffectRecord[] = [];

    for (const rule of this.rules) {
      if (!rule.enabled) continue;
      if (rule.trigger.eventType !== eventType) continue;
      if (!matchesFilters(rule.trigger.filters, eventPayload)) continue;

      for (const entity of ctx.entities) {
        if (!matchesTags(entity, rule.targetSelector.entityTagsAll)) continue;

        const cooldownKey = `${rule.id}:${entity.id}`;
        const lastSim = this.lastFired.get(cooldownKey) ?? -Infinity;
        if (ctx.simTime - lastSim < rule.cooldownSimMinutes * 60) continue;

        const zone = ctx.zones.find((z) => z.id === entity.zoneId);
        if (!evaluateAllConditions(rule.conditions, ctx.weather, entity, zone)) continue;

        const dedupKey = `${ctx.runId}:${rule.id}:${entity.id}:${triggerEventId}`;
        if (this.scheduled.has(dedupKey)) continue;

        const rec: ScheduledEffectRecord = {
          id: crypto.randomUUID(),
          runId: ctx.runId,
          ruleId: rule.id,
          targetId: entity.id,
          dueSimTime: ctx.simTime + Math.round(rule.delaySimMinutes * 60),
          status: 'PENDING',
          dedupKey,
          payload: {
            ruleVersion: rule.version,
            probability: rule.probability,
            effects: rule.effects,
            triggerEventId,
          },
        };
        this.scheduled.set(dedupKey, rec);
        created.push(structuredClone(rec));
      }
    }

    return created;
  }

  processDueEffects(ctx: RuleWorldContext): CommittedRuleOutcome[] {
    const outcomes: CommittedRuleOutcome[] = [];

    for (const rec of this.scheduled.values()) {
      if (rec.status !== 'PENDING' || ctx.simTime < rec.dueSimTime) continue;

      const rule = this.rules.find((r) => r.id === rec.ruleId);
      const entity = ctx.entities.find((e) => e.id === rec.targetId);

      if (!rule || !rule.enabled || !entity) {
        rec.status = 'SKIPPED';
        outcomes.push({
          scheduledId: rec.id,
          ruleId: rec.ruleId,
          ruleVersion: rule?.version ?? 1,
          targetId: rec.targetId,
          status: 'SKIPPED',
          skipReason: !entity ? 'TARGET_MISSING' : 'RULE_DISABLED',
        });
        continue;
      }

      const zone = ctx.zones.find((z) => z.id === entity.zoneId);
      if (!evaluateAllConditions(rule.conditions, ctx.weather, entity, zone)) {
        rec.status = 'SKIPPED';
        outcomes.push({
          scheduledId: rec.id,
          ruleId: rule.id,
          ruleVersion: rule.version,
          targetId: entity.id,
          status: 'SKIPPED',
          skipReason: 'CONDITIONS_NOT_MET',
        });
        continue;
      }

      const draw = this.nextRandom();
      if (rule.probability < 1 && draw > rule.probability) {
        rec.status = 'SKIPPED';
        this.lastFired.set(`${rule.id}:${entity.id}`, ctx.simTime);
        outcomes.push({
          scheduledId: rec.id,
          ruleId: rule.id,
          ruleVersion: rule.version,
          targetId: entity.id,
          status: 'SKIPPED',
          skipReason: 'PROBABILITY_SKIP',
        });
        continue;
      }

      rec.status = 'APPLIED';
      this.lastFired.set(`${rule.id}:${entity.id}`, ctx.simTime);

      for (const effect of rule.effects) {
        if (effect.type === 'DAMAGE_OBJECT') {
          const before =
            typeof entity.state.condition === 'number' ? entity.state.condition : 100;
          const after = Math.max(0, Math.min(100, before - effect.amount));
          entity.state.condition = after;
          outcomes.push({
            scheduledId: rec.id,
            ruleId: rule.id,
            ruleVersion: rule.version,
            targetId: entity.id,
            status: 'APPLIED',
            damageApplied: { entityId: entity.id, before, after },
          });
        } else if (effect.type === 'SET_OBJECT_STATE') {
          entity.state[effect.field] = effect.value;
          outcomes.push({
            scheduledId: rec.id,
            ruleId: rule.id,
            ruleVersion: rule.version,
            targetId: entity.id,
            status: 'APPLIED',
            stateChanged: { entityId: entity.id, field: effect.field, value: effect.value },
          });
        } else if (effect.type === 'EMIT_NOTIFICATION') {
          outcomes.push({
            scheduledId: rec.id,
            ruleId: rule.id,
            ruleVersion: rule.version,
            targetId: entity.id,
            status: 'APPLIED',
            notification: effect.message,
          });
        }
      }
    }

    return outcomes;
  }

  private nextRandom(): number {
    let t = (this.prngState += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

function matchesFilters(
  filters: Record<string, string | number | boolean>,
  payload: Record<string, unknown>
): boolean {
  for (const [k, v] of Object.entries(filters)) {
    if (payload[k] !== v) return false;
  }
  return true;
}

function matchesTags(entity: EntityRuntimeState, requiredTags: string[]): boolean {
  for (const tag of requiredTags) {
    if (!entity.tags.includes(tag)) return false;
  }
  return true;
}

function evaluateAllConditions(
  conditions: RuleCondition[],
  weather: 'clear' | 'rain' | 'storm',
  entity: EntityRuntimeState,
  zone: ZoneDefinition | undefined
): boolean {
  for (const cond of conditions) {
    const actual = resolveField(cond.field, weather, entity, zone);
    if (!compareOp(actual, cond.op, cond.value)) return false;
  }
  return true;
}

function resolveField(
  field: RuleCondition['field'],
  weather: 'clear' | 'rain' | 'storm',
  entity: EntityRuntimeState,
  zone: ZoneDefinition | undefined
): unknown {
  switch (field) {
    case 'world.weather':
      return weather;
    case 'entity.state.open':
      return entity.state.open;
    case 'entity.state.condition':
      return entity.state.condition;
    case 'entity.state.displaced':
      return entity.state.displaced;
    case 'entity.properties.weatherExposure':
      return entity.properties.weatherExposure;
    case 'zone.indoor':
      return zone?.indoor ?? false;
  }
}

function compareOp(
  actual: unknown,
  op: RuleCondition['op'],
  expected: string | number | boolean
): boolean {
  if (op === 'eq') return actual === expected;
  if (op === 'neq') return actual !== expected;
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (op === 'gt') return actual > expected;
    if (op === 'gte') return actual >= expected;
    if (op === 'lt') return actual < expected;
    if (op === 'lte') return actual <= expected;
  }
  if (op === 'includes' && typeof actual === 'string' && typeof expected === 'string') {
    return actual.includes(expected);
  }
  return false;
}
