import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { log } from './log.js';

const config = loadConfig();
const { server } = createApp({ publicUrl: config.publicUrl });

server.listen(config.port, () => {
  log.info(`Stomp War listening on port ${config.port}${config.publicUrl ? `, public URL ${config.publicUrl}` : ''}`);
});

// Node as PID 1 in a container ignores SIGTERM unless it is handled.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log.info(`${signal}, shutting down`);
    server.close();
    server.closeAllConnections();
    process.exit(0);
  });
}
