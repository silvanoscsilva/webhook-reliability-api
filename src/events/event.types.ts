export type EventStatus = 'processing' | 'processed' | 'dead_letter';

export interface AttemptRecord {
  attempt: number;
  at: string;
  result: 'success' | 'failure';
  error?: string;
}

export interface WebhookEvent {
  id: string;
  source: string;
  type: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
  status: EventStatus;
  /** Tentativas do ciclo atual (zera no replay; o histórico é preservado). */
  attempts: number;
  history: AttemptRecord[];
  /** Descrição do efeito aplicado pelo handler, quando processado. */
  outcome?: string;
  createdAt: string;
  updatedAt: string;
}
