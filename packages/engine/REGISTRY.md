# Engine registry: how to add card coverage

The interpreter runs the Forge card-script DSL stored in `CardDef` (`abilities`, `triggers`, `statics`, `replacements`,
`keywords`, `svars`). Breadth is added by *registering handlers*; nothing else in the engine changes. Anything without a
handler (or with a parameter no handler declares) is reported by `cardSupport()` and, at runtime, falls back to a
`manualResolve` decision (the controller uses the manual table tools). The engine never crashes or silently skips text.

## Layout

| Directory | Register with | Keyed by | Purpose |
|---|---|---|---|
| `src/effects/` | `registerEffect(api, handler)` | `SP$/AB$/DB$` api name | what an ability does |
| `src/triggers/` | `registerTrigger(mode, handler)` | `Mode$` of a `T:` line | does this event fire this trigger |
| `src/statics/` | `registerStatic(mode, handler)` | `Mode$` of an `S:` line | continuous effects are layered in `characteristics.ts`; other modes are queried by rules code (`queryStatic`, `staticAmount`) |
| `src/replacements/` | `registerReplacement(event, handler)` | `Event$` of an `R:` line | replacement effects (CR 614) |
| `src/keywords/` | `registerKeyword(name, impl)` | keyword name | passive keywords, or keywords that synthesize abilities/triggers/replacements |
| `src/filters.ts` / `src/values.ts` | `registerFilterProp`, `registerFilterPropPrefix`, `registerValue` | filter prop / `Count$` key | `Valid$` filter grammar (`Creature.nonToken+YouCtrl,Artifact`) and numeric expressions |

Every directory has an `index.ts` that imports its files; `src/index-registrations.ts` imports all five. Add a file, then add
one `import` line to that directory's `index.ts`.

## Handler contracts (see `src/registry.ts`)

* `EffectHandler`: `handledParams: string[]` (every Forge param the handler understands), `*resolve(ctx, ab)` (a generator:
  `yield` a decision request whenever a player must choose, the pump sends the validated response back), optional
  `castTimeAbilities` (Charm modes), `manaOptions` (mana abilities), `aiKind` (hint for the bot).
* `TriggerHandler`: `handledParams`, `matches(tc, event)`, optional `events` (event types it listens to, default = its mode).
* `StaticHandler`: `handledParams` plus `applies` (boolean rules queries) and/or `amount` (numeric queries).
* `ReplacementHandler`: `applies(rc, ev)` and `*apply(rc, ev)` returning `{ ev, prevented?, replacedBy? }`.
* `KeywordImpl`: `passive: true`, or any of `abilities` / `triggers` / `statics` / `replacements` returning *script lines*
  built with `parseInlineScript` (so a keyword is just a macro for ordinary Forge scripts), or `castOptions`.

Rules for handler authors

1. List **every** param you read in `handledParams`. Params in neither that list nor `COMMON_PARAMS` make the card `partial`
   in coverage (this is the safety net that keeps the report honest).
2. Use the helpers: `subjects(ctx, ab, 'Self')` (targets or `Defined$`), `playersOf`, `num(ctx, ab, 'NumCards', 1)`,
   `chooseCards`, `yesNo` (`effects/util.ts`); `resolveDefined` for `Defined$`; `evalNum`/`evalValue` for `Count$` math;
   `matchesFilter(filterCtxFor(...), spec, obj)` for `Valid$` filters.
3. Never mutate state outside `src/ops.ts` helpers (`moveObject`, `dealDamage`, `addCounters`, `drawCards`, `gainLife`,
   `createToken`, `tapObject`, ...). They create new ObjectIds on zone changes (CR 400.7), fire events/triggers, apply
   replacement effects and commander rules. Zone changes are generators (`yield*`).
4. Randomness only through `g.int()/g.coin()/g.shuffleArr()` (seeded, recorded implicitly by deterministic replay).
   No `Date`, no `Math.random`.
5. Throw `EngineUnsupported` / `UnsupportedValue` for a case you cannot handle: the resolver converts it to a
   `manualResolve` prompt. Any other exception is also caught and downgraded the same way (and logged as a system line).
6. State must stay plain JSON (the pump snapshots and restores it when a cast is cancelled).
7. Values: in resolution contexts (`ctx.strict`) an unknown `Count$` throws; elsewhere (targeting, statics, costs) it reads 0.

## Worked example: `Fight`

Forge line (Prey Upon style): `DB$ Fight | Defined$ Self | ValidTgts$ Creature.OppCtrl | TargetMin$ 0 | TargetMax$ 1`.

1. Create `src/effects/fight.ts`:

