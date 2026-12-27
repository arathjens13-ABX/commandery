import { health, started } from './tests/live';

/** Notes the latest moment the server can have started, before anything else happens to it. The last test compares, also after a retry in a new process. */
export default async function setup(): Promise<void> {
  const h = await health(process.env.LIVE_URL!, 60_000).catch(() => null); // no answer: the first test says so
  if (h) process.env.LIVE_STARTED_AT = String(started(h).to);
}
