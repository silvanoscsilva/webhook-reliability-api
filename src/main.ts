import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  // rawBody: true expõe o corpo bruto, necessário para validar o HMAC.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`webhook-reliability-api ouvindo na porta ${port}`);
}

void bootstrap();
