import type { SSERawEvent } from '../types/sse';

export class SSEParser {
  private buffer = '';

  push(chunk: string): SSERawEvent[] {
    this.buffer += chunk;

    const events: SSERawEvent[] = [];
    const segments = this.buffer.split(/\r?\n\r?\n/);
    this.buffer = segments.pop() ?? '';

    for (const segment of segments) {
      const event = this.parseEventBlock(segment);

      if (event) {
        events.push(event);
      }
    }

    return events;
  }

  reset(): void {
    this.buffer = '';
  }

  private parseEventBlock(block: string): SSERawEvent | null {
    const lines = block.split(/\r?\n/);
    const event: SSERawEvent = {
      dataLines: [],
    };

    for (const line of lines) {
      if (!line || line.startsWith(':')) {
        continue;
      }

      const separatorIndex = line.indexOf(':');
      const field = separatorIndex >= 0 ? line.slice(0, separatorIndex) : line;
      const rawValue = separatorIndex >= 0 ? line.slice(separatorIndex + 1) : '';
      const value = rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue;

      switch (field) {
        case 'event':
          event.event = value || 'message';
          break;
        case 'data':
          event.dataLines.push(value);
          break;
        case 'id':
          event.id = value;
          break;
        case 'retry': {
          const retry = Number(value);

          if (!Number.isNaN(retry) && retry >= 0) {
            event.retry = retry;
          }

          break;
        }
        default:
          break;
      }
    }

    if (!event.event && event.dataLines.length === 0 && !event.id && event.retry === undefined) {
      return null;
    }

    return event;
  }
}
