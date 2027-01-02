import { SoundPicker } from '../components/SoundPicker';
import { ThemePicker } from '../game/WarTable';
import { PlaymatPicker } from '../components/PlaymatPicker';
import { ActionStylePicker } from '../components/ActionStylePicker';
import { AppThemePicker, LookSwitches } from '../components/AppThemePicker';
import { DEFAULT_STOPS, type Step } from '@commandery/shared';
import { STEP_LABELS } from '../game/helpers';
import { useSettings } from '../lib/settings';
import { Explain, ExplainButton } from '../components/Explain';
import { BotSpeedPicker } from '../lobby/BotSpeed';
import { stepTerm } from '../lib/glossary';
import { AutoToggles } from '../game/AutoToggles';
import { MyArtList } from '../components/MyArtList';
import { AccountSettings } from '../account/AccountSettings';

const STOP_STEPS: Step[] = ['upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'combatDamage', 'endCombat', 'main2', 'end'];

export function SettingsPage() {
  const s = useSettings();
  const toggle = (which: 'myTurn' | 'opponentsTurn', step: Step) => {
    const cur = s.stops[which];
    const next = cur.includes(step) ? cur.filter((x) => x !== step) : [...cur, step];
    s.set({ stops: { ...s.stops, [which]: next } });
  };
  return (
    <div className="page prose settings-page">
      <h1>Settings</h1>
      <AccountSettings />
      <section className="panel">
        <h2>App theme</h2>
        <p className="muted small">Colors, fonts and shapes for the lobby, decks, cards and every other page. The game table has its own theme below.</p>
        <AppThemePicker />
        {s.appTheme === 'clean' && <LookSwitches />}
      </section>

      <section className="panel">
        <h2>Card images</h2>
        <label className="row gap">
          <input type="checkbox" checked={s.textOnly} onChange={(e) => s.set({ textOnly: e.target.checked })} />
          <span>
            <strong>Text-only cards</strong> - never contact Scryfall; cards are drawn as text frames.
          </span>
        </label>
        <p className="muted small">With images on, your browser loads card pictures straight from Scryfall. Images are never hosted by Commandery.</p>
        <label className="row gap">
          Image size
          <select className="input" value={s.imageSize} onChange={(e) => s.set({ imageSize: e.target.value as 'small' | 'normal' })} disabled={s.textOnly}>
            <option value="small">Small (faster)</option>
            <option value="normal">Normal</option>
          </select>
        </label>
      </section>

      <section className="panel" id="card-art">
        <h2>Card art</h2>
        <label className="row gap">
          <input type="checkbox" checked={s.othersArt} onChange={(e) => s.set({ othersArt: e.target.checked })} />
          <span>
            <strong>Show art other players chose</strong> - turn this off to see their cards in the usual art.
          </span>
        </label>
        <h3>Your own picks</h3>
        <MyArtList />
      </section>

      <section className="panel">
        <h2>Table theme</h2>
        <p className="muted small">How the game table looks on a computer screen. Phones keep the compact layout.</p>
        <ThemePicker />
        <PlaymatPicker />
        <p className="muted small">A playmat is the painting from the commander's card, behind that player's board. Only you see this choice. The High Contrast theme never shows them.</p>
      </section>

      <section className="panel">
        <h2>Automation</h2>
        <AutoToggles />
        <label className="row gap small">
          <input type="checkbox" checked={s.autoConfirm} onChange={(e) => s.set({ autoConfirm: e.target.checked })} /> Submit a single-target choice as soon as I click the target
        </label>
        <label className="row gap small">
          <input type="checkbox" checked={s.confirmPass} onChange={(e) => s.set({ confirmPass: e.target.checked })} /> Check with me before I pass while I can still play a card
        </label>
        <label className="row gap small">
          <input type="checkbox" checked={s.handAdvice} onChange={(e) => s.set({ handAdvice: e.target.checked })} /> Tell me whether to keep or mulligan my opening hand
        </label>
      </section>

      <section className="panel">
        <h2>Auto-pass stops <ExplainButton id="stops" /></h2>
        <p className="muted">
          With an empty stack you only receive priority in the steps ticked here. You always get priority when something is on the stack, when something targets you or your permanents, and when you are a defending player at declare blockers. Changes are sent to the game immediately.
        </p>
        <table className="tbl">
          <thead>
            <tr>
              <th>Step</th>
              <th>My turn</th>
              <th>Opponents' turns</th>
            </tr>
          </thead>
          <tbody>
            {STOP_STEPS.map((st) => (
              <tr key={st}>
                <td><Explain id={stepTerm(st)}>{STEP_LABELS[st]}</Explain></td>
                <td>
                  <input type="checkbox" checked={s.stops.myTurn.includes(st)} onChange={() => toggle('myTurn', st)} aria-label={`Stop at ${STEP_LABELS[st]} on my turn`} />
                </td>
                <td>
                  <input type="checkbox" checked={s.stops.opponentsTurn.includes(st)} onChange={() => toggle('opponentsTurn', st)} aria-label={`Stop at ${STEP_LABELS[st]} on opponents' turns`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <button className="btn" onClick={() => s.set({ stops: { ...s.stops, myTurn: [...DEFAULT_STOPS.myTurn], opponentsTurn: [...DEFAULT_STOPS.opponentsTurn] } })}>
          Reset to defaults
        </button>
      </section>

      <section className="panel">
        <h2>Sound</h2>
        <SoundPicker />
        <label className="row gap">
          <input type="checkbox" checked={s.sound} onChange={(e) => s.set({ sound: e.target.checked })} /> Play a chime when my turn starts or the game needs me, also while this tab is in the background
        </label>
        <p className="muted small">Browsers play sound only after you click, tap or press a key on the page.</p>
      </section>

      <section className="panel">
        <h2>Bots</h2>
        <BotSpeedPicker label="Speed" blurb />
        <p className="muted small">You can also change this during a game, in the table menu.</p>
      </section>

      <section className="panel">
        <h2>Turn alerts</h2>
        <label className="row gap">
          Turn banner
          <select className="input input-sm" value={s.turnBanner} onChange={(e) => s.set({ turnBanner: e.target.value as 'all' | 'mine' | 'off' })} aria-label="Turn banner">
            <option value="all">every turn</option>
            <option value="mine">only my turns</option>
            <option value="off">off</option>
          </select>
        </label>
        <label className="row gap">
          <input type="checkbox" checked={s.castSpotlight} onChange={(e) => s.set({ castSpotlight: e.target.checked })} /> Keep an opponent's spell in the stack area for a few seconds after it resolves
        </label>
        <ActionStylePicker />
        <p className="muted small">It only changes what you see. If your system asks for reduced motion, you always get No animations.</p>
        <label className="row gap">
          Play areas
          <select className="input input-sm" value={s.boardLayout} onChange={(e) => s.set({ boardLayout: e.target.value as 'zones' | 'compact' })} aria-label="Play areas">
            <option value="zones">zones: creatures, artifacts, enchantments, planeswalkers, lands, with library, graveyard and exile piles</option>
            <option value="compact">compact rows</option>
          </select>
        </label>
        <label className="row gap">
          <input type="checkbox" checked={s.expandActive} onChange={(e) => s.set({ expandActive: e.target.checked })} /> Widen the active opponent's board: on an opponent's turn their play area gets wider and the others narrower
        </label>
        <p className="muted small">While the game is waiting on you and the tab is in the background, its title changes to "Your move".</p>
      </section>
    </div>
  );
}
