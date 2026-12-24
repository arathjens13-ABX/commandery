// Sign in, register and log out: the button in the top bar, on every page but the game table.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { call } from '../lobby/PlayModes';
import { conn } from '../net/socket';
import { useSession } from '../net/stores';
import { Modal } from './Modal';

function SignInForm({ onDone }: { onDone(): void }) {
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const act = async (t: 'login' | 'register') => {
    if (!name.trim() || !pw) return;
    setBusy(true);
    const ok = await call({ t, name: name.trim(), password: pw });
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <form
      className="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        void act('login');
      }}
    >
      <input className="input" placeholder="Username" aria-label="Username" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" maxLength={24} autoFocus />
      <input className="input" type="password" placeholder="Password" aria-label="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
      <div className="row gap">
        <button className="btn btn-primary grow" disabled={busy || !name || !pw}>
          Log in
        </button>
        <button type="button" className="btn grow" disabled={busy || !name || !pw} onClick={() => act('register')}>
          Register
        </button>
      </div>
      <span className="small muted">New here? Pick a name and a password and press Register. That keeps your name and a rating.</span>
    </form>
  );
}

export function AccountButton() {
  const user = useSession((s) => s.user);
  const online = useSession((s) => s.conn === 'open');
  const [open, setOpen] = useState(false);
  if (user?.registered)
    return (
      <button className="btn btn-sm account-btn" disabled={!online} onClick={() => conn.logout()}>
        Log out
      </button>
    );
  return (
    <>
      <button className="btn btn-sm account-btn" disabled={!online} onClick={() => setOpen(true)}>
        Sign in
      </button>
      {open && createPortal(
        <Modal title="Sign in" onClose={() => setOpen(false)}>
          <SignInForm onDone={() => setOpen(false)} />
        </Modal>,
        document.body, // the top bar would hold a fixed window inside itself
      )}
    </>
  );
}
