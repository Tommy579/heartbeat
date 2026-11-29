#!/usr/bin/env node
/** Point d'entrée du worker Heartbeat (cycle de 30 s par défaut). */
import { loadConfig } from './config';
import { createLogger } from './logger';
import { PgDatabase } from './db';
import { PgRepo } from './repo';
import { HttpConnectors } from './connectors';
import { Engine } from './engine';

const VERSION = '1.0.0';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel, { service: 'heartbeat-worker', version: VERSION });

  logger.info('worker démarrage', {
    interval_ms: config.intervalMs,
    batch_size: config.batchSize,
    probe_concurrency: config.probeConcurrency,
    once: config.once,
  });

  const db = new PgDatabase(config.databaseUrl);
  const repo = new PgRepo(db);
  const engine = new Engine({
    repo,
    config,
    logger,
    connectors: new HttpConnectors(config),
  });

  let running = false;
  let stopping = false;

  const tick = async (): Promise<void> => {
    if (running || stopping) {
      logger.warn('tick ignoré : cycle précédent encore en cours');
      return;
    }
    running = true;
    try {
      await engine.runTick();
    } catch (error) {
      logger.error('tick en échec', {
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      });
    } finally {
      running = false;
    }
  };

  await tick();

  if (config.once) {
    await db.close();
    logger.info('worker terminé (WORKER_ONCE=true)');
    return;
  }

  const timer = setInterval(() => {
    void tick();
  }, config.intervalMs);

  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    logger.info('arrêt demandé', { signal });
    clearInterval(timer);

    const deadline = Date.now() + 30_000;
    while (running && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    try {
      await db.close();
    } catch (error) {
      logger.error('fermeture du pool en échec', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    logger.info('worker arrêté');
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  const crash = (error: unknown): void => {
    logger.error('exception non gérée', {
      error: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
    void shutdown('uncaught');
  };
  process.on('uncaughtException', crash);
  process.on('unhandledRejection', crash);
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      ts: new Date().toISOString(),
      level: 'error',
      msg: 'démarrage impossible',
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  process.exit(1);
});
