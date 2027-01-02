import { useEffect, useState } from 'react';
import { artPrinting, pictureUrl, readArt } from '@commandery/shared';
import { allMyArt, clearMyArt, setMyArt, useMyArt } from '../cards/myArt';
import { useCardCache } from '../cards/store';
import { useTokens } from '../lib/data';
import { useSettings } from '../lib/settings';
import { useArtPicker } from './ArtPicker';
import { confirmDialog } from './Dialogs';

const FEW = 24;

export function MyArtList() {
  const by = useMyArt((s) => s.by);
  const byId = useCardCache((s) => s.byId);
  const ensureIds = useCardCache((s) => s.ensureIds);
  const textOnly = useSettings((s) => s.textOnly);
  const tokens = useTokens().data;
  const [every, setEvery] = useState(false);
  const picks = allMyArt(by);
  const ids = picks.map(([id]) => id).filter((id) => !id.startsWith('tok:')).join('|');
  useEffect(() => {
    if (ids) void ensureIds(ids.split('|'));
  }, [ids, ensureIds]);
  if (!picks.length) return <p className="muted small">You have not picked art of your own yet. Open any card under Cards, or right-click one at the table, and choose its art. You then see that art whenever anyone plays the card.</p>;
  const nameOf = (id: string) => (id.startsWith('tok:') ? `${tokens?.find((t) => `tok:${t.id}` === id)?.name ?? 'Token'} (token)` : byId[id]?.name ?? id.replace(/-/g, ' '));
  const rows = picks.map(([id, code]) => ({ id, code, name: nameOf(id) })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <>
      <p className="muted small">You see these whenever anyone plays the card.</p>
      <ul className="my-art plain-list">
        {rows.slice(0, every ? undefined : FEW).map(({ id, code, name }) => {
          const pic = readArt(code)?.pic;
          return (
            <li key={id}>
              <button className="my-art-pick" onClick={() => useArtPicker.getState().open({ cardId: id, name })} title={`Change the art of ${name}`}>
                {pic && !textOnly && <img src={pictureUrl(pic, 'small')} alt="" loading="lazy" draggable={false} />}
                <span>
                  <strong>{name}</strong>
                  <small className="muted">{artPrinting(code).toUpperCase().replace('/', ' ')}</small>
                </span>
              </button>
              <button className="btn btn-sm" onClick={() => setMyArt(id, null)} aria-label={`Remove my art for ${name}`}>
                Remove
              </button>
            </li>
          );
        })}
      </ul>
      <div className="row gap wrap">
        {rows.length > FEW && (
          <button className="btn" onClick={() => setEvery(!every)}>
            {every ? 'Show fewer' : `Show all ${rows.length}`}
          </button>
        )}
        <button className="btn" onClick={() => void confirmDialog('Remove all your art picks?', 'Every card goes back to its usual art, or the art its owner chose. Art saved in your decks stays.').then((ok) => ok && clearMyArt())}>
          Remove all
        </button>
      </div>
    </>
  );
}
