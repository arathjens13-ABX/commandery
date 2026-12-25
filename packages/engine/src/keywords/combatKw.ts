// Combat triggers synthesized from keywords: Exalted, Battle cry, Bushido, Evolve.
import type { ScriptAbility, CardFace } from '@commandery/shared';
import type { DelayedTrigger } from '../state.js';
import { registerKeyword, registerEffect, registerFilterProp } from '../registry.js';
import { applyReplacements } from '../replace.js';
import { createToken } from '../ops.js';
import { addEffect } from '../effectsUtil.js';
import { parseInlineScript } from '../characteristics.js';

function t(line: string): ScriptAbility {
  const s = parseInlineScript(line, 'T');
  if (!s) throw new Error('bad synthetic trigger ' + line);
  return s;
}

registerKeyword('Exalted', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Creature.YouCtrl | Alone$ True | TriggerZones$ Battlefield | Execute$ KWExalted | TriggerDescription$ Exalted'),
      svars: { KWExalted: 'DB$ Pump | Defined$ TriggeredCard | NumAtt$ +1 | NumDef$ +1' },
    }];
  },
});

registerKeyword('Battle cry', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWBattleCry | TriggerDescription$ Battle cry'),
      svars: { KWBattleCry: 'DB$ PumpAll | ValidCards$ Creature.attacking+Other | NumAtt$ +1' },
    }];
  },
});

registerKeyword('Bushido', {
  triggers(_g, _o, arg) {
    const n = parseInt(arg, 10) || 1;
    const svars = { KWBushido: `DB$ Pump | Defined$ Self | NumAtt$ +${n} | NumDef$ +${n}` };
    return [
      { trigger: t('Mode$ AttackerBlocked | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWBushido | TriggerDescription$ Bushido'), svars },
      { trigger: t('Mode$ Blocks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWBushido | TriggerDescription$ Bushido'), svars },
    ];
  },
});

registerKeyword('Evolve', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Creature.YouCtrl+Other | EvolveCondition$ True | TriggerZones$ Battlefield | Execute$ KWEvolve | TriggerDescription$ Evolve'),
      svars: { KWEvolve: 'DB$ PutCounter | Defined$ Self | CounterType$ P1P1 | CounterNum$ 1 | SubAbility$ KWEvolved', KWEvolved: 'DB$ EvolvedEvent' },
    }];
  },
});

// Myriad (702.116): "Whenever this creature attacks, for each opponent other than defending player, you may create a token
// that's a copy of this creature that's tapped and attacking that player or a planeswalker they control. Exile the
// tokens at end of combat." The copies attack the player.
registerKeyword('Myriad', {
  triggers() {
    return [{
      trigger: t('Mode$ Attacks | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWMyriad | TriggerDescription$ Myriad'),
      svars: { KWMyriad: 'DB$ MyriadCopies' },
    }];
  },
});

registerEffect('MyriadCopies', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const src = ctx.source;
    const cb = g.s.combat;
    if (!src || !cb) return;
    const me = g.obj(src.id) ?? g.s.lki[src.id]?.obj;
    if (!me) return;
    const base = cb.attackers.find((a) => a.id === src.id);
    const defending = base?.defender;
    const made: string[] = [];
    for (const opp of g.opponents(ctx.controller)) {
      if (opp === defending) continue;
      const pl = g.s.players.find((p) => p.id === opp);
      if (!pl || pl.status !== 'playing') continue;
      const rep = yield* applyReplacements(g, { type: 'CreateToken', player: ctx.controller, amount: 1 });
      const n = rep.prevented ? 0 : rep.ev.amount ?? 1;
      for (let i = 0; i < n; i++) {
        const face: CardFace = structuredClone(g.face(me));
        const tok = yield* createToken(g, face, 'copy', ctx.controller, { tapped: true, like: me });
        if (!tok || !g.s.combat) continue;
        g.s.combat.attackers.push({ id: tok.id, target: { kind: 'player', id: opp }, defender: opp, blockedBy: [], blocked: false });
        made.push(tok.id);
        g.log(`${g.pn(ctx.controller)} creates a token copy of ${g.r(me)} attacking ${g.pn(opp)} (myriad).`);
      }
    }
    if (!made.length) return;
    g.touch();
    const exec: ScriptAbility = { kind: 'DB', api: 'ChangeZone', params: { Defined: 'DelayTriggerRememberedLKI', Origin: 'Battlefield', Destination: 'Exile' }, raw: '' };
    const dt: DelayedTrigger = { id: ++g.s.nextMisc, controller: ctx.controller, source: src.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase: 'EndCombat' }, execute: exec, svars: {}, remembered: made, oneShot: true, turn: g.s.turn };
    g.s.delayed.push(dt);
  },
});

