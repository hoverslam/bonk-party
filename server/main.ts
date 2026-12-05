import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { log } from './log.js';

const config = loadConfig();
const { server, version } = createApp({ publicUrl: config.publicUrl, limits: config.limits, trustProxy: config.trustProxy });

server.listen(config.port, () => {
  log.info(`Bonk Party listening on port ${config.port}${config.publicUrl ? `, public URL ${config.publicUrl}` : ''}, assets version ${version}`);
  const l = config.limits;
  log.info(
    `Limits: ${l.maxRooms} rooms, ${l.maxConnections} connections, ${l.maxConnectionsPerIp} connections and ${l.maxRoomsPerIp} rooms per address; ` +
      `${config.trustProxy ? 'addresses from X-Forwarded-For' : 'X-Forwarded-For ignored'}`,
  );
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