```ts
import { registerEffect } from '../registry.js';
import { dealDamage } from '../ops.js';
import { chars } from '../characteristics.js';
import { resolveDefined } from '../defined.js';

registerEffect('Fight', {
  handledParams: ['Defined', 'ValidTgts', 'TargetMin', 'TargetMax', 'TargetUnique', 'ValidTgtsDesc'],
  aiKind: 'damage',
  *resolve(ctx, ab) {
    const g = ctx.g;
    const a = g.obj(resolveDefined(ctx, ab.params.Defined ?? 'Self').objects[0]?.id ?? '');
    const tgt = ctx.targets.find((t) => t.kind === 'object');
    const b = tgt ? g.obj(tgt.id) : undefined;
    if (!a || !b || a.id === b.id || a.zone !== 'battlefield' || b.zone !== 'battlefield') return; // CR 701.14b
    const pa = Math.max(0, chars(g, a).power ?? 0), pb = Math.max(0, chars(g, b).power ?? 0);
    yield* dealDamage(g, a, { kind: 'object', id: b.id }, pa);   // simultaneous in spirit; both read power first
    yield* dealDamage(g, b, { kind: 'object', id: a.id }, pb);
  },
});
```

2. Add `import './fight.js';` to `src/effects/index.ts` (already present for Fight).
3. `ValidTgts$` / `TargetMin$` / `TargetMax$` are handled by the engine's targeting code (`targeting.ts`): you do not
   implement target choice, the `chooseTargets` decision is produced when the spell/ability is put on the stack
   and rechecked on resolution (CR 608.2b).
4. Verify: `npm run coverage -w @commandery/engine` (the `api:Fight` row disappears), add a vitest in `test/` using
   `defineCard('Name:...\nA:AB$ Fight | ...')` from `test/fixtures/cards.ts` (see `spells.test.ts`, "Fight").

## Worked example: a keyword that synthesizes a trigger (`src/keywords/synth.ts`)

`registerKeyword('Prowess', { triggers() { return [{ trigger: t('Mode$ SpellCast | ValidCard$ Card.nonCreature | ...'), svars: { KWProwess: 'DB$ Pump | Defined$ Self | NumAtt$ +1 | NumDef$ +1' } }]; } })`.
The synthesized `T:` line and its SVar are merged into the object's characteristics in the ability layer, so they are
subject to ability-removal and copy effects like printed text.

## Filters and values

* Filter props: `registerFilterProp('nonToken', (fc, cand, arg) => ...)`; parametrised props such as `cmcGE3`, `powerLE2`,
  `counters_GE1_P1P1` use `registerFilterPropPrefix`. The core table is `registerCoreFilterProps()` in `filters.ts`.
  `unknownFilterParts(spec)` is what `cardSupport` uses to flag unknown props (`filter:...` rows).
* Values: `registerValue('Count$Devotion', (ctx, arg) => number)`; math suffixes (`/Plus.1`, `/Twice`, `/LimitMax.5`) are
  applied by `evalValue`. Unknown namespaces show up as `value:...` rows in the coverage report.

## Triggers, events and timing

Rules code calls `emit(g, { type, ... })` (`events.ts`); every registered trigger whose `events` include that type is asked
`matches`. Matching triggers are queued in `s.pending` and put on the stack the next time a player would receive priority
(CR 603.3), in APNAP order with a player-ordered `arrange` decision (`stack.ts`). Delayed triggers: `DelayedTrigger`
effects register into `s.delayed`.

## Measuring

* `npm run coverage -w @commandery/engine` writes `data/generated/support.json` (per-card level + reasons) and
  `data/generated/coverage-report.md` (percentages and the most common unsupported features, the to-do list).
* `npm run soak -w @commandery/engine -- 200` plays seeded bot-vs-bot games with invariant checks and a replay-determinism
  check after each game. Set `SOAK_VERBOSE=1` (or `2` for state dumps) to see failures.

## Round 2 notes
- Text for logs/prompts: run oracle-derived strings through `cleanText(text, { name, ability?, base? })` (`src/sanitize.ts`); never print raw `SpellDescription`/`TriggerDescription`.
- `Attach`: `Object$` = attachment (default Self), `Defined$` = host (default: the targeted object).
- An `Effect` handler's embedded static may only use `EFFECT_STATIC_PARAMS` (`effects/effect.ts`); `cardSupport` checks the same list, so a card can't look Full yet fall back to manual mid-game.
- Filter mana sources (`Cost$ 1 T` + `AB$ Mana`) are `ManaSource.inputs`; the solver returns the exact `feed` symbols per tap. Variable `Amount$` is not auto-used.
- `G.noops` (no state change, no log) and `G.manualReasons` feed the soak audit.
