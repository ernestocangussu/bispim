// Service worker: guarda a tela inicial, os arquivos dela e o leitor de PDF, para o app abrir sem internet.
// A API (/api/*) nunca passa pelo cache.
const CACHE = 'bispim-inicio-v2';
/** O leitor de PDF, um cache por versão dele. Quem o completa e apaga o antigo é src/client/leitor-guardado.ts. */
const CACHE_LEITOR = 'bispim-leitor-';
const INICIO = '/';
const ASSETS = '/assets/';
const ESPERA_DA_REDE_MS = 3000;
/** Um arquivo preso não pode segurar a versão nova para sempre: depois disso, a próxima navegação o pede de novo. */
const LIMITE_DO_ARQUIVO_MS = 60_000;

const ehHtml = (resposta) => /text\/html/i.test(resposta.headers.get('content-type') || '');
// O servidor responde 404 para o arquivo que não existe. O HTML também fica de fora: guardado como se fosse o arquivo,
// o app ficaria quebrado até a próxima versão.
const ehArquivo = (resposta) => resposta.ok && !ehHtml(resposta);
const ehTela = (resposta) => resposta.ok && !resposta.redirected && ehHtml(resposta);

/** Os arquivos que a tela cita (/assets/... com hash no nome). */
const arquivosDe = (html) => [...new Set(html.match(/\/assets\/[^"'\s>]+/g) || [])];

const temArquivo = async (cache, arquivo) => {
  const guardado = await cache.match(arquivo);
  return guardado !== undefined && ehArquivo(guardado);
};

/**
 * Troca a tela guardada por esta, só depois de todos os arquivos dela estarem guardados. Se faltar algum, rejeita, e a
 * de antes continua inteira. A trava vale também entre este service worker e um novo que está instalando.
 */
async function guardarTela(resposta) {
  const html = await resposta.clone().text();
  const arquivos = arquivosDe(html);
  const cache = await caches.open(CACHE);
  await Promise.all(
    arquivos.map(async (arquivo) => {
      if (await temArquivo(cache, arquivo)) return;
      // Da rede, e não do cache do navegador, que pode ter guardado a resposta errada.
      const r = await fetch(arquivo, { cache: 'reload', signal: AbortSignal.timeout(LIMITE_DO_ARQUIVO_MS) });
      if (!ehArquivo(r)) throw new Error('Arquivo da tela inicial indisponível');
      await cache.put(arquivo, r);
    }),
  );
  await navigator.locks.request(CACHE, async () => {
    // Outra navegação pode ter trocado a tela e feito a limpeza enquanto estes chegavam.
    const tem = await Promise.all(arquivos.map((arquivo) => temArquivo(cache, arquivo)));
    if (tem.includes(false)) throw new Error('Arquivo da tela inicial apagado');
    const anterior = await cache.match(INICIO);
    const deAntes = anterior ? arquivosDe(await anterior.text()) : [];
    await cache.put(INICIO, resposta);
    if (arquivos.join() !== deAntes.join()) await limpar(cache, [...arquivos, ...deAntes]).catch(() => {});
  });
}

/**
 * Apaga os arquivos que nem a tela nova nem a anterior usam: uma aba pode estar aberta na anterior, e o servidor já não
 * tem os dela. Os que só são pedidos depois (o mapa, as fotos) não estão no HTML, mas no texto dos outros arquivos.
 */
async function limpar(cache, daTela) {
  const ficam = new Set(daTela);
  const caminhos = (await cache.keys()).map((pedido) => new URL(pedido.url).pathname);
  const sobram = new Set(caminhos.filter((c) => c.startsWith(ASSETS) && !ficam.has(c)));
  // O Set também percorre o que entra nele durante o laço.
  for (const arquivo of ficam) {
    if (sobram.size === 0) return;
    if (!/\.(m?js|css)$/.test(arquivo)) continue;
    const texto = (await (await cache.match(arquivo))?.text()) ?? '';
    for (const outro of sobram) {
      if (!texto.includes(outro.slice(ASSETS.length))) continue;
      ficam.add(outro);
      sobram.delete(outro);
    }
  }
  await Promise.all([...sobram].map((arquivo) => cache.delete(arquivo, { ignoreSearch: true })));
}

self.addEventListener('install', (evento) => {
  evento.waitUntil(
    fetch(INICIO, { cache: 'no-cache' })
      .then((resposta) => {
        if (!ehTela(resposta)) throw new Error('Tela inicial indisponível');
        return guardarTela(resposta);
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (evento) => {
  const fica = (nome) => nome === CACHE || nome.startsWith(CACHE_LEITOR);
  evento.waitUntil(
    caches
      .keys()
      .then((nomes) => Promise.all(nomes.filter((n) => !fica(n)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

/**
 * Páginas: a rede tem 3 s para trazer a tela com todos os arquivos dela. Sem isso, vale a guardada, e a nova continua
 * chegando para a próxima vez. Mostrar a nova antes dos arquivos deixaria o app em branco se a rede caísse ali. Com o
 * servidor em erro (5xx), também vale a guardada.
 */
function navegar(evento) {
  const daRede = fetch(evento.request);
  const completa = daRede.then(async (resposta) => {
    if (resposta.status >= 500) throw new Error('Servidor com erro');
    if (!ehTela(resposta)) return resposta;
    try {
      await guardarTela(resposta.clone());
    } catch (erro) {
      // Sem espaço para guardar, mas com rede: a tela nova abre assim mesmo, ou o app ficaria preso na versão antiga.
      if (erro?.name !== 'QuotaExceededError') throw erro;
    }
    return resposta;
  });
  evento.waitUntil(completa.catch(() => {}));

  const responder = async () => {
    const guardada = await caches
      .open(CACHE)
      .then((cache) => cache.match(INICIO))
      .catch(() => undefined);
    if (!guardada) return daRede;
    const esgotou = new Promise((ok) => setTimeout(() => ok(guardada), ESPERA_DA_REDE_MS));
    return Promise.race([completa.catch(() => guardada), esgotou]);
  };
  evento.respondWith(responder());
}

/** Arquivos com hash ou versão no endereço e ícones: o guardado primeiro; o que chega da rede é guardado. */
function entregarArquivo(evento, caminho) {
  const pedido = evento.request;
  const versaoDoLeitor = /^\/assets\/pdfjs-([^/]+)\//.exec(caminho)?.[1];
  // O app baixa e guarda o leitor inteiro por conta própria: guardar aqui também gravaria tudo duas vezes.
  if (versaoDoLeitor && pedido.cache === 'reload') return;

  const responder = async () => {
    // Só o cache deste arquivo, e nunca `caches.match`, que espera por todos: no Chromium, fechar a página no meio de uma
    // gravação pode prender o cache do leitor até o navegador fechar, e o app inteiro ficava em branco (P708).
    const cache = await caches.open(versaoDoLeitor ? CACHE_LEITOR + versaoDoLeitor : CACHE).catch(() => undefined);
    // Depois de uma falha, o app pede o leitor com `?1`, `?2`... no endereço: é o mesmo arquivo.
    const guardado = await cache?.match(pedido, { ignoreSearch: versaoDoLeitor !== undefined });
    if (guardado) return guardado;
    const resposta = await fetch(pedido);
    if (cache && ehArquivo(resposta)) {
      const copia = resposta.clone();
      evento.waitUntil(cache.put(versaoDoLeitor ? caminho : pedido, copia).catch(() => {}));
    }
    return resposta;
  };
  evento.respondWith(responder());
}

self.addEventListener('fetch', (evento) => {
  const pedido = evento.request;
  if (pedido.method !== 'GET') return;
  const url = new URL(pedido.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  if (pedido.mode === 'navigate') navegar(evento);
  else if (url.pathname.startsWith(ASSETS) || url.pathname.startsWith('/icons/')) entregarArquivo(evento, url.pathname);
});
