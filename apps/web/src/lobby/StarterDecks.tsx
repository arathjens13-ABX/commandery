// First visit: three ready-made decks that are easy to pick up, as pictures to choose from.
import { Link } from 'react-router-dom';
import { ColorPips } from '../components/ManaCost';
import { artFocus, artPosition } from '../cards/artFocus';
import { artCropUrl, useImageHealth, useImageSet } from '../cards/images';
import { FORMATS, type ClientCard, type PreconDeck } from '@commandery/shared';
import { choosePrecon, useLobbyDeck } from './deckChoice';
import { identityOf, useCommanderCards } from './visuals';

const STARTERS: [id: string, blurb: string][] = [
  ['cmm-sliver-swarm', 'Every sliver makes the others stronger.'],
  ['scd-token-triumph', 'Make a crowd of small creatures, then grow them all.'],
  ['scd-grave-danger', 'Fill your graveyard and bring the zombies back.'],
];

function Art({ card }: { card?: ClientCard }) {
  const set = useImageSet(card?.image);
  const url = artCropUrl(set?.large?.[0] ?? set?.normal[0]);
  const broken = useImageHealth((s) => !!url && s.broken.has(url));
  return (
    <span className="pick-art">
      {url && !broken ? <img src={url} alt="" draggable={false} style={{ objectPosition: artPosition(artFocus(card!.image)) }} /> : <ColorPips colors={card ? identityOf([card]) : []} size="lg" />}
      {url && !broken && set?.artist && <small>Art by {set.artist}. ™ &amp; © Wizards of the Coast</small>}
    </span>
  );
}

function Starter({ deck, blurb, on, onPick }: { deck: PreconDeck; blurb: string; on: boolean; onPick(id: string): void }) {
  const [card] = useCommanderCards(deck.commanders.slice(0, 1));
  return (
    <button
      type="button"
      className="pick"
      aria-pressed={on}
      onClick={() => {
        onPick(deck.id);
        document.querySelector('.lobby-hero')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      }}
    >
      <Art card={card} />
      <strong>{deck.name}</strong>
      <span className="muted">{blurb}</span>
    </button>
  );
}

export function StarterDecks() {
  const { deck, precons, format } = useLobbyDeck();
  const picks = STARTERS.flatMap(([id, blurb]) => precons.filter((p) => p.id === id).map((p) => ({ p, blurb })));
  const pick = (id: string) => choosePrecon(id, format);
  if (!picks.length) return null;
  return (
    <section aria-labelledby="starters-title">
      <div className="section-head">
        <h2 id="starters-title">Good decks to start with</h2>
        <Link to={format === 'commander' ? '/formats' : `/formats#${format}`}>How {FORMATS[format].name} works</Link>
      </div>
      <p className="picks-intro muted">Commander in your browser, free, with the rules enforced for you. Pick a deck and play the bots.</p>
      <div className="picks">
        {picks.map(({ p, blurb }) => (
          <Starter key={p.id} deck={p} blurb={blurb} onPick={pick} on={deck?.kind === 'precon' && deck.id === p.id} />
        ))}
      </div>
    </section>
  );
}
