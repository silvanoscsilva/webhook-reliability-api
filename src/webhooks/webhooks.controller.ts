import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { Request } from 'express';
import { ProcessingService } from '../processing/processing.service';
import { isValidSignature } from './signature';

export const WEBHOOK_SECRET = Symbol('WEBHOOK_SECRET');

@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly processing: ProcessingService,
    @Inject(WEBHOOK_SECRET) private readonly secret: string | undefined,
  ) {}

  @Post(':source')
  @HttpCode(200)
  async receive(
    @Param('source') source: string,
    @Body() payload: Record<string, unknown>,
    @Headers('x-signature') signature: string | undefined,
    @Headers('x-idempotency-key') idempotencyHeader: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new BadRequestException('corpo deve ser um objeto JSON');
    }

    // A assinatura é sobre o corpo bruto: reserializar o JSON mudaria os
    // bytes (espaços, ordem das chaves) e quebraria a validação.
    if (this.secret) {
      const rawBody = req.rawBody ?? Buffer.from(JSON.stringify(payload));
      if (!isValidSignature(rawBody, signature, this.secret)) {
        throw new UnauthorizedException('assinatura inválida');
      }
    }

    const idempotencyKey =
      idempotencyHeader ??
      (typeof payload.id === 'string' ? payload.id : randomUUID());
    const type = typeof payload.type === 'string' ? payload.type : 'unknown';

    const result = await this.processing.receive({
      source,
      type,
      idempotencyKey,
      payload,
    });

    // 200 inclusive para dead_letter: o evento foi recebido e guardado;
    // responder erro faria o provedor reentregar algo que já está na DLQ.
    return {
      status: result.status,
      eventId: result.event.id,
      attempts: result.event.attempts,
    };
  }
}
