// The Account part of the Settings page: where things are saved, password, recovery code, deleting the account.
import { useState, type ReactNode } from 'react';
import { Modal } from '../components/Modal';
import { conn } from '../net/socket';
import { useSession, useToasts } from '../net/stores';
import { FormError, LogOutButton, PasswordInput, useAct } from './Account';
import { SavedNote } from './SavedNote';
import { PlayerLink } from '../lib/ratings';
import { deleteAccount, useSignIn } from './sync';

type Dialog = 'password' | 'code' | 'delete';

function AccountDialog({ title, action, danger, onClose, submit, children }: { title: string; action: string; danger?: boolean; onClose(): void; submit(): Promise<unknown>; children: ReactNode }) {
  const name = useSession((s) => s.user?.name ?? '');
  const { busy, error, run } = useAct(onClose);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className="account-form"
        onSubmit={(e) => {
          e.preventDefault();
          void run(submit);
        }}
      >
        {/* tells password managers whose password this is */}
        <input type="text" name="username" autoComplete="username" value={name} readOnly hidden />
        {children}
        <FormError text={error} />
        <div className="row gap end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className={danger ? 'btn btn-danger' : 'btn btn-primary'} disabled={busy}>
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ChangePassword({ onClose }: { onClose(): void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const submit = async () => {
    await conn.request({ t: 'changePassword', current, password: next });
    useToasts.getState().push('Password changed. Your other devices are signed out.', 'good');
  };
  return (
    <AccountDialog title="Change password" action="Change password" onClose={onClose} submit={submit}>
      <PasswordInput label="Current password" value={current} onChange={setCurrent} />
      <PasswordInput label="New password" value={next} onChange={setNext} fresh />
    </AccountDialog>
  );
}

function NewCode({ onClose }: { onClose(): void }) {
  const [pw, setPw] = useState('');
  return (
    <AccountDialog title="New recovery code" action="Make a new code" onClose={onClose} submit={() => conn.request({ t: 'newRecoveryCode', password: pw })}>
      <p className="small muted">Your old code, if you have one, stops working.</p>
      <PasswordInput label="Your password" value={pw} onChange={setPw} />
    </AccountDialog>
  );
}

function DeleteAccount({ onClose }: { onClose(): void }) {
  const [pw, setPw] = useState('');
  const [wipe, setWipe] = useState(false);
  const submit = async () => {
    await deleteAccount(pw, !wipe);
    useToasts.getState().push('Your account is deleted.', 'good');
  };
  return (
    <AccountDialog title="Delete account" action="Delete my account" danger onClose={onClose} submit={submit}>
      <p>This removes your name, password, player page, rating, and the decks and settings saved in your account. It cannot be undone.</p>
      <p className="small muted">Finished games stay for the people you played with. They show you as “Deleted player”. Our backups keep a copy for up to five weeks.</p>
      <label className="row gap small">
        <input type="checkbox" checked={wipe} onChange={(e) => setWipe(e.target.checked)} /> Also remove my decks from this browser
      </label>
      <PasswordInput label="Your password" value={pw} onChange={setPw} />
    </AccountDialog>
  );
}

export function AccountSettings() {
  const user = useSession((s) => s.user);
  const online = useSession((s) => s.conn === 'open');
  const hasCode = useSession((s) => s.hasRecoveryCode);
  const [dlg, setDlg] = useState<Dialog | null>(null);
  const close = () => setDlg(null);
  return (
    <section className="panel account-panel">
      <h2>Account</h2>
      {!user?.registered ? (
        <>
          <p className="muted small">You are playing as a guest. Your decks and settings are in this browser only, and clearing it loses them. With an account they follow you to your other devices.</p>
          <button className="btn btn-primary" disabled={!online} onClick={() => useSignIn.setState({ open: true })}>
            Sign in or register
          </button>
        </>
      ) : (
        <>
          <p>
            Signed in as <strong><PlayerLink name={user.name} /></strong>. <SavedNote />
          </p>
          <p className="muted small">Decks, starred decks, table and display settings follow your account. Card images and sound are set per device.</p>
          {!hasCode && <p className="warn-line small">You have no recovery code yet. Without one, a forgotten password cannot be reset.</p>}
          <div className="row gap wrap">
            <button className={hasCode ? 'btn' : 'btn btn-primary'} disabled={!online} onClick={() => setDlg('code')}>
              {hasCode ? 'New recovery code' : 'Make a recovery code'}
            </button>
            <button className="btn" disabled={!online} onClick={() => setDlg('password')}>
              Change password
            </button>
            <LogOutButton />
            <button className="btn btn-danger" disabled={!online} onClick={() => setDlg('delete')}>
              Delete account
            </button>
          </div>
        </>
      )}
      {dlg === 'password' && <ChangePassword onClose={close} />}
      {dlg === 'code' && <NewCode onClose={close} />}
      {dlg === 'delete' && <DeleteAccount onClose={close} />}
    </section>
  );
}
