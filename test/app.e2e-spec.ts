import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHmac } from 'crypto';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

const SECRET = 'segredo-de-teste';

function sign(body: string): string {
  return createHmac('sha256', SECRET).update(body).digest('hex');
}

describe('webhook-reliability-api (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    process.env.WEBHOOK_SECRET = SECRET;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication({ rawBody: true });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    delete process.env.WEBHOOK_SECRET;
  });

  it('GET /health responde ok', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('POST /webhooks/:source com assinatura válida processa o evento', async () => {
    const body = JSON.stringify({
      id: 'evt_e2e_1',
      type: 'payment.received',
      amount: 1990,
    });
    const res = await request(app.getHttpServer())
      .post('/webhooks/gateway')
      .set('Content-Type', 'application/json')
      .set('x-signature', sign(body))
      .send(body)
      .expect(200);

    expect(res.body.status).toBe('processed');
    expect(res.body.eventId).toBeDefined();

    const event = await request(app.getHttpServer())
      .get(`/events/${res.body.eventId}`)
      .expect(200);
    expect(event.body.status).toBe('processed');
    expect(event.body.outcome).toBe('pagamento baixado');
  });

  it('reentrega do mesmo evento retorna duplicate sem reprocessar', async () => {
    const body = JSON.stringify({ id: 'evt_e2e_1', type: 'payment.received' });
    const res = await request(app.getHttpServer())
      .post('/webhooks/gateway')
      .set('Content-Type', 'application/json')
      .set('x-signature', sign(body))
      .send(body)
      .expect(200);

    expect(res.body.status).toBe('duplicate');
  });

  it('assinatura inválida retorna 401', async () => {
    const body = JSON.stringify({ id: 'evt_e2e_2', type: 'payment.received' });
    await request(app.getHttpServer())
      .post('/webhooks/gateway')
      .set('Content-Type', 'application/json')
      .set('x-signature', 'assinatura-errada')
      .send(body)
      .expect(401);
  });

  it('evento que sempre falha vai para a DLQ e pode ser reprocessado', async () => {
    const body = JSON.stringify({
      id: 'evt_e2e_3',
      type: 'payment.overdue',
      simulateFailureTimes: 3,
    });
    const res = await request(app.getHttpServer())
      .post('/webhooks/gateway')
      .set('Content-Type', 'application/json')
      .set('x-signature', sign(body))
      .send(body)
      .expect(200);
    expect(res.body.status).toBe('dead_letter');

    const deadLetters = await request(app.getHttpServer())
      .get('/dead-letters')
      .expect(200);
    expect(deadLetters.body.map((e: { id: string }) => e.id)).toContain(
      res.body.eventId,
    );

    const replay = await request(app.getHttpServer())
      .post(`/dead-letters/${res.body.eventId}/replay`)
      .expect(200);
    expect(replay.body.status).toBe('processed');
  });
});
