import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FORMATS, PROVISIONAL_GAMES, RANKS, REPEAT_FREE, REPEAT_WINDOW_DAYS, seasonAt, type FormatId, type FormatInfo } from '@commandery/shared';
import { WordList } from '../components/Explain';
import { FormatPicker } from '../components/FormatPicker';
import { BRACKET_INFO } from '../lib/glossary';
import { ManaCost } from '../components/ManaCost';
import { RankBadge, seasonLastDay } from '../lib/ratings';
import { useBanlists, useBrackets } from '../lib/data';
import { cx } from '../lib/util';

/** Card names: the first few, and the rest on demand, so that a list of 90 does not push the page away. */
function Names({ names, all, bad }: { names: string[]; /** show every one, e.g. while filtering */ all?: boolean; bad?: boolean }) {
  const [open, setOpen] = useState(false);
  const FEW = 18;
  const cut = !all && !open && names.length > FEW + 4;
  return (
    <div className="name-cloud">
      {(cut ? names.slice(0, FEW) : names).map((n) => (
        <span key={n} className={cx('chip', bad && 'chip-bad')}>
          {n}
        </span>
      ))}
      {!all && names.length > FEW + 4 && (
        <button className="btn-link names-more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {cut ? `Show all ${names.length}` : 'Show fewer'}
        </button>
      )}
    </div>
  );
}

const PLAYED: FormatId[] = ['commander', 'duel-commander', 'brawl', 'oathbreaker'];
const isFormat = (s: string): s is FormatId => (PLAYED as string[]).includes(s);
const GLANCE: [label: string, of: (f: FormatInfo) => string][] = [
  ['Players', (f) => (f.minPlayers === f.maxPlayers ? `${f.minPlayers}` : `${f.minPlayers} to ${f.maxPlayers}`)],
  ['Starting life', (f) => `${f.startingLife}`],
  ['Deck', (f) => `${f.deckSize} cards`],
  ['Led by', (f) => (f.leader === 'Oathbreaker' ? 'A planeswalker and its spell' : f.id === 'brawl' ? 'A legendary creature or planeswalker' : 'A legendary creature')],
  ['Commander damage', (f) => (f.commanderDamageLethal ? `${f.commanderDamageLethal} loses the game` : 'Not used')],
  ['Free mulligan', (f) => (f.freeMulligan === 'never' ? 'No' : 'Yes')],
  ['Brackets', (f) => (f.brackets ? 'Yes, 1 to 5' : 'No')],
];

