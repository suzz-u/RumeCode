import { describe, expect, it } from 'vitest';
import { parseSseStream, SseParseError, type SseEvent } from './sse';

function streamFrom(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(chunks: string[]): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  for await (const event of parseSseStream(streamFrom(chunks))) {
    events.push(event);
  }
  return events;
}

describe('parseSseStream', () => {
  it('parses events across chunk boundaries and joins multiple data lines', async () => {
    const events = await collect([
      'event: delta\r\ndata: {"a":',
      '1}\r\n\r\n: keep-alive comment\n\n',
      'data: line1\ndata: line2\nid: 7\n\n',
    ]);
    expect(events).toEqual([
      { event: 'delta', data: '{"a":1}', id: null },
      { event: null, data: 'line1\nline2', id: '7' },
    ]);
  });

  it('ignores blocks without data and flushes a trailing block', async () => {
    const events = await collect([': comment only\n\n', 'event: ping\n\n', 'data: tail']);
    expect(events).toEqual([{ event: null, data: 'tail', id: null }]);
  });

  it('handles CRLF framing between consecutive events', async () => {
    const events = await collect(['data: one\r\n\r\ndata: two\r\n\r\n']);
    expect(events.map((event) => event.data)).toEqual(['one', 'two']);
  });

  it('rejects a stream that exceeds the SSE buffer limit', async () => {
    const big = `data: ${'x'.repeat(600_000)}`;
    await expect(collect([big, big])).rejects.toBeInstanceOf(SseParseError);
  });
});
