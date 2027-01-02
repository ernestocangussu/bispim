// O leitor de PDF (pdf.js). Ele fica fora do arquivo principal e só é carregado ao abrir um PDF. As opções são as da
// política de segurança do app: nada de WebAssembly, e tudo da mesma origem. O pdf.js só desenha as páginas: sem a
// camada de links, sem formulários para preencher e sem rodar scripts do arquivo.
import type * as Pdfjs from 'pdfjs-dist';
import { ErroSemConexao, lerComProgresso } from './api';
import { comPrazo, ESPERA_SEM_PROGRESSO_MS, PrazoVencido } from './prazo';
import { tamanhoDoDesenho } from './visor';

type Biblioteca = typeof Pdfjs;

/** O leitor não carregou: sem internet, ou o app foi atualizado e esta versão dele já não existe no servidor. */
export class ErroLeitor extends Error {}
export class ErroPdfComSenha extends Error {}

/** Medida de uma página, em pontos. */
export interface MedidaDaPagina {
  largura: number;
  altura: number;
}

export interface PaginaDesenhada {
  canvas: HTMLCanvasElement;
  /**
   * Faltou uma imagem ou fonte que não chegou; o resto está desenhado. A resposta vem depois do desenho, e nunca rejeita:
   * sem conseguir conferir, é `true`.
   */
  incompleta: Promise<boolean>;
}

export interface DocumentoPdf {
  /** Uma por página, na ordem. */
  medidas: MedidaDaPagina[];
  /** A primeira página, desenhada ao abrir. Só na primeira vez; depois, null. */
  tomarPrimeira: () => PaginaDesenhada | null;
  /**
   * Desenha a página `n` (a partir de 1). Cancelado, rejeita. Da segunda em diante, rejeita também se passar 20 s sem
   * avançar, fora a espera por uma peça, que tem o limite dela: sem a peça, a página sai incompleta.
   */
  desenhar: (n: number, larguraCss: number, sinal: AbortSignal) => Promise<PaginaDesenhada>;
  /** Encerra o leitor e libera a memória. */
  fechar: () => void;
}

/**
 * Uma parte do leitor, com o mesmo limite do anexo: 20 s sem chegar nada. Vencido, a rede travou; outra falha é a do
 * leitor, e quem chama confere se o app mudou.
 */
async function comLimite<T>(
  acao: (sinal: AbortSignal, renovar: () => void) => Promise<T>,
  deFora?: AbortSignal,
  parado?: () => boolean,
): Promise<T> {
  try {
    return await comPrazo(ESPERA_SEM_PROGRESSO_MS, acao, deFora, parado);
  } catch (e) {
    deFora?.throwIfAborted();
    if (e instanceof PrazoVencido) throw new ErroSemConexao();
    throw e instanceof ErroLeitor ? e : new ErroLeitor('pdf.js', { cause: e });
  }
}

/**
 * Deixa o arquivo no cache do navegador, de onde o `import` e o worker o leem. Neles não dá para ver os bytes chegando
 * nem cancelar, e um limite no total derrubaria uma rede só lenta. A política de segurança não deixa rodar um `blob:`.
 */
const trazer = (endereco: string, deFora?: AbortSignal) =>
  comLimite(async (signal, renovar) => {
    const resposta = await fetch(endereco, { signal });
    if (!resposta.ok) throw new ErroLeitor(`${resposta.status}`);
    renovar();
    return lerComProgresso(resposta, renovar);
  }, deFora);

let biblioteca: Promise<Biblioteca> | null = null;
/** Interrompe a vinda da biblioteca; null depois de carregada. */
let trazendo: AbortController | null = null;
let falhas = 0;

/** Carrega o leitor. Pode ser chamada antes de o arquivo chegar, para ganhar tempo. */
export function carregarLeitor(): Promise<Biblioteca> {
  if (biblioteca) return biblioteca;
  // O navegador pode guardar a falha de um módulo, ou o pedido preso, até a página recarregar: a nova tentativa usa
  // outro endereço.
  const endereco = `${__PASTA_PDFJS__}pdf.min.mjs${falhas > 0 ? `?${falhas}` : ''}`;
  const controle = new AbortController();
  const carregar = async () => {
    try {
      await trazer(endereco, controle.signal);
      const lida = await comLimite(() => import(/* @vite-ignore */ endereco) as Promise<Biblioteca>, controle.signal);
      if (trazendo === controle) trazendo = null;
      return lida;
    } catch (e) {
      // Largado antes de falhar: já contou, e outro pode estar a caminho.
      if (trazendo === controle) esquecerLeitor();
      throw e;
    }
  };
  trazendo = controle;
  biblioteca = carregar();
  return biblioteca;
}

