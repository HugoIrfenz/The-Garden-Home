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

const MOVIE_GENRES = [
  'Cozy Mystery',
  'Sci-Fi Odyssey',
  'Forest Adventure',
  'Classic Comedy',
] as const;

const PAINTING_PRESETS = [
  'Sunset Garden',
  'Starry Courtyard',
  'Ocean Breeze',
  'Cherry Blossoms',
  'Abstract Neon',
  'Moonlit Cat',
  'Rainy Window',
  'Golden Meadow',
  'Cyber Skyline',
  'Warm Teacup',
] as const;

const BOOK_TITLES = [
  'Moonlit Sonnets',
  'Botany & Tea',
  'Quiet Architecture',
  'Star Charts',
  'Garden Chronicles',
] as const;

const DISH_NAMES = [
  'Warm Honey Pastries',
  'Strawberry Shortcake',
  'Warm Ramen Bowls',
  'Herb Scones & Tea',
  'Chocolate Chip Cookies',
] as const;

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
        if (task.action === 'INSPECT') {
          const nextChannel = (Number(entity.state.channel ?? 0) + 1) % MOVIE_GENRES.length;
          const nextGenre = MOVIE_GENRES[nextChannel];
          entity.state.channel = nextChannel;
          entity.state.genre = nextGenre;
          entity.state.active = true;
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 15, comfort: 8 });
          summary = `Switched ${entity.name} to ${nextGenre}`;
        } else {
          const genre = typeof entity.state.genre === 'string' ? entity.state.genre : 'Cozy Mystery';
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 14, comfort: 6 });
          summary = `Watched ${genre} on ${entity.name}`;
        }
      } else if (entity.type === 'cctv_desk') {
        entity.state.status = 'all_clear';
        entity.state.lastCheckedBy = agent.id;
        agent.needs = applyNeedDelta(agent.needs, { stimulation: 12 });
        summary = `Checked CCTV security monitors (all clear)`;
      } else if (entity.type === 'stove' || entity.type === 'fridge') {
        const dishIdx = Math.floor(simTime / 60) % DISH_NAMES.length;
        const dish = DISH_NAMES[dishIdx];
        const plate = entities.find((e) => e.id === 'food_plate');
        if (plate && task.action === 'INSPECT') {
          plate.state.servings = 3;
          plate.state.dirtyPlates = 0;
          plate.state.dirty = false;
          plate.state.dishName = dish;
          summary =
            entity.type === 'stove'
              ? `Cooked & served ${dish} onto the dining plate`
              : `Prepared ${dish} from ${entity.name} for everyone`;
        } else {
          summary =
            entity.type === 'stove'
              ? `Cooked a warm snack at ${entity.name}`
              : `Grabbed a snack from ${entity.name}`;
        }
        agent.needs = applyNeedDelta(agent.needs, { energy: 10, comfort: 8, stimulation: 6 });
      } else if (entity.type === 'snack' && typeof entity.state.servings === 'number') {
        const servings = Number(entity.state.servings);
        const dishName =
          typeof entity.state.dishName === 'string' ? entity.state.dishName : 'Warm Pastries';
        if (servings > 0) {
          entity.state.servings = servings - 1;
          entity.state.dirtyPlates = Number(entity.state.dirtyPlates ?? 0) + 1;
          entity.state.dirty = true;
          agent.needs = applyNeedDelta(agent.needs, { energy: 18, comfort: 10 });
          summary = `Ate ${dishName} (${servings - 1} servings left)`;
        } else {
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 4 });
          summary = `Checked ${entity.name} (empty plates need clearing to kitchen)`;
        }
      } else if (entity.id === 'tea_table_virelia') {
        const servings = Number(entity.state.servings ?? 0);
        if (task.action === 'INSPECT') {
          if (servings > 0) {
            entity.state.servings = servings - 1;
            entity.state.dirtyPlates = Number(entity.state.dirtyPlates ?? 0) + 1;
            entity.state.dirty = true;
            agent.needs = applyNeedDelta(agent.needs, { energy: 14, comfort: 12 });
            summary = `Enjoyed warm scones & tea at ${entity.name} (${servings - 1} left)`;
          } else {
            entity.state.servings = 2;
            entity.state.dirtyPlates = 0;
            entity.state.dirty = false;
            agent.needs = applyNeedDelta(agent.needs, { stimulation: 10, comfort: 8 });
            summary = `Served fresh scones & tea on ${entity.name}`;
          }
        } else {
          agent.needs = applyNeedDelta(agent.needs, { comfort: 8, stimulation: 6 });
          summary =
            servings > 0
              ? `Admired the warm scones & tea on ${entity.name}`
              : `Observed ${entity.name}`;
        }
      } else if (entity.type === 'easel') {
        if (task.action === 'INSPECT') {
          const nextPreset = (Number(entity.state.paintingPreset ?? 0) + 1) % PAINTING_PRESETS.length;
          const title = PAINTING_PRESETS[nextPreset];
          entity.state.paintingPreset = nextPreset;
          entity.state.paintingTitle = title;
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 18, comfort: 8 });
          summary = `Painted "${title}" at ${entity.name}`;
        } else {
          const title =
            typeof entity.state.paintingTitle === 'string'
              ? entity.state.paintingTitle
              : PAINTING_PRESETS[0];
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 11, comfort: 6 });
          summary = `Admired "${title}" at ${entity.name}`;
        }
      } else if (entity.type === 'bookshelf') {
        if (task.action === 'INSPECT') {
          const booksOut = Number(entity.state.booksOut ?? 0);
          const nextOut = Math.min(3, booksOut + 1);
          const bookIdx = Math.floor(simTime / 60 + nextOut) % BOOK_TITLES.length;
          const title = BOOK_TITLES[bookIdx];
          entity.state.booksOut = nextOut;
          entity.state.currentBook = title;
          entity.state.dirty = true;
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 14, comfort: 8 });
          summary = `Took "${title}" from ${entity.name} to read`;
        } else {
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 10, comfort: 6 });
          summary = `Browsed books at ${entity.name}`;
        }
      } else if (entity.type === 'fountain') {
        if (task.action === 'INSPECT') {
          entity.state.wishCount = Number(entity.state.wishCount ?? 0) + 1;
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 13, comfort: 12 });
          summary = `Made a wish at ${entity.name}`;
        } else {
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 10, comfort: 10 });
          summary = `Watched the koi swimming in ${entity.name}`;
        }
      } else if (entity.type === 'flowerbed') {
        if (task.action === 'INSPECT') {
          entity.state.watered = true;
          const nextBloom = Math.min(3, Number(entity.state.bloomLevel ?? 1) + 1);
          entity.state.bloomLevel = nextBloom;
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 12, comfort: 10 });
          summary = `Watered the flowers at ${entity.name} (bloom level ${nextBloom})`;
        } else {
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 8, comfort: 8 });
          summary = `Admired the flowers at ${entity.name}`;
        }
      } else if (entity.type === 'campfire') {
        if (task.action === 'INSPECT') {
          const toasted = Number(entity.state.marshmallowsToasted ?? 0) + 1;
          entity.state.marshmallowsToasted = toasted;
          agent.needs = applyNeedDelta(agent.needs, { energy: 10, comfort: 14, stimulation: 10 });
          summary = `Toasted marshmallows by ${entity.name}`;
        } else {
          agent.needs = applyNeedDelta(agent.needs, { comfort: 12, stimulation: 8 });
          summary = `Warmed up by ${entity.name}`;
        }
      } else if (entity.type === 'fishing_spot') {
        if (task.action === 'INSPECT') {
          const caught = Number(entity.state.fishCaught ?? 0) + 1;
          entity.state.fishCaught = caught;
          entity.state.lastAngler = agent.displayName;
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 18, comfort: 10 });
          summary = `Reeled in a fresh catch at ${entity.name} (catch #${caught})`;
        } else {
          agent.needs = applyNeedDelta(agent.needs, { stimulation: 10, comfort: 12 });
          summary = `Watched the river ripples from ${entity.name}`;
        }
      } else if (entity.type === 'beach_umbrella') {
        agent.needs = applyNeedDelta(agent.needs, { comfort: 14, stimulation: 8 });
        summary = `Relaxed in the shade under ${entity.name}`;
      } else if (entity.type === 'tent') {
        agent.needs = applyNeedDelta(agent.needs, { comfort: 10, stimulation: 8 });
        summary = `Checked camp gear & lantern at ${entity.name}`;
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
      const dayHour = (((simTime % 86400) + 86400) % 86400) / 3600;
      const isNight = dayHour >= 21.5 || dayHour < 6.0;
      if (entity?.type === 'bed' && isNight) {
        agent.needs = applyNeedDelta(agent.needs, { energy: 35, comfort: 14 });
        return {
          ok: true,
          summary: `Eeping soundly in ${entity.name}`,
        };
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
      let cleanSummary = `Tidied up ${entity.name}`;
      if (entity.type === 'bookshelf') {
        entity.state.booksOut = 0;
        entity.state.currentBook = '';
        cleanSummary = `Put books back neatly on ${entity.name}`;
      } else if (entity.id === 'tea_table_virelia') {
        entity.state.dirtyPlates = 0;
        cleanSummary = `Tidied up empty teacups from ${entity.name}`;
      } else if (entity.id === 'food_plate') {
        entity.state.dirtyPlates = 0;
        entity.state.servings = 0;
        const sink = entities.find((e) => e.id === 'kitchen_counter');
        if (sink) {
          sink.state.lastWashedBy = agent.id;
        }
        cleanSummary = `Brought dirty plates back to the kitchen sink`;
      }
      agent.needs = applyNeedDelta(agent.needs, { comfort: 10 });
      return {
        ok: true,
        summary: cleanSummary,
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
