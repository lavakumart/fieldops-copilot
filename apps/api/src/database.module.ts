import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import pg from 'pg';
import { databaseUrl } from './config.js';

@Global()
@Module({
  providers: [
    {
      provide: pg.Pool,
      useFactory: () => {
        const pool = new pg.Pool({ connectionString: databaseUrl() });
        // Without a listener, a dropped idle connection would stop the server.
        pool.on('error', (error) => console.error('Database connection lost:', error.message));
        return pool;
      },
    },
  ],
  exports: [pg.Pool],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(pg.Pool) private readonly pool: pg.Pool) {}

  async onApplicationShutdown() {
    await this.pool.end();
  }
}