function esquecerLeitor() {
  biblioteca = null;
  trazendo = null;
  falhas++;
}

/** A rede travou com o leitor ainda a caminho: o próximo PDF o pede de novo, sem esperar pelo pedido preso. */
export function largarLeitorPreso() {
  if (!trazendo) return;
  const preso = trazendo;
  esquecerLeitor();
  preso.abort(new ErroSemConexao());
}

const ENDERECO_DO_WORKER = `${__PASTA_PDFJS__}pdf.worker.min.mjs`;
let workerVeio = false;

/**
 * Os decodificadores de JPEG 2000 e de JBIG2: o arquivo que o pdf.js pede à página → o que o app publica. A política de
 * segurança não deixa rodar o primeiro, em WebAssembly; sem ele, o worker importa o segundo, em JavaScript.
 */
const DECODIFICADORES = new Map([
  ['openjpeg.wasm', 'openjpeg_nowasm_fallback.js'],
  ['jbig2.wasm', 'jbig2_nowasm_fallback.js'],
]);

const PASTA_DOS_DECODIFICADORES = `${__PASTA_PDFJS__}wasm/`;
/** Não é um endereço: o `import` do worker falha na hora, sem ir à rede. */
const SEM_DECODIFICADORES = 'sem-decodificadores/';
/** O erro do pdf.js numa imagem cujo decodificador não veio: "JBig2 failed to initialize". */
const FALTOU_DECODIFICADOR = 'failed to initialize';

/**
 * Um worker por documento. Criado aqui, e não pelo pdf.js: se o arquivo do worker não carregasse, ele passaria a ler os
 * PDFs na própria página, travando a tela, até ela ser recarregada.
 */
async function iniciarWorker(deFora: AbortSignal): Promise<Worker> {
  if (!workerVeio) await trazer(ENDERECO_DO_WORKER, deFora);
  const pronto = await comLimite(criarWorker, deFora);
  workerVeio = true;
  return pronto;
}

function criarWorker(sinal: AbortSignal): Promise<Worker> {
  const worker = new Worker(ENDERECO_DO_WORKER, { type: 'module' });
  const ouvindo = new AbortController();
  return new Promise<Worker>((pronto, falhou) => {
    const ouvir = { signal: ouvindo.signal };
    const desistir = (e: Error) => {
      worker.terminate();
      falhou(e);
    };
    // A primeira mensagem do worker do pdf.js diz que ele está pronto.
    worker.addEventListener('message', () => pronto(worker), ouvir);
    worker.addEventListener('error', () => desistir(new ErroLeitor('worker')), ouvir);
    sinal.addEventListener('abort', () => desistir(sinal.reason as Error), ouvir);
  }).finally(() => ouvindo.abort());
}

/**
 * Uma imagem ou fonte da página não pôde ser lida? O pdf.js só a pula, e o desenho termina sem erro. `faltouFonte`: não
 * chegou uma das fontes do app. No lugar dela sai uma do aparelho, como em toda fonte que o PDF não traz.
 */
async function ficouIncompleta(
  pagina: Pdfjs.PDFPageProxy,
  faltouFonte: boolean,
  faltouDecodificador: boolean,
): Promise<boolean> {
  for (const [, imagem] of pagina.objs) if (imagem === null) return true;
  // O que é de mais de uma página fica à parte. A página diz de quais precisa.
  const { argsArray } = await pagina.getOperatorList();
  return (argsArray as unknown[]).flat().some((id) => {
    if (typeof id !== 'string' || !id.startsWith('g_') || !pagina.commonObjs.has(id)) return false;
    // Imagem: null. Fonte: o texto do erro.
    const peca: unknown = pagina.commonObjs.get(id);
    if (peca === null || typeof peca === 'string') return true;
    const fonte = peca as { missingFile?: boolean; charProcOperatorList?: Map<string, { fnArray: unknown[] }> };
    if (faltouFonte && fonte.missingFile === true) return true;
    // Fonte em que cada letra é um desenho: a que não pôde ser lida fica vazia.
    return faltouDecodificador && [...(fonte.charProcOperatorList?.values() ?? [])].some((l) => l.fnArray.length === 0);
  });
}

