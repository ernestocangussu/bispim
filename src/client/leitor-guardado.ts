// O leitor de PDF inteiro guardado no iPhone, para abrir um PDF sem internet mesmo sem nunca ter aberto outro. Um cache
// por versão do leitor; quem responde com ele é o service worker (public/sw.js).
import { lerComProgresso } from './api';
import { comPrazo, ESPERA_SEM_PROGRESSO_MS } from './prazo';

const PREFIXO = 'bispim-leitor-';
const CACHE = PREFIXO + /pdfjs-([^/]+)\//.exec(__PASTA_PDFJS__)![1]!;
const ENDERECOS = __ARQUIVOS_PDFJS__.map((nome) => __PASTA_PDFJS__ + nome);
/** Um por vez é lento demais; todos de uma vez tomariam a rede do resto do app. */
const POR_GRUPO = 8;
/** Depois da primeira leitura: a primeira tela tem a rede só para ela. */
const ESPERA_PARA_COMECAR_MS = 3000;

const temSuporte = () => 'caches' in globalThis && 'serviceWorker' in navigator;

async function faltam(): Promise<string[]> {
  // `open` criaria o cache.
  if (!(await caches.has(CACHE))) return ENDERECOS;
  const pedidos = await (await caches.open(CACHE)).keys();
  const guardados = new Set(pedidos.map((p) => new URL(p.url).pathname));
  return ENDERECOS.filter((e) => !guardados.has(e));
}

const baixar = (cache: Cache, endereco: string) =>
  comPrazo(ESPERA_SEM_PROGRESSO_MS, async (signal, renovar) => {
    // `reload`: o service worker deixa passar, e quem guarda é só esta função.
    const resposta = await fetch(endereco, { signal, cache: 'reload', priority: 'low' });
    if (!resposta.ok || /text\/html/i.test(resposta.headers.get('content-type') ?? ''))
      throw new Error('Arquivo do leitor indisponível');
    renovar();
    await Promise.all([cache.put(endereco, resposta.clone()), lerComProgresso(resposta, renovar)]);
  });

async function completar(): Promise<boolean> {
  try {
    const lista = await faltam();
    const cache = await caches.open(CACHE);
    for (let i = 0; i < lista.length; i += POR_GRUPO) {
      const grupo = await Promise.allSettled(lista.slice(i, i + POR_GRUPO).map((e) => baixar(cache, e)));
      if (grupo.some((r) => r.status === 'rejected')) return false;
    }
    if (!(await leitorPronto())) return false;
    const outras = (await caches.keys()).filter((n) => n.startsWith(PREFIXO) && n !== CACHE);
    await Promise.all(outras.map((n) => caches.delete(n)));
    return true;
  } catch {
    return false;
  }
}

let emCurso: Promise<boolean> | null = null;

/**
 * Baixa o que falta do leitor e, com ele inteiro, apaga o de outra versão. `false`: não deu para completar; o que já
 * chegou fica, e a próxima chamada continua dali. Nunca rejeita.
 */
export function guardarLeitor(): Promise<boolean> {
  if (!temSuporte()) return Promise.resolve(false);
  emCurso ??= completar().finally(() => {
    emCurso = null;
  });
  return emCurso;
}

/** Todos os arquivos do leitor desta versão do app estão guardados? */
export async function leitorPronto(): Promise<boolean> {
  if (!temSuporte()) return false;
  try {
    return (await faltam()).length === 0;
  } catch {
    return false;
  }
}

/**
 * Guarda o leitor sem ninguém pedir. Chame quando a primeira leitura terminar, com ou sem sucesso. Se não der, tenta de
 * novo quando a pessoa volta ao app: o instalado pode ficar dias sem recarregar. Uma tentativa por vez; as voltas durante
 * uma delas valem, juntas, por mais uma só, se ela falhar. Devolve como parar de tentar.
 */
export function guardarLeitorSozinho(): () => void {
  if (!temSuporte()) return () => {};
  let parado = false;
  let tentando = false;
  let voltou = false;
  const parar = () => {
    parado = true;
    clearTimeout(relogio);
    document.removeEventListener('visibilitychange', aoVoltar);
  };
  const tentar = async () => {
    if (tentando) {
      // A tentativa em curso pode estar presa numa rede que já caiu: a volta fica anotada para quando ela falhar.
      voltou = true;
      return;
    }
    tentando = true;
    // Sem o service worker ativo, nada do que se guardasse seria usado.
    await navigator.serviceWorker.ready;
    voltou = false;
    // A tentativa de uma tela anterior pode estar presa numa rede que já caiu: se ela falhar, esta faz a própria.
    const herdada = emCurso;
    if (herdada && !parado && !(await herdada)) voltou = false;
    if (!parado && (await guardarLeitor())) parar();
    tentando = false;
    if (voltou && !parado) void tentar();
  };
  const aoVoltar = () => {
    if (document.visibilityState === 'visible') void tentar();
  };
  const relogio = setTimeout(() => {
    document.addEventListener('visibilitychange', aoVoltar);
    void tentar();
  }, ESPERA_PARA_COMECAR_MS);
  return parar;
}
