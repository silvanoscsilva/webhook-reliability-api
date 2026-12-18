import { InMemoryEventsRepository } from '../events/in-memory-events.repository';
import { HandlerRegistry } from './handler.registry';
import { ProcessingService } from './processing.service';

function makeService() {
  const events = new InMemoryEventsRepository();
  const handlers = new HandlerRegistry();
  const delays: number[] = [];
  const service = new ProcessingService(
    events,
    handlers,
    async (ms) => {
      delays.push(ms); // delay injetável: teste não espera de verdade
    },
    { maxAttempts: 3, baseDelayMs: 100 },
  );
  return { events, handlers, delays, service };
}

const payment = {
  source: 'gateway',
  type: 'payment.received',
  idempotencyKey: 'evt_1',
  payload: { id: 'evt_1', type: 'payment.received' },
};

describe('ProcessingService', () => {
  it('processa um evento válido e registra o resultado', async () => {
    const { service } = makeService();
    const result = await service.receive(payment);

    expect(result.status).toBe('processed');
    expect(result.event.attempts).toBe(1);
    expect(result.event.outcome).toBe('pagamento baixado');
    expect(result.event.history).toHaveLength(1);
  });

  it('idempotência: reentrega com a mesma chave não reprocessa', async () => {
    const { service, handlers } = makeService();
    const handler = jest.fn(async () => 'ok');
    handlers.register('payment.received', handler);

    const first = await service.receive(payment);
    const second = await service.receive(payment);

    expect(first.status).toBe('processed');
    expect(second.status).toBe('duplicate');
    expect(second.event.id).toBe(first.event.id);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('retry com backoff exponencial até conseguir', async () => {
    const { service, delays } = makeService();
    const result = await service.receive({
      ...payment,
      payload: { ...payment.payload, simulateFailureTimes: 2 },
    });

    expect(result.status).toBe('processed');
    expect(result.event.attempts).toBe(3);
    expect(delays).toEqual([100, 200]);
    expect(result.event.history.map((h) => h.result)).toEqual([
      'failure',
      'failure',
      'success',
    ]);
  });

  it('esgota as tentativas e manda para a dead-letter queue', async () => {
    const { service, events, delays } = makeService();
    const result = await service.receive({
      ...payment,
      payload: { ...payment.payload, simulateFailure: true },
    });

    expect(result.status).toBe('dead_letter');
    expect(result.event.attempts).toBe(3);
    expect(delays).toEqual([100, 200]);
    const deadLetters = await events.listDeadLetters();
    expect(deadLetters.map((e) => e.id)).toEqual([result.event.id]);
  });

  it('replay de dead-letter processa e preserva o histórico', async () => {
    const { service } = makeService();
    const failed = await service.receive({
      ...payment,
      // Falha nas 3 tentativas do primeiro ciclo; no replay, funciona.
      payload: { ...payment.payload, simulateFailureTimes: 3 },
    });
    expect(failed.status).toBe('dead_letter');

    const replayed = await service.replay(failed.event.id);

    expect(replayed?.status).toBe('processed');
    expect(replayed?.attempts).toBe(1);
    expect(replayed?.history).toHaveLength(4);
    expect(replayed?.history[3].result).toBe('success');
  });

  it('replay de evento que não está na DLQ retorna undefined', async () => {
    const { service } = makeService();
    const ok = await service.receive(payment);
    await expect(service.replay(ok.event.id)).resolves.toBeUndefined();
    await expect(service.replay('nao-existe')).resolves.toBeUndefined();
  });

  it('tipo sem handler é registrado sem falhar', async () => {
    const { service } = makeService();
    const result = await service.receive({
      source: 'gateway',
      type: 'invoice.created',
      idempotencyKey: 'evt_2',
      payload: { id: 'evt_2', type: 'invoice.created' },
    });
    expect(result.status).toBe('processed');
    expect(result.event.outcome).toContain('sem handler');
  });
});
