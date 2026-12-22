import 'dotenv/config';
import http from 'node:http';
import { loadBackendConfig } from './config/env.ts';
import { createBackendLogger } from './utils/logger.ts';
import { connectDatabase, disconnectDatabase } from './config/db.ts';
import { BackendEmailService } from './utils/email.ts';
import { createBackendApp } from './app.ts';
import { attachMongoSockets } from './sockets/index.ts';
import { startMongoReminderCron } from './jobs/reminders.ts';

async function main() {
  const config = loadBackendConfig();
  const logger = createBackendLogger(config.nodeEnv);
  await connectDatabase(config.mongodbUri, logger);

  const emailService = new BackendEmailService(config, logger);
  let emitNotification: ((userId: string, payload: unknown) => void) | undefined;

  const app = createBackendApp({
    config,
    emailService,
    logger,
    emitNotification: (userId, payload) => emitNotification?.(userId, payload),
  });

  const server = http.createServer(app);
  const sockets = attachMongoSockets(server, config, logger);
  emitNotification = sockets.emitNotification;

  const cronTask = startMongoReminderCron({ emailService, logger, emitNotification });

  server.listen(config.port, '0.0.0.0', () => {
    logger.info({ port: config.port }, 'PeerPrep MongoDB backend listening');
  });

  const shutdown = async () => {
    cronTask.stop();
    await new Promise<void>((resolve) => sockets.io.close(() => resolve()));
    await disconnectDatabase();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : 'Fatal startup error');
  process.exit(1);
});
