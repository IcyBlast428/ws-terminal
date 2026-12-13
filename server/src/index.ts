import http from 'node:http';
import path from 'node:path';
import { createAuth } from './auth';
import { readConfig } from './config';
import { DraftStore } from './draft-store';
import { loadEnvFile } from './env-file';
import { FileService } from './file-service';
import { configureFilesystem } from './filesystem-context';
import { createHttpHandler } from './http-router';
import * as logger from './logger';
import { TerminalManager } from './terminal-manager';
import { registerTerminalSockets } from './terminal-socket';

function main() {
  loadEnvFile(path.resolve(__dirname, '..', '..', '.env'));
  const config = readConfig();
  configureFilesystem(config);
  logger.configure(config.nodeName);
  const auth = createAuth(config);
  const fileService = new FileService(config);
  const reconcileBackups = () =>
    fileService.reconcileBackups().catch((error) => logger.error('backups.reconciliation_failed', error));
  reconcileBackups();
  const backupMaintenance = setInterval(reconcileBackups, 10 * 60 * 1000);
  backupMaintenance.unref();
  const drafts = new DraftStore(config);
  drafts.prune().catch((error) => logger.error('drafts.cleanup_failed', error));
  const terminalManager = new TerminalManager(config, logger);
  const filesystemLimiter = {
    active: 0,
    maximum: Math.max(2, config.maxDirectoryRequests + config.maxFileRequests)
  };
  auth.setRevocationHandler((sessionId, reason) => {
    const closedTerminals = terminalManager.closeByAuthSession(sessionId, reason);
    if (closedTerminals > 0) {
      logger.log('auth.terminals_revoked', { reason, closedTerminals });
    }
  });
  const context = { config, auth, fileService, filesystemLimiter, drafts, terminalManager };
  const server = http.createServer(createHttpHandler(context));
  const sockets = registerTerminalSockets(server, context);
  const heartbeat = setInterval(() => {
    auth.purgeExpired();
    drafts.prune().catch((error) => logger.error('drafts.cleanup_failed', error));
    sockets.heartbeat();
  }, config.heartbeatMs);
  heartbeat.unref();

  server.on('clientError', (err, socket) => {
    logger.error('http.client_error', err);
    if (socket.writable) {
      socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    }
  });
  let serverStarted = false;

  server.on('error', (err) => {
    logger.error('server.error', err);
    if (!serverStarted) {
      process.exitCode = 1;
    }
  });

  server.listen(config.port, config.host, () => {
    serverStarted = true;
    logger.log('server.started', {
      host: config.host,
      port: config.port,
      shell: config.shell,
      cwd: config.cwd,
      authRequired: config.auth.required
    });
  });

  let shuttingDown = false;
  function shutdown(signal: NodeJS.Signals) {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    logger.log('server.stopping', { signal });
    clearInterval(heartbeat);
    clearInterval(backupMaintenance);
    terminalManager.shutdown();
    sockets.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

try {
  main();
} catch (err) {
  logger.error('server.start_failed', err);
  process.exitCode = 1;
}
