export interface Health { ok: boolean; engine: string; cardFixture: boolean; uptimeSec: number; games: number; restoring: number; commit?: string }
export interface Answer extends Health { asked: number; came: number }

export async function health(origin: string, forMs = 30_000): Promise<Answer> {
  const until = Date.now() + forMs;
  for (;;) {
    let why: string;
    const asked = Date.now();
    try {
      const r = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(10_000) });
      if (r.ok) return { ...((await r.json()) as Health), asked, came: Date.now() };
      why = `it answers with error ${r.status}`;
    } catch (e) {
      const cause = (e as { cause?: { code?: string } }).cause?.code;
      why = `no usable answer (${cause ?? (e as Error).message})`;
    }
    if (Date.now() >= until) throw new Error(`${origin} is down: ${why}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export const started = (h: Answer): { from: number; to: number } => ({ from: h.asked - h.uptimeSec * 1000 - 1000, to: h.came - h.uptimeSec * 1000 + 1000 });
