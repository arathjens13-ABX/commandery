import { useMemo, useState } from 'react';
import { useBanlists, useBrackets } from '../lib/data';

const BRACKET_INFO: { n: number; name: string; blurb: string; rules: string[] }[] = [
  {
    n: 1,
    name: 'Exhibition',
    blurb: 'Theme first. Win-conditions and power are secondary; games are slow and goofy on purpose.',
    rules: ['No Game Changers', 'No mass land denial', 'No extra-turn cards or only incidental ones', 'No two-card infinite combos', 'Tutors are rare'],
  },
  {
    n: 2,
    name: 'Core',
    blurb: 'The level of a typical modern preconstructed deck: straightforward, with a few upgrades.',
    rules: ['No Game Changers', 'No mass land denial', 'No chained extra turns (a couple of single extra turns are fine)', 'No two-card infinite combos', 'Few tutors'],
  },
  {
    n: 3,
    name: 'Upgraded',
    blurb: 'Powered beyond a precon: refined mana, good synergy, strong interaction, but not fully optimized.',
    rules: ['Up to three Game Changers', 'No mass land denial', 'No chained extra turns', 'Two-card combos are allowed, but only late in the game'],
  },
  {
    n: 4,
    name: 'Optimized',
    blurb: 'High power. Anything goes beyond the banned list: fast mana, tutors, early combos, mass land denial.',
    rules: ['No restrictions beyond the banlist', 'Four or more Game Changers, mass land denial, chained extra turns and early combos all push a deck here'],
  },
  {
    n: 5,
    name: 'cEDH',
    blurb: 'Competitive Commander, built to win the table as fast and reliably as possible with a metagame in mind.',
    rules: ['Same card pool as Bracket 4, but played to win with tight, tuned lists', 'Never auto-estimated: you declare Bracket 5 yourself'],
  },
];

