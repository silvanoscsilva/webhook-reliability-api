import { Injectable } from '@nestjs/common';
import { WebhookEvent } from './event.types';
import { EventsRepository } from './events.repository';

@Injectable()
export class InMemoryEventsRepository implements EventsRepository {
  private readonly events = new Map<string, WebhookEvent>();

  async findByIdempotencyKey(
    source: string,
    idempotencyKey: string,
  ): Promise<WebhookEvent | undefined> {
    for (const event of this.events.values()) {
      if (event.source === source && event.idempotencyKey === idempotencyKey) {
        return event;
      }
    }
    return undefined;
  }

  async create(event: WebhookEvent): Promise<WebhookEvent> {
    this.events.set(event.id, event);
    return event;
  }

  async update(event: WebhookEvent): Promise<WebhookEvent> {
    event.updatedAt = new Date().toISOString();
    this.events.set(event.id, event);
    return event;
  }

  async findById(id: string): Promise<WebhookEvent | undefined> {
    return this.events.get(id);
  }

  async list(): Promise<WebhookEvent[]> {
    return [...this.events.values()].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
  }

  async listDeadLetters(): Promise<WebhookEvent[]> {
    return (await this.list()).filter((e) => e.status === 'dead_letter');
  }
}
