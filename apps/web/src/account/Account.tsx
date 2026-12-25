// The account button in the top bar (on every page but the game table), and the windows for signing in and for a new recovery code.
import { useState, type FormEvent } from 'react';
import { PASSWORD_MAX, PASSWORD_MIN } from '@commandery/shared';
import { Modal } from '../components/Modal';
import { copyText, saveFile } from '../lib/util';
import { conn } from '../net/socket';
import { useSession, useToasts } from '../net/stores';
import { register, signOut, useSignIn } from './sync';

/** One request at a time, with its error shown in the form that sent it. */
export function useAct(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
      onDone();
    } catch (e) {
      const text = String((e as Error).message ?? e);
      setError(/^(not connected|connection lost|request timed out)$/.test(text) ? 'The server could not be reached. Check your connection and try again.' : text);
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

export const FormError = ({ text }: { text: string | null }) => (text ? <div className="warn-line small" role="alert">{text}</div> : null);

export function PasswordInput({ label, value, onChange, fresh }: { label: string; value: string; onChange(v: string): void; /** a new password, not the one they have */ fresh?: boolean }) {
  return (
    <label className="account-field">
      {label}
      <input className="input" type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete={fresh ? 'new-password' : 'current-password'} minLength={fresh ? PASSWORD_MIN : undefined} maxLength={PASSWORD_MAX} required />
      {fresh && <span className="small muted">At least {PASSWORD_MIN} characters.</span>}
    </label>
  );
}

function SignInForm({ onDone, onForgot }: { onDone(): void; onForgot(name: string): void }) {
  const [name, setName] = useState('');
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAct(onDone);
  const ready = !busy && !!name.trim() && !!pw;
  return (
    <form
      className="account-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void run(() => conn.request({ t: 'login', name: name.trim(), password: pw }));
      }}
    >
      <input className="input" placeholder="Username" aria-label="Username" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" maxLength={24} autoFocus />
      <input className="input" type="password" placeholder="Password" aria-label="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
      <FormError text={error} />
      <div className="row gap">
        <button className="btn btn-primary grow" disabled={!ready}>
          Log in
        </button>
        <button type="button" className="btn grow" disabled={!ready} onClick={() => void run(() => register(name.trim(), pw))}>
          Register
        </button>
      </div>
      <span className="small muted">New here? Pick a name and a password and press Register. That keeps your name, a rating, and your decks and settings on all your devices.</span>
      <button type="button" className="btn-link small account-forgot" onClick={() => onForgot(name.trim())}>
        Forgot your password?
      </button>
    </form>
  );
}

function RecoverForm({ name: first, onDone, onBack }: { name: string; onDone(): void; onBack(): void }) {
  const [name, setName] = useState(first);
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const { busy, error, run } = useAct(onDone);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(() => conn.request({ t: 'recover', name: name.trim(), code, password: pw }));
  };
  return (
    <form className="account-form" onSubmit={submit}>
      <p className="small muted">Enter the recovery code you got when you registered, and choose a new password. Every other device is signed out.</p>
      <label className="account-field">
        Username
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="username" maxLength={24} required />
      </label>
      <label className="account-field">
        Recovery code
        <input className="input account-code-input" value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={60} required />
      </label>
      <PasswordInput label="New password" value={pw} onChange={setPw} fresh />
      <FormError text={error} />
      <div className="row gap">
        <button type="button" className="btn grow" onClick={onBack}>
          Back
        </button>
        <button className="btn btn-primary grow" disabled={busy}>
          Set new password
        </button>
      </div>
      <span className="small muted">Without the code we cannot tell that the account is yours, so there is no other way in.</span>
    </form>
  );
}

function SignInWindow() {
  const open = useSignIn((s) => s.open);
  const [forgot, setForgot] = useState<string | null>(null);
  if (!open) return null;
  const close = () => {
    setForgot(null);
    useSignIn.setState({ open: false });
  };
  return (
    <Modal title={forgot === null ? 'Sign in' : 'Forgotten password'} onClose={close}>
      {forgot === null ? <SignInForm onDone={close} onForgot={setForgot} /> : <RecoverForm name={forgot} onDone={close} onBack={() => setForgot(null)} />}
    </Modal>
  );
}

function RecoveryCodeWindow() {
  const code = useSession((s) => s.recoveryCode);
  const name = useSession((s) => s.user?.name);
  if (!code) return null;
  const close = () => useSession.setState({ recoveryCode: null });
  const copy = async () => {
    const ok = await copyText(code);
    useToasts.getState().push(ok ? 'Recovery code copied' : 'Your browser did not allow copying. Write the code down, or download it.', ok ? 'good' : 'error');
  };
  return (
    <Modal
      title="Save your recovery code"
      footer={
        <button className="btn btn-primary" onClick={close}>
          I saved it
        </button>
      }
    >
      <div className="account-form">
        <p>If you forget your password, this code is the only way back into your account. Keep it somewhere safe. It is shown only once.</p>
        <output className="account-code">{code}</output>
        <div className="row gap">
          <button className="btn grow" onClick={() => void copy()}>
            Copy
          </button>
          <button className="btn grow" onClick={() => saveFile(new Blob([`Commandery recovery code for ${name}\n${code}\n\nUse it on ${location.origin}: Sign in, then "Forgot your password?"\n`], { type: 'text/plain' }), 'commandery-recovery-code.txt')}>
            Download
          </button>
        </div>
        <span className="small muted">Any older code no longer works. You can make a new one in Settings.</span>
      </div>
    </Modal>
  );
}

export function AccountHost() {
  return (
    <>
      <SignInWindow />
      <RecoveryCodeWindow />
    </>
  );
}

export function LogOutButton({ className }: { className?: string }) {
  const online = useSession((s) => s.conn === 'open');
  const [busy, setBusy] = useState(false);
  return (
    <button
      className={className ?? 'btn'}
      disabled={!online || busy}
      onClick={() => {
        setBusy(true);
        void signOut().finally(() => setBusy(false));
      }}
    >
      Log out
    </button>
  );
}

export function AccountButton() {
  const user = useSession((s) => s.user);
  const online = useSession((s) => s.conn === 'open');
  if (user?.registered) return <LogOutButton className="btn btn-sm account-btn" />;
  return (
    <button className="btn btn-sm account-btn" disabled={!online} onClick={() => useSignIn.setState({ open: true })}>
      Sign in
    </button>
  );
}