// Encore (702.141): one token copy per opponent, with haste, that must attack that opponent this turn; sacrificed at the next end step.
// "attacks that opponent if able": the copy remembers its opponent in special.encoreFor.
registerEffect('EncoreCopies', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const src = ctx.source ?? ctx.sourceLki?.obj;
    if (!src) return;
    const me = g.obj(src.id) ?? g.s.lki[src.id]?.obj ?? src;
    const made: string[] = [];
    for (const opp of g.opponents(ctx.controller)) {
      if (g.player(opp).status !== 'playing') continue;
      const rep = yield* applyReplacements(g, { type: 'CreateToken', player: ctx.controller, amount: 1 });
      const n = rep.prevented ? 0 : rep.ev.amount ?? 1;
      for (let i = 0; i < n; i++) {
        const face: CardFace = structuredClone(g.face(me));
        const tok = yield* createToken(g, face, 'copy', ctx.controller, { like: me });
        if (!tok) continue;
        made.push(tok.id);
        // it must attack that opponent (not any opponent, and not a planeswalker): combat.ts attackTargetsFor / mustAttack read special.encoreFor
        (tok.special ??= {})['encoreFor'] = opp;
        addEffect(g, { controller: ctx.controller, source: src.id, duration: 'eot', objs: [tok.id], mods: { addKeywords: ['Haste'] } });
        g.log(`${g.pn(ctx.controller)} creates a token copy of ${g.r(me)} for ${g.pn(opp)} (encore).`);
      }
    }
    if (!made.length) return;
    const exec: ScriptAbility = { kind: 'DB', api: 'Sacrifice', params: { SacValid: 'DelayTriggerRememberedLKI', Defined: 'You' }, raw: '' };
    g.s.delayed.push({ id: ++g.s.nextMisc, controller: ctx.controller, source: src.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase: 'End of Turn', TriggerDescription: 'At the beginning of the next end step, sacrifice the encore copies.' }, execute: exec, svars: {}, remembered: made, oneShot: true, turn: g.s.turn } as DelayedTrigger);
    g.touch();
  },
});

// Riot is applied as the permanent enters (ops.ts moveObject), reading granted riot too (Rhythm of the Wild).
registerKeyword('Riot', { passive: true });

