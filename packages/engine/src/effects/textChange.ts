// "Change the text of target spell or permanent by replacing all instances of one color word / basic land type / creature type
// with another" (Sleight of Mind, Magical Hack, Artificial Evolution, New Blood) and "exchange the text boxes" (Exchange of Words).
import { registerEffect } from '../registry.js';
import type { Ctx } from '../registry.js';
import type { Gen } from '../util.js';
import { EngineUnsupported } from '../resolve.js';
import { subjects } from './util.js';
import { subtypeLists } from './choose.js';
import { chars } from '../characteristics.js';

const COLORS = ['White', 'Blue', 'Black', 'Red', 'Green'];
const BASICS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'];

function* chooseWord(ctx: Ctx, options: string[], prompt: string): Gen<string> {
  if (options.length === 1) return options[0];
  const resp = yield { kind: 'chooseOption', purpose: 'other', player: ctx.controller, sourceId: ctx.source?.id, prompt: `${ctx.sourceName}: ${prompt}`, options: options.map((o) => ({ id: o, label: o })), min: 1, max: 1, cancellable: false };
  return resp.kind === 'options' && options.includes(resp.ids[0]) ? resp.ids[0] : options[0];
}

registerEffect('ChangeText', {
  handledParams: ['Defined', 'ValidTgts', 'TgtZone', 'ChangeColorWord', 'ChangeTypeWord', 'ForbiddenNewTypes', 'Duration'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const p = ab.params;
    const objs = subjects(ctx, ab, 'Targeted').objects.map((o) => g.obj(o.id)).filter((o): o is NonNullable<typeof o> => !!o);
    if (!objs.length) return;
    const [a, b] = (p.ChangeColorWord ?? p.ChangeTypeWord ?? '').split(' ');
    if (!a || !b) throw new EngineUnsupported('ChangeText variant');
    const kind = p.ChangeColorWord ? 'color word' : /BasicLand/.test(a) ? 'basic land type' : 'creature type';
    const all = p.ChangeColorWord ? COLORS : kind === 'basic land type' ? BASICS : subtypeLists(ctx).creature;
    // the words the object really has come first, so the useful answers are on top of a long list
    const text = objs.map((o) => { const f = g.face(o); return [...chars(g, o).subtypes, f.oracle, ...f.keywords, ...Object.values(f.svars)].join(' '); }).join(' ');
    const has = (w: string) => new RegExp(`\\b(non)?(${w}|${w.toLowerCase()})\\b`).test(text);
    const from = a.startsWith('Choose') ? yield* chooseWord(ctx, [...all.filter(has), ...all.filter((w) => !has(w))], `choose the ${kind} to replace`) : a;
    const barred = (p.ForbiddenNewTypes ?? '').split(',').map((x) => x.trim());
    const to = b.startsWith('Choose') ? yield* chooseWord(ctx, all.filter((w) => w !== from && !barred.includes(w)), `choose the new ${kind} (instead of ${from})`) : b;
    if (from === to) return;
    for (const o of objs) {
      o.textMods = [...(o.textMods ?? []), { from, to, ...(p.Duration === 'Permanent' ? {} : { eot: true }) }];
      g.log(`${g.r(o)}: ${from} becomes ${to} in its text${p.Duration === 'Permanent' ? '' : ' until end of turn'}.`);
    }
    g.touch();
  },
});

registerEffect('ExchangeTextBox', {
  handledParams: ['ValidTgts', 'TargetMin', 'TargetMax', 'Duration'],
  *resolve(ctx, ab) {
    const g = ctx.g;
    const [a, b] = subjects(ctx, ab, 'Targeted').objects.map((o) => g.obj(o.id)).filter((o) => o?.zone === 'battlefield');
    // both must still be there, and so must the enchantment the exchange lasts with
    if (!a || !b || ctx.source?.zone !== 'battlefield' || !g.obj(ctx.source.id)) return;
    const fa = structuredClone(g.face(a)), fb = structuredClone(g.face(b));
    a.textBox = { source: ctx.source.id, face: fb };
    b.textBox = { source: ctx.source.id, face: fa };
    g.touch();
    g.log(`${g.r(a)} and ${g.r(b)} exchange text boxes.`);
  },
});
