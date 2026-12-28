import { FORMATS, type GameView, type ObjectId, type PlayerId } from '@commandery/shared';
import { counterInfo, counterName } from './readability';

/** What a beat looks like */
export type Tone = 'poison' | 'energy' | 'experience' | 'rad' | 'counter' | 'plus' | 'minus' | 'cmdr' | 'crown' | 'blessing' | 'out';

export type EffectBeat =
  | { kind: 'player'; player: PlayerId; text: string; tone: Tone; anchor?: 'poison' | 'counters' }
  | { kind: 'objects'; ids: ObjectId[]; text: string; tone: Tone }
  | { kind: 'pass'; from: PlayerId | null; to: PlayerId; text: string }
  | { kind: 'table'; text: string; tone: 'day' | 'night' };

function playerCounterTone(key: string): Tone {
  const k = key.toLowerCase();
  if (k === 'energy') return 'energy';
  if (k === 'experience') return 'experience';
  if (k === 'rad') return 'rad';
  if (k === 'poison') return 'poison';
  return 'counter';
}

const signed = (n: number) => (n > 0 ? `+${n}` : `−${-n}`);

export function effectsBetween(prev: GameView | null, next: GameView): EffectBeat[] {
  if (!prev || prev.gameId !== next.gameId) return [];
  const out: EffectBeat[] = [];
  const before = new Map(prev.players.map((p) => [p.id, p]));

  for (const p of next.players) {
    const b = before.get(p.id);
    if (!b) continue;
    if (p.poison > b.poison) out.push({ kind: 'player', player: p.id, text: `${signed(p.poison - b.poison)} poison`, tone: 'poison', anchor: 'poison' });
    for (const key of new Set([...Object.keys(p.counters), ...Object.keys(b.counters)])) {
      const d = (p.counters[key] ?? 0) - (b.counters[key] ?? 0);
      if (!d || key.toLowerCase() === 'poison') continue;
      out.push({ kind: 'player', player: p.id, text: `${signed(d)} ${counterName(key).toLowerCase()}`, tone: playerCounterTone(key), anchor: 'counters' });
    }
    const lethal = FORMATS[next.format].commanderDamageLethal;
    for (const [key, n] of lethal ? Object.entries(p.commanderDamageTaken) : []) {
      const was = b.commanderDamageTaken[key] ?? 0;
      if (n > was) out.push({ kind: 'player', player: p.id, text: `Commander damage ${n}/${lethal}`, tone: 'cmdr' });
    }
    if (p.hasCityBlessing && !b.hasCityBlessing) out.push({ kind: 'player', player: p.id, text: "City's blessing", tone: 'blessing' });
    if (p.status !== 'playing' && b.status === 'playing') out.push({ kind: 'player', player: p.id, text: p.status === 'won' ? 'Wins the game' : p.status === 'conceded' ? 'Concedes' : 'Out of the game', tone: 'out' });
  }

  for (const [flag, label] of [['isMonarch', 'Monarch'], ['hasInitiative', 'Initiative']] as const) {
    const to = next.players.find((p) => p[flag]);
    const from = prev.players.find((p) => p[flag]);
    if (to && to.id !== from?.id) out.push({ kind: 'pass', from: from?.id ?? null, to: to.id, text: label });
  }

  const groups = new Map<string, { ids: ObjectId[]; tone: Tone }>();
  const addTo = (text: string, tone: Tone, id: ObjectId) => {
    const g = groups.get(text) ?? { ids: [], tone };
    g.ids.push(id);
    groups.set(text, g);
  };
  const wearingOff = next.turn !== prev.turn || next.step === 'cleanup' || next.step === 'untap';
  for (const o of Object.values(next.objects)) {
    if (o.zone !== 'battlefield') continue;
    const b = prev.objects[o.id];
    if (!b || b.zone !== 'battlefield') continue;
    let ptFromCounters = { p: 0, t: 0 };
    for (const key of new Set([...Object.keys(o.counters), ...Object.keys(b.counters)])) {
      const d = (o.counters[key] ?? 0) - (b.counters[key] ?? 0);
      if (!d) continue;
      const info = counterInfo(key, 1);
      const pt = /^([+-]\d+)\/([+-]\d+)$/.exec(info.value);
      if (pt) ptFromCounters = { p: ptFromCounters.p + Number(pt[1]) * d, t: ptFromCounters.t + Number(pt[2]) * d };
      const tone: Tone = info.kind === 'plus' ? 'plus' : info.kind === 'minus' ? 'minus' : 'counter';
      let text: string;
      if (pt) text = d > 0 ? (d === 1 ? `${info.value} counter` : `${info.value} ×${d}`) : `${info.value} removed${d < -1 ? ` ×${-d}` : ''}`;
      else text = `${signed(d)} ${counterName(key).toLowerCase()}`;
      addTo(text, tone, o.id);
    }
    if (!wearingOff && o.power !== undefined && b.power !== undefined && o.toughness !== undefined && b.toughness !== undefined && o.types?.includes('creature') && b.types?.includes('creature')) {
      const dp = o.power - b.power - ptFromCounters.p;
      const dt = o.toughness - b.toughness - ptFromCounters.t;
      if (dp || dt) addTo(`${dp >= 0 ? '+' : '−'}${Math.abs(dp)}/${dt >= 0 ? '+' : '−'}${Math.abs(dt)}`, dp + dt >= 0 ? 'plus' : 'minus', o.id);
    }
  }
  for (const [text, g] of groups) out.push({ kind: 'objects', ids: g.ids, text, tone: g.tone });

  if (next.dayNight && next.dayNight !== prev.dayNight) out.push({ kind: 'table', text: next.dayNight === 'night' ? 'Night falls' : 'Day breaks', tone: next.dayNight });
  return out;
}
