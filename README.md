# webhook-reliability-api

API em **NestJS + TypeScript** para receber webhooks de forma confiável: validação de assinatura HMAC, idempotência, retry com backoff exponencial e dead-letter queue (DLQ) com replay manual.

> **Transparência:** este é um projeto de estudo/portfólio. Ele nasceu de um problema real que enfrentei trabalhando com integrações de pagamento — webhooks que falhavam no meio do processamento ou chegavam duplicados — mas foi reconstruído do zero, de forma genérica, sem nenhum dado, código ou nome de empresa. Não é um sistema em produção; os handlers são de demonstração e o armazenamento é em memória.

## O problema

Quem integra com gateway de pagamento conhece o roteiro:

- O provedor entrega o mesmo evento **mais de uma vez** (retry dele, timeout nosso) — e sem idempotência, o efeito é aplicado duas vezes: cobrança baixada em dobro, assinatura renovada duas vezes.
- O processamento **falha no meio** (banco fora do ar por 30 segundos, deadlock, timeout) — e sem retry + registro do evento, o pagamento some: o dinheiro entrou, o sistema não sabe.
- Alguém forja uma chamada para o endpoint público — sem validar a **assinatura**, qualquer um "confirma" um pagamento.

Esta API trata os três: assinatura HMAC-SHA256, chave de idempotência verificada antes de qualquer efeito, e retry com backoff que, ao esgotar, guarda o evento numa DLQ para replay manual em vez de descartá-lo.

## Arquitetura

```mermaid
flowchart LR
    P[Provedor] -->|POST /webhooks/:source| C[WebhooksController]
    C -->|1. valida HMAC| C
    C --> S[ProcessingService]
    S -->|2. chave já existe?| R[(EventsRepository)]
    S -->|duplicate: 200 sem reprocessar| P
    S -->|3. grava evento| R
    S --> H[HandlerRegistry]
    H -->|sucesso| OK[status: processed]
    H -->|erro| RT{retry até 3x<br/>backoff exponencial}
    RT -->|esgotou| DLQ[status: dead_letter]
    DLQ -->|POST /dead-letters/:id/replay| S
```

Estrutura:

```
src/
  webhooks/     controller de entrada + validação de assinatura
  processing/   ProcessingService (idempotência, retry, DLQ, replay)
                HandlerRegistry (handlers por tipo de evento)
  events/       tipos, interface do repositório, implementação em memória,
                endpoints de consulta
  health/       GET /health
test/           testes e2e com supertest
docs/decisoes.md  registros de decisão (ADRs)
```

O armazenamento fica atrás da interface `EventsRepository`, com uma implementação **em memória**: o projeto roda e os testes passam com zero infraestrutura. A troca por Postgres não muda o serviço de processamento (ver roadmap).

## Como rodar

Requer Node 22+.

```bash
npm install
cp .env.example .env   # ajuste o WEBHOOK_SECRET se quiser validar assinatura
npm run start:dev
```

Ou com Docker:

```bash
docker build -t webhook-reliability-api .
docker run -p 3000:3000 -e WEBHOOK_SECRET=meu-segredo webhook-reliability-api
```

Variáveis de ambiente:

| Variável         | Descrição                                                                 |
| ---------------- | ------------------------------------------------------------------------- |
| `PORT`           | Porta HTTP (padrão `3000`)                                                |
| `WEBHOOK_SECRET` | Segredo do HMAC. Se vazio, a validação de assinatura fica desligada (só para estudo local) |

## Endpoints

| Método | Rota                          | Descrição                                             |
| ------ | ----------------------------- | ----------------------------------------------------- |
| GET    | `/health`                     | Status da API                                         |
| POST   | `/webhooks/:source`           | Recebe um evento (ver abaixo)                         |
| GET    | `/events`                     | Lista os eventos recebidos (log de eventos)           |
| GET    | `/events/:id`                 | Detalhe de um evento, com tentativas e histórico      |
| GET    | `/dead-letters`               | Eventos que esgotaram as tentativas                   |
| POST   | `/dead-letters/:id/replay`    | Reprocessa um evento da DLQ                           |

### Recebendo um webhook

Headers:

- `x-signature`: HMAC-SHA256 (hex) do corpo bruto, usando o `WEBHOOK_SECRET`. Aceita prefixo `sha256=`. Assinatura inválida → `401`.
- `x-idempotency-key` (opcional): chave de idempotência. Sem ela, usa o `id` do payload.

Corpo: JSON com `id` e `type`. Tipos com handler de demonstração: `payment.received`, `payment.overdue`, `subscription.deleted`. Tipo desconhecido é registrado e confirmado, sem efeito.