// Evoke (702.74): cast for the evoke cost (cast.ts castOptionsFor), then "when it enters, if its evoke cost was paid, its
// controller sacrifices it". The enters triggers it has still trigger (Solitude, Fury, Endurance).
registerKeyword('Evoke', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+evoked | TriggerZones$ Battlefield | Execute$ KWEvokeSac | TriggerDescription$ Evoke'),
      svars: { KWEvokeSac: 'DB$ Sacrifice | Defined$ Self' },
    }];
  },
});
// Blitz (702.152): cast for the blitz cost (cast.ts castOptionsFor); the permanent has haste and "When this creature dies,
// draw a card", and is sacrificed at the beginning of the next end step.
registerKeyword('Blitz', {
  statics() {
    const st = parseInlineScript('Mode$ Continuous | Affected$ Card.Self+blitzed | AddKeyword$ Haste | Description$ Blitz', 'S');
    return st ? [{ st, svars: {} }] : [];
  },
  triggers() {
    return [
      { trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self+blitzed | TriggerZones$ Battlefield | Static$ True | Execute$ KWBlitzSac | TriggerDescription$ Blitz'), svars: { KWBlitzSac: 'DB$ BlitzSacAtEnd', KWBlitzDraw: 'DB$ Draw | NumCards$ 1' } },
      { trigger: t('Mode$ ChangesZone | Origin$ Battlefield | Destination$ Graveyard | ValidCard$ Card.Self+blitzed | TriggerZones$ Battlefield | Execute$ KWBlitzDraw | TriggerDescription$ When this creature dies, draw a card.'), svars: { KWBlitzSac: 'DB$ BlitzSacAtEnd', KWBlitzDraw: 'DB$ Draw | NumCards$ 1' } },
    ];
  },
});
registerEffect('BlitzSacAtEnd', {
  handledParams: [],
  *resolve(ctx) {
    const g = ctx.g;
    const src = ctx.source;
    if (!src || src.zone !== 'battlefield') return;
    const exec: ScriptAbility = { kind: 'DB', api: 'Sacrifice', params: { SacValid: 'DelayTriggerRememberedLKI', Defined: 'You' }, raw: '' };
    g.s.delayed.push({ id: ++g.s.nextMisc, controller: ctx.controller, source: src.id, sourceName: ctx.sourceName, mode: 'Phase', params: { Phase: 'End of Turn', TriggerDescription: 'Blitz: sacrifice it at the beginning of the next end step.' }, execute: exec, svars: {}, remembered: [src.id], oneShot: true, turn: g.s.turn } as DelayedTrigger);
    g.touch();
  },
});
registerFilterProp('blitzed', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'blitz');
registerFilterProp('escaped', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'escape');
registerFilterProp('milledThisTurn', (_fc, c) => typeof c !== 'string' && !!c.flags?.milledThisTurn && c.zone === 'graveyard');
registerFilterProp('evoked', (_fc, c) => typeof c !== 'string' && c.cast?.alt === 'evoke');

// Cast-time keywords implemented in cast.ts castOptionsFor (no triggers or statics of their own): declared so cards
// using them are not reported as partly manual.
registerKeyword('Disturb', { passive: true });
registerKeyword('More Than Meets the Eye', { passive: true });
registerKeyword('Overload', { passive: true });
registerKeyword('Harmonize', { passive: true });
for (const k of ['Dredge', 'Escape', 'Retrace', 'Jump-start', 'Mayhem', 'Aftermath']) registerKeyword(k, { passive: true }); // cast.ts castOptionsFor (graveyard) // cast.ts castOptionsFor / castSpell
// Living weapon (702.92): "When this Equipment enters, create a 0/0 black Phyrexian Germ creature token, then attach this to it."
registerKeyword('Living Weapon', {
  triggers() {
    return [{
      trigger: t('Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | TriggerZones$ Battlefield | Execute$ KWLivingWeaponToken | TriggerDescription$ Living weapon (When this Equipment enters, create a 0/0 black Phyrexian Germ creature token, then attach this to it.)'),
      svars: {
        KWLivingWeaponToken: 'DB$ Token | TokenScript$ b_0_0_phyrexian_germ | RememberTokens$ True | SubAbility$ KWLivingWeaponAttach',
        KWLivingWeaponAttach: 'DB$ Attach | Defined$ Remembered | SubAbility$ KWLivingWeaponCleanup',
        KWLivingWeaponCleanup: 'DB$ Cleanup | ClearRemembered$ True',
      },
    }];
  },
}); // cast.ts castOptionsFor / overloadAbility

// Living metal (702.161): "As long as it's your turn, this Vehicle is also a creature."
registerKeyword('Living metal', {
  statics() {
    const st = parseInlineScript('Mode$ Continuous | Affected$ Card.Self | AddType$ Creature | Condition$ PlayerTurn | Description$ Living metal', 'S');
    return st ? [{ st, svars: {} }] : [];
  },
});
