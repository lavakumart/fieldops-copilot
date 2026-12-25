import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
// Only this computer can connect, unless HOST says otherwise. A container needs HOST=0.0.0.0.
await app.listen(process.env.PORT ?? 3000, process.env.HOST?.trim() || '127.0.0.1');
