import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
import { pend, respond, addMana } from './helpers.js';

function run(g: Play, label: RegExp, want = 99) {
  addMana(g.game, g.me, { C: 9 }); g.game.refreshPending();
  const d = pend(g.game).decision;
  const a = d.kind === 'priority' ? d.actions.find((x) => label.test(x.label)) : undefined;
  if (!a) return { offered: false, max: -1 };
  respond(g.game, { kind: 'action', actionId: a.id });
  let max = 0;
  for (let i = 0; i < 12; i++) {
    const p = pend(g.game).decision;
    if (p.kind === 'priority') {
      if (!g.game.g.s.stack.length) break;
      respond(g.game, { kind: 'action', actionId: p.actions.find((x) => x.type === 'pass' && !x.until)!.id });
    } else if (p.kind === 'chooseNumber') { max = p.max; respond(g.game, { kind: 'number', value: Math.min(want, p.max) }); }
    else if (p.kind === 'chooseOption') respond(g.game, { kind: 'options', ids: [p.options[0].id] });
    else if (p.kind === 'payMana') respond(g.game, { kind: 'payMana', auto: true });
    else break;
  }
  return { offered: true, max };
}

describe('X costs', () => {
  it('Hazel of the Rootbloom adds no mana without tokens', () => {
    const g = new Play({ mine: ['Hazel of the Rootbloom'] });
    expect(run(g, /combination/).max).toBe(0);
    const m = g.game.g.player(g.me).mana;
    expect(m.W + m.U + m.B + m.R + m.G).toBe(0);
  });
  it('Osgir only offers the mana values in the graveyard', () => {
    const g = new Play({ mine: ['Osgir, the Reconstructor'], graveyard: ['Mind Stone'] });
    expect(run(g, /copies/).max).toBe(2);
    expect(g.all('Mind Stone')).toHaveLength(2);
    expect(g.zone('exile')).toContain('Mind Stone');
  });
  it('Osgir cannot pay X 0 with a two-mana artifact', () => {
    const g = new Play({ mine: ['Osgir, the Reconstructor'], graveyard: ['Mind Stone'] });
    run(g, /copies/, 0);
    expect(g.zone('graveyard')).toContain('Mind Stone');
    expect(g.all('Mind Stone')).toHaveLength(0);
  });
});

describe('populate', () => {
  it('Trostani labels the ability', () => {
    const g = new Play({ mine: ["Trostani, Selesnya's Voice"] });
    expect(run(g, /Populate/).offered).toBe(true);
  });
});
