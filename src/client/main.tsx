import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { ComFaixaTeste } from './FaixaTeste';
import { registrarServiceWorker } from './service-worker';
import './styles.css';

const raiz = document.getElementById('root');
if (!raiz) throw new Error('Elemento #root ausente.');

createRoot(raiz).render(
  <StrictMode>
    {__AMBIENTE_TESTE__ ? (
      <ComFaixaTeste>
        <App />
      </ComFaixaTeste>
    ) : (
      <App />
    )}
  </StrictMode>,
);

registrarServiceWorker();
