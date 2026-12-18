import { app } from "./app";
import { env } from "./config/env";
import { closePool } from "./db/pool";
import { logger } from "./utils/logger";

const server = app.listen(env.port, () => {
  logger.info("server.started", { port: env.port, env: env.nodeEnv });
});

async function shutdown(signal: string) {
  logger.info("server.shutting_down", { signal });
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
