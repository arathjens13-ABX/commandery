// Table menu
import { PlaymatPicker } from '../components/PlaymatPicker';
import { ActionStylePicker } from '../components/ActionStylePicker';
import { SoundPicker } from '../components/SoundPicker';
import { ThemePicker } from './WarTable';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { BotPace, Step } from '@commandery/shared';
import { ExplainButton, WordList } from '../components/Explain';
import { Modal } from '../components/Modal';
import { useSettings } from '../lib/settings';
import { cx } from '../lib/util';
import { STEP_LABELS } from './helpers';
import { SHORTCUT_HELP } from './keymap';
import { AutoToggles } from './AutoToggles';
import { PresetsPanel } from './Presets';
import { ImagesToggle } from '../components/ImageControls';
import { useGameMaybe } from './ctx';
import { LanePicker, useCanFold } from './laneFold';
import { BOT_PACE_INFO, BotSpeedPicker } from '../lobby/BotSpeed';

const STOP_STEPS: Step[] = ['upkeep', 'draw', 'main1', 'beginCombat', 'declareAttackers', 'declareBlockers', 'combatDamage', 'main2', 'end'];

export function toggleStop(list: Step[], step: Step): Step[] {
  return list.includes(step) ? list.filter((s) => s !== step) : [...list, step];
}

