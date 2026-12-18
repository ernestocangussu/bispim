// Service worker mínimo: guarda a tela inicial e os arquivos dela para abrir sem internet.
// A API (/api/*) nunca passa pelo cache. O offline completo é outra feature.
const CACHE = 'bispim-inicio-v2';
const INICIO = '/';

// Para um arquivo de uma versão antiga, o servidor responde a tela inicial, com status 200. Guardada como se fosse o
// arquivo, o app ficaria quebrado até a próxima versão.
const ehArquivo = (resposta) => resposta.ok && !/text\/html/i.test(resposta.headers.get('content-type') || '');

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
        await Promise.all(
          arquivos.map(async (arquivo) => {
            // Da rede, e não do cache do navegador, que pode ter guardado a resposta errada.
            const r = await fetch(arquivo, { cache: 'reload' });
            if (!ehArquivo(r)) throw new Error('Arquivo da tela inicial indisponível');
            await cache.put(arquivo, r);
          }),
        );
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
            if (ehArquivo(resposta)) {
              const copia = resposta.clone();
              caches.open(CACHE).then((cache) => cache.put(pedido, copia));
            }
            return resposta;
          }),
      ),
    );
  }
});
