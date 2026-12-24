import { Body, Controller, Post, Res } from '@nestjs/common';
import { IsString, Matches, MaxLength } from 'class-validator';
import type { Response } from 'express';
import { ChatService } from './chat.service.js';

export class ChatDto {
  @IsString()
  @MaxLength(1000)
  @Matches(/\S/, { message: 'Type a question first.' })
  question: string;
}

@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  /** Server-sent events: delta, reset, result and error. See ask_stream() in the AI service. */
  @Post()
  ask(@Body() body: ChatDto, @Res() response: Response) {
    return this.chat.relay(body.question, response);
  }
}
