import { S, scn, T, YES, runAll } from './kit.js';
for (const [src, card, kw] of [['Inspiring Statuary', 'Divination', 'x'], ['Chief Engineer', 'Mind Stone', 'x']] as string[][]) scn('CONVOKE ' + src, (ck) => { const s = S([{ bf: [src, 'Grizzly Bears', 'Sol Ring', 'Mox Opal', 'Island'], hand: [card] }]); void kw; ck(s.labels().join('/'), s.labels().some((l) => l.includes('Cast ' + card)), true); return s; });
scn('Encore etc: Ur-Dragon cost: affinity grant', (ck) => { void T; void YES; const s = S([{ bf: ['Djinn Illuminatus'], hand: ['Lightning Bolt'] }]); s.cast('Lightning Bolt', [T(s.opp)]); ck('replicate asked', /eplicat/.test(s.text()), true); return s; });
runAll();
