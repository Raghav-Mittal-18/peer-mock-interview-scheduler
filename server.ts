import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { loadConfig } from './server/env.ts';
import { createLogger } from './server/logger.ts';
import { PeerPrepStore, seedInitialData } from './server/store.ts';
import { EmailService } from './server/email.ts';
import { createApiApp } from './server/app.ts';
import { attachSocketServer } from './server/sockets.ts';
import { startReminderCron } from './server/reminders.ts';

async function mountFrontend(app: express.Express, isProduction: boolean) {
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir, { dotfiles: 'ignore', index: 'index.html' }));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }
}

async function bootstrap() {
  // AI Studio reserves port 8080 internally and routes dev previews to port 3000.
  const isProd = process.env.NODE_ENV === 'production';
  const effectiveEnv: NodeJS.ProcessEnv =
    !isProd && (!process.env.PORT || process.env.PORT === '8080')
      ? { ...process.env, PORT: '3000' }
      : process.env;
  const config = loadConfig(effectiveEnv);

  // Never silently fall back to in-memory storage in production when MONGODB_URI is configured.
  if (config.mongodbUri) {
    const [
      { loadBackendConfig },
      { createBackendLogger },
      { connectDatabase, disconnectDatabase },
      { BackendEmailService },
      { createBackendApp },
      { attachMongoSockets },
      { startMongoReminderCron },
    ] = await Promise.all([
      import('./backend/src/config/env.ts'),
      import('./backend/src/utils/logger.ts'),
      import('./backend/src/config/db.ts'),
      import('./backend/src/utils/email.ts'),
      import('./backend/src/app.ts'),
      import('./backend/src/sockets/index.ts'),
      import('./backend/src/jobs/reminders.ts'),
    ]);

    const backendConfig = loadBackendConfig({
      ...process.env,
      PORT: String(config.port),
      CORS_ORIGINS: config.allowedOrigins.join(','),
      MONGODB_URI: config.mongodbUri,
    });
    const logger = createBackendLogger(backendConfig.nodeEnv);

    let mongoConnected = false;
    try {
      await connectDatabase(
        backendConfig.mongodbUri,
        logger,
        backendConfig.isProduction ? 10_000 : 2_000,
      );
      mongoConnected = true;
    } catch (err) {
      if (backendConfig.isProduction) {
        throw err;
      }
      // Never log the connection URI (may contain credentials).
      logger.warn(
        { reason: err instanceof Error ? err.message : 'connection failed' },
        'MongoDB unavailable in development; starting in explicit preview-atomic-store mode',
      );
    }

    if (mongoConnected) {
      const emailService = new BackendEmailService(backendConfig, logger);
      let socketEmit: ((userId: string, payload: unknown) => void) | undefined;

      const app = createBackendApp({
        config: backendConfig,
        emailService,
        logger,
        emitNotification: (userId, payload) => socketEmit?.(userId, payload),
      });

      const httpServer = http.createServer(app);
      httpServer.on('error', (err) => {
        console.error('HTTP server error:', err.message);
        process.exit(1);
      });
      const socketRuntime = attachMongoSockets(httpServer, backendConfig, logger);
      socketEmit = socketRuntime.emitNotification;

      const reminderTask = startMongoReminderCron({
        emailService,
        logger,
        emitNotification: socketRuntime.emitNotification,
      });

      await mountFrontend(app, backendConfig.isProduction);

      httpServer.listen(backendConfig.port, '0.0.0.0', () => {
        logger.info({ port: backendConfig.port, mode: 'mongodb' }, 'PeerPrep server listening');
        console.log(`Local: http://localhost:${backendConfig.port}/`);
      });

      const shutdown = async () => {
        reminderTask.stop();
        await new Promise<void>((resolve) => socketRuntime.io.close(() => resolve()));
        await disconnectDatabase();
        httpServer.close(() => process.exit(0));
      };
      process.on('SIGINT', () => void shutdown());
      process.on('SIGTERM', () => void shutdown());
      return;
    }
  }

  // Zero-config preview mode (no reachable MongoDB in development)
  const logger = createLogger(config.nodeEnv);
  const store = new PeerPrepStore();
  const emailService = new EmailService(config, logger);

  let socketEmit: ((userId: string, notif: import('./shared/types.ts').NotificationDTO) => void) | undefined;

  const app = createApiApp({
    config,
    store,
    emailService,
    logger,
    emitNotification: (userId, notif) => socketEmit?.(userId, notif),
  });

  const httpServer = http.createServer(app);
  httpServer.on('error', (err) => {
    console.error('HTTP server error:', err.message);
    process.exit(1);
  });
  const socketRuntime = attachSocketServer(httpServer, config, store, logger);
  socketEmit = socketRuntime.emitNotification;

  const reminderTask = startReminderCron({
    store,
    emailService,
    logger,
    emitNotification: socketRuntime.emitNotification,
  });

  // Seed demo records and mount Vite middleware in parallel before accepting traffic
  await Promise.all([
    seedInitialData(store, config.admin),
    mountFrontend(app, config.isProduction),
  ]);

  httpServer.listen(config.port, '0.0.0.0', () => {
    logger.info({ port: config.port, mode: 'preview-atomic-store' }, 'PeerPrep server listening');
    console.log(`Local: http://localhost:${config.port}/`);
  });

  const shutdown = async () => {
    reminderTask.stop();
    await socketRuntime.close();
    httpServer.close(() => {
      process.exit(0);
    });
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

bootstrap().catch((err) => {
  // Never print secret values in startup errors
  console.error(err instanceof Error ? err.message : 'Fatal startup failure');
  process.exit(1);
});
