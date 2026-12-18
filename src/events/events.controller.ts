import {
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { EVENTS_REPOSITORY, EventsRepository } from './events.repository';
import { ProcessingService } from '../processing/processing.service';

@Controller()
export class EventsController {
  constructor(
    @Inject(EVENTS_REPOSITORY) private readonly events: EventsRepository,
    private readonly processing: ProcessingService,
  ) {}

  @Get('events')
  listEvents() {
    return this.events.list();
  }

  @Get('events/:id')
  async getEvent(@Param('id') id: string) {
    const event = await this.events.findById(id);
    if (!event) throw new NotFoundException('evento não encontrado');
    return event;
  }

  @Get('dead-letters')
  listDeadLetters() {
    return this.events.listDeadLetters();
  }

  @Post('dead-letters/:id/replay')
  @HttpCode(200)
  async replay(@Param('id') id: string) {
    const existing = await this.events.findById(id);
    if (!existing) throw new NotFoundException('evento não encontrado');
    if (existing.status !== 'dead_letter') {
      throw new ConflictException('evento não está na dead-letter queue');
    }
    const event = await this.processing.replay(id);
    return { status: event?.status, event };
  }
}
