import { describe, expect, it } from 'vitest';
import { UpdateService } from '../../apps/api/src/services/updates';

describe('in-app update apply', () => {
  it('explains how to update non-portable installations', async () => {
    const docker = new UpdateService('suzz-u/RumeCode', 'docker', null);
    await expect(docker.apply()).rejects.toMatchObject({ code: 'UPDATE_NOT_SUPPORTED' });

    const source = new UpdateService('suzz-u/RumeCode', 'source', null);
    await expect(source.apply()).rejects.toMatchObject({ code: 'UPDATE_NOT_SUPPORTED' });
  });

  it('reports a missing portable updater script', async () => {
    const portable = new UpdateService(
      'suzz-u/RumeCode',
      'portable',
      '/nonexistent-rumecode-portable-root',
    );
    await expect(portable.apply()).rejects.toMatchObject({ code: 'UPDATE_UNAVAILABLE' });
  });
});
