import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

const PORT = 3000;

const app = await NestFactory.create(AppModule);
app.enableShutdownHooks();
await app.listen(PORT);
