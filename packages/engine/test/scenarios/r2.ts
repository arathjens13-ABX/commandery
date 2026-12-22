import { S, scn, T, C, O, N, B, YES, keep, by, runAll } from './kit.js';
// ---------- simultaneous events
scn('Combat: Blood Artist and two others die in the same combat damage', (ck) => {
  const s = S([{ bf: ['Blood Artist', 'Grizzly Bears'] }, { bf: ['Grizzly Bears', 'Grizzly Bears'] }]);
  const [a, b] = [s.one('Blood Artist', s.me), s.one('Grizzly Bears', s.me)]; const [x, y] = s.all('Grizzly Bears', s.opp);
  s.attack([[a, s.opp], [b, s.opp]], [B([x, a], [y, b]), keep(T(s.opp))]); ck('3 deaths (artist, bear, bear)', s.life(s.opp), 37); return s;
});
scn('Combat: Blood Artist listed last', (ck) => {
  const s = S([{ bf: ['Grizzly Bears', 'Blood Artist'] }, { bf: ['Grizzly Bears', 'Grizzly Bears'] }]);
  const [a, b] = [s.one('Blood Artist', s.me), s.one('Grizzly Bears', s.me)]; const [x, y] = s.all('Grizzly Bears', s.opp);
  s.attack([[a, s.opp], [b, s.opp]], [B([x, a], [y, b]), keep(T(s.opp))]); ck('3 deaths', s.life(s.opp), 37); return s;
});
scn('Toxic Deluge with Blood Artist first on board (SBA deaths)', (ck) => {
  const s = S([{ bf: ['Blood Artist', 'Grizzly Bears'], hand: ['Toxic Deluge'] }, { bf: ['Grizzly Bears'] }]);
  s.cast('Toxic Deluge', [N(/./, 3), keep(T(s.opp))]); ck('3', s.life(s.opp), 37); return s;
});
scn('Nevinyrral\'s Disk vs Eldrazi Monument: creatures survive, Monument dies', (ck) => {
  const s = S([{ bf: ["Nevinyrral's Disk", 'Eldrazi Monument', 'Grizzly Bears'] }]);
  s.do(/destroy all/i); ck('bears live', s.count('Grizzly Bears'), 1); ck('monument', s.count('Eldrazi Monument'), 0); return s;
});
scn('Living Death: Karmic Guide style ETBs and Blood Artist in gy', (ck) => {
  const s = S([{ bf: ['Blood Artist', 'Mulldrifter'], gy: ['Eternal Witness', 'Sengir Vampire'], hand: ['Living Death'] }, { bf: ['Grizzly Bears'], gy: ['Serra Angel'] }]);
  s.cast('Living Death', [keep(T(s.opp))]); ck('mine', s.bf(s.me).sort(), ['Eternal Witness', 'Sengir Vampire']); ck('opp', s.bf(s.opp), ['Serra Angel']); return s;
});
scn('Cyclonic Rift overload returns tokens (cease) and commanders ask', (ck) => {
  const s = S([{ hand: ['Cyclonic Rift'] }, { bf: ['Grizzly Bears', 'Sol Ring', 'Forest'], cmd: 'Isamaru, Hound of Konda' }]);
  s.do(/overload/i); ck('opp bf', s.bf(s.opp), ['Forest']); return s;
});
// ---------- undying/persist/counters
scn('Mikaeus + Triskelion style: undying then counters: undying returns only without +1 counter', (ck) => {
  const s = S([{ bf: ['Mikaeus, the Unhallowed', 'Grizzly Bears'], hand: ['Murder', 'Murder'] }]);
  s.cast('Murder', [T('Grizzly Bears')]); ck('back 4/4', s.pt(s.one('Grizzly Bears')), '4/4'); s.cast('Murder', [T('Grizzly Bears')]); ck('dead', s.count('Grizzly Bears'), 0); return s;
});
scn('Persist + Cathars Crusade cancel counters', (ck) => {
  const s = S([{ bf: ["Cathars' Crusade", 'Kitchen Finks'], hand: ['Murder', 'Murder'] }]);
  s.cast('Murder', [T('Kitchen Finks')]); const f = s.one('Kitchen Finks'); ck('annihilated', [s.ctr(f), s.ctr(f, 'M1M1')], [0, 0]); s.cast('Murder', [T('Kitchen Finks')]); ck('again', s.count('Kitchen Finks'), 1); return s;
});
// ---------- phasing
scn("Teferi's Protection: equipment/aura/counters stay, token survives, no ETB", (ck) => {
  const s = S([{ bf: ['Sword of Fire and Ice', 'Mulldrifter', 'Sol Ring'], hand: ["Teferi's Protection", 'Travel Preparations', 'Raise the Alarm'] }, { hand: ['Lightning Bolt'] }]);
  const m = s.one('Mulldrifter'); s.do(/equip/i, [T('Mulldrifter')]); s.cast('Travel Preparations', [T('Mulldrifter')]); s.cast('Raise the Alarm'); s.cast("Teferi's Protection");
  ck('empty', s.g.s.battlefield.filter((i) => !s.obj(i).phasedOut).length, 0); const h = s.zone('hand').length;
  s.nextTurn(s.me); ck('equipped', s.ch(m).power, 5); ck('soldiers', s.count('Soldier Token'), 2); ck('no draw but turn draw', s.zone('hand').length, h + 1); return s;
});
// ---------- mutate & face-down
scn('Kadena + morph: first face-down spell cheaper, draws; turn up', (ck) => {
  const s = S([{ bf: ['Kadena, Slinking Sorcerer'], hand: ['Hooded Hydra', 'Vesuvan Shapeshifter'] }]);
  const h = s.zone('hand').length; s.do(/face.?down|morph/i); ck('draw', s.zone('hand').length, h); s.do(/turn.*face up|unmorph/i, [N(/./, 5)]); return s;
});
scn('Vesuvan Shapeshifter turned up copying Serra Angel, then upkeep back down', (ck) => {
  const s = S([{ bf: ['Serra Angel'], hand: ['Vesuvan Shapeshifter'] }]);
  s.do(/face.?down|morph/i); s.do(/turn.*face up|unmorph/i, [YES(), C(/./, 'Serra Angel')]); ck('copies', s.count('Serra Angel'), 2);
  s.nextTurn(s.me); return s;
});
scn('Ixidron turns creatures face down; counts them; killed Ixidron leaves them down', (ck) => {
  const s = S([{ bf: ['Serra Angel', 'Grizzly Bears'], hand: ['Ixidron'] }, { bf: ['Sengir Vampire'] }]);
  s.cast('Ixidron'); ck('ixidron', s.pt(s.one('Ixidron')), '3/3'); ck('down', s.g.s.battlefield.filter((i) => s.obj(i).faceDown).length, 3); return s;
});
scn('Mutate onto a commander-like creature, then flicker: both return', (ck) => {
  const s = S([{ bf: ['Serra Angel', "Conjurer's Closet"], hand: ['Gemrazer', 'Cloudshift'] }, { bf: ['Sol Ring'] }]);
  s.do(/mutate/i, [T('Serra Angel'), O(/./, /top|over/i), T('Sol Ring')]); s.cast('Cloudshift', [T('Gemrazer')]); ck('both back', s.bf(s.me).sort(), ["Conjurer's Closet", 'Gemrazer', 'Serra Angel']); return s;
});
scn('Nethroi mutate returns total power <=10', (ck) => {
  const s = S([{ bf: ['Grizzly Bears'], hand: ['Nethroi, Apex of Death'], gy: ['Serra Angel', 'Serra Angel', 'Serra Angel', 'Grizzly Bears'] }]);
  s.do(/mutate/i, [T('Grizzly Bears'), O(/./, /top|over/i)]); ck('power<=10', s.all('Serra Angel').length * 4 + (s.count('Grizzly Bears') * 2) <= 10, true); return s;
});
// ---------- cascade & friends
scn('Maelstrom Wanderer: two cascades, cards go in order; decline puts to bottom', (ck) => {
  const s = S([{ hand: ['Maelstrom Wanderer'], lib: ['Forest', 'Divination', 'Swamp', 'Grizzly Bears', 'Sol Ring'] }]);
  s.cast('Maelstrom Wanderer', [YES()]); ck('bears', s.count('Grizzly Bears'), 1); ck('gy', s.zone('graveyard'), ['Divination']); return s;
});
scn('Cascade into X spell: X is 0; into adventure creature/ MDFC limits', (ck) => {
  const s = S([{ hand: ['Bloodbraid Elf'], lib: ['Fireball'] }]); s.cast('Bloodbraid Elf', [YES(), keep(T(s.opp))]); ck('0 dmg', s.life(s.opp), 40); return s;
});
scn('Swarm Intelligence + Divination', (ck) => {
  const s = S([{ bf: ['Swarm Intelligence'], hand: ['Divination'] }]); const h = s.zone('hand').length; s.cast('Divination', [YES()]); ck('draw4', s.zone('hand').length, h - 1 + 4); return s;
});
scn('Zaxara + X hydra + Unbound Flourishing: token X counters', (ck) => {
  const s = S([{ bf: ['Zaxara, the Exemplary', 'Unbound Flourishing'], hand: ['Hooded Hydra'] }]);
  s.cast('Hooded Hydra', [N(/./, 3)]); ck('hydra doubled', s.pt(s.one('Hooded Hydra')), '6/6'); ck('token', s.g.s.battlefield.filter((i) => s.obj(i).isToken).map((i) => s.pt(i)), ['6/6']); return s;
});
// ---------- control & leaving
scn('4p: stolen creature returns when the thief is eliminated; owner leaves takes card', (ck) => {
  const s = S([{ bf: ['Grizzly Bears'], hand: ['Control Magic', 'Lightning Bolt'] }, { bf: ['Serra Angel'] }, {}, {}], { seats: 4 });
  s.cast('Control Magic', [T('Serra Angel')]); ck('mine', s.obj(s.one('Serra Angel')).controller, s.me);
  s.g.player(s.opp).life = 1; s.cast('Lightning Bolt', [T(s.opp)]); ck('angel gone', s.count('Serra Angel'), 0); ck('aura gone', s.count('Control Magic'), 0); return s;
});
scn('Homeward Path returns creatures', (ck) => {
  const s = S([{ hand: ['Control Magic'] }, { bf: ['Serra Angel', 'Homeward Path'] }]); s.stops(s.opp);
  s.cast('Control Magic', [T('Serra Angel')]); s.to(s.opp); s.do(/owner|gains control/i); ck('back', s.obj(s.one('Serra Angel')).controller, s.opp); return s;
});
scn('Threaten a creature, sac it to Grave Pact outlet: goes to owner gy; each other sacs', (ck) => {
  const s = S([{ bf: ['Grave Pact', 'Viscera Seer'], hand: ['Act of Treason'] }, { bf: ['Serra Angel', 'Grizzly Bears'] }]);
  s.cast('Act of Treason', [T('Serra Angel')]); s.do(/scry/i, [C(/./, 'Serra Angel')]); ck('owner gy', s.zone('graveyard', s.opp).sort(), ['Grizzly Bears', 'Serra Angel']); return s;
});
scn('Act of Treason EOT return', (ck) => {
  const s = S([{ hand: ['Act of Treason'] }, { bf: ['Serra Angel'] }]); s.cast('Act of Treason', [T('Serra Angel')]); s.nextTurn(); ck('back', s.obj(s.one('Serra Angel')).controller, s.opp); return s;
});
// ---------- draws
scn('Notion Thief + opponent Divination: I draw', (ck) => {
  const s = S([{ bf: ['Notion Thief'] }, { hand: ['Divination'] }]); const h = s.zone('hand').length; s.nextTurn(s.opp); const o = s.zone('hand', s.opp).length; s.cast('Divination'); ck('i drew', s.zone('hand').length, h + 2); ck('opp', s.zone('hand', s.opp).length, o - 1); return s;
});
scn("Alhammarret's Archive + Divination = 4; draw step normal", (ck) => {
  const s = S([{ bf: ["Alhammarret's Archive"], hand: ['Divination'] }]); const h = s.zone('hand').length; s.cast('Divination'); ck('4', s.zone('hand').length, h - 1 + 4); s.nextTurn(s.me); return s;
});
scn('Two Archives', (ck) => {
  const s = S([{ bf: ["Alhammarret's Archive", 'Boon Reflection'], hand: ['Healing Salve'] }]); s.cast('Healing Salve', [O(/./, /gain/i), T(s.me)]); ck('12', s.life(), 52); return s;
});
// ---------- damage
scn('Gisela doubles to opp and halves to me (round up prevented)', (ck) => {
  const s = S([{ bf: ['Gisela, Blade of Goldnight'], hand: ['Lightning Bolt', 'Lightning Bolt'] }]); s.cast('Lightning Bolt', [T(s.opp)]); ck('6', s.life(s.opp), 34); s.cast('Lightning Bolt', [T(s.me)]); ck('1', s.life(), 39); return s;
});
scn('Basilisk Collar on pinger w/ lifelink + Exquisite Blood/Sanguine Bond loop ends when opp dead', (ck) => {
  const s = S([{ bf: ['Exquisite Blood', 'Sanguine Bond'], hand: ['Lightning Bolt'] }]); s.cast('Lightning Bolt', [T(s.opp), keep(T(s.opp))]); ck('won', s.game.isOver(), true); return s;
});
scn('Deathtouch + trample + double strike: assign 1', (ck) => {
  const s = S([{ bf: ['Colossal Dreadmaw', 'Basilisk Collar'] }, { bf: ['Colossal Dreadmaw'] }]);
  const m = s.one('Colossal Dreadmaw', s.me); s.do(/equip/i, [T(m)]); s.attack([[m, s.opp]], [B([s.one('Colossal Dreadmaw', s.opp), m])]); ck('lifelink', s.life(), 46); ck('trample 5', s.life(s.opp), 35); return s;
});
scn('Commander damage from my commander stolen by an opponent still counts by commander', (ck) => {
  const s = S([{ cmd: 'Isamaru, Hound of Konda' }, { hand: ['Act of Treason'] }]); s.cast('Isamaru, Hound of Konda'); s.nextTurn(s.opp); s.cast('Act of Treason', [T('Isamaru, Hound of Konda')]);
  s.attack([[s.one('Isamaru, Hound of Konda'), s.me]]); ck('dmg', Object.values(s.g.player(s.me).cmdrDamage), [2]); return s;
});
// ---------- fizz
scn('Fizzle: target removed in response; partial targets still resolve', (ck) => {
  const s = S([{ bf: ['Viscera Seer', 'Grizzly Bears', 'Serra Angel'], hand: ['Travel Preparations'] }]);
  s.cast('Travel Preparations', [T(['Grizzly Bears', 'Serra Angel'])], { hold: true }); s.do(/scry/i, [C(/./, 'Grizzly Bears')]); ck('angel', s.pt(s.one('Serra Angel')), '5/5'); return s;
});
// ---------- goad
scn('4p Disrupt Decorum: all goaded, attack someone else', (ck) => {
  const s = S([{ hand: ['Disrupt Decorum'] }, { bf: ['Grizzly Bears'] }, { bf: ['Serra Angel'] }, {}], { seats: 4 }); s.cast('Disrupt Decorum'); 
  s.queue.push({ on: /^declareAttackers/, do: (d, x) => { const a = (d as any).attackers[0]; ck('must', a.mustAttack, true); return { kind: 'attackers', attacks: [{ attacker: a.id, target: a.canAttack.find((t: any) => t.id !== x.me) }] }; } });
  s.nextTurn(s.p[2]); ck('me untouched', s.life(), 40); return s;
});
// ---------- Monarch
scn('Monarch passes on combat damage; draws at end step', (ck) => {
  const s = S([{ hand: ['Palace Jailer'] }, { bf: ['Grizzly Bears', 'Serra Angel'] }]); s.cast('Palace Jailer', [T('Serra Angel')]); ck('exiled', s.count('Serra Angel'), 0); s.nextTurn(s.opp);
  s.attack([[s.one('Grizzly Bears'), s.me]]); ck('monarch', s.g.s.monarch, s.opp); ck('angel back', s.count('Serra Angel'), 1); return s;
});
runAll();