export function FormatsPage() {
  const brackets = useBrackets();
  const lists = useBanlists();
  const [q, setQ] = useState('');
  const banned = useMemo(() => {
    const k = q.trim().toLowerCase();
    return (lists.data?.commander.banned ?? []).filter((n) => !k || n.toLowerCase().includes(k));
  }, [lists.data, q]);
  return (
    <div className="page prose">
      <h1>Formats and brackets</h1>

      <section>
        <h2>Commander in plain language</h2>
        <ul>
          <li>
            <strong>Pods of 2 to 4 players</strong>, free-for-all. Everyone starts at <strong>40 life</strong>.
          </li>
          <li>
            Your deck is exactly <strong>100 cards</strong>, including your commander(s). Besides basic lands, <strong>no two cards may share a name</strong> (singleton). A few cards, like Relentless Rats, say you may have any number.
          </li>
          <li>
            Your <strong>commander</strong> is a legendary creature (or a card that says it can be your commander) that starts in the <strong>command zone</strong>. You can cast it from there; each time it was cast from the command zone before adds <strong>{'{2}'} more</strong> (commander tax).
          </li>
          <li>
            Every card in your deck must fit your commander's <strong>color identity</strong>: the colors in its mana cost, color indicator and rules text (not reminder text). Hybrid symbols count both colors.
          </li>
          <li>
            If a commander would go to the graveyard, exile, hand or library, you may put it back in the command zone instead.
          </li>
          <li>
            <strong>Commander damage:</strong> 21 or more combat damage from a single commander eliminates a player, tracked separately for each commander.
          </li>
          <li>
            <strong>Partner</strong>, Partner with, Friends forever, Choose a Background and Doctor's companion let some commanders pair up; the pair shares one combined color identity.
          </li>
          <li>
            <strong>Mulligans:</strong> Commandery gives everyone one free mulligan (London style: draw seven, then bottom cards for each mulligan after the free one).
          </li>
          <li>
            In a multiplayer game, a player who loses leaves the game: their permanents and spells go with them.
          </li>
          <li>
            A <strong>banlist</strong> (below) removes cards for power-level or play-pattern reasons. Cards that are not tournament legal (silver-border, acorn, Alchemy, and similar) are not allowed.
          </li>
        </ul>
      </section>

      <section>
        <h2>The five Commander Brackets</h2>
        <p>
          Brackets are a way to talk about power level before the game so everyone at the table has fun. The deckbuilder estimates a bracket from your list; you can pick any bracket when making a table. The estimate follows the published guidance and is only a conversation starter.
        </p>
        <div className="bracket-grid">
          {BRACKET_INFO.map((b) => (
            <div key={b.n} className={`panel bracket-card bracket-${b.n}`}>
              <h3>
                {b.n}. {b.name}
              </h3>
              <p>{b.blurb}</p>
              <ul>
                {b.rules.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2>Game Changers {brackets.data ? `(${brackets.data.gameChangers.length})` : ''}</h2>
        <p>Cards that dramatically warp games (fast mana, tutors, free spells and the like). Three or fewer keeps a deck in Bracket 3; four or more is Bracket 4.</p>
        {brackets.error && <div className="error-box">Could not load the list: {brackets.error}</div>}
        {!brackets.data && !brackets.error && <div className="muted">Loading...</div>}
        <div className="name-cloud">
          {brackets.data?.gameChangers.map((n) => (
            <span key={n} className="chip">
              {n}
            </span>
          ))}
        </div>
        {brackets.data && (
          <details>
            <summary>Other bracket signals</summary>
            <p>
              <strong>Mass land denial:</strong> {brackets.data.massLandDenial.join(', ') || 'none'}
            </p>
            <p>
              <strong>Extra turns:</strong> {brackets.data.extraTurns.join(', ') || 'none'}
            </p>
            <p>
              <strong>Chained extra turns:</strong> {brackets.data.chainedExtraTurns.join(', ') || 'none'}
            </p>
            <p className="muted small">{brackets.data.combos.length} known two-card combos are tracked (early game and late game).</p>
          </details>
        )}
      </section>

      <section>
        <h2>Commander banlist {lists.data ? `(${lists.data.commander.banned.length})` : ''}</h2>
        <input className="input" placeholder="Filter banned cards..." aria-label="Filter banned cards" value={q} onChange={(e) => setQ(e.target.value)} />
        {lists.error && <div className="error-box">Could not load the banlist: {lists.error}</div>}
        <div className="name-cloud" style={{ marginTop: 8 }}>
          {banned.map((n) => (
            <span key={n} className="chip chip-bad">
              {n}
            </span>
          ))}
        </div>
      </section>

      <section id="rated-games">
        <h2>Rated games and the ladder</h2>
        <p>
          Only games between human players are rated (tables with bots and practice games never are). To keep the ladder honest, a rated game counts only once every player has had at least 4 turns of their own.
          If it ends sooner (for example somebody concedes right away) it is recorded as <strong>unrated</strong>. The one exception: if at least one full round was played and somebody concedes, the players who lost still take their rating loss, but the winner gains nothing.
        </p>
      </section>

      <section>
        <h2>Official sources</h2>
        <ul>
          <li>
            <a href="https://magic.wizards.com/en/formats/commander" target="_blank" rel="noreferrer">
              Wizards of the Coast: Commander format page
            </a>
          </li>
          <li>
            <a href="https://mtgcommander.net/index.php/rules/" target="_blank" rel="noreferrer">
              Commander Rules Committee: rules and banlist
            </a>
          </li>
          <li>
            <a href="https://magic.wizards.com/en/rules" target="_blank" rel="noreferrer">
              Magic Comprehensive Rules
            </a>
          </li>
          <li>
            <a href="https://magic.wizards.com/en/news/announcements/commander-brackets-beta-update-february-9-2025" target="_blank" rel="noreferrer">
              Commander Brackets announcement
            </a>
          </li>
        </ul>
        <p className="muted small">Where this page and the official sources differ, the official sources win.</p>
      </section>
    </div>
  );
}
