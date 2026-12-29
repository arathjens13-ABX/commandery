// The coach of the guided first game
import type { CardView, Decision, DecisionResponse, GameView, LegalAction, ObjectId } from '@commandery/shared';
import { previewBlock } from './combatRead';
import type { IxState } from './interaction';
import { passActions } from './helpers';

export const LESSONS = [
  ['keep', 'Look at your opening hand'],
  ['land', 'Play a land'],
  ['cast', 'Cast a spell'],
  ['commander', 'Cast your commander'],
  ['attack', 'Attack'],
  ['pass', 'End your turn'],
  ['block', 'Decide on blocks'],
] as const;
export type LessonId = (typeof LESSONS)[number][0];

/** The button to press */
export type CoachPress = 'keep' | 'pass' | 'endOfTurn' | 'attack' | 'attackAll' | 'block' | 'pay' | 'cancel' | 'targets' | 'you' | 'opps';

export interface CoachTip {
  id: string;
  title: string;
  /** Explained the first time only */
  why: string;
  /** What to do now */
  now: string;
  cards?: ObjectId[];
  press?: CoachPress;
}

const short = (name: string | undefined) => (name ?? 'the card').split(',')[0]!;
const nameOf = (v: GameView, id: ObjectId) => short(v.objects[id]?.name);
const has = (o: CardView, k: string) => o.keywords.some((x) => x.toLowerCase().split(':')[0] === k);
const isCreature = (o: CardView) => !!o.types?.includes('creature');
const board = (v: GameView, pid: string) => (v.zones[pid]?.battlefield ?? []).map((id) => v.objects[id]).filter((o): o is CardView => !!o);
const list = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? ''));

function canBlock(a: CardView, b: CardView): boolean {
  if (has(a, 'unblockable')) return false;
  return !has(a, 'flying') || has(b, 'flying') || has(b, 'reach');
}

/** Attackers no single blocker can kill */
export function safeAttackers(v: GameView, ids: ObjectId[]): ObjectId[] {
  const blockers = v.players.filter((p) => p.id !== v.you && p.status === 'playing').flatMap((p) => board(v, p.id)).filter((o) => isCreature(o) && !o.tapped);
  return ids.filter((id) => {
    const a = v.objects[id];
    return !!a && (a.power ?? 0) > 0 && blockers.every((b) => !canBlock(a, b) || previewBlock(a, [b]).attacker === 'lives');
  });
}

export interface BlockPlan { blocker: ObjectId; attacker: ObjectId; kills: boolean; saves: boolean }

/** The one block most worth making */
export function bestBlock(v: GameView, d: Extract<Decision, { kind: 'declareBlockers' }>): BlockPlan | null {
  const life = v.players.find((p) => p.id === v.you)?.life ?? 0;
  const coming = d.attackers.reduce((n, id) => n + Math.max(0, v.objects[id]?.power ?? 0), 0);
  const plans = d.blockers.flatMap((b) =>
    b.canBlock.filter((a) => (d.minBlockers?.[a] ?? 1) < 2).map((attacker) => {
      const [A, B] = [v.objects[attacker], v.objects[b.id]];
      if (!A || !B) return null;
      const out = previewBlock(A, [B]);
      const kills = out.attacker === 'dies';
      const saves = out.blockers[b.id] === 'lives';
      const score = (kills ? 4 : 0) + (saves ? 3 : 0) + (kills && !saves ? ((A.power ?? 0) >= (B.power ?? 0) ? 0 : -3) : 0) - (B.isCommander && !saves ? 3 : 0) + (A.power ?? 0) / 100 - value(B) / 10;
      return { blocker: b.id, attacker, kills, saves, score: coming >= life ? score + 5 : score };
    }),
  );
  const best = plans.filter((p): p is NonNullable<typeof p> => !!p && p.score >= 3).sort((x, y) => y.score - x.score)[0];
  return best ? { blocker: best.blocker, attacker: best.attacker, kills: best.kills, saves: best.saves } : null;
}

const COLOR_OF: Record<string, string> = { plains: 'W', island: 'U', swamp: 'B', mountain: 'R', forest: 'G' };
function landToPlay(v: GameView, ids: ObjectId[]): ObjectId {
  const colors = (o?: CardView) => (o?.subtypes ?? []).map((s) => COLOR_OF[s.toLowerCase()]).filter(Boolean);
  const mine = new Set(board(v, v.you!).flatMap(colors));
  return ids.find((id) => colors(v.objects[id]).some((c) => !mine.has(c))) ?? ids[0]!;
}

