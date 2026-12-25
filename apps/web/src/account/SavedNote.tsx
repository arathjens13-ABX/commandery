// Where the player's decks and settings are kept, in one line.
import { useSession } from '../net/stores';
import { useSignIn, useSync } from './sync';

export function SavedNote() {
  const { state, problem } = useSync();
  const online = useSession((s) => s.conn === 'open');
  const user = useSession((s) => s.user);
  if (!user?.registered)
    return (
      <span>
        Decks are stored in this browser only.{' '}
        {online && (
          <>
            <button className="btn-link" onClick={() => useSignIn.setState({ open: true })}>
              Sign in
            </button>{' '}
            to have them on all your devices.
          </>
        )}
      </span>
    );
  if (problem) return <span className="warn-text">{problem}</span>;
  return (
    <span role="status">
      {state === 'saved' ? 'Saved to your account.' : state === 'saving' ? 'Saving to your account...' : 'Changes are kept in this browser and go to your account when it can be reached again.'}
    </span>
  );
}
