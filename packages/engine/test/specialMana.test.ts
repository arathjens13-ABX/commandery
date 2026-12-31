import { describe, expect, it } from 'vitest';
import { Play } from './play.js';
import { must, pend } from './helpers.js';

const pool = (p: Play) => Object.entries(p.game.g.player(p.me).mana).filter(([, n]) => n).map(([c, n]) => c.repeat(n)).join('');
function tap(p: Play, card: string, label = /add|double/i) {
  const d = pend(p.game).decision;
  if (d.kind !== 'priority') throw new Error(d.kind);
  const a = d.actions.find((x) => x.type === 'activate' && p.game.g.nameOf(p.game.g.mustObj(x.card)) === card && label.test(x.label));
  if (!a) throw new Error(`${card} is not offered`);
  must(p.game.respond(p.me, d.id, { kind: 'action', actionId: a.id }));
  const pay = p.game.pending();
  if (pay?.decision.kind === 'payMana') must(p.game.respond(p.me, pay.decision.id, { kind: 'payMana', auto: true }));
  return pool(p);
}

describe('mana that depends on the table', () => {
  it('Bloom Tender: one of each color among your permanents', () => {
    expect(tap(new Play({ mine: ['Bloom Tender'] }), 'Bloom Tender')).toBe('G');
    expect(tap(new Play({ mine: ['Bloom Tender', 'Niv-Mizzet, Parun', 'Wind Drake'], theirs: ['Serra Angel'] }), 'Bloom Tender')).toBe('URG');
  });
  it('Faeburrow Elder', () => expect(tap(new Play({ mine: ['Faeburrow Elder'] }), 'Faeburrow Elder')).toBe('WG'));
  it('Tarnation Vista: only from cards of one color', () => {
    const p = new Play({ mine: ['Tarnation Vista', 'Wind Drake', 'Faeburrow Elder', 'Grizzly Bears'] });
    expect(tap(p, 'Tarnation Vista', /for each color/i)).toBe('UG');
  });
  it('Doubling Cube doubles what is left', () => {
    const p = new Play({ mine: ['Doubling Cube'] });
    Object.assign(p.game.g.player(p.me).mana, { G: 5, U: 2 });
    p.game.g.touch(); p.game.refreshPending();
    const got = tap(p, 'Doubling Cube');
    expect(got.length).toBe(8);
    expect(got.length % 2).toBe(0);
  });
  it('Charmed Pendant: the colored mana of the milled card', () => {
    expect(tap(new Play({ mine: ['Charmed Pendant'], library: ['Niv-Mizzet, Parun'] }), 'Charmed Pendant')).toBe('UUURRR');
    expect(tap(new Play({ mine: ['Charmed Pendant'], library: ['Forest'] }), 'Charmed Pendant')).toBe('');
  });
  it('Jeweled Amulet gives back the type that paid for it', () => {
    const p = new Play({ mine: ['Jeweled Amulet'] });
    p.activate('Jeweled Amulet', /charge/i);
    const paid = 'WUBRGC'.split('').find((c) => p.find('Jeweled Amulet').special?.notedMana === c);
    expect(paid).toBeDefined();
    p.find('Jeweled Amulet').tapped = false;
    Object.assign(p.game.g.player(p.me).mana, { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 });
    p.game.g.touch(); p.game.refreshPending();
    expect(tap(p, 'Jeweled Amulet', /add/i)).toBe(paid);
  });
});
