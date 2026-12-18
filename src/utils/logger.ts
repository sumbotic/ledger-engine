import { AsyncLocalStorage } from "async_hooks";

interface RequestContext {
  requestId: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

export function getRequestId(): string | undefined {
  return requestContext.getStore()?.requestId;
}

type LogLevel = "info" | "warn" | "error";

function writeLog(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>
): void {
  if (process.env.NODE_ENV === "test" && level !== "error") {
    return;
  }

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    requestId: getRequestId() || null,
    message,
    ...(meta || {}),
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) =>
    writeLog("info", message, meta),
  warn: (message: string, meta?: Record<string, unknown>) =>
    writeLog("warn", message, meta),
  error: (message: string, meta?: Record<string, unknown>) =>
    writeLog("error", message, meta),
};
