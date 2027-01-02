import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { startSync } from './account/sync';
import { conn } from './net/socket';
import './styles/fonts.css';
import './styles/themes.css';
import './styles/global.css';
import './styles/skin.css';
import './styles/lobby.css';
import './lib/settings';
import './styles/table.css';
import './styles/wartable.css';
import './styles/lanetable.css';
import './styles/playmat.css';
import './styles/actions.css';
import './styles/handview.css';
import './styles/report.css';
import './styles/account.css';
import './styles/profile.css';
import './styles/explain.css';
import './styles/coach.css';
import './styles/handadvice.css';
import './styles/clean.css';

startSync();
conn.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
