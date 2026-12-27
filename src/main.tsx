import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import anvelIconUrl from './assets/anvel-icon-128.png';
import { App } from './App';
import './styles/app.css';

if (typeof document !== 'undefined') {
  let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    link.type = 'image/png';
    document.head.appendChild(link);
  }
  link.href = anvelIconUrl;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
