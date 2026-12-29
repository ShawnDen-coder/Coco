const LOG_PREFIX = "[coco]";

export function logInfo(message: string): void {
  console.log(`${LOG_PREFIX} ${message}`);
}

export function logWarn(message: string, detail?: unknown): void {
  if (detail === undefined) {
    console.warn(`${LOG_PREFIX} ${message}`);
    return;
  }
  console.warn(`${LOG_PREFIX} ${message}`, detail);
}

export function logError(message: string, detail?: unknown): void {
  if (detail === undefined) {
    console.error(`${LOG_PREFIX} ${message}`);
    return;
  }
  console.error(`${LOG_PREFIX} ${message}`, detail);
}
