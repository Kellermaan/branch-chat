import 'dotenv/config';
import { loadConfig } from './modules/infra/config.js';
import { createRuntime, initializeRuntime } from './modules/infra/runtime.js';

const config = loadConfig();
const runtime = createRuntime({ config });
const initialization = await initializeRuntime(runtime);

if (initialization.adminBootstrapped) {
  console.info('[server] administrator account initialized from deployment configuration');
}
if (initialization.recoveredJobs > 0) {
  console.warn(`[server] marked ${initialization.recoveredJobs} interrupted generation job(s) for recovery`);
}

const server = runtime.app.listen(config.port, () => {
  console.info(`[server] Branch Chat listening on port ${config.port}`);
});

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.info(`[server] received ${signal}, shutting down`);
  server.close(() => {
    runtime.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
