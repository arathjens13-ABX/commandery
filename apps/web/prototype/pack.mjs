// Packs recorded engine views (see README) into small scene files: unique objects are stored once, logs once.
import fs from 'node:fs';
const [,, dataDir, outDir, ...specs] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const cards = JSON.parse(fs.readFileSync(dataDir + '/cards.client.json'));
const list = Array.isArray(cards) ? cards : cards.cards;
const tokens = JSON.parse(fs.readFileSync(dataDir + '/tokens.client.json'));
const tlist = Array.isArray(tokens) ? tokens : tokens.tokens;
const usedC = new Set(), usedT = new Set();
for (const spec of specs) {
  const [name, file, a, b, skip = ''] = spec.split(':');
  const drop = new Set(skip.split(',').filter(Boolean).map(Number));
  const src = JSON.parse(fs.readFileSync(file));
  const pool = [], idx = new Map(), log = new Map();
  const frames = [];
  for (let i = +a; i <= +b; i++) {
    if (drop.has(i)) continue;
    const v = src[i];
    const objs = {};
    for (const [id, o] of Object.entries(v.objects)) {
      const k = JSON.stringify(o);
      if (!idx.has(k)) { idx.set(k, pool.length); pool.push(o); }
      objs[id] = idx.get(k);
      if (o.cardId) usedC.add(o.cardId);
      if (o.tokenScript) usedT.add(o.tokenScript);
    }
    for (const e of v.log) { log.set(e.seq, e); for (const r of Object.values(e.refs ?? {})) if (r.cardId) usedC.add(r.cardId); }
    for (const s of v.stack) if (s.cardId) usedC.add(s.cardId);
    frames.push({ src: i, last: v.log.at(-1)?.seq ?? 0, v: { ...v, objects: objs, log: undefined } });
  }
  fs.writeFileSync(`${outDir}/scene-${name}.json`, JSON.stringify({ name, pool, log: [...log.values()].sort((x, y) => x.seq - y.seq), frames }));
}
fs.writeFileSync(outDir + '/cards.json', JSON.stringify(list.filter((c) => usedC.has(c.id))));
fs.writeFileSync(outDir + '/tokens.json', JSON.stringify(tlist.filter((t) => usedT.has(t.id))));
