import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./idb', () => ({ idbGet: async () => undefined, idbSet: async () => undefined }));

const ref = (n: number) => ({ scryfallSet: 'cmm', collectorNumber: String(n) });
type Reply = 'ok' | 'down' | 429;
let reply: Reply;
let calls: number[];

async function load() {
  vi.resetModules();
  return { images: await import('./images'), settings: (await import('../lib/settings')).useSettings };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', globalThis);
  reply = 'ok';
  calls = [];
  vi.stubGlobal('fetch', async (_url: string, init: { body: string }) => {
    calls.push(Date.now());
    if (reply === 'down') throw new TypeError('Failed to fetch');
    if (reply === 429) return new Response('{}', { status: 429 });
    const { identifiers } = JSON.parse(init.body) as { identifiers: { set: string; collector_number: string }[] };
    return new Response(JSON.stringify({ data: identifiers.map((i) => ({ ...i, image_uris: { normal: `${i.collector_number}.jpg` } })) }));
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('card art lookups', () => {
  it('stays under two requests a second', async () => {
    const { images } = await load();
    const all = Array.from({ length: 300 }, (_, i) => images.resolveImage(ref(i)));
    await vi.advanceTimersByTimeAsync(5000);
    expect((await Promise.all(all)).every(Boolean)).toBe(true);
    expect(calls).toHaveLength(4);
    for (let i = 1; i < calls.length; i++) expect(calls[i]! - calls[i - 1]!).toBeGreaterThanOrEqual(500);
  });

  it('waits out the 30 second lockout after a 429', async () => {
    const { images } = await load();
    reply = 429;
    const got = images.resolveImage(ref(1));
    await vi.advanceTimersByTimeAsync(1000);
    reply = 'ok';
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await got).toMatchObject({ normal: ['1.jpg'] });
    expect(calls).toHaveLength(2);
    expect(calls[1]! - calls[0]!).toBeGreaterThanOrEqual(30_000);
  });

  it('retries by itself after giving up, ever more slowly, and recovers', async () => {
    const { images } = await load();
    reply = 'down';
    void images.resolveImage(ref(1));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(calls).toHaveLength(4);
    expect(images.useImageHealth.getState().failed).toBe(true);
    expect(images.cachedImage(ref(1))).toBeNull();

    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls.length).toBeGreaterThan(10);
    expect(calls.length).toBeLessThan(20);
    expect(images.useImageHealth.getState().failed).toBe(true);

    reply = 'ok';
    const epoch = images.useImageHealth.getState().epoch;
    await vi.advanceTimersByTimeAsync(301_000);
    expect(images.useImageHealth.getState().failed).toBe(false);
    expect(images.useImageHealth.getState().epoch).toBeGreaterThan(epoch);
    expect(images.cachedImage(ref(1))).toMatchObject({ normal: ['1.jpg'] });

    const settled = calls.length;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(calls).toHaveLength(settled);
  });

  it('retries at once when asked', async () => {
    const { images } = await load();
    reply = 'down';
    void images.resolveImage(ref(1));
    await vi.advanceTimersByTimeAsync(20_000);
    reply = 'ok';
    images.retryImages();
    const got = images.resolveImage(ref(1));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await got).toMatchObject({ normal: ['1.jpg'] });
  });

  it('makes no requests while art is off, and picks up again when it is back on', async () => {
    const { images, settings } = await load();
    reply = 'down';
    void images.resolveImage(ref(1));
    await vi.advanceTimersByTimeAsync(3000);
    const before = calls.length;
    settings.setState({ textOnly: true });
    await vi.advanceTimersByTimeAsync(600_000);
    expect(calls).toHaveLength(before);
    reply = 'ok';
    settings.setState({ textOnly: false });
    const got = images.resolveImage(ref(1));
    await vi.advanceTimersByTimeAsync(1000);
    expect(await got).toMatchObject({ normal: ['1.jpg'] });
  });
});
