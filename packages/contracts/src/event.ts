export type EventSourceType = 'AGENT' | 'OPERATOR' | 'RULE' | 'SYSTEM' | 'FIXTURE';

export interface WorldEvent {
  id: string;
  runId: string;
  seq: number;
  type: string;
  simTime: number;
  wallTime: string;
  source: {
    type: EventSourceType;
    id?: string;
  };
  correlationId?: string;
  causationId?: string;
  worldRevision: number;
  schemaVersion: 1;
  payload: Record<string, unknown>;
}
