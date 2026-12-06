import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { conn } from './net/socket';
import './styles/fonts.css';
import './styles/global.css';
import './styles/starfall.css';
import './styles/table.css';
import './styles/wartable.css';

conn.start();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
