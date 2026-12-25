import { Body, Controller, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { AgentAllowed, CurrentUser, Roles, type TokenPayload } from '../auth/auth.guard.js';
import { WorkOrdersService } from './work-orders.service.js';

const PRIORITIES = ['low', 'medium', 'high'] as const;
export type Priority = (typeof PRIORITIES)[number];

export class CitationDto {
  @IsString()
  @MaxLength(255)
  file: string;

  @IsInt()
  @Min(1)
  page: number;

  @IsString()
  @MaxLength(2000)
  quote: string;
}

export class CreateWorkOrderDto {
  /** The tag, for example P-101. */
  @IsString()
  @MaxLength(50)
  equipment: string;

  @IsString()
  @MaxLength(4000)
  @Matches(/\S/, { message: 'Describe the task.' })
  task: string;

  @IsIn(PRIORITIES)
  priority: Priority;

  /** Why the work is suggested. [1] refers to the first citation. */
  @IsString()
  @MaxLength(4000)
  @Matches(/\S/, { message: 'Say why the work is needed.' })
  rationale: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'A work order needs at least one source from the manuals.' })
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CitationDto)
  citations: CitationDto[];
}

export class DraftDto {
  @IsString()
  @MaxLength(50)
  equipment: string;

  @IsString()
  @MaxLength(1000)
  @Matches(/\S/, { message: 'Describe the problem.' })
  problem: string;
}

/** Every change names the version the user was looking at. */
export class VersionDto {
  @IsInt()
  @Min(1)
  version: number;
}

export class EditWorkOrderDto extends VersionDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  equipment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Matches(/\S/, { message: 'Describe the task.' })
  task?: string;

  @IsOptional()
  @IsIn(PRIORITIES)
  priority?: Priority;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Matches(/\S/, { message: 'Say why the work is needed.' })
  rationale?: string;

  /** Replaces all citations. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'A work order needs at least one source from the manuals.' })
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => CitationDto)
  citations?: CitationDto[];
}

export class RejectWorkOrderDto extends VersionDto {
  @IsString()
  @MaxLength(2000)
  @Matches(/\S/, { message: 'Give a reason for the rejection.' })
  reason: string;
}

@Controller('equipment')
export class EquipmentController {
  constructor(private readonly workOrders: WorkOrdersService) {}

  @Get()
  list() {
    return this.workOrders.equipment();
  }
}

/** @Roles reads the token. The service checks the role again in the database: see WorkOrdersService. */
@Controller('work-orders')
export class WorkOrdersController {
  constructor(private readonly workOrders: WorkOrdersService) {}

  @Get()
  list(@CurrentUser() user: TokenPayload) {
    return this.workOrders.list(user.sub);
  }

  @AgentAllowed()
  @Get(':id')
  get(@CurrentUser() user: TokenPayload, @Param('id') id: string) {
    return this.workOrders.get(user.sub, id);
  }

  @AgentAllowed()
  @Roles('technician')
  @Post()
  create(@CurrentUser() user: TokenPayload, @Body() body: CreateWorkOrderDto) {
    return this.workOrders.create(user, body);
  }

  /** Asks the agent for a draft. The answer holds the work order, or a message saying why there is none. */
  @Roles('technician')
  @Post('draft')
  draft(@CurrentUser() user: TokenPayload, @Body() body: DraftDto) {
    return this.workOrders.draft(user.sub, body.equipment, body.problem.trim());
  }

  /** Asks the agent to revise its rejected draft, using the supervisor's reason. */
  @Post(':id/revise')
  @HttpCode(200)
  revise(@CurrentUser() user: TokenPayload, @Param('id') id: string, @Body() body: VersionDto) {
    return this.workOrders.revise(user.sub, id, body.version);
  }

  @AgentAllowed()
  @Patch(':id')
  edit(@CurrentUser() user: TokenPayload, @Param('id') id: string, @Body() body: EditWorkOrderDto) {
    return this.workOrders.edit(user, id, body);
  }

  @Post(':id/submit')
  @HttpCode(200)
  submit(@CurrentUser() user: TokenPayload, @Param('id') id: string, @Body() body: VersionDto) {
    return this.workOrders.submit(user.sub, id, body.version);
  }

  @Roles('supervisor')
  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: TokenPayload, @Param('id') id: string, @Body() body: VersionDto) {
    return this.workOrders.decide(user.sub, id, body.version, 'approved');
  }

  @Roles('supervisor')
  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: TokenPayload, @Param('id') id: string, @Body() body: RejectWorkOrderDto) {
    return this.workOrders.decide(user.sub, id, body.version, 'rejected', body.reason.trim());
  }
}
