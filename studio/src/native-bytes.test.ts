import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

import { readNativeBytes, writeNativeBytes } from './native-bytes';

beforeEach(() => invoke.mockReset());

describe('bytes nativos (F6.3, #329)', () => {
  it('grava mandando os bytes como corpo cru e o caminho codificado no cabeçalho', async () => {
    invoke.mockResolvedValue(undefined);
    const data = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff]);
    await writeNativeBytes('C:\\Usuário\\meu projeto\\p.xlsx', data);
    const [cmd, body, options] = invoke.mock.calls[0] as [string, unknown, { headers: Record<string, string> }];
    expect(cmd).toBe('sheet_write_bytes');
    expect(body).toBe(data);
    expect(options.headers['x-vn-path']).toBe('C%3A%5CUsu%C3%A1rio%5Cmeu%20projeto%5Cp.xlsx');
    expect(options.headers['x-vn-path']).toMatch(/^[\x20-\x7e]+$/);
  });

  it('lê o ArrayBuffer do IPC como Uint8Array, sem passar por lista de números', async () => {
    const bytes = new Uint8Array([1, 2, 3, 250]);
    invoke.mockResolvedValue(bytes.buffer);
    const out = await readNativeBytes('/x/p.xlsx');
    expect(invoke).toHaveBeenCalledWith('sheet_read_bytes', { path: '/x/p.xlsx' });
    expect([...out]).toEqual([1, 2, 3, 250]);
  });

  it('ainda aceita a lista de números (IPC por JSON)', async () => {
    invoke.mockResolvedValue([9, 8, 7]);
    expect([...(await readNativeBytes('/x'))]).toEqual([9, 8, 7]);
  });

  it('lê e grava vários megabytes sem lista de números', async () => {
    const big = new Uint8Array(6_000_000).map((_, i) => (i * 31) & 255);
    invoke.mockResolvedValueOnce(undefined).mockResolvedValueOnce(big.buffer.slice(0));
    await writeNativeBytes('/x/grande.xlsx', big);
    expect(invoke.mock.calls[0]![1]).toBe(big);
    const back = await readNativeBytes('/x/grande.xlsx');
    expect(back.length).toBe(6_000_000);
    expect(back[5_999_999]).toBe(big[5_999_999]);
  });
});