Resposta (`200`): `{ "status": "processed" | "dead_letter" | "duplicate", "eventId": "...", "attempts": 1 }`

- `duplicate`: a chave já existia — reentrega confirmada **sem reprocessar**.
- `dead_letter`: falhou nas 3 tentativas e foi guardado para replay. Responde `200` mesmo assim, porque o evento foi recebido e está seguro na DLQ; responder erro faria o provedor reentregar algo que já guardamos.

### Exemplos com curl

Sem assinatura (servidor sem `WEBHOOK_SECRET`):

```bash
curl -X POST http://localhost:3000/webhooks/gateway \
  -H 'Content-Type: application/json' \
  -d '{"id":"evt_1","type":"payment.received","amount":1990}'
# {"status":"processed","eventId":"...","attempts":1}

# Reentrega do mesmo evento:
curl -X POST http://localhost:3000/webhooks/gateway \
  -H 'Content-Type: application/json' \
  -d '{"id":"evt_1","type":"payment.received","amount":1990}'
# {"status":"duplicate","eventId":"...","attempts":1}
```

Com assinatura HMAC (servidor com `WEBHOOK_SECRET=meu-segredo`):

```bash
BODY='{"id":"evt_2","type":"payment.received","amount":1990}'
SIG=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac 'meu-segredo' | awk '{print $2}')

curl -X POST http://localhost:3000/webhooks/gateway \
  -H 'Content-Type: application/json' \
  -H "x-signature: $SIG" \
  -d "$BODY"
```

A mesma assinatura com Node:

```bash
node -e "console.log(require('crypto').createHmac('sha256','meu-segredo').update(process.argv[1]).digest('hex'))" "$BODY"
```

Simulando falha, DLQ e replay (os handlers de demonstração aceitam `simulateFailure: true` para sempre falhar, ou `simulateFailureTimes: N` para falhar nas N primeiras tentativas):

```bash
# Falha nas 3 tentativas -> dead_letter
curl -X POST http://localhost:3000/webhooks/gateway \
  -H 'Content-Type: application/json' \
  -d '{"id":"evt_3","type":"payment.overdue","simulateFailureTimes":3}'

curl http://localhost:3000/dead-letters

# Replay: agora o handler funciona e o evento é processado
curl -X POST http://localhost:3000/dead-letters/<eventId>/replay
```

## Decisões técnicas

Resumo; o detalhe está em [docs/decisoes.md](docs/decisoes.md).

- **Idempotência antes do processamento:** a chave é consultada (e o evento, gravado) antes de qualquer efeito. Reentrega vira `duplicate`, nunca um segundo efeito.
- **Assinatura sobre o corpo bruto:** validar HMAC sobre o JSON reserializado quebraria com espaços/ordem de chaves; a API usa `rawBody` e comparação em tempo constante (`timingSafeEqual`).
- **Retry curto com backoff exponencial** (3 tentativas, 200ms → 400ms) cobre falhas transitórias sem segurar a requisição por muito tempo. A função de delay é injetável, então os testes rodam instantaneamente e ainda verificam os tempos de backoff.
- **DLQ com replay manual:** o que esgota as tentativas não é descartado nem bloqueia eventos novos; fica visível em `/dead-letters` com histórico completo das tentativas.
- **Repositório atrás de interface:** memória hoje, Postgres amanhã, sem tocar na regra de processamento.

## Testes

```bash
npm test          # unitários: idempotência, retry, DLQ, replay
npm run test:e2e  # HTTP de ponta a ponta: health, webhook válido,
                  # duplicado, assinatura inválida (401), DLQ + replay
npm run build
```

O CI (`.github/workflows/ci.yml`) roda testes e build a cada push/PR.

## Roadmap (não implementado)

O que eu faria para levar isto a produção, em ordem:

1. **Persistência real:** `EventsRepository` em Postgres (Sequelize), com índice único em `(source, idempotency_key)` — é o banco, e não só a aplicação, garantindo a idempotência sob concorrência.
2. **Processamento assíncrono:** responder `202` rápido e processar via fila (BullMQ/Redis), com o retry e a DLQ da própria fila. Hoje o processamento é síncrono de propósito, para o projeto caber numa leitura só (ver ADR-002).
3. **Segredo por fonte:** um `WEBHOOK_SECRET` por `:source`, com rotação.
4. **Observabilidade:** logs estruturados por `eventId`, métrica de eventos em DLQ e alerta quando a DLQ cresce.
5. **Retenção:** expurgo/arquivamento de eventos antigos já processados.

## Licença

MIT
