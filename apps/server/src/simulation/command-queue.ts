import type {
  CreateEntityRequest,
  EventRule,
  PatchAgentProfileRequest,
  PatchEntityRequest,
  PathPoint,
  TriggerWorldEventRequest,
} from '@garden-house/contracts';
import type { ScheduledDecisionResult } from './agents/scheduler.js';

export type SimulationCommand =
  | { id: string; type: 'START' }
  | { id: string; type: 'PAUSE' }
  | { id: string; type: 'RESUME' }
  | { id: string; type: 'STEP' }
  | { id: string; type: 'SET_SPEED'; speedMultiplier: number }
  | { id: string; type: 'RESET' }
  | {
      id: string;
      type: 'MOVE_AGENT';
      agentId: string;
      target: PathPoint;
      mode: 'walk' | 'relocate';
    }
  | { id: string; type: 'CANCEL_TASK'; agentId: string }
  | { id: string; type: 'UPSERT_ENTITY'; payload: CreateEntityRequest }
  | { id: string; type: 'PATCH_ENTITY'; entityId: string; payload: PatchEntityRequest }
  | { id: string; type: 'DELETE_ENTITY'; entityId: string; expectedConfigVersion: number }
  | { id: string; type: 'TRIGGER_EVENT'; payload: TriggerWorldEventRequest }
  | { id: string; type: 'UPSERT_RULE'; rule: EventRule }
  | { id: string; type: 'DECISION_RESULT'; result: ScheduledDecisionResult; trigger: string }
  | { id: string; type: 'MID_TASK_REPLY'; result: ScheduledDecisionResult; recipientId: string }
  | { id: string; type: 'PATCH_AGENT_PROFILE'; agentId: string; payload: PatchAgentProfileRequest }
  | { id: string; type: 'SEND_OPERATOR_MESSAGE'; agentId: string; text: string; senderName: string };

export interface CommandRecord {
  id: string;
  type: SimulationCommand['type'];
  status: 'ACCEPTED' | 'COMPLETED' | 'FAILED' | 'REJECTED';
  error?: string;
  result?: unknown;
  createdAt: string;
  finishedAt?: string;
}

export class CommandQueue {
  private readonly queue: SimulationCommand[] = [];
  private readonly records = new Map<string, CommandRecord>();
  private readonly maxQueueSize: number;

  constructor(maxQueueSize = 200) {
    this.maxQueueSize = maxQueueSize;
  }

  enqueue(cmd: SimulationCommand): CommandRecord {
    if (this.queue.length >= this.maxQueueSize) {
      const rejected: CommandRecord = {
        id: cmd.id,
        type: cmd.type,
        status: 'REJECTED',
        error: 'Command queue capacity reached',
        createdAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
      };
      this.records.set(cmd.id, rejected);
      return rejected;
    }

    const record: CommandRecord = {
      id: cmd.id,
      type: cmd.type,
      status: 'ACCEPTED',
      createdAt: new Date().toISOString(),
    };
    this.records.set(cmd.id, record);
    this.queue.push(cmd);
    return record;
  }

  drain(limit = 50): SimulationCommand[] {
    return this.queue.splice(0, limit);
  }

  markCompleted(id: string, result?: unknown): void {
    const rec = this.records.get(id);
    if (rec) {
      rec.status = 'COMPLETED';
      rec.result = result;
      rec.finishedAt = new Date().toISOString();
    }
  }

  markFailed(id: string, status: 'FAILED' | 'REJECTED', error: string): void {
    const rec = this.records.get(id);
    if (rec) {
      rec.status = status;
      rec.error = error;
      rec.finishedAt = new Date().toISOString();
    }
  }

  getRecord(id: string): CommandRecord | undefined {
    return this.records.get(id);
  }
}
