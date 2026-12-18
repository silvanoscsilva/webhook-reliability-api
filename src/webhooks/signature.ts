import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Valida a assinatura HMAC-SHA256 (hex) do corpo bruto da requisição.
 * Aceita o prefixo opcional "sha256=", como alguns provedores enviam.
 * A comparação é em tempo constante para não vazar a assinatura por timing.
 */
export function isValidSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string,
): boolean {
  if (!signatureHeader) return false;
  const provided = signatureHeader.replace(/^sha256=/, '').trim();
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');

  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(providedBuf, expectedBuf);
}