export function soltarCanvas(canvas: HTMLCanvasElement) {
  // O Safari só devolve a memória do canvas quando ele encolhe.
  canvas.width = 0;
  canvas.height = 0;
  canvas.remove();
}

/** Abre o PDF e desenha a primeira página. Cancelado por `sinal`, rejeita e não deixa nada aberto. */
export async function abrirPdf(conteudo: Blob, larguraCss: number, sinal: AbortSignal): Promise<DocumentoPdf> {
  const pdfjs = await carregarLeitor();
  sinal.throwIfAborted();
  const porta = await iniciarWorker(sinal);
  let primeira: PaginaDesenhada | null = null;
  const fim = new AbortController();
  let faltouNaLeitura = false;
  // Antes de o pdf.js ouvir o worker: ouvindo depois, a leitura que falhou terminaria antes de o motivo ser visto.
  porta.addEventListener('message', ({ data }: MessageEvent<{ reason?: { message?: unknown } } | null>) => {
    if (String(data?.reason?.message).includes(FALTOU_DECODIFICADOR)) faltouNaLeitura = true;
  });
  // O tipo publicado de `port` está errado: só aceitaria null.
  const worker = new pdfjs.PDFWorker({ port: porta as unknown as null, verbosity: pdfjs.VerbosityLevel.ERRORS });
  const tarefas: Pdfjs.PDFDocumentLoadingTask[] = [];

  /** Uma leitura neste worker. As opções dos decodificadores valem para o worker inteiro: as da última leitura. */
  function ler(data: Uint8Array, opcoes: { wasmUrl: string; BinaryDataFactory: object; stopAtErrors?: boolean }) {
    fim.signal.throwIfAborted();
    const tarefa = pdfjs.getDocument({
      data,
      worker,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
      // Só para o worker pedir o decodificador à página, em `Pecas`: nenhum WebAssembly é publicado nem roda.
      useWasm: true,
      enableXfa: false,
      useSystemFonts: false,
      disableWorkerRendering: true,
      useWorkerFetch: false,
      cMapUrl: `${__PASTA_PDFJS__}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${__PASTA_PDFJS__}standard_fonts/`,
      ...opcoes,
    });
    tarefas.push(tarefa);
    return tarefa;
  }
  const lerArquivo = async (opcoes: Parameters<typeof ler>[1]) =>
    ler(new Uint8Array(await conteudo.arrayBuffer()), opcoes).promise;

  function fechar() {
    if (primeira) soltarCanvas(primeira.canvas);
    primeira = null;
    fim.abort();
    // O pdf.js encerra o documento conversando com o worker. Um arquivo que o prende não segura a memória.
    const encerrado = Promise.allSettled(tarefas.map((tarefa) => tarefa.destroy()));
    void Promise.race([encerrado, new Promise((ok) => setTimeout(ok, 1000))]).then(() => {
      worker.destroy();
      porta.terminate();
    });
  }

  // Cancelado com o worker ocupado, ou o worker parou por um erro: encerra já, sem esperar a resposta dele.
  const abrindo = new AbortController();
  let travou: (e: ErroSemConexao) => void = () => {};
  const interrompido = new Promise<never>((_, falhou) => {
    travou = falhou;
    const ouvir = { signal: abrindo.signal };
    sinal.addEventListener('abort', () => falhou(sinal.reason as Error), ouvir);
    porta.addEventListener('error', () => falhou(new Error('worker')), ouvir);
  });
  interrompido.catch(() => {});

  // As fontes e os mapas de letras que o PDF não traz, e os decodificadores de imagem: buscados aqui, e não no worker,
  // onde não teriam limite de tempo.
  let faltouPeca = false;
  let faltouFonte = false;
  /** As letras da primeira página ficam prontas ao abrir: a que faltou depois é de outra. */
  let faltouFonteNaPrimeira = false;
  /** As páginas sendo desenhadas. O limite delas fica parado enquanto uma peça é buscada, e recomeça quando ela termina. */
  const desenhando = new Set<() => void>();
  /** As que já vieram, para não buscar de novo. */
  const pecas = new Map<string, Blob>();
  let pecasAChegar = 0;
  /** Uma peça ficou presa: as próximas não esperam 20 s cada uma. Vale até não haver página sendo desenhada. */
  let redeTravada = false;
  const trazerPeca = async (endereco: string) => {
    const guardada = pecas.get(endereco);
    if (guardada) return guardada;
    pecasAChegar++;
    try {
      if (redeTravada) throw new ErroSemConexao();
      const peca = await trazer(endereco, fim.signal);
      pecas.set(endereco, peca);
      return peca;
    } catch (e) {
      faltouPeca = true;
      if (e instanceof ErroSemConexao && desenhando.size > 0) redeTravada = true;
      throw e;
    } finally {
      pecasAChegar--;
      desenhando.forEach((renovar) => renovar());
    }
  };
  class Pecas {
    constructor(private readonly pastas: Record<string, string | null>) {}
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
      const decodificador = kind === 'wasmUrl' ? DECODIFICADORES.get(filename) : undefined;
      try {
        if (kind === 'wasmUrl') {
          if (decodificador !== undefined) await trazerPeca(`${this.pastas[kind] ?? ''}${decodificador}`);
          // Recusado de propósito: o worker passa para o arquivo em JavaScript, que agora está no cache.
          throw new Error('sem WebAssembly');
        }
        const peca = await trazerPeca(`${this.pastas[kind] ?? ''}${filename}`);
        return new Uint8Array(await peca.arrayBuffer());
      } catch (e) {
        if (kind === 'standardFontDataUrl') faltouFonte = true;
        // Sem a peça, o pdf.js desenha como der. Com a rede travada ao abrir, é melhor avisar e deixar tentar de novo.
        if (e instanceof ErroSemConexao) travou(e);
        if (decodificador !== undefined && !pecas.has(`${this.pastas[kind] ?? ''}${decodificador}`))
          await seguirSemDecodificadores();
        throw e;
      }
    }
  }

  /** Uma leitura vazia, só pelas opções: o worker as toma antes de ver que não há documento. */
  const mudarOpcoes = async (wasmUrl: string) => {
    const tarefa = ler(new TextEncoder().encode('%PDF-'), { wasmUrl, BinaryDataFactory: Pecas });
    await tarefa.promise.catch(() => {});
    return tarefa;
  };

  let faltouAoAbrir = false;
  let semDecodificadores: Promise<unknown> | null = null;
  /**
   * Sem o decodificador, o worker ainda tentaria importá-lo sozinho, sem limite de tempo, e as páginas com imagem
   * ficariam presas. Antes de ele saber da falha, o endereço passa a ser um que falha na hora: a página segue sem a
   * imagem. Nada disso usa a rede. Ao abrir, a falha é da primeira página.
   */
  function seguirSemDecodificadores() {
    if (!abrindo.signal.aborted) {
      faltouAoAbrir = true;
      return;
    }
    return (semDecodificadores ??= mudarOpcoes(SEM_DECODIFICADORES).catch(() => {}));
  }

  /** Para a leitura que só confere: nada vai à rede. */
  class SemPecas {
    fetch = () => Promise.reject(new Error('só confere'));
  }
  let rigoroso: Promise<Pdfjs.PDFDocumentProxy> | null = null;
  let vezDeConferir: Promise<unknown> = Promise.resolve();
  /**
   * A página usa como molde (ImageMask) uma imagem cujo decodificador não veio? O pdf.js some com o molde sem deixar
   * rastro. Lida de novo, parando no primeiro erro, ele para ali, e o motivo só aparece na mensagem do worker. Uma página
   * por vez, para a mensagem ser dela.
   */
  function faltouMolde(n: number): Promise<boolean> {
    const conferir = () =>
      comPrazo(
        ESPERA_SEM_PROGRESSO_MS,
        async () => {
          rigoroso ??= lerArquivo({
            wasmUrl: SEM_DECODIFICADORES,
            BinaryDataFactory: SemPecas,
            stopAtErrors: true,
          });
          const pagina = await (await rigoroso).getPage(n);
          faltouNaLeitura = false;
          await pagina.getOperatorList();
          pagina.cleanup();
          return faltouNaLeitura;
        },
        fim.signal,
      );
    const resposta = vezDeConferir.then(conferir);
    vezDeConferir = resposta.catch(() => {});
    return resposta;
  }

  async function conferir(pagina: Pdfjs.PDFPageProxy, n: number): Promise<boolean> {
    try {
      if (!abrindo.signal.aborted) {
        // Ao abrir, só a primeira página é desenhada: a peça que faltou é dela. Ler a página de novo pediria o decodificador.
        faltouFonteNaPrimeira = faltouFonte;
        return faltouPeca;
      }
      if (!faltouPeca) return false;
      const semFonte = n === 1 ? faltouFonteNaPrimeira : faltouFonte;
      const ver = () => ficouIncompleta(pagina, semFonte, semDecodificadores !== null);
      if (await comPrazo(ESPERA_SEM_PROGRESSO_MS, ver, fim.signal)) return true;
      return semDecodificadores !== null && (await faltouMolde(n));
    } catch {
      return true;
    } finally {
      pagina.cleanup();
    }
  }

  try {
    const pdf = await Promise.race([
      lerArquivo({ wasmUrl: PASTA_DOS_DECODIFICADORES, BinaryDataFactory: Pecas }),
      interrompido,
    ]);

    const desenhar = async (
      n: number,
      largura: number,
      s: AbortSignal,
      avancou = () => {},
    ): Promise<PaginaDesenhada> => {
      const pagina = await pdf.getPage(n);
      s.throwIfAborted();
      const ponto = pagina.getViewport({ scale: 1 });
      const px = tamanhoDoDesenho(ponto.width, ponto.height, largura, window.devicePixelRatio);
      const canvas = document.createElement('canvas');
      canvas.width = px.largura;
      canvas.height = px.altura;
      const desenho = pagina.render({ canvas, viewport: pagina.getViewport({ scale: px.largura / ponto.width }) });
      desenho.onContinue = (seguir: () => void) => {
        avancou();
        seguir();
      };
      const parar = () => desenho.cancel();
      s.addEventListener('abort', parar, { once: true });
      try {
        await desenho.promise;
        s.throwIfAborted();
        return { canvas, incompleta: conferir(pagina, n) };
      } catch (e) {
        soltarCanvas(canvas);
        pagina.cleanup();
        throw e;
      } finally {
        s.removeEventListener('abort', parar);
      }
    };

    const desenharComLimite = (n: number, largura: number, s: AbortSignal) =>
      comLimite(
        async (signal, renovar) => {
          desenhando.add(renovar);
          try {
            return await desenhar(n, largura, signal, renovar);
          } finally {
            desenhando.delete(renovar);
            if (desenhando.size === 0) redeTravada = false;
          }
        },
        s,
        () => pecasAChegar > 0,
      );

    primeira = await Promise.race([desenhar(1, larguraCss, sinal), interrompido]);
    // Todas antes de mostrar: cada página já nasce com o seu lugar, e a rolagem não pula.
    const lidas = await Promise.race([
      Promise.all(
        Array.from({ length: pdf.numPages }, (_, i) =>
          pdf.getPage(i + 1).then(
            (p) => {
              const { width, height } = p.getViewport({ scale: 1 });
              return width > 0 && height > 0 ? { largura: width, altura: height } : null;
            },
            () => null,
          ),
        ),
      ),
      interrompido,
    ]);
    // O worker guarda que o decodificador faltou à primeira página. Encerrar uma leitura o faz esquecer, e as outras
    // páginas o pedem de novo.
    if (faltouAoAbrir) {
      const esquecer = mudarOpcoes(PASTA_DOS_DECODIFICADORES).then((tarefa) => tarefa.destroy());
      await Promise.race([esquecer, interrompido]);
    }
    const padrao = lidas.find((m) => m !== null) ?? { largura: 1, altura: 1 };
    return {
      medidas: lidas.map((m) => m ?? padrao),
      tomarPrimeira: () => {
        const pagina = primeira;
        primeira = null;
        return pagina;
      },
      desenhar: (n, largura, s) => (n === 1 ? desenhar(n, largura, s) : desenharComLimite(n, largura, s)),
      fechar,
    };
  } catch (e) {
    fechar();
    if (e instanceof Error && e.name === 'PasswordException') throw new ErroPdfComSenha('senha', { cause: e });
    throw e;
  } finally {
    abrindo.abort();
  }
}
