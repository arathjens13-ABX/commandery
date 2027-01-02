// Playmats with the commander's painting
import { useEffect, type CSSProperties } from 'react';
import type { CardView, CommanderState, PlayerView } from '@commandery/shared';
import { artFocus } from '../cards/artFocus';
import { artCropUrl, useChosenRef, useImageHealth, useImageSet } from '../cards/images';
import { useCardCache } from '../cards/store';
import { useSettings } from '../lib/settings';
import { useGame } from './ctx';

function Half({ p, c }: { p: PlayerView; c: CommanderState }) {
  const g = useGame();
  const ensureIds = useCardCache((s) => s.ensureIds);
  useEffect(() => void ensureIds([c.cardId]), [c.cardId, ensureIds]);
  const { image } = g.cardOf({ id: c.key, cardId: c.cardId, name: c.name, owner: p.id, controller: p.id, faceIndex: 0, counters: {}, keywords: [] } as unknown as CardView);
  const ref = useChosenRef(image);
  const set = useImageSet(ref);
  const url = artCropUrl(set?.large?.[0] || set?.normal[0]);
  const gone = useImageHealth((s) => !!url && s.broken.has(url));
  if (!url || gone) return null;
  const { x, top, bottom } = artFocus(ref);
  return (
    <span className="mat-half" style={{ ['--fx' as string]: x / 100, ['--fy' as string]: (top + bottom) / 200 } as CSSProperties}>
      <img className="mat-far" src={url} alt="" draggable={false} decoding="async" />
      <img className="mat-near" src={url} alt="" draggable={false} decoding="async" />
    </span>
  );
}

export function Playmat({ p }: { p: PlayerView }) {
  const g = useGame();
  const show = useSettings((s) => s.playmats);
  const plain = useSettings((s) => s.tableTheme === 'contrast') && !g.phone;
  // Oathbreaker
  const leaders = p.commanders.filter((c) => !c.signatureOf).slice(0, 2);
  if (!leaders.length || plain || show === 'off' || (show === 'mine' && p.id !== g.you)) return null;
  return (
    <div className="mat" aria-hidden>
      {leaders.map((c) => <Half key={c.key} p={p} c={c} />)}
    </div>
  );
}
