import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase, type DatabaseHandle } from '../../packages/database/src/index';
import { ChatService } from '../../apps/api/src/services/chats';
import type { AgentRunner } from '../../apps/api/src/services/agent-runner';
import type { ModelService } from '../../apps/api/src/services/models';
import type { ProjectService } from '../../apps/api/src/services/projects';
import type { RunnerClient } from '../../apps/api/src/lib/runner-client';
import type { ChatEventBus } from '../../apps/api/src/lib/event-bus';

let handle: DatabaseHandle | null = null;

afterEach(() => {
  handle?.close();
  handle = null;
});

describe('chat cost limit', () => {
  it('saves, clears and validates the per-chat cost limit', () => {
    handle = openDatabase(':memory:');
    const chats = new ChatService(
      handle.db,
      {} as ModelService,
      {} as ProjectService,
      {} as RunnerClient,
      {} as AgentRunner,
      {} as ChatEventBus,
    );
    const created = chats.create({});
    expect(created.maxCostUsd).toBeNull();

    const updated = chats.update(created.id, { maxCostUsd: 0.25 });
    expect(updated.maxCostUsd).toBe(0.25);
    expect(chats.getDetails(created.id).maxCostUsd).toBe(0.25);

    const cleared = chats.update(created.id, { maxCostUsd: null });
    expect(cleared.maxCostUsd).toBeNull();

    expect(() => chats.update(created.id, { maxCostUsd: -1 })).toThrowError(
      'The chat cost limit must be between 0 and 1,000,000 USD.',
    );
    expect(() => chats.update(created.id, { maxCostUsd: 1_000_001 })).toThrowError(
      'The chat cost limit must be between 0 and 1,000,000 USD.',
    );
  });
});
