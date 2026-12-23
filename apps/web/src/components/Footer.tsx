import { AppThemeSelect, LookSwitches } from './AppThemePicker';
import { useSettings } from '../lib/settings';

export function Footer() {
  const clean = useSettings((s) => s.appTheme === 'clean');
  return (
    <footer className="footer">
      <div className="footer-look">{clean ? <LookSwitches /> : <AppThemeSelect />}</div>
      <div className="footer-legal">
      <p>
        Commandery is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
      </p>
      <p>
        Card data and rules scripts derived from{' '}
        <a href="https://github.com/Card-Forge/forge" target="_blank" rel="noreferrer">
          Forge
        </a>{' '}
        (GPL-3.0). Card images are loaded directly from{' '}
        <a href="https://scryfall.com" target="_blank" rel="noreferrer">
          Scryfall
        </a>
        . Commandery is free software under the GPL-3.0.
      </p>
      </div>
    </footer>
  );
}
