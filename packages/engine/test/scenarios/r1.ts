import { S, scn, T, C, O, N, B, YES, keep, by, runAll } from './kit.js';
// ---------- counters / tokens doublers
scn('Hardened Scales + Doubling Season: one counter becomes 4 (scales first) or 3', (ck) => {
  const s = S([{ bf: ['Hardened Scales', 'Doubling Season', 'Grizzly Bears'], hand: ['Travel Preparations'] }]);
  s.cast('Travel Preparations', [T('Grizzly Bears')]);
  ck('counters', [3, 4].includes(s.ctr(s.one('Grizzly Bears'))), true); return s;
});
scn('Cathars Crusade + Anointed Procession + 2 tokens: every creature gets a counter per creature entering', (ck) => {
  const s = S([{ bf: ["Cathars' Crusade", 'Anointed Procession', 'Grizzly Bears'], hand: ['Raise the Alarm'] }]);
  s.cast('Raise the Alarm');
  ck('soldiers', s.count('Soldier Token'), 4); ck('bear', s.pt(s.one('Grizzly Bears')), '6/6'); ck('soldier', s.pt(s.one('Soldier Token')), '5/5'); return s;
});
scn('Academy Manufactor + Anointed Procession: one Treasure becomes 2 of each', (ck) => {
  const s = S([{ bf: ['Academy Manufactor', 'Anointed Procession'], hand: ['Strike It Rich'] }]);
  s.cast('Strike It Rich');
  ck('clue/food/treasure', [s.count('Clue Token'), s.count('Food Token'), s.count('Treasure Token')], [2, 2, 2]); return s;
});
scn('Two Academy Manufactors: one Treasure becomes 3 of each', (ck) => {
  const s = S([{ bf: ['Academy Manufactor', 'Academy Manufactor'], hand: ['Strike It Rich'] }]);
  s.cast('Strike It Rich');
  ck('clue/food/treasure', [s.count('Clue Token'), s.count('Food Token'), s.count('Treasure Token')], [3, 3, 3]); return s;
});
scn('Doubling Season + planeswalker enters with double loyalty, but + ability only adds printed', (ck) => {
  const s = S([{ bf: ['Doubling Season'], hand: ['Jace Beleren'] }]);
  s.cast('Jace Beleren'); const j = s.one('Jace Beleren'); ck('enter', s.ctr(j, 'LOYALTY'), 6);
  s.do(/each player draws a card/i); ck('+2 as cost', s.ctr(j, 'LOYALTY'), 8); return s;
});
// ---------- graveyard replacement
scn('Rest in Peace: Blood Artist does not see creatures die; Wrath exiles', (ck) => {
  const s = S([{ bf: ['Rest in Peace', 'Blood Artist', 'Grizzly Bears'], hand: ['Wrath of God'] }, { bf: ['Grizzly Bears'] }]);
  const l = s.life(s.opp); s.cast('Wrath of God');
  ck('opp life', s.life(s.opp), l); ck('gy', s.zone('graveyard'), []); ck('exiled', s.zone('exile').sort(), ['Blood Artist', 'Grizzly Bears', 'Wrath of God']); return s;
});
scn('Wrath with Blood Artist: sees everything die simultaneously incl. itself', (ck) => {
  const s = S([{ bf: ['Blood Artist', 'Grizzly Bears'], hand: ['Wrath of God'] }, { bf: ['Grizzly Bears', 'Grizzly Bears'] }]);
  const l = s.life(s.opp); s.cast('Wrath of God', [keep(T('P2'))]); 
  ck('drain 4', l - s.life(s.opp), 4); return s;
});
scn('Commander dies: dies-trigger fires and it can still go to the command zone', (ck) => {
  const s = S([{ bf: ['Grave Pact'], hand: ['Murder'], cmd: 'Isamaru, Hound of Konda' }, { bf: ['Grizzly Bears'] }]);
  s.cast('Isamaru, Hound of Konda'); s.cast('Murder', [T('Isamaru, Hound of Konda'), O(/command/, /yes|command/i)]);
  ck('grave pact hit', s.count('Grizzly Bears'), 0); ck('cmd zone', s.zone('command'), ['Isamaru, Hound of Konda']);
  s.cast('Isamaru, Hound of Konda'); ck('tax', s.g.player(s.me).cmdrCasts[Object.keys(s.g.player(s.me).cmdrCasts)[0]], 2); return s;
});
// ---------- layers
scn('Blood Moon + Urborg: Urborg is just a Mountain', (ck) => {
  const s = S([{ bf: ['Urborg, Tomb of Yawgmoth', 'Blood Moon', 'Forest', 'Command Tower'] }]);
  ck('forest subtypes', s.ch(s.one('Forest')).subtypes, ['Forest']); ck('urborg', s.ch(s.one('Urborg, Tomb of Yawgmoth')).subtypes, ['Mountain']); ck('tower', s.ch(s.one('Command Tower')).subtypes, ['Mountain']); return s;
});
scn('Darksteel Mutation on a commander with counters and an anthem', (ck) => {
  const s = S([{ bf: ['Glorious Anthem', 'Atraxa, Praetors\' Voice'], hand: ['Darksteel Mutation', 'Travel Preparations'] }]);
  const a = s.one("Atraxa, Praetors' Voice"); s.cast('Darksteel Mutation', [T("Atraxa, Praetors' Voice")]); s.cast('Travel Preparations', [T("Atraxa, Praetors' Voice")]);
  ck('pt', s.pt(a), '2/3'); ck('kw', s.ch(a).keywords.map(String).sort(), ['Indestructible']); ck('types', s.ch(a).types.sort(), ['artifact', 'creature']); ck('sub', s.ch(a).subtypes, ['Insect']); return s;
});
scn('Imprisoned in the Moon on a planeswalker commander-like: colorless land taps for {C}, loses loyalty abilities', (ck) => {
  const s = S([{ bf: ['Jace Beleren', 'Grizzly Bears'], hand: ['Imprisoned in the Moon'] }]);
  s.cast('Imprisoned in the Moon', [T('Jace Beleren')]); const j = s.one('Jace Beleren');
  ck('types', s.ch(j).types, ['land']); ck('acts', s.actions().filter((a) => 'card' in a && a.card === j).length, 1); return s;
});
scn('Song of the Dryads on a creature with Lure of anthem: only a Forest', (ck) => {
  const s = S([{ bf: ['Glorious Anthem'], hand: ['Song of the Dryads'] }, { bf: ['Sengir Vampire'] }]);
  s.cast('Song of the Dryads', [T('Sengir Vampire')]); const v = s.one('Sengir Vampire');
  ck('types', [s.ch(v).types, s.ch(v).subtypes, s.ch(v).colors], [['land'], ['Forest'], []]); return s;
});
scn("Kenrith's Transformation then Humility-style; aura leaves -> back to normal", (ck) => {
  const s = S([{ hand: ["Kenrith's Transformation", 'Disenchant'] }, { bf: ['Serra Angel'] }]);
  s.cast("Kenrith's Transformation", [T('Serra Angel')]); const v = s.one('Serra Angel'); ck('elk', [s.pt(v), s.ch(v).keywords], ['3/3', []]);
  s.cast('Disenchant', [T("Kenrith's Transformation")]); ck('back', [s.pt(v), s.ch(v).keywords.length > 0], ['4/4', true]); return s;
});
scn('Humility + Glorious Anthem + Serra Angel', (ck) => {
  const s = S([{ bf: ['Humility', 'Glorious Anthem', 'Serra Angel'] }]);
  const v = s.one('Serra Angel'); ck('2/2 no abilities', [s.pt(v), s.ch(v).keywords], ['2/2', []]); return s;
});
// ---------- triggers doubling
scn('Panharmonicon + Yarok + Mulldrifter: ETB triggers three times', (ck) => {
  const s = S([{ bf: ['Panharmonicon', 'Yarok, the Desecrated'], hand: ['Mulldrifter'] }]);
  const h = s.zone('hand').length; s.cast('Mulldrifter', [], { alt: undefined }); ck('drew 6', s.zone('hand').length, h - 1 + 6); return s;
});
scn('Evoke Mulldrifter with Panharmonicon: 4 cards, one sacrifice', (ck) => {
  const s = S([{ bf: ['Panharmonicon'], hand: ['Mulldrifter'] }]);
  const h = s.zone('hand').length; s.do(/evoke/i); ck('drew 4', s.zone('hand').length, h - 1 + 4); ck('gone', s.zone('graveyard'), ['Mulldrifter']); return s;
});
scn('Strionic Resonator copies an ETB trigger', (ck) => {
  const s = S([{ bf: ['Strionic Resonator'], hand: ['Mulldrifter'] }]); s.stops(s.me);
  const h = s.zone('hand').length; s.do((a) => a.type === 'cast' && !/evoke/i.test(a.label), [], { hold: true });
  s.until((x) => x.g.s.stack.some((i) => i.kind === 'triggered')); s.do(/copy target triggered/i, [T(/./)]);
  ck('drew 4', s.zone('hand').length, h - 1 + 4); return s;
});
// ---------- copies
scn('Spark Double copies my commander: not legendary, extra counter', (ck) => {
  const s = S([{ hand: ['Spark Double'], cmd: 'Isamaru, Hound of Konda' }]);
  s.cast('Isamaru, Hound of Konda'); s.cast('Spark Double', [YES(), C(/./, 'Isamaru, Hound of Konda')]);
  ck('two', s.count('Isamaru, Hound of Konda'), 2); ck('3/3', s.all('Isamaru, Hound of Konda').map((i) => s.pt(i)).sort(), ['2/2', '3/3']); return s;
});
scn('Phyrexian Metamorph copying Sol Ring keeps artifact, then Clone copying Metamorph', (ck) => {
  const s = S([{ bf: ['Serra Angel'], hand: ['Phyrexian Metamorph', 'Clone'] }]);
  s.cast('Phyrexian Metamorph', [YES(), C(/./, 'Serra Angel')]); const m = s.all('Serra Angel')[1]; ck('types', s.ch(m).types.sort(), ['artifact', 'creature']);
  s.cast('Clone', [YES(), C(/./, m)]); ck('clone also artifact', s.ch(s.all('Serra Angel')[2]).types.sort(), ['artifact', 'creature']); return s;
});
scn('Mirage Mirror becomes a creature until EOT then reverts', (ck) => {
  const s = S([{ bf: ['Mirage Mirror', 'Serra Angel'] }]); const m = s.one('Mirage Mirror');
  s.do(/becomes a copy/i, [T('Serra Angel')]); ck('copy', s.name(m), 'Serra Angel'); s.nextTurn(); ck('back', s.name(m), 'Mirage Mirror'); return s;
});
scn('Reflection: Clone targeting face-down/0-0: Clone with nothing dies', (ck) => {
  const s = S([{ hand: ['Clone'] }]); s.cast('Clone'); ck('gy', s.zone('graveyard'), ['Clone']); return s;
});
scn('Dualcaster Mage + Twinflame: copy with new targets', (ck) => {
  const s = S([{ bf: ['Grizzly Bears'], hand: ['Dualcaster Mage', 'Twinflame'] }]); s.stops(s.me);
  s.cast('Twinflame', [T(['Grizzly Bears'])], { hold: true }); s.cast('Dualcaster Mage', [YES(/new target/), T(['Dualcaster Mage'])], { hold: true }); s.settle();
  ck('dualcasters', s.count('Dualcaster Mage'), 2); ck('bears', s.count('Grizzly Bears'), 2); return s;
});
scn('Blade of Selves in 4p: 2 tokens attacking the other two, exiled after combat', (ck) => {
  const s = S([{ bf: ['Blade of Selves', 'Mulldrifter'] }, {}, {}, {}], { seats: 4 });
  s.do(/equip/i, [T('Mulldrifter')]); const h = s.zone('hand').length;
  const m = s.one('Mulldrifter'); s.attack([[m, s.p[1]]], [YES()]);
  ck('lifes', s.p.slice(1).map((p) => s.life(p)), [38, 38, 38]); ck('drew 4', s.zone('hand').length - h, 4); ck('tokens gone', s.count('Mulldrifter'), 1); return s;
});
runAll();
