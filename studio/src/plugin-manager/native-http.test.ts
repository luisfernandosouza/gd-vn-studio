import { describe, expect, it } from 'vitest';
import { NetworkError } from '../../../cli/src/plugins/errors';
import { nativeHttpGet } from './io';

const frame = (status: number, body: number[]) => new Uint8Array([status >> 8, status & 255, ...body]);

describe('nativeHttpGet (#387)', () => {
  it('separa o status dos 2 primeiros bytes do corpo', async () => {
    const http = nativeHttpGet(async () => frame(200, [1, 2, 3]).buffer);
    const r = await http('https://github.com/o/r/releases/download/v1/p.vnplugin');
    expect(r.status).toBe(200);
    expect([...r.body]).toEqual([1, 2, 3]);
  });
  it('status 404 volta normalmente, para o chamador traduzir', async () => {
    const r = await nativeHttpGet(async () => frame(404, []))('https://github.com/x');
    expect(r.status).toBe(404);
    expect(r.body.length).toBe(0);
  });
  it('repassa url e cabeçalhos ao comando nativo', async () => {
    let seen: unknown;
    await nativeHttpGet(async (url, headers) => ((seen = { url, headers }), frame(200, [])))('https://api.github.com/a', { Authorization: 'Bearer t' });
    expect(seen).toEqual({ url: 'https://api.github.com/a', headers: { Authorization: 'Bearer t' } });
  });
  it('falha do comando (sem internet, host recusado) vira NetworkError', async () => {
    const http = nativeHttpGet(async () => {
      throw 'sem rede';
    });
    await expect(http('https://github.com/x')).rejects.toBeInstanceOf(NetworkError);
  });
});
