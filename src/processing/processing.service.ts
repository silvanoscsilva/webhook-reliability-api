import { Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { WebhookEvent } from '../events/event.types';
import {
  EVENTS_REPOSITORY,
  EventsRepository,
} from '../events/events.repository';
import { HandlerRegistry } from './handler.registry';

export const DELAY_FN = Symbol('DELAY_FN');
export const RETRY_OPTIONS = Symbol('RETRY_OPTIONS');

export type DelayFn = (ms: number) => Promise<void>;

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
}

export interface ReceiveInput {
  source: string;
  type: string;
  idempotencyKey: string;
  payload: Record<string, unknown>;
}

export interface ReceiveResult {
  status: 'processed' | 'dead_letter' | 'duplicate';
  event: WebhookEvent;
}

@Injectable()
export class ProcessingService {
  constructor(
    @Inject(EVENTS_REPOSITORY)
    private readonly events: EventsRepository,
    private readonly handlers: HandlerRegistry,
    @Inject(DELAY_FN) private readonly delay: DelayFn,
    @Inject(RETRY_OPTIONS) private readonly retry: RetryOptions,
  ) {}

  async receive(input: ReceiveInput): Promise<ReceiveResult> {
    // Idempotência antes de qualquer efeito: se a chave já existe, é uma
    // reentrega do provedor — confirma o recebimento sem reprocessar.
    const existing = await this.events.findByIdempotencyKey(
      input.source,
      input.idempotencyKey,
    );
    if (existing) {
      return { status: 'duplicate', event: existing };
    }

    const now = new Date().toISOString();
    const event: WebhookEvent = {
      id: randomUUID(),
      source: input.source,
      type: input.type,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      status: 'processing',
      attempts: 0,
      history: [],
      createdAt: now,
      updatedAt: now,
    };
    // O evento é gravado antes de processar: se o processo cair no meio,
    // sobra o registro para investigar/reprocessar em vez de sumir.
    await this.events.create(event);

    const status = await this.runWithRetry(event);
    return { status, event };
  }

  /** Reprocessa um evento da dead-letter queue, preservando o histórico. */
  async replay(eventId: string): Promise<WebhookEvent | undefined> {
    const event = await this.events.findById(eventId);
    if (!event || event.status !== 'dead_letter') {
      return undefined;
    }
    event.status = 'processing';
    event.attempts = 0;
    await this.events.update(event);
    await this.runWithRetry(event);
    return event;
  }

  private async runWithRetry(
    event: WebhookEvent,
  ): Promise<'processed' | 'dead_letter'> {
    const handler = this.handlers.get(event.type);

    for (let attempt = 1; attempt <= this.retry.maxAttempts; attempt++) {
      event.attempts = attempt;
      try {
        event.outcome = handler
          ? await handler(event.payload, {
              // Conta tentativas de todos os ciclos (replay continua a conta).
              attempt: event.history.length + 1,
              source: event.source,
              eventId: event.id,
            })
          : 'sem handler registrado; evento apenas registrado';
        event.status = 'processed';
        event.history.push({
          attempt: event.history.length + 1,
          at: new Date().toISOString(),
          result: 'success',
        });
        await this.events.update(event);
        return 'processed';
      } catch (error) {
        event.history.push({
          attempt: event.history.length + 1,
          at: new Date().toISOString(),
          result: 'failure',
          error: error instanceof Error ? error.message : String(error),
        });
        await this.events.update(event);

        if (attempt < this.retry.maxAttempts) {
          // Backoff exponencial: base, 2x base, 4x base...
          await this.delay(this.retry.baseDelayMs * 2 ** (attempt - 1));
        }
      }
    }

    // Esgotou as tentativas: vai para a dead-letter queue para replay manual,
    // em vez de ser descartado ou travar a fila de eventos novos.
    event.status = 'dead_letter';
    await this.events.update(event);
    return 'dead_letter';
  }
}
