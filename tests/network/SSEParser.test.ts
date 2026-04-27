import { SSEParser } from '../../src/network/sse/SSEParser';

describe('SSEParser', () => {
  it('should parse a standard SSE message block', () => {
    const parser = new SSEParser();
    const events = parser.push('id: 1\nevent: message\ndata: {"ok":true}\n\n');

    expect(events).toEqual([
      {
        id: '1',
        event: 'message',
        dataLines: ['{"ok":true}'],
      },
    ]);
  });

  it('should join multiple data lines with newline', () => {
    const parser = new SSEParser();
    const events = parser.push('event: update\ndata: line1\ndata: line2\n\n');

    expect(events[0]).toEqual({
      event: 'update',
      dataLines: ['line1', 'line2'],
    });
  });

  it('should keep incomplete chunk in buffer until completed', () => {
    const parser = new SSEParser();

    expect(parser.push('event: update\ndata: hello')).toEqual([]);
    expect(parser.push('\n\n')).toEqual([
      {
        event: 'update',
        dataLines: ['hello'],
      },
    ]);
  });

  it('should parse retry field', () => {
    const parser = new SSEParser();
    const events = parser.push('retry: 5000\ndata: hello\n\n');

    expect(events[0]).toEqual({
      retry: 5000,
      dataLines: ['hello'],
    });
  });
});