export function TableMenu({ onConcede, onLeave, canPlay, coach, pace }: { pace?: BotPace; coach?: { hidden: boolean; setHidden(v: boolean): void }; onConcede?: (() => void) | null; onLeave?: (() => void) | null; canPlay: boolean }) {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pacing = useSettings((s) => s.pacingMs);
  const botPace = useSettings((s) => s.botPace);
  const g = useGameMaybe();
  const canFold = useCanFold();
  const stops = useSettings((s) => s.stops);
  const autoConfirm = useSettings((s) => s.autoConfirm);
  const confirmPass = useSettings((s) => s.confirmPass);
  const handAdvice = useSettings((s) => s.handAdvice);
  const sound = useSettings((s) => s.sound);
  const turnBanner = useSettings((s) => s.turnBanner);
  const castSpotlight = useSettings((s) => s.castSpotlight);
  const boardLayout = useSettings((s) => s.boardLayout);
  const expandActive = useSettings((s) => s.expandActive);
  const set = useSettings((s) => s.set);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        btn.current?.focus();
      }
    };
    window.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    return () => {
      window.removeEventListener('mousedown', h);
      window.removeEventListener('keydown', k);
    };
  }, [open]);
  return (
    <div className="table-menu" ref={ref}>
      <button ref={btn} className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="true">
        Menu
      </button>
      {open && (
        <div className="table-menu-pop panel" role="menu">
          <div className="row gap wrap">
            <ImagesToggle />
            {g?.phone && (
              <>
                <Link className="btn btn-sm" to="/">Lobby</Link>
                <Link className="btn btn-sm" to="/decks">Decks</Link>
                <Link className="btn btn-sm" to="/settings">Settings</Link>
              </>
            )}
          </div>
          {!g?.phone && (
            <>
              <div className="panel-title small">Table theme</div>
              <ThemePicker />
            </>
          )}
          <PlaymatPicker small />
          {pace && canPlay && (
            <>
              <BotSpeedPicker blurb />
              {pace !== botPace && <p className="small muted">Several people are at this table, so the bots play at the slowest speed anyone picked: {BOT_PACE_INFO[pace].name}.</p>}
            </>
          )}
          {pace !== 'step' && <label className="row gap small" title="Waits a moment between what opponents do so you can follow it. Only affects what you see; nothing is skipped.">
            Pause on opponent actions
            <select className="input input-sm" value={pacing} aria-label="Pause briefly on opponent actions" onChange={(e) => set({ pacingMs: Number(e.target.value) as 0 | 500 | 1000 })}>
              <option value={0}>off</option>
              <option value={500}>0.5 s</option>
              <option value={1000}>1 s</option>
            </select>
          </label>}
          <label className="row gap small">
            Turn banner
            <select className="input input-sm" value={turnBanner} aria-label="Turn banner" onChange={(e) => set({ turnBanner: e.target.value as 'all' | 'mine' | 'off' })}>
              <option value="all">every turn</option>
              <option value="mine">my turns</option>
              <option value="off">off</option>
            </select>
          </label>
          <SoundPicker small />
          <label className="row gap small">
            <input type="checkbox" checked={sound} onChange={(e) => set({ sound: e.target.checked })} /> Chime when it's my turn, also in another tab
          </label>
          <label className="row gap small">
            <input type="checkbox" checked={castSpotlight} onChange={(e) => set({ castSpotlight: e.target.checked })} /> Keep opponents' spells in view for a moment
          </label>
          <ActionStylePicker small />
          <label className="row gap small">
            <input type="checkbox" checked={boardLayout === 'zones'} onChange={(e) => set({ boardLayout: e.target.checked ? 'zones' : 'compact' })} /> Zoned play areas
          </label>
          <label className="row gap small">
            <input type="checkbox" checked={expandActive} onChange={(e) => set({ expandActive: e.target.checked })} /> Widen the board of whoever's turn it is
          </label>
          {!g?.phone && canFold && <LanePicker />}
          {coach && (
            <label className="row gap small">
              <input type="checkbox" checked={!coach.hidden} onChange={(e) => coach.setHidden(!e.target.checked)} /> Show the coach
            </label>
          )}
          {canPlay && (
            <>
              <label className="row gap small">
                <input type="checkbox" checked={autoConfirm} onChange={(e) => set({ autoConfirm: e.target.checked })} /> Auto-confirm a single target
              </label>
              <label className="row gap small">
                <input type="checkbox" checked={confirmPass} onChange={(e) => set({ confirmPass: e.target.checked })} /> Check before passing when I can still play a card
              </label>
              <label className="row gap small">
                <input type="checkbox" checked={handAdvice} onChange={(e) => set({ handAdvice: e.target.checked })} /> Keep-or-mulligan advice
              </label>
              <AutoToggles />
              <div className="panel-title small">Stop at (my turn) <ExplainButton id="stops" /></div>
              <div className="row gap wrap">
                {STOP_STEPS.map((st) => (
                  <label key={st} className={cx('chip', stops.myTurn.includes(st) && 'chip-on')}>
                    <input type="checkbox" hidden checked={stops.myTurn.includes(st)} onChange={() => set({ stops: { ...stops, myTurn: toggleStop(stops.myTurn, st) } })} />
                    {STEP_LABELS[st]}
                  </label>
                ))}
              </div>
              <div className="panel-title small">Stop at (opponents' turns)</div>
              <div className="row gap wrap">
                {STOP_STEPS.map((st) => (
                  <label key={st} className={cx('chip', stops.opponentsTurn.includes(st) && 'chip-on')}>
                    <input type="checkbox" hidden checked={stops.opponentsTurn.includes(st)} onChange={() => set({ stops: { ...stops, opponentsTurn: toggleStop(stops.opponentsTurn, st) } })} />
                    {STEP_LABELS[st]}
                  </label>
                ))}
              </div>
              <PresetsPanel />
            </>
          )}
          <div className="row gap">
            <button type="button" className="btn btn-sm" onClick={() => { setOpen(false); setWords(true); }}>
              Words explained
            </button>
          </div>
          <div className="panel-title small">Keyboard</div>
          <table className="tbl small">
            <tbody>
              {SHORTCUT_HELP.map((k) => (
                <tr key={k.keys}>
                  <td>
                    <kbd className="kbd">{k.keys}</kbd>
                  </td>
                  <td>{k.what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row gap">
            {g?.report && (
              <button className="btn btn-sm" onClick={() => { setOpen(false); g.report?.(); }}>
                Report a card
              </button>
            )}
            {onConcede && (
              <button className="btn btn-sm btn-danger" onClick={() => { setOpen(false); onConcede(); }}>
                Concede
              </button>
            )}
            {onLeave && (
              <button className="btn btn-sm" onClick={() => { setOpen(false); onLeave(); }}>
                Leave table
              </button>
            )}
          </div>
        </div>
      )}
      {words && (
        <Modal title="Words explained" onClose={() => setWords(false)} wide>
          <WordList />
        </Modal>
      )}
    </div>
  );
}
