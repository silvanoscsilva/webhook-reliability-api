# Decisões técnicas (ADRs)

Registros curtos das decisões que moldaram este projeto: contexto, decisão e consequências.

## ADR-001 — Idempotência verificada antes do processamento

**Contexto.** Provedores de webhook entregam o mesmo evento mais de uma vez: retry do provedor, timeout da nossa resposta, reenvio manual no painel. Se o efeito (baixar cobrança, renovar assinatura) for aplicado a cada entrega, o sistema cobra/renova em dobro.

**Decisão.** Cada evento tem uma chave de idempotência (`x-idempotency-key` ou o `id` do payload), escopada pela fonte. Antes de qualquer efeito, o `ProcessingService` consulta a chave: se já existe, responde `200 { status: "duplicate" }` sem chamar o handler. Se não existe, grava o evento primeiro (status `processing`) e só depois processa.

**Consequências.**

- Reentrega é inofensiva e barata — e responder `200` faz o provedor parar de reentregar.
- Gravar antes de processar significa que uma queda no meio deixa registro do evento, em vez de ele sumir sem rastro.
- Limitação conhecida: na implementação em memória, duas entregas simultâneas da mesma chave poderiam passar pela consulta ao mesmo tempo. Em produção, quem fecha essa corrida é um índice único `(source, idempotency_key)` no banco (roadmap do README) — a checagem na aplicação é a primeira linha, não a garantia final.

## ADR-002 — Processar de forma síncrona (e o trade-off com ack rápido)

**Contexto.** A prática comum em produção é responder rápido (`202 Accepted`) e processar depois, via fila: o provedor não espera nosso banco, picos de eventos são absorvidos pela fila e o retry fica com a infraestrutura de filas. A alternativa é processar dentro da própria requisição e responder com o resultado.

**Decisão.** Neste projeto, o processamento é **síncrono**: a resposta já diz se o evento foi `processed`, caiu em `dead_letter` ou era `duplicate`. O retry é curto (3 tentativas, backoff de 200ms/400ms) para não segurar a requisição.

**Por quê, honestamente.** É um projeto de estudo: síncrono mantém o fluxo inteiro legível num serviço só, sem exigir Redis/fila para rodar, e deixa o comportamento observável na resposta — ótimo para demonstrar e testar. Não é o que eu faria com volume real: requisição segurada por retry vira timeout no provedor, que reentrega, que gera mais carga — exatamente o ciclo que a idempotência precisa absorver.

**Consequências.**

- Simplicidade e testabilidade agora; o desenho já separa recepção (`WebhooksController`) de processamento (`ProcessingService`), então mover o processamento para um worker de fila (BullMQ) depois é trocar quem chama o serviço, não reescrever a regra.
- O ack de `dead_letter` é `200`: o evento foi recebido e guardado. Responder erro pediria reentrega de algo que já está na DLQ.

## ADR-003 — Dead-letter queue com replay manual

**Contexto.** Quando o retry esgota, há três saídas ruins: descartar o evento (perde pagamento), tentar para sempre (trava recursos e esconde o problema) ou devolver erro ao provedor indefinidamente (ele desiste em algum momento, e o evento some do mesmo jeito).

**Decisão.** O evento que esgota as tentativas muda para `dead_letter`, com payload, número de tentativas e histórico completo (horário e erro de cada tentativa). Ele fica consultável em `GET /dead-letters` e pode ser reprocessado com `POST /dead-letters/:id/replay`, que roda um novo ciclo de tentativas preservando o histórico anterior.

**Consequências.**

- Nada é perdido em silêncio: falha permanente vira item visível de trabalho, não log esquecido.
- Replay é manual de propósito: se o handler falhou por bug ou dado inválido, reprocessar automaticamente só repetiria o erro. O fluxo esperado é corrigir a causa e então dar replay.
- Replay continua idempotente no efeito porque o handler só roda para eventos que nunca concluíram; um evento `processed` não aceita replay (`409`).
- Em produção, faltaria alerta sobre crescimento da DLQ e política de retenção — estão no roadmap.
