import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import pg from 'pg';
import { Public } from './auth/auth.guard.js';

@Controller('health')
export class HealthController {
  constructor(@Inject(pg.Pool) private readonly pool: pg.Pool) {}

  /** For container health checks. Fails until the database is reachable and the migrations have run. */
  @Public()
  @Get()
  async check() {
    try {
      await this.pool.query('SELECT agent_run FROM work_orders LIMIT 0');
    } catch {
      throw new ServiceUnavailableException('The database is not ready.');
    }
    return { status: 'ok' };
  }
}
