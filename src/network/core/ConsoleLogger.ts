import type { HttpLogEvent, HttpLogger } from '../types/logger';

export class ConsoleHttpLogger implements HttpLogger {
  log(level: 'debug' | 'info' | 'warn' | 'error', event: HttpLogEvent): void {
    const message = `[network][${event.type}] ${event.method ?? ''} ${event.url ?? ''}`.trim();
    const logger = console[level] ?? console.log;
    logger(message, event);
  }
}
