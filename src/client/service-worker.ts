// Registra o service worker mínimo (public/sw.js), que guarda a tela inicial.
export function registrarServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((erro: unknown) => {
      console.warn('Service worker não registrado', erro);
    });
  });
}