type Cast = Extract<LegalAction, { type: 'cast' }>;
const value = (o?: CardView) => [...(o?.manaCost ?? '').matchAll(/\{([^}]+)\}/g)].reduce((n, m) => n + (/^\d+$/.test(m[1]!) ? Number(m[1]) : m[1] === 'X' ? 0 : 1), 0);

function castToPlay(v: GameView, actions: LegalAction[]): Cast | null {
  const casts = actions.filter((a): a is Cast => a.type === 'cast' && a.affordable !== false);
  const o = (a: Cast) => v.objects[a.card];
  const commander = casts.find((a) => o(a)?.isCommander && o(a)?.zone === 'command');
  if (commander) return commander;
  const foe = v.players.find((p) => p.id !== v.you && p.status === 'playing');
  const threat = !!foe && board(v, foe.id).some((c) => isCreature(c) && (c.power ?? 0) >= 4);
  const removal = threat && casts.find((a) => /^(exile|destroy) target creature/im.test(o(a)?.text ?? ''));
  if (removal) return removal;
  const crowd = board(v, v.you!).filter((c) => isCreature(c) && !c.tapped && !c.summoningSick).length;
  const rush = v.step === 'main1' && crowd > 2 && casts.find((a) => /creatures you control get \+/i.test(o(a)?.text ?? '') && o(a)?.types?.includes('sorcery'));
  if (rush) return rush;
  const stays = casts.filter((a) => isCreature(o(a) ?? ({ keywords: [] } as unknown as CardView)) || (['artifact', 'planeswalker'].some((t) => o(a)?.types?.includes(t))));
  return stays.sort((a, b) => Number(isCreature(o(b)!)) - Number(isCreature(o(a)!)) || value(o(b)) - value(o(a)))[0] ?? null;
}

function priorityTip(v: GameView, d: Extract<Decision, { kind: 'priority' }>): CoachTip {
  const pa = passActions(d.actions);
  const top = v.stack.at(-1);
  if (top) {
    const mine = top.controller === v.you;
    const name = short(top.name);
    if (top.kind !== 'spell')
      return {
        id: 'trigger', title: 'A card is doing something by itself', press: 'pass',
        why: 'Cards that say “when” or “whenever” act on their own once that thing happens. The game watches for it, so you never have to remember.',
        now: `Press Pass priority and ${name} does what it says.`,
      };
    if (mine)
      return {
        id: 'stack', title: 'Your spell waits a moment', press: 'pass',
        why: 'A spell goes on the stack first, so the other player gets a chance to answer it. Once you both pass, it happens.',
        now: `Press Pass priority and ${name} happens.`,
      };
    return {
      id: 'answer', title: `The bot casts ${name}`, press: 'pass',
      why: 'Before it happens you get a chance to answer. Only instants, and abilities on your cards, can be used now.',
      now: 'Press Pass priority to let it happen.',
    };
  }
  if (v.activePlayer !== v.you)
    return {
      id: 'theirEnd', title: 'The bot is about to finish its turn', press: 'pass',
      why: 'This is the last moment before your turn. Players often cast instants here, because their lands untap right after.',
      now: 'Press Pass priority. Your turn is next.',
    };
  const lands = d.actions.filter((a) => a.type === 'playLand').map((a) => a.card);
  if (lands.length) {
    const id = landToPlay(v, lands);
    return {
      id: 'land', title: 'Play a land', cards: [id],
      why: 'Lands make the mana that pays for everything else. You may play one land on each of your turns, so do that first.',
      now: `Click ${nameOf(v, id)} in your hand.`,
    };
  }
  const cast = castToPlay(v, d.actions);
  if (cast) {
    const o = v.objects[cast.card];
    const name = nameOf(v, cast.card);
    if (o?.isCommander && o.zone === 'command')
      return {
        id: 'commander', title: 'Cast your commander', cards: [cast.card],
        why: 'Your commander is not in your deck. It waits in its own place beside your board, and you can cast it whenever you have the mana. If it dies you can cast it again, for {2} more each time.',
        now: `Click ${name}, beside your board.`,
      };
    if (o && !isCreature(o) && (o.types?.includes('instant') || o.types?.includes('sorcery')))
      return {
        id: 'spell', title: `Now is a good time for ${name}`, cards: [cast.card],
        why: 'Instants and sorceries do their work once and then go to your graveyard. Read the card: point at it, or press and hold it on a phone.',
        now: `Click ${name} in your hand.`,
      };
    return {
      id: 'cast', title: 'Cast a spell', cards: [cast.card],
      why: `The symbols in the top right corner of a card are its cost. ${name} costs ${o?.manaCost ?? 'mana'}, and your lands can pay that. The game taps the right lands for you.`,
      now: `Click ${name} in your hand.`,
    };
  }
  const ready = v.step === 'main1' ? board(v, v.you!).filter((o) => isCreature(o) && !o.tapped && !o.summoningSick && (o.power ?? 0) > 0 && !has(o, 'defender')) : [];
  if (safeAttackers(v, ready.map((o) => o.id)).length)
    return {
      id: 'toCombat', title: 'On to the attack', press: 'pass',
      why: 'A turn goes in order: first your main phase for lands and spells, then combat, then a second main phase. Passing takes you to the next part.',
      now: 'Press Pass priority to go to combat.',
    };
  return {
    id: 'pass', title: 'End your turn', press: pa.end ? 'endOfTurn' : 'pass',
    why: 'You have done what you can. Cards you can’t pay for yet stay in your hand, and next turn you have one more land.',
    now: pa.end ? 'Press Pass until end of turn.' : 'Press Pass priority.',
  };
}