/** The formats side by side. A phone shows only the chosen one. */
function AtAGlance({ format }: { format: FormatId }) {
  return (
    <table className="glance">
      <thead>
        <tr>
          <td />
          {PLAYED.map((f) => (
            <th key={f} scope="col" className={cx(f === format && 'on')}>
              {FORMATS[f].name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {GLANCE.map(([label, of]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            {PLAYED.map((f) => (
              <td key={f} className={cx(f === format && 'on')}>
                {of(FORMATS[f])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const PARTS: [id: string, name: string][] = [
  ['formats', 'The formats'],
  ['brackets', 'Brackets'],
  ['game-changers', 'Game Changers'],
  ['rated-games', 'Rated games'],
  ['ranks', 'Ranks and seasons'],
  ['words', 'Words in a game'],
  ['sources', 'Official sources'],
];

/** The banned cards of a format, with the date of the list and a filter. */
function Banlist({ name, list, children }: { name: string; list?: { banned: string[]; updated?: string }; children?: (shown: (xs?: string[]) => ReactNode) => ReactNode }) {
  const [q, setQ] = useState('');
  const k = q.trim().toLowerCase();
  const shown = (xs: string[] = []) => <Names names={k ? xs.filter((n) => n.toLowerCase().includes(k)) : xs} all={!!k} bad />;
  return (
    <>
      <h3>
        {name} banlist {list ? `(${list.banned.length})` : ''}
      </h3>
      {list?.updated && <p className="muted small">As announced on {new Date(`${list.updated}T12:00:00Z`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.{name !== 'Brawl' && ' Cards that are banned in every format, such as the ones about ante, are part of the list.'}</p>}
      <input className="input" placeholder="Filter banned cards..." aria-label={`Filter cards banned in ${name}`} value={q} onChange={(e) => setQ(e.target.value)} />
      {shown(list?.banned)}
      {children?.(shown)}
    </>
  );
}

export function FormatsPage() {
  const { hash, key } = useLocation();
  const at = hash.slice(1);
  // /formats#brawl opens on Brawl; a click on another format holds until the next link
  const [picked, setPicked] = useState<{ key: string; format: FormatId } | null>(null);
  const format = picked?.key === key ? picked.format : isFormat(at) ? at : 'commander';
  const season = seasonAt(Date.now());
  const brackets = useBrackets();
  const lists = useBanlists();
  const duel = lists.data?.duelCommander;
  // Links such as /formats#rated-games: go there once the lists above it are in.
  const ready = !!(brackets.data || brackets.error) && !!(lists.data || lists.error);
  useEffect(() => {
    if (at && ready) document.getElementById(at)?.scrollIntoView();
  }, [at, key, ready]);
  return (
    <div className="page prose formats-page">
      <h1>Formats and brackets</h1>
      <nav className="page-parts" aria-label="On this page">
        {PARTS.map(([id, name]) => (
          <Link key={id} to={`#${id}`} replace>
            {name}
          </Link>
        ))}
      </nav>
      <div className="page-body">
      <section id="formats">
        <h2>The formats</h2>
        <FormatPicker className="page-format" value={format} onChange={(f) => setPicked({ key, format: f })} />
        <AtAGlance format={format} />
        {lists.error && <div className="error-box">Could not load the banlists: {lists.error}</div>}
      </section>

      {format === 'commander' && <section id="commander">
        <h2>Commander</h2>
        <ul>
          <li>
            <strong>Pods of 2 to 4 players</strong>, free-for-all. Everyone starts at <strong>40 life</strong>.
          </li>
          <li>
            Your deck is exactly <strong>100 cards</strong>, including your commander(s). Besides basic lands, <strong>no two cards may share a name</strong> (singleton). A few cards, like Relentless Rats, say you may have any number.
          </li>
          <li>
            Your <strong>commander</strong> is a legendary creature (or a card that says it can be your commander) that starts in the <strong>command zone</strong>. You can cast it from there; each time it was cast from the command zone before adds <strong><ManaCost cost="{2}" size="sm" /> more</strong> (commander tax).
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
        <Banlist name="Commander" list={lists.data?.commander} />
      </section>}

      {format === 'duel-commander' && <section id="duel-commander">
        <h2>Duel Commander</h2>
        <p>
          The one-on-one version of Commander, with its own rules and its own banlist. Pick it with the format switch at the top of the lobby. Everything from Commander applies, except:
        </p>
        <ul>
          <li>
            <strong>Two players</strong>, and each starts at <strong>{FORMATS['duel-commander'].startingLife} life</strong>. The player who goes first skips their first draw.
          </li>
          <li>
            <strong>Commander damage does not matter.</strong> However often your commander connects, only life, poison and the other usual ways end the game.
          </li>
          <li>
            <strong>No free mulligan.</strong> Each mulligan puts one card on the bottom, the first one too.
          </li>
          <li>
            With <strong>two commanders</strong>, only the first one you cast from the command zone can be cast from there for the rest of the game (again and again, with the usual tax). The other one has to reach your hand another way.
          </li>
          <li>
            There are <strong>no brackets</strong>: the banlist does that job. Some legends are fine in a deck but <strong>banned as a commander</strong>.
          </li>
        </ul>
        <p>
          Your Commander decks are not lost here: choose one in the lobby, or use Make a Duel version in the deck builder, and you get a copy with the banned cards exchanged. The ready-made decks come in a Duel version too.
        </p>
        <Banlist name="Duel Commander" list={duel}>
          {(shown) => (
            <>
              <h3>Banned as a commander only {duel ? `(${duel.bannedAsCommander.length})` : ''}</h3>
              {shown(duel?.bannedAsCommander)}
            </>
          )}
        </Banlist>
      </section>}

      {format === 'brawl' && <section id="brawl">
        <h2>Brawl</h2>
        <p>
          One-on-one with a commander and the cards of MTG Arena. This is the format Wizards has called Brawl since December 2023, with 100-card decks. Standard Brawl (60 cards) and Competitive Brawl are different formats. Everything from Commander applies, except:
        </p>
        <ul>
          <li>
            <strong>Two players</strong>, and each starts at <strong>{FORMATS.brawl.startingLife} life</strong>. The player who goes first skips their first draw.
          </li>
          <li>
            Only <strong>cards that are on MTG Arena</strong> are allowed, so many old Commander cards are not. Digital-only cards are left out here.
          </li>
          <li>
            Your commander may also be a <strong>legendary planeswalker</strong>.
          </li>
          <li>
            <strong>Commander damage does not matter.</strong> There are <strong>no brackets</strong>: Brawl has its own banlist.
          </li>
          <li>
            With a <strong>colorless commander</strong>, your deck may have basic lands of one type of your choice.
          </li>
        </ul>
        <p>
          To start from a Commander deck, choose it in the lobby or use Make a Brawl version in the deck builder: you get a copy with the cards that are not allowed exchanged for simple ones that are. The more of them your deck has, the more it changes.
        </p>
        <Banlist name="Brawl" list={lists.data?.brawl} />
      </section>}

      {format === 'oathbreaker' && <section id="oathbreaker">
        <h2>Oathbreaker</h2>
        <p>
          Smaller decks, led by a planeswalker with a spell it never forgets. Games are for {FORMATS.oathbreaker.minPlayers} to {FORMATS.oathbreaker.maxPlayers} players here; the format is made for three or more. What is different from Commander:
        </p>
        <ul>
          <li>
            Your deck is exactly <strong>{FORMATS.oathbreaker.deckSize} cards</strong>, and everyone starts at <strong>{FORMATS.oathbreaker.startingLife} life</strong>. Everyone draws on their first turn, the first player too.
          </li>
          <li>
            Your <strong>Oathbreaker</strong> is any <strong>planeswalker</strong>. It works like a commander: it starts in the command zone, costs <ManaCost cost="{2}" size="sm" /> more for each earlier cast from there, and sets the colors of your deck.
          </li>
          <li>
            Beside it starts your <strong>signature spell</strong>, one <strong>instant or sorcery</strong> in your Oathbreaker's colors. You can cast it from the command zone <strong>only while your Oathbreaker is on the battlefield under your control</strong>. It has its own <ManaCost cost="{2}" size="sm" /> tax and always goes back to the command zone.
          </li>
          <li>
            Two planeswalkers with <strong>partner</strong> can lead a deck together. Each has its own signature spell.
          </li>
          <li>
            <strong>Commander damage does not matter</strong>, and there are no brackets.
          </li>
        </ul>
        <p>There are ready-made decks for bots and beginners. No official ones exist, so these are made for this site.</p>
        <Banlist name="Oathbreaker" list={lists.data?.oathbreaker} />
      </section>}

      <section id="brackets">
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

      <section id="game-changers">
        <h2>Game Changers {brackets.data ? `(${brackets.data.gameChangers.length})` : ''}</h2>
        <p>Cards that dramatically warp games (fast mana, tutors, free spells and the like). Three or fewer keeps a deck in Bracket 3; four or more is Bracket 4.</p>
        {brackets.error && <div className="error-box">Could not load the list: {brackets.error}</div>}
        {!brackets.data && !brackets.error && <div className="muted">Loading...</div>}
        <Names names={brackets.data?.gameChangers ?? []} />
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

      <section id="rated-games">
        <h2>Rated games and the ladder</h2>
        <p>
          Only games between human players with an account are rated. Find a pod and Find a match are always rated, and so are tables hosted as rated, which anyone can join. Tables with bots, private tables (password or invite link), challenges, variants and random battles are casual.
        </p>
        <p>
          Two-player games (duels) and games of three or four (pods) have separate ratings and ladders, and every format has its own. Everyone starts at 1000, and a rating is provisional for its first {PROVISIONAL_GAMES} games.
        </p>
        <p>
          Playing the same people over and over counts less and less: your first {REPEAT_FREE} rated games against a player within {REPEAT_WINDOW_DAYS} days count in full, and each one after that half as much as the one before, for wins and losses alike.
        </p>
        <p>
          To keep the ladder honest, a rated game counts only once every player has had at least 4 turns of their own.
          If it ends sooner (for example somebody concedes right away) it is recorded as <strong>unrated</strong>. The one exception: if at least one full round was played and somebody concedes, the players who lost still take their rating loss, but the winner gains nothing.
        </p>
      </section>

      <section id="ranks">
        <h2>Ranks and seasons</h2>
        <p>
          After {PROVISIONAL_GAMES} rated games your rating also gives you a rank, one for duels and one for pods in each format. It moves with your rating, up and down.
        </p>
        <ul className="rank-list">
          {RANKS.map((r, i) => (
            <li key={r.id}>
              <RankBadge rank={r.id} size={20} label /> <span className="muted">{i === 0 ? `below ${RANKS[1]!.from}` : i === RANKS.length - 1 ? `${r.from} and up` : `${r.from} to ${RANKS[i + 1]!.from - 1}`}</span>
            </li>
          ))}
        </ul>
        <p>
          A season lasts three months. When a new one starts, the ladder is empty again and every rating moves halfway back to 1000: 1200 becomes 1100, and 900 becomes 950. Your first rated game of the season puts you back on the ladder with a rank. Earlier seasons stay on your page and on the ladder page. Season {season} runs until {seasonLastDay(season)}.
        </p>
      </section>

      <section id="words">
        <h2>Words you meet in a game</h2>
        <p>The same texts open when you point at one of these words, or tap it, while you play.</p>
        <WordList fold />
      </section>

      <section id="sources">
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
            <a href="https://www.duelcommander.org/rules/" target="_blank" rel="noreferrer">
              Duel Commander: rules
            </a>{' '}
            and{' '}
            <a href="https://www.duelcommander.org/banlist/" target="_blank" rel="noreferrer">
              banlist
            </a>
          </li>
          <li>
            <a href="https://magic.wizards.com/en/formats/brawl" target="_blank" rel="noreferrer">
              Wizards of the Coast: Brawl
            </a>{' '}
            and{' '}
            <a href="https://magic.wizards.com/en/banned-restricted-list" target="_blank" rel="noreferrer">
              its banlist
            </a>
          </li>
          <li>
            <a href="https://oathbreakermtg.org/rules/" target="_blank" rel="noreferrer">
              Oathbreaker: rules
            </a>{' '}
            and{' '}
            <a href="https://oathbreakermtg.org/banned-list/" target="_blank" rel="noreferrer">
              banlist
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
    </div>
  );
}
