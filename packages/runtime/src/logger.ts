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