const FOE_NOTES = [
  'The bot now has a turn of its own: a land, a spell, maybe an attack. When there is something for you to decide, the game stops and asks.',
  'Everyone starts at 40 life and loses at 0. There is a second way to lose: 21 damage in combat from the same commander.',
  'Point at any card to read it in full, on both sides of the table. On a phone, press and hold it.',
];

export function coachTip(v: GameView, ix?: Pick<IxState, 'attacks' | 'blocks' | 'blkPick' | 'targets' | 'taps'>): CoachTip | null {
  if (!v.you || v.status === 'finished' || v.result) return null;
  const d = v.pending?.mine ? v.pending.decision : null;
  if (!d) {
    if (v.status !== 'playing' || v.activePlayer === v.you) return null;
    const n = Math.floor((v.turn - 1) / 2);
    return { id: `foe${n % FOE_NOTES.length}`, title: 'The bot’s turn', why: FOE_NOTES[n % FOE_NOTES.length]!, now: 'Nothing to do right now.' };
  }
  switch (d.kind) {
    case 'mulligan': {
      const lands = d.hand.filter((id) => v.objects[id]?.types?.includes('land')).length;
      const good = lands >= 2 && lands <= 5;
      return {
        id: 'keep', title: 'Your opening hand', press: good ? 'keep' : undefined,
        why: 'You start with seven cards. Two to four lands and something cheap to cast is a good start. Your goal is to bring the bot from 40 life to 0.',
        now: good ? `This hand has ${lands} lands. Press Keep hand.` : `This hand has ${lands} lands, which is a poor start. A mulligan gives you a new hand.`,
      };
    }
    case 'priority':
      return priorityTip(v, d);
    case 'payMana':
      return {
        id: 'pay', title: 'Pay for it', press: d.canAutoPay ? 'pay' : 'cancel',
        why: 'Tapping a land turns it sideways and gives you one mana. Your lands untap at the start of your next turn.',
        now: d.canAutoPay ? 'Press Auto pay and the game picks the lands.' : 'You don’t have enough mana for this yet. Press Cancel.',
      };
    case 'declareAttackers': {
      const good = safeAttackers(v, d.attackers.map((a) => a.id));
      const chosen = Object.keys(ix?.attacks ?? {});
      const left = good.filter((id) => !chosen.includes(id));
      const why = 'Creatures can attack from the turn after they arrive. Attacking taps them, so they can’t block until your next turn. What isn’t blocked takes that much life from the bot.';
      if (chosen.length && !left.length) return { id: 'attack', title: 'Attack', why, now: `Press Attack with ${chosen.length}.`, press: 'attack' };
      if (left.length > 2 && good.length === d.attackers.length && !chosen.length) return { id: 'attack', title: 'Attack', why, now: 'Nothing the bot has could kill one of your creatures alone. Press Attack all.', cards: left, press: 'attackAll' };
      if (left.length) return { id: 'attack', title: 'Attack', why, now: `Click ${list(left.map((id) => nameOf(v, id)))}. The bot has nothing that could kill ${left.length > 1 ? 'them' : 'it'} alone.`, cards: left };
      return { id: 'attackNot', title: 'Attack, or hold back?', why: 'The bot has a creature that could block and kill yours. You may still attack, but staying home keeps your creatures as blockers.', now: 'Press No attackers.', press: 'attack' };
    }
    case 'declareBlockers': {
      const made = Object.keys(ix?.blocks ?? {}).length;
      const plan = bestBlock(v, d);
      const why = 'The attacker and the creature that blocks it hit each other. Damage equal to its toughness, the second number, kills a creature. What you don’t block hits you.';
      if (made) return { id: 'block', title: 'You are being attacked', why, now: 'Press Confirm block.', press: 'block' };
      if (!plan) {
        const life = v.players.find((p) => p.id === v.you)?.life ?? 0;
        return { id: 'block', title: 'You are being attacked', why, now: `No block helps here, and you have ${life} life to spare. Press No blocks.`, press: 'block' };
      }
      const [mine, theirs] = [nameOf(v, plan.blocker), nameOf(v, plan.attacker)];
      if (ix?.blkPick === plan.blocker) return { id: 'block', title: 'You are being attacked', why, now: `Now click ${theirs}, the attacker.`, cards: [plan.attacker] };
      const result = plan.kills && plan.saves ? `kills ${theirs} and survives` : plan.kills ? `trades with ${theirs}: both die` : plan.saves ? `stops ${theirs} and survives` : 'keeps you alive';
      return { id: 'block', title: 'You are being attacked', why, now: `Click ${mine}. It ${result}.`, cards: [plan.blocker] };
    }
    case 'chooseTargets': {
      const ready = d.specs.every((s) => (ix?.targets[s.id]?.length ?? 0) >= Math.max(1, s.min));
      return {
        id: 'target', title: 'Choose a target', press: ready ? 'targets' : undefined,
        why: 'A card that says “target” lets you choose what it works on. Everything you may choose is lit up.',
        now: ready ? 'Press Confirm targets.' : 'Click what it should work on. Harm goes to the bot’s cards, help to your own.',
      };
    }
    case 'chooseOption':
      if (d.purpose === 'commanderZone')
        return {
          id: 'commandZone', title: 'Your commander is leaving the table',
          why: 'Your commander never has to be lost. Send it back to the command zone and you can cast it again later, for {2} more.',
          now: 'Choose the command zone.',
        };
      return { id: 'choice', title: 'A card asks you something', why: 'Read the question in the panel. There is no clock in this game, so take your time.', now: 'Pick one of the answers below.' };
    default:
      return { id: 'choice', title: 'A card asks you something', why: 'Read the question in the panel. There is no clock in this game, so take your time.', now: 'Choose, then confirm.' };
  }
}

