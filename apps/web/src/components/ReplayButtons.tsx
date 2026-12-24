import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { downloadReplay, FILE_REPLAY, openReplayFile } from '../net/replays';
import { useToasts } from '../net/stores';

export function DownloadReplay({ id, className = 'btn', label = 'Download replay' }: { id: string; className?: string; label?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className}
      disabled={busy}
      aria-label={busy ? undefined : 'Download replay'}
      title="Saves the replay as a file on this device. Open it again on the Replays page."
      onClick={async () => {
        setBusy(true);
        try {
          await downloadReplay(id);
          useToasts.getState().push('Replay saved to your downloads. Open it any time on the Replays page.', 'info');
        } catch (e) {
          useToasts.getState().push(`The replay could not be downloaded: ${e instanceof Error ? e.message : e}`, 'error');
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? 'Preparing...' : label}
    </button>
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
