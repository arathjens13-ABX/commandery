// The way into the guided first game
import { useState } from 'react';
import { playGuided } from './playActions';
import { useBusy } from './PlayModes';

export function GuidedButton({ className = 'btn', label = 'Play a guided game' }: { className?: string; label?: string }) {
  const busy = useBusy();
  const [starting, setStarting] = useState(false);
  return (
    <button
      type="button"
      className={className}
      disabled={!!busy || starting}
      title={busy ?? 'A real game against one bot, with a coach beside you'}
      onClick={async () => {
        setStarting(true);
        await playGuided();
        setStarting(false);
      }}
    >
      {starting ? 'Starting...' : label}
    </button>
  );
}

export function GuidedStart() {
  return (
    <section className="guided-start" aria-labelledby="guided-title">
      <div>
        <h2 id="guided-title">New here? Learn while you play</h2>
        <p className="muted">A real game against one bot, with a coach that shows you what to do and why. You know the basics after about four turns. There is no clock.</p>
      </div>
      <GuidedButton className="btn btn-primary" />
    </section>
  );
}
