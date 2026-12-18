import { Injectable } from '@nestjs/common';

export interface HandlerContext {
  /** Número da tentativa contando todos os ciclos (inclui replay). */
  attempt: number;
  source: string;
  eventId: string;
}

/** Um handler aplica o efeito do evento e devolve uma descrição do resultado. */
export type WebhookHandler = (
  payload: Record<string, unknown>,
  context: HandlerContext,
) => Promise<string>;

/**
 * Registro de handlers por tipo de evento.
 * Os handlers abaixo são de demonstração: registram o efeito que seria
 * aplicado (ex.: baixar uma cobrança) sem tocar em nenhum sistema real.
 *
 * Para demonstrar retry/DLQ, o payload aceita:
 * - simulateFailure: true        -> o handler sempre lança erro
 * - simulateFailureTimes: N      -> lança erro nas N primeiras tentativas
 */
@Injectable()
export class HandlerRegistry {
  private readonly handlers = new Map<string, WebhookHandler>();

  constructor() {
    this.register('payment.received', demoHandler('pagamento baixado'));
    this.register('payment.overdue', demoHandler('cobrança marcada como vencida'));
    this.register('subscription.deleted', demoHandler('assinatura cancelada'));
  }

  register(type: string, handler: WebhookHandler): void {
    this.handlers.set(type, handler);
  }

  get(type: string): WebhookHandler | undefined {
    return this.handlers.get(type);
  }
}

function demoHandler(effect: string): WebhookHandler {
  return async (payload, context) => {
    const failTimes = payload.simulateFailureTimes;
    if (payload.simulateFailure === true) {
      throw new Error('falha simulada (simulateFailure=true)');
    }
    if (typeof failTimes === 'number' && context.attempt <= failTimes) {
      throw new Error(`falha simulada ${context.attempt}/${failTimes}`);
    }
    return effect;
  };
}
