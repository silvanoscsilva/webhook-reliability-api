import { Module } from '@nestjs/common';
import { HealthController } from './health/health.controller';
import { WebhooksModule } from './webhooks/webhooks.module';

@Module({
  imports: [WebhooksModule],
  controllers: [HealthController],
})
export class AppModule {}
