import fs from 'node:fs/promises';
import path from 'node:path';
import {
  canLead, createCardLookup, validateDeck as sharedValidateDeck, normalizeName, preconToDeck, FORMATS,
  type BracketData, type ClientCard, type DeckList, type DeckValidation, type PreconDeck, type FormatId,
} from '@commandery/shared';
import { FIXTURE_BRACKETS, FIXTURE_CARDS, FIXTURE_PRECONS } from './fixture.js';
import type { Logger } from '../util.js';

/** Files the HTTP layer serves under /data/<name>. */
export const DATA_FILES = [
  'cards.client.json', 'tokens.client.json', 'precons.json', 'brackets.json', 'formats.json', 'support.json', 'meta.json',
] as const;

export class CardStore {
  cards: ClientCard[] = [];
  lookup: (name: string) => ClientCard | undefined = () => undefined;
  brackets: BracketData = FIXTURE_BRACKETS;
  precons: PreconDeck[] = [];
  version = 'fixture';
  fixture = false;
  /** Raw bytes for HTTP serving. */
  files = new Map<string, Buffer>();
  private sharedValidatorWorks = true;
  private resolvablePrecons = new Map<FormatId, PreconDeck[]>();

  constructor(readonly dir: string, private log: Logger) {}

  static async load(dir: string, log: Logger): Promise<CardStore> {
    const s = new CardStore(dir, log);
    await s.init();
    return s;
  }

  private async readMaybe(name: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(path.join(this.dir, name));
    } catch {
      return null;
    }
  }

  private async init(): Promise<void> {
    for (const f of DATA_FILES) {
      const b = await this.readMaybe(f);
      if (b) this.files.set(f, b);
    }
    const clientBuf = this.files.get('cards.client.json');
    if (clientBuf) {
      this.cards = JSON.parse(clientBuf.toString('utf8')) as ClientCard[];
    } else {
      const full = await this.readMaybe('cards.full.json');
      if (full) {
        this.cards = JSON.parse(full.toString('utf8')) as ClientCard[]; // CardDef is a superset of ClientCard for lookup purposes
        this.log.warn('cards.client.json missing; using cards.full.json for lookups');
      }
    }
    if (this.cards.length === 0) {
      this.fixture = true;
      this.cards = FIXTURE_CARDS;
      this.log.warn(`No card data in ${this.dir}; using the built-in test fixture (${FIXTURE_CARDS.length} cards)`);
      this.files.set('cards.client.json', Buffer.from(JSON.stringify(FIXTURE_CARDS)));
    }
    this.lookup = createCardLookup(this.cards);

    const br = this.files.get('brackets.json');
    this.brackets = br ? (JSON.parse(br.toString('utf8')) as BracketData) : FIXTURE_BRACKETS;
    if (!br) this.files.set('brackets.json', Buffer.from(JSON.stringify(FIXTURE_BRACKETS)));
    const pr = this.files.get('precons.json');
    this.precons = pr ? (JSON.parse(pr.toString('utf8')) as PreconDeck[]) : FIXTURE_PRECONS;
    if (!pr) this.files.set('precons.json', Buffer.from(JSON.stringify(FIXTURE_PRECONS)));
    const meta = this.files.get('meta.json');
    if (meta) {
      try {
        const m = JSON.parse(meta.toString('utf8')) as { forgeCommit?: string; builtAt?: string };
        this.version = `${(m.forgeCommit ?? 'unknown').slice(0, 8)}@${m.builtAt ?? 'unknown'}`;
      } catch {
        this.version = 'unknown';
      }
    }
    // Detect the declare-stub (validateDeck not implemented yet).
    try {
      sharedValidateDeck({ name: 'probe', format: 'commander', commanders: [], cards: [] }, this.lookup, this.brackets);
    } catch (e) {
      this.sharedValidatorWorks = false;
      this.log.warn('shared validateDeck unavailable, using minimal fallback:', (e as Error).message);
    }
  }

  get sharedValidator(): boolean {
    return this.sharedValidatorWorks;
  }

  validate(deck: DeckList): DeckValidation {
    if (this.sharedValidatorWorks) {
      try {
        return sharedValidateDeck(deck, this.lookup, this.brackets);
      } catch (e) {
        this.log.error('validateDeck threw', e);
        return fallbackResult(['Deck validation failed internally.'], 0);
      }
    }
    const errors: string[] = [];
    let size = deck.commanders.length;
    for (const n of deck.commanders) if (!this.lookup(n)) errors.push(`Unknown card: "${n}"`);
    for (const c of deck.cards) {
      size += c.count;
      if (!this.lookup(c.name)) errors.push(`Unknown card: "${c.name}"`);
    }
    if (deck.commanders.length === 0) errors.push('No commander chosen.');
    if (size !== FORMATS[deck.format].deckSize) errors.push(`Deck has ${size} cards; must have exactly ${FORMATS[deck.format].deckSize}.`);
    return fallbackResult(errors, size);
  }

  /** Precons playable in a format whose every card name resolves; prefer the fully valid ones. */
  botPrecons(format: FormatId = 'commander'): PreconDeck[] {
    const known = this.resolvablePrecons.get(format);
    if (known) return known;
    const ok: PreconDeck[] = [];
    const valid: PreconDeck[] = [];
    for (const p of this.precons) {
      const deck = preconToDeck(p, format);
      if (!deck || ![...deck.commanders, ...deck.cards.map((c) => c.name)].every((n) => this.lookup(n))) continue;
      ok.push(p);
      if (this.validate(deck).ok) valid.push(p);
    }
    const out = valid.length >= 4 ? valid : ok;
    this.resolvablePrecons.set(format, out);
    return out;
  }

  precon(id: string): PreconDeck | undefined {
    return this.precons.find((p) => p.id === id);
  }

  /** Canonical commander display names for a deck (falls back to what was typed). */
  commanderNames(deck: DeckList): string[] {
    return deck.commanders.map((n) => this.lookup(n)?.name ?? n);
  }

  /** The cards that lead a deck, without the signature spells beside an Oathbreaker. */
  leaderNames(deck: DeckList): string[] {
    const names = this.commanderNames(deck);
    if (deck.format !== 'oathbreaker') return names;
    const leaders = names.filter((n) => { const c = this.lookup(n); return !c || canLead(c, deck.format); });
    return leaders.length ? leaders : names;
  }

  /** Union color identity as a sorted WUBRG string ('C' when colorless). */
  identityOf(commanders: string[]): string {
    const set = new Set<string>();
    for (const n of commanders) for (const c of this.lookup(n)?.colorIdentity ?? []) set.add(c);
    const s = ['W', 'U', 'B', 'R', 'G'].filter((c) => set.has(c)).join('');
    return s || 'C';
  }
}

function fallbackResult(errors: string[], size: number): DeckValidation {
  return {
    ok: errors.length === 0, errors, warnings: [], size, colorIdentity: [],
    bracket: { bracket: 1, label: 'Exhibition', gameChangers: [], massLandDenial: [], extraTurns: [], chainedExtraTurns: [], earlyCombos: [], lateCombos: [], reasons: [] },
  };
}

export { normalizeName };
