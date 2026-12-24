import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchJson, NoDataFile } from './fetchData';

const answers = (...list: (Response | Error)[]) => {
  const f = vi.fn(async () => {
    const a = list.shift()!;
    if (a instanceof Error) throw a;
    return a;
  });
  vi.stubGlobal('fetch', f);
  return f;
};
afterEach(() => vi.unstubAllGlobals());

describe('fetchJson', () => {
  it('tries again after a cut-off download and a restarting server', async () => {
    const f = answers(new TypeError('Load failed'), new Response('', { status: 503 }), new Response('[1]'));
    expect(await fetchJson('/x', [0, 0])).toEqual([1]);
    expect(f).toHaveBeenCalledTimes(3);
  });
  it('gives up with a message about the connection, not as a missing file', async () => {
    answers(new TypeError('Load failed'), new TypeError('Load failed'));
    const e: Error = await fetchJson<never>('/x', [0]).catch((x) => x);
    expect(e).not.toBeInstanceOf(NoDataFile);
    expect(e.message).toMatch(/connection/);
  });
  it('reports a file the server does not have at once', async () => {
    const f = answers(new Response('', { status: 404 }));
    await expect(fetchJson('/x', [0, 0])).rejects.toBeInstanceOf(NoDataFile);
    expect(f).toHaveBeenCalledTimes(1);
    answers(new Response('<!doctype html>'));
    await expect(fetchJson('/x', [0])).rejects.toBeInstanceOf(NoDataFile);
  });
});
