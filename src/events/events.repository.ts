import { WebhookEvent } from './event.types';

export const EVENTS_REPOSITORY = Symbol('EVENTS_REPOSITORY');

/**
 * Contrato de armazenamento dos eventos.
 * A implementação atual é em memória (zero infra para rodar/testar);
 * em produção, o mesmo contrato seria atendido por Postgres (ver README).
 */
export interface EventsRepository {
  findByIdempotencyKey(
    source: string,
    idempotencyKey: string,
  ): Promise<WebhookEvent | undefined>;
  create(event: WebhookEvent): Promise<WebhookEvent>;
  update(event: WebhookEvent): Promise<WebhookEvent>;
  findById(id: string): Promise<WebhookEvent | undefined>;
  list(): Promise<WebhookEvent[]>;
  listDeadLetters(): Promise<WebhookEvent[]>;
}
