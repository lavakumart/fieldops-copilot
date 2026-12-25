import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { AuthModule } from './auth/auth.module.js';
import { ChatModule } from './chat/chat.module.js';
import { DatabaseModule } from './database.module.js';
import { HealthController } from './health.controller.js';
import { WorkOrdersModule } from './work-orders/work-orders.module.js';

@Module({
  imports: [DatabaseModule, AuthModule, ChatModule, WorkOrdersModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_PIPE, useValue: new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }) },
  ],
})
export class AppModule {}
