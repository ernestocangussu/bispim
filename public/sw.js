// Service worker mínimo: guarda a tela inicial e os arquivos dela para abrir sem internet.
// A API (/api/*) nunca passa pelo cache. O offline completo é outra feature.
const CACHE = 'bispim-inicio-v1';
const INICIO = '/';

self.addEventListener('install', (evento) => {
  // Guarda a tela inicial e os arquivos que ela referencia (/assets/... com hash no nome).
  evento.waitUntil(
    caches
      .open(CACHE)
      .then(async (cache) => {
        const resposta = await fetch(INICIO, { cache: 'no-cache' });
        if (!resposta.ok) throw new Error('Tela inicial indisponível');
        const html = await resposta.clone().text();
        await cache.put(INICIO, resposta);
        const arquivos = [...new Set(html.match(/\/assets\/[^"'\s>]+/g) || [])];
        await cache.addAll(arquivos);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((nomes) => Promise.all(nomes.filter((n) => n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  if (pedido.method !== 'GET') return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Páginas: rede primeiro; sem rede, a tela inicial guardada.
  if (pedido.mode === 'navigate') {
    evento.respondWith(
      fetch(pedido)
        .then((resposta) => {
          if (resposta.ok && !resposta.redirected) {
            const copia = resposta.clone();
            caches.open(CACHE).then((cache) => cache.put(INICIO, copia));
          }
          return resposta;
        })
        .catch(() => caches.match(INICIO).then((r) => r || Response.error())),
    );
    return;
  }

  // Arquivos com hash no nome (JS, CSS) e ícones: cache primeiro, guardando o que chega.
  if (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/icons/')) {
    evento.respondWith(
      caches.match(pedido).then(
        (guardado) =>
          guardado ||
          fetch(pedido).then((resposta) => {
            if (resposta.ok) {
              const copia = resposta.clone();
              caches.open(CACHE).then((cache) => cache.put(pedido, copia));
            }
            return resposta;
          }),
      ),
    );
  }
});
