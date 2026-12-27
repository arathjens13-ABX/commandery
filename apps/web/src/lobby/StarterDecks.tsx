// Three ready-made decks that are easy to pick up, as pictures to choose from: on a first visit to the lobby, and in the deck builder.
import { Link } from 'react-router-dom';
import { ColorPips } from '../components/ManaCost';
import { artFocus, artPosition } from '../cards/artFocus';
import { artCropUrl, useImageHealth, useImageSet } from '../cards/images';
import { FORMATS, type ClientCard, type FormatId, type PreconDeck } from '@commandery/shared';
import { choosePrecon, useLobbyDeck } from './deckChoice';
import { identityOf, useCommanderCards } from './visuals';

const STARTERS: [id: string, blurb: string][] = [
  ['cmm-sliver-swarm', 'Every sliver makes the others stronger.'],
  ['scd-token-triumph', 'Make a crowd of small creatures, then grow them all.'],
  ['scd-grave-danger', 'Fill your graveyard and bring the zombies back.'],
];
/** For formats that do not have (all of) those. */
const OTHERS: Partial<Record<FormatId, typeof STARTERS>> = {
  brawl: [
    ['fdc-reign-of-dragons', 'Big dragons that hit from above.'],
    ['fdc-calling-all-angels', 'Angels, lifegain and a strong late game.'],
    ['scd-grave-danger', 'Fill your graveyard and bring the zombies back.'],
  ],
  oathbreaker: [
    ['oath-chandra-torch-of-defiance', 'Cheap burn, and a Lightning Bolt you never run out of.'],
    ['oath-freyalise-llanowar-s-fury', 'Elves make mana, mana makes more elves.'],
    ['oath-elspeth-knight-errant', 'A small army that keeps growing.'],
  ],
};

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

function Starter({ deck, blurb, on, onPick }: { deck: PreconDeck; blurb: string; on?: boolean; onPick(deck: PreconDeck): void }) {
  const [card] = useCommanderCards(deck.commanders.slice(0, 1));
  return (
    <button
      type="button"
      className="pick"
      aria-pressed={on}
      onClick={() => onPick(deck)}
    >
      <Art card={card} />
      <strong>{deck.name}</strong>
      <span className="muted">{blurb}</span>
    </button>
  );
}

/** The pictures alone. Nothing while the ready-made decks are loading, or if they cannot be loaded. */
export function StarterPicks({ format, picked, onPick }: { format: FormatId; /** the deck that is chosen now, where that means something */ picked?: string | null; onPick(deck: PreconDeck): void }) {
  const { precons } = useLobbyDeck(format);
  const picks = (OTHERS[format] ?? STARTERS).flatMap(([id, blurb]) => precons.filter((p) => p.id === id).map((p) => ({ p, blurb })));
  if (!picks.length) return null;
  return (
    <div className="picks">
      {picks.map(({ p, blurb }) => (
        <Starter key={p.id} deck={p} blurb={blurb} onPick={onPick} on={picked === undefined ? undefined : p.id === picked} />
      ))}
    </div>
  );
}

export function StarterDecks() {
  const { deck, precons, format } = useLobbyDeck();
  if (!precons.length) return null;
  const pick = (p: PreconDeck) => {
    choosePrecon(p.id, format);
    document.querySelector('.lobby-hero')?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  return (
    <section aria-labelledby="starters-title">
      <div className="section-head">
        <h2 id="starters-title">Good decks to start with</h2>
        <Link to={format === 'commander' ? '/formats' : `/formats#${format}`}>How {FORMATS[format].name} works</Link>
      </div>
      <p className="picks-intro muted">{FORMATS[format].name} in your browser, free, with the rules enforced for you. Pick a deck and play the bots.</p>
      <StarterPicks format={format} picked={deck?.kind === 'precon' ? deck.id : null} onPick={pick} />
    </section>
  );
}