/** What an answer shows you have done */
export function lessonsIn(v: GameView, d: Decision, r: DecisionResponse): LessonId[] {
  if (d.kind === 'mulligan') return r.kind === 'mulligan' && r.keep ? ['keep'] : [];
  if (d.kind === 'declareAttackers') return r.kind === 'attackers' && r.attacks.length ? ['attack'] : [];
  if (d.kind === 'declareBlockers') return ['block'];
  if (d.kind !== 'priority' || r.kind !== 'action') return [];
  const a = d.actions.find((x) => x.id === r.actionId);
  if (a?.type === 'playLand') return ['land'];
  if (a?.type === 'cast') return v.objects[a.card]?.isCommander ? ['commander'] : ['cast'];
  if (a?.type === 'pass' && !v.stack.length && v.activePlayer === v.you && (a.until || v.step !== 'main1')) return ['pass'];
  return [];
}

/** On a phone the bot's cards, yours and the log are on separate tabs */
export function onPhone(tip: CoachTip, v: GameView, tab: 'you' | 'opps' | 'log'): CoachTip {
  const now = tip.now.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap');
  const card = !tip.press && tip.cards?.length ? v.objects[tip.cards[0]!] : undefined;
  if (!card || card.zone === 'hand') return { ...tip, now };
  const need = card.controller === v.you ? 'you' : 'opps';
  if (need === tab) return { ...tip, now };
  return { ...tip, now: `Tap ${need === 'you' ? 'You' : 'Opps'} at the top, then ${short(card.name)}.`, cards: undefined, press: need };
}
