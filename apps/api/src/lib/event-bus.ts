import type { AgentStreamEvent } from '@rumecode/shared';

export interface StoredEvent {
  id: number;
  type: AgentStreamEvent['type'];
  data: AgentStreamEvent;
  createdAt: number;
}

type Listener = (event: StoredEvent) => void;

interface ChatStream {
  seq: number;
  ring: StoredEvent[];
  listeners: Set<Listener>;
  cleanupTimer: NodeJS.Timeout | null;
}

const MAX_RING_EVENTS = 500;
const CLEANUP_DELAY_MS = 5 * 60 * 1000;

export class ChatEventBus {
  private readonly streams = new Map<string, ChatStream>();

  private getStream(chatId: string): ChatStream {
    let stream = this.streams.get(chatId);
    if (!stream) {
      stream = {
        seq: 0,
        ring: [],
        listeners: new Set(),
        cleanupTimer: null,
      };
      this.streams.set(chatId, stream);
    }
    return stream;
  }

  publish(chatId: string, event: AgentStreamEvent): StoredEvent {
    const stream = this.getStream(chatId);
    stream.seq += 1;
    const stored: StoredEvent = {
      id: stream.seq,
      type: event.type,
      data: event,
      createdAt: Date.now(),
    };
    stream.ring.push(stored);
    if (stream.ring.length > MAX_RING_EVENTS) {
      stream.ring.splice(0, stream.ring.length - MAX_RING_EVENTS);
    }
    for (const listener of [...stream.listeners]) {
      try {
        listener(stored);
      } catch {
        // A failed listener must not block the agent loop.
      }
    }
    return stored;
  }

  subscribe(chatId: string, listener: Listener, lastEventId?: string): () => void {
    const stream = this.getStream(chatId);
    if (stream.cleanupTimer) {
      clearTimeout(stream.cleanupTimer);
      stream.cleanupTimer = null;
    }
    const lastId = lastEventId ? Number.parseInt(lastEventId, 10) : Number.NaN;
    if (Number.isFinite(lastId)) {
      for (const event of stream.ring) {
        if (event.id > lastId) listener(event);
      }
    }
    stream.listeners.add(listener);
    return () => {
      stream.listeners.delete(listener);
      if (stream.listeners.size === 0) {
        stream.cleanupTimer = setTimeout(() => {
          const current = this.streams.get(chatId);
          if (current && current.listeners.size === 0) this.streams.delete(chatId);
        }, CLEANUP_DELAY_MS);
        stream.cleanupTimer.unref?.();
      }
    };
  }

  clear(chatId: string): void {
    this.streams.delete(chatId);
  }

  clearAll(): void {
    for (const stream of this.streams.values()) {
      if (stream.cleanupTimer) clearTimeout(stream.cleanupTimer);
    }
    this.streams.clear();
  }
}
