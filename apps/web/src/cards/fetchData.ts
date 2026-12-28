export class NoDataFile extends Error {}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function fetchJson<T>(url: string, retryAfter: readonly number[] = []): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let text: string | null = null;
    try {
      const r = await fetch(url);
      if (r.ok) text = await r.text();
      else if (r.status < 500 && r.status !== 429) throw new NoDataFile(`${url}: ${r.status}`);
    } catch (e) {
      if (e instanceof NoDataFile) throw e;
    }
    if (text !== null) {
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new NoDataFile(`${url}: not JSON`);
      }
    }
    const ms = retryAfter[attempt];
    if (ms === undefined) throw new Error('The card list could not be downloaded. Check your connection, then reload the page.');
    await wait(ms);
  }
}
