import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { AgentService } from './agent.service.js';
import { EquipmentController, WorkOrdersController } from './work-orders.controller.js';
import { WorkOrdersService } from './work-orders.service.js';

@Module({
  imports: [AuthModule],
  controllers: [EquipmentController, WorkOrdersController],
  providers: [WorkOrdersService, AgentService],
})
export class WorkOrdersModule {}
