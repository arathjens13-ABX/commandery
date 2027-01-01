import type { SoundName, SoundSet } from './names';
import { render } from './sets';

export interface Ask { set: SoundSet; name: SoundName; take: number }
onmessage = (e: MessageEvent<Ask>) => {
  const s = render(e.data.set, e.data.name, e.data.take);
  (postMessage as (m: unknown, t: Transferable[]) => void)({ ...e.data, ...s }, [s.l.buffer, s.r.buffer]);
};
