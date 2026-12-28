import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { cardSupport } from '../src/support.js';
import { parseScript, parseLine } from '../src/load/parseScript.js';
import { card, FIXTURE_CARDS } from './fixtures/cards.js';
import { DATA_DIR, loadDbSync } from '../src/tools/shared.js';
import { join } from 'node:path';

describe('parseScript', () => {
  it('parses an ability line into kind/api/params', () => {
    const a = parseLine('A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3 | SpellDescription$ x')!;
    expect(a.kind).toBe('SP');
    expect(a.api).toBe('DealDamage');
    expect(a.params.NumDmg).toBe('3');
    const t = parseLine('T:Mode$ ChangesZone | Origin$ Any | Execute$ X')!;
    expect(t.kind).toBe('T');
    expect(t.api).toBe('ChangesZone');
  });
  it('parses hybrid/phyrexian costs and types', () => {
    const c = parseScript('Name:Foo\nManaCost:W/U 2 G/P\nTypes:Legendary Creature Elf Druid\nPT:1/1\nK:Flying');
    expect(c.faces[0].manaCost).toBe('{W/U}{2}{G/P}');
    expect(c.faces[0].types.supertypes).toEqual(['Legendary']);
    expect(c.faces[0].types.subtypes).toEqual(['Elf', 'Druid']);
    expect(c.canBeCommander).toBe(true);
    expect(c.faces[0].keywords).toEqual(['Flying']);
  });
});

describe('cardSupport', () => {
  it('the fixture cards are fully automated', () => {
    for (const name of ['Sol Ring', 'Lightning Bolt', 'Counterspell', 'Swords to Plowshares', 'Serra Angel', 'Cultivate', 'Grizzly Bears', 'Forest', 'Llanowar Elves']) {
      const r = cardSupport(card(name));
      expect(r, name).toEqual({ level: 'full', unsupported: [] });
    }
  });
  it('unknown effects are reported and make the card manual/partial, never silently ignored', () => {
    const c = parseScript('Name:Weird\nManaCost:1\nTypes:Sorcery\nA:SP$ SomeFutureEffect | Foo$ Bar | SubAbility$ DBx\nSVar:DBx:DB$ Draw | NumCards$ 1');
    const r = cardSupport(c);
    expect(r.level).not.toBe('full');
    expect(r.unsupported).toContain('api:SomeFutureEffect');
    const k = parseScript('Name:Weird2\nManaCost:1\nTypes:Creature Dude\nPT:1/1\nK:Flying\nK:Somefuturekeyword');
    expect(cardSupport(k).unsupported).toContain('keyword:Somefuturekeyword');
    expect(cardSupport(k).level).toBe('partial');
  });
  it('names the printed lines played by hand, and only those', () => {
    const c = parseScript(['Name:Weird3', 'ManaCost:1', 'Types:Creature Dude', 'PT:1/1', 'K:Flying', 'K:MadeUpKeyword:DBx',
      'A:AB$ SomeFutureEffect | Cost$ T | SpellDescription$ Restart the game with CARDNAME.', 'A:AB$ Draw | Cost$ 1 | SpellDescription$ Draw a card.',
      'Oracle:Flying\\n{T}: Restart the game with Weird3.\\n{1}: Draw a card.'].join('\n'));
    expect(cardSupport(c).byHand).toEqual(['{T}: Restart the game with Weird3.']);
    expect(cardSupport(card('Sol Ring')).byHand).toBeUndefined();
  });
  it('every fixture produces a report', () => {
    for (const c of FIXTURE_CARDS) expect(['full', 'partial', 'manual']).toContain(cardSupport(c).level);
  });
  const real = existsSync(join(DATA_DIR, 'cards.full.json'));
  (real ? it : it.skip)('the generated database is mostly automated (smoke)', () => {
    const db = loadDbSync();
    let full = 0, n = 0;
    for (const c of db.byId.values()) { if (c.legal.commander !== 'legal') continue; n++; if (cardSupport(c).level === 'full') full++; }
    expect(full / n).toBeGreaterThan(0.4);
    for (const c of db.byId.values()) for (const t of cardSupport(c).byHand ?? []) expect(t, c.name).not.toMatch(/CARDNAME|NICKNAME|^\w+:\w/);
    void readFileSync;
  });
});
