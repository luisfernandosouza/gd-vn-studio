import { describe, expect, it } from 'vitest';
import { addPendingMigration, readPendingMigrations, removePendingMigration } from './pending-migrations';
import { makeIo, netWithFishing, ROOT } from './test-support';

describe('migrações pendentes', () => {
  it('anotar e apagar ao mesmo tempo não desfaz o que o outro fez', async () => {
    const { net } = await netWithFishing();
    const { fs } = makeIo(net);
    await Promise.all([addPendingMigration(fs, ROOT, 'um', '1.0.0'), addPendingMigration(fs, ROOT, 'dois', '2.0.0')]);
    expect(await readPendingMigrations(fs, ROOT)).toEqual({ um: '1.0.0', dois: '2.0.0' });
    await Promise.all([removePendingMigration(fs, ROOT, 'um'), removePendingMigration(fs, ROOT, 'dois')]);
    expect(await readPendingMigrations(fs, ROOT)).toEqual({});
  });
});
