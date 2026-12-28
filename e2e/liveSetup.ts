import { health, started } from './tests/live';

export default async function setup(): Promise<void> {
  const h = await health(process.env.LIVE_URL!, 60_000).catch(() => null);
  if (h) process.env.LIVE_STARTED_AT = String(started(h).to);
}
