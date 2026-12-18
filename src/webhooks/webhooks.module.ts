import { Module } from '@nestjs/common';
import { EventsController } from '../events/events.controller';
import { EVENTS_REPOSITORY } from '../events/events.repository';
import { InMemoryEventsRepository } from '../events/in-memory-events.repository';
import { HandlerRegistry } from '../processing/handler.registry';
import {
  DELAY_FN,
  ProcessingService,
  RETRY_OPTIONS,
} from '../processing/processing.service';
import { WEBHOOK_SECRET, WebhooksController } from './webhooks.controller';

@Module({
  controllers: [WebhooksController, EventsController],
  providers: [
    ProcessingService,
    HandlerRegistry,
    { provide: EVENTS_REPOSITORY, useClass: InMemoryEventsRepository },
    {
      provide: DELAY_FN,
      useValue: (ms: number) =>
        new Promise<void>((resolve) => setTimeout(resolve, ms)),
    },
    {
      provide: RETRY_OPTIONS,
      useValue: { maxAttempts: 3, baseDelayMs: 200 },
    },
    {
      provide: WEBHOOK_SECRET,
      useFactory: () => process.env.WEBHOOK_SECRET || undefined,
    },
  ],
})
export class WebhooksModule {}
