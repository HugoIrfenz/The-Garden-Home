import type {
  AgentRuntimeState,
  AgentTaskSummary,
  EntityRuntimeState,
} from '@garden-house/contracts';
import type { OccupancyGrid } from '../navigation/grid.js';
import { resolveNearestWalkablePoint } from '../navigation/interaction-points.js';
import { applyNeedDelta } from '../agents/needs.js';

export interface ActionExecutionResult {
  ok: boolean;
  failureCode?: string;
  summary: string;
  eventType?: string;
  eventPayload?: Record<string, unknown>;
  spokenMessage?: {
    recipientId: string;
    text: string;
  };
}

const MAX_ACTIVE_DISPLACED = 5;

export function commitTaskEffect(params: {
  agent: AgentRuntimeState;
  task: AgentTaskSummary;
  entities: EntityRuntimeState[];
  allAgents: Map<string, AgentRuntimeState>;
  grid: OccupancyGrid;
  simTime: number;
  dialogue?: string | null;
}): ActionExecutionResult {
  const { agent, task, entities, allAgents, grid, simTime, dialogue } = params;

  switch (task.action) {
    case 'WAIT': {
      agent.needs = applyNeedDelta(agent.needs, { energy: 2 });
      return { ok: true, summary: 'Paused briefly' };
    }

    case 'MOVE_TO': {
      return { ok: true, summary: 'Arrived at destination' };
    }

    case 'INSPECT':
    case 'OBSERVE': {
      const entity = entities.find((e) => e.id === task.targetId);
      if (!entity) {
        return { ok: false, failureCode: 'TARGET_MISSING', summary: 'Target entity no longer exists' };
      }
      if (!entity.capabilities.includes(task.action)) {
        return { ok: false, failureCode: 'UNSUPPORTED_CAPABILITY', summary: `${entity.name} does not support ${task.action}` };
      }
      entity.state.lastInspectedSimTime = simTime;
      entity.state.lastInspectedBy = agent.id;
      let summary = `${task.action === 'INSPECT' ? 'Inspected' : 'Observed'} ${entity.name}`;

      if (entity.type === 'tv') {
        const genre = typeof entity.state.genre === 'string' ? entity.state.genre : 'Cozy Mystery';
        agent.needs = applyNeedDelta(agent.needs, { stimulation: 14, comfort: 6 });
        summary = `Watched ${genre} on ${entity.name}`;
      } else if (entity.type === 'cctv_desk') {
        entity.state.status = 'all_clear';
        entity.state.lastCheckedBy = agent.id;
        agent.needs = applyNeedDelta(agent.needs, { stimulation: 12 });
        summary = `Checked CCTV security monitors (all clear)`;
      } else if (entity.type === 'stove' || entity.type === 'fridge') {
        agent.needs = applyNeedDelta(agent.needs, { energy: 10, comfort: 8, stimulation: 6 });
        summary = entity.type === 'stove' ? `Cooked a warm snack at ${entity.name}` : `Grabbed a snack from ${entity.name}`;
      } else if (entity.type === 'easel') {
        agent.needs = applyNeedDelta(agent.needs, { stimulation: 18, comfort: 6 });
        summary = `Painted at ${entity.name}`;
      } else {
        agent.needs = applyNeedDelta(agent.needs, {
          stimulation: task.action === 'INSPECT' ? 14 : 9,
        });
      }

      return {
        ok: true,
        summary,
        eventType: 'ENTITY_OBSERVED',
        eventPayload: { agentId: agent.id, entityId: entity.id, action: task.action },
      };
    }

    case 'REST': {
      const entity = entities.find((e) => e.id === task.targetId);
      if (entity) {
        if (!entity.capabilities.includes('REST')) {
          return { ok: false, failureCode: 'UNSUPPORTED_CAPABILITY', summary: `${entity.name} is not restable` };
        }
        const occupant = entity.reservedByAgentId;
        if (occupant && occupant !== agent.id) {
          return { ok: false, failureCode: 'OCCUPIED', summary: `${entity.name} is currently occupied` };
        }
        entity.reservedByAgentId = null;
        entity.state.occupiedBy = '';
      }
      agent.needs = applyNeedDelta(agent.needs, { energy: 24, comfort: 10 });
      return {
        ok: true,
        summary: entity ? `Rested at ${entity.name}` : 'Rested in quiet spot',
      };
    }

    case 'OPEN': {
      const entity = entities.find((e) => e.id === task.targetId);
      if (!entity) {
        return { ok: false, failureCode: 'TARGET_MISSING', summary: 'Target missing' };
      }
      if (!entity.capabilities.includes('OPEN')) {
        return { ok: false, failureCode: 'UNSUPPORTED_CAPABILITY', summary: `${entity.name} cannot be opened` };
      }
      if (entity.state.open === true) {
        return { ok: false, failureCode: 'ALREADY_OPEN', summary: `${entity.name} is already open` };
      }
      const cond = typeof entity.state.condition === 'number' ? entity.state.condition : 100;
      if (cond <= 0) {
        return { ok: false, failureCode: 'DAMAGED', summary: `${entity.name} cannot open in current condition` };
      }
      entity.state.open = true;
      return {
        ok: true,
        summary: `Opened ${entity.name}`,
        eventType: 'OBJECT_STATE_CHANGED',
        eventPayload: { entityId: entity.id, field: 'open', from: false, to: true, agentId: agent.id },
      };
    }

    case 'CLOSE': {
      const entity = entities.find((e) => e.id === task.targetId);
      if (!entity) {
        return { ok: false, failureCode: 'TARGET_MISSING', summary: 'Target missing' };
      }
      if (!entity.capabilities.includes('CLOSE')) {
        return { ok: false, failureCode: 'UNSUPPORTED_CAPABILITY', summary: `${entity.name} cannot be closed` };
      }
      if (entity.state.open === false) {
        return { ok: false, failureCode: 'ALREADY_CLOSED', summary: `${entity.name} is already closed` };
      }
      entity.state.open = false;
      return {
        ok: true,
        summary: `Closed ${entity.name}`,
        eventType: 'OBJECT_STATE_CHANGED',
        eventPayload: { entityId: entity.id, field: 'open', from: true, to: false, agentId: agent.id },
      };
    }

    case 'DISPLACE': {
      const entity = entities.find((e) => e.id === task.targetId);
      if (!entity) {
        return { ok: false, failureCode: 'TARGET_MISSING', summary: 'Target missing' };
      }
      if (!entity.capabilities.includes('DISPLACE')) {
        return { ok: false, failureCode: 'UNSUPPORTED_CAPABILITY', summary: `${entity.name} cannot be displaced` };
      }
      if (entity.state.displaced === true) {
        return { ok: false, failureCode: 'ALREADY_DISPLACED', summary: `${entity.name} is already displaced` };
      }
      const lastDisplaced =
        typeof entity.state.lastDisplacedSimTime === 'number'
          ? entity.state.lastDisplacedSimTime
          : -9999;
      if (simTime - lastDisplaced < 120) {
        return { ok: false, failureCode: 'COOLDOWN', summary: `${entity.name} was just moved recently` };
      }
      const displacedCount = entities.filter((e) => e.state.displaced === true).length;
      if (displacedCount >= MAX_ACTIVE_DISPLACED) {
        return { ok: false, failureCode: 'MESS_LIMIT_REACHED', summary: 'Active mess limit reached' };
      }
      const candidate = resolveNearestWalkablePoint(
        grid,
        { x: entity.transform.x + 0.6, z: entity.transform.z + 0.5 },
        2
      );
      if (!candidate) {
        return { ok: false, failureCode: 'NO_SAFE_SPOT', summary: 'No safe spot to nudge object' };
      }
      entity.transform.x = candidate.x;
      entity.transform.z = candidate.z;
      entity.state.displaced = true;
      entity.state.lastDisplacedSimTime = simTime;
      agent.needs = applyNeedDelta(agent.needs, { stimulation: 12 });
      return {
        ok: true,
        summary: `Moved ${entity.name} out of place`,
        eventType: 'OBJECT_DISPLACED',
        eventPayload: { entityId: entity.id, agentId: agent.id, x: candidate.x, z: candidate.z },
      };
    }

    case 'CLEAN_UP': {
      const entity = entities.find((e) => e.id === task.targetId);
      if (!entity) {
        return { ok: false, failureCode: 'TARGET_MISSING', summary: 'Target missing' };
      }
      if (!entity.capabilities.includes('CLEAN_UP')) {
        return { ok: false, failureCode: 'UNSUPPORTED_CAPABILITY', summary: `${entity.name} cannot be cleaned up` };
      }
      if (entity.state.displaced !== true && entity.state.dirty !== true) {
        return { ok: false, failureCode: 'ALREADY_CLEAN', summary: `${entity.name} is already tidy` };
      }
      const homeX = typeof entity.properties.homeX === 'number' ? entity.properties.homeX : entity.transform.x;
      const homeZ = typeof entity.properties.homeZ === 'number' ? entity.properties.homeZ : entity.transform.z;
      entity.transform.x = homeX;
      entity.transform.z = homeZ;
      entity.state.displaced = false;
      entity.state.dirty = false;
      agent.needs = applyNeedDelta(agent.needs, { comfort: 10 });
      return {
        ok: true,
        summary: `Tidied up ${entity.name}`,
        eventType: 'OBJECT_CLEANED',
        eventPayload: { entityId: entity.id, agentId: agent.id, x: homeX, z: homeZ },
      };
    }

    case 'COMMUNICATE': {
      const target = task.targetId ? allAgents.get(task.targetId) : undefined;
      if (!target) {
        return { ok: false, failureCode: 'TARGET_MISSING', summary: 'Recipient not found' };
      }
      const dist = Math.hypot(target.x - agent.x, target.z - agent.z);
      if (dist > 8.5) {
        return { ok: false, failureCode: 'OUT_OF_RANGE', summary: `${target.displayName} is too far away` };
      }
      const text = (dialogue && dialogue.trim()) || `Hey ${target.displayName}, checking in.`;
      agent.needs = applyNeedDelta(agent.needs, { social: 16 });
      target.needs = applyNeedDelta(target.needs, { social: 14 });
      return {
        ok: true,
        summary: `Spoke with ${target.displayName}`,
        spokenMessage: {
          recipientId: target.id,
          text: text.slice(0, 160),
        },
      };
    }
  }
}

export function releaseEntityReservationsForAgent(
  entities: EntityRuntimeState[],
  agentId: string
): void {
  for (const entity of entities) {
    if (entity.reservedByAgentId === agentId) {
      entity.reservedByAgentId = null;
      if (entity.state.occupiedBy === agentId) {
        entity.state.occupiedBy = '';
      }
    }
  }
}
