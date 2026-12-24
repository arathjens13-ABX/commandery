import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Modal } from './Modal';
import { downloadReplay, FILE_REPLAY, openReplayFile } from '../net/replays';
import { useToasts } from '../net/stores';

/** `played`: it is your own game, so the file can hold your hand; you choose, since files get passed on. */
export function DownloadReplay({ id, played, className = 'btn', label = 'Download replay' }: { id: string; played: boolean; className?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const save = async (hideHands: boolean) => {
    setBusy(true);
    try {
      await downloadReplay(id, hideHands);
      useToasts.getState().push('Replay saved to your downloads. Open it any time on the Replays page.', 'info');
    } catch (e) {
      useToasts.getState().push(`The replay could not be downloaded: ${e instanceof Error ? e.message : e}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  const pick = (hideHands: boolean) => {
    setAsking(false);
    void save(hideHands);
  };
  return (
    <>
      <button
        className={className}
        disabled={busy}
        aria-label={busy ? undefined : 'Download replay'}
        title="Saves the replay as a file on this device. Open it again on the Replays page."
        onClick={() => (played ? setAsking(true) : void save(false))}
      >
        {busy ? 'Preparing...' : label}
      </button>
      {asking && createPortal(
        <Modal title="Download this replay" onClose={() => setAsking(false)}>
          <p className="muted">Whoever opens the file sees what is in it. Other players' hands are never included.</p>
          <div className="row gap end wrap">
            <button className="btn" onClick={() => pick(true)}>
              Without my hand
            </button>
            <button className="btn btn-primary" onClick={() => pick(false)}>
              With my hand
            </button>
          </div>
        </Modal>,
        document.body, // the bar it can sit in would hold a fixed window inside itself
      )}
    </>
  );
}

/** Pick a downloaded replay and watch it. */
export function OpenReplayFile({ className = 'btn' }: { className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className={className} disabled={busy} onClick={() => input.current?.click()}>
        {busy ? 'Opening...' : 'Open a replay file'}
      </button>
      {/* no `accept`: phones grey out files whose ending they do not know */}
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Replay file"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          try {
            await openReplayFile(f);
            nav(`/replay/${FILE_REPLAY}`);
          } catch (err) {
            useToasts.getState().push(err instanceof Error ? err.message : String(err), 'error');
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
