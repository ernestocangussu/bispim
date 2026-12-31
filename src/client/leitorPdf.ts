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
  /** Faltou uma imagem ou fonte que não chegou; o resto está desenhado. Só da segunda página em diante. */
  incompleta: boolean;
}

export interface DocumentoPdf {
  /** Uma por página, na ordem. */
  medidas: MedidaDaPagina[];
  /** A primeira página, desenhada ao abrir. Só na primeira vez; depois, null. */
  tomarPrimeira: () => HTMLCanvasElement | null;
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

/** Para ver se uma página já desenhada precisa de um decodificador. Curto: o desenho pronto espera por isso. */
const ESPERA_DA_CONFERENCIA_MS = 5_000;

interface OpcoesDosDecodificadores {
  /** Com `true`, o worker pede o decodificador à página, em `Pecas`: nenhum WebAssembly é publicado nem roda. */
  useWasm: boolean;
  wasmUrl: string;
  BinaryDataFactory?: new (pastas: Record<string, string | null>) => object;
}
const COM_DECODIFICADORES: OpcoesDosDecodificadores = { useWasm: true, wasmUrl: `${__PASTA_PDFJS__}wasm/` };
/** Não é um endereço: o `import` do worker falha na hora, sem ir à rede. */
const SEM_DECODIFICADORES: OpcoesDosDecodificadores = { useWasm: false, wasmUrl: 'sem-decodificadores/' };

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
async function ficouIncompleta(pagina: Pdfjs.PDFPageProxy, faltouFonte: boolean): Promise<boolean> {
  for (const [, imagem] of pagina.objs) if (imagem === null) return true;
  // O que é de mais de uma página fica à parte. A página diz de quais precisa.
  const { argsArray } = await pagina.getOperatorList();
  return (argsArray as unknown[]).flat().some((id) => {
    if (typeof id !== 'string' || !id.startsWith('g_') || !pagina.commonObjs.has(id)) return false;
    // Imagem: null. Fonte: o texto do erro.
    const peca: unknown = pagina.commonObjs.get(id);
    if (peca === null || typeof peca === 'string') return true;
    return faltouFonte && (peca as { missingFile?: boolean }).missingFile === true;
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
  let primeira: HTMLCanvasElement | null = null;
  const fim = new AbortController();
  const abertos = new Set<() => void>();

  /** A leitura do documento num worker, e como encerrar os dois. */
  function prepararLeitor(porta: Worker) {
    // O tipo publicado de `port` está errado: só aceitaria null.
    const worker = new pdfjs.PDFWorker({ port: porta as unknown as null, verbosity: pdfjs.VerbosityLevel.ERRORS });
    let tarefa: Pdfjs.PDFDocumentLoadingTask | null = null;
    const encerrar = () => {
      abertos.delete(encerrar);
      // O pdf.js encerra o documento conversando com o worker. Um arquivo que o prende não segura a memória.
      const encerrado = Promise.resolve(tarefa?.destroy()).catch(() => {});
      void Promise.race([encerrado, new Promise((ok) => setTimeout(ok, 1000))]).then(() => {
        worker.destroy();
        porta.terminate();
      });
    };
    abertos.add(encerrar);
    const ler = async (opcoes: OpcoesDosDecodificadores) => {
      const data = new Uint8Array(await conteudo.arrayBuffer());
      fim.signal.throwIfAborted();
      tarefa = pdfjs.getDocument({
        data,
        worker,
        verbosity: pdfjs.VerbosityLevel.ERRORS,
        enableXfa: false,
        useSystemFonts: false,
        disableWorkerRendering: true,
        useWorkerFetch: false,
        BinaryDataFactory: Pecas,
        cMapUrl: `${__PASTA_PDFJS__}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${__PASTA_PDFJS__}standard_fonts/`,
        ...opcoes,
      });
      return tarefa.promise;
    };
    return { ler, encerrar };
  }

  function fechar() {
    if (primeira) soltarCanvas(primeira);
    primeira = null;
    fim.abort();
    abertos.forEach((encerrar) => encerrar());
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
  /** As páginas sendo desenhadas. O limite delas fica parado enquanto uma peça é buscada, e recomeça quando ela termina. */
  const desenhando = new Set<{ renovar: () => void; recomecar: () => void }>();
  /** As que já vieram: o segundo documento não as busca de novo. */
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
      desenhando.forEach((pagina) => pagina.renovar());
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
          seguirSemDecodificadores();
        throw e;
      }
    }
  }

  const { ler } = prepararLeitor(porta);
  /** De onde saem as páginas, da segunda em diante. */
  let atual: Promise<Pdfjs.PDFDocumentProxy> | null = null;
  let semDecodificadores = false;
  let faltouAoAbrir = false;

  const outroDocumento = async (opcoes: OpcoesDosDecodificadores) => {
    const outra = await iniciarWorker(fim.signal);
    if (fim.signal.aborted) outra.terminate();
    fim.signal.throwIfAborted();
    return prepararLeitor(outra).ler(opcoes);
  };

  /**
   * Sem o decodificador, o worker ainda tenta importá-lo sozinho, sem limite de tempo, e as páginas com imagem ficariam
   * presas. Elas recomeçam noutro documento, em que essa tentativa falha na hora.
   */
  function seguirSemDecodificadores() {
    if (!abrindo.signal.aborted) faltouAoAbrir = true;
    if (!abrindo.signal.aborted || fim.signal.aborted || semDecodificadores) return;
    semDecodificadores = true;
    atual = outroDocumento(SEM_DECODIFICADORES);
    atual.catch(() => {});
    desenhando.forEach((pagina) => pagina.recomecar());
  }

  /**
   * A página precisa de um decodificador? Uma imagem usada como molde (ImageMask) some sem deixar rastro no pdf.js. A
   * página é lida de novo num worker à parte, só para ver se ele pede um. Um worker novo por página, porque cada um só
   * pede uma vez; e uma página por vez, para não somar cópias do arquivo na memória.
   */
  const precisam = new Map<number, Promise<boolean>>();
  let vezDeConferir: Promise<unknown> = Promise.resolve();
  function precisaDeDecodificador(n: number): Promise<boolean> {
    const sabida = precisam.get(n);
    if (sabida) return sabida;
    const conferir = async () => {
      let pediu = false;
      class SoVer {
        fetch({ filename }: { filename: string }): Promise<never> {
          pediu ||= DECODIFICADORES.has(filename);
          return Promise.reject(new Error('só para ver'));
        }
      }
      let encerrar = () => {};
      try {
        const leitor = prepararLeitor(await iniciarWorker(fim.signal));
        encerrar = leitor.encerrar;
        await comPrazo(ESPERA_DA_CONFERENCIA_MS, async () => {
          const doc = await leitor.ler({ ...SEM_DECODIFICADORES, useWasm: true, BinaryDataFactory: SoVer });
          await (await doc.getPage(n)).getOperatorList();
        });
      } catch {
        // A página já está desenhada: vale o que deu para ver.
      } finally {
        encerrar();
      }
      return pediu;
    };
    const resposta = vezDeConferir.then(conferir);
    vezDeConferir = resposta;
    precisam.set(n, resposta);
    return resposta;
  }

  try {
    const pdf = await Promise.race([ler(COM_DECODIFICADORES), interrompido]);
    atual = Promise.resolve(pdf);

    const desenhar = async (
      doc: Pdfjs.PDFDocumentProxy,
      n: number,
      largura: number,
      s: AbortSignal,
      avancou = () => {},
    ): Promise<PaginaDesenhada> => {
      const pagina = await doc.getPage(n);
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
        avancou();
        const incompleta =
          n > 1 &&
          ((faltouPeca && (await ficouIncompleta(pagina, faltouFonte))) ||
            (semDecodificadores && (await precisaDeDecodificador(n))));
        s.throwIfAborted();
        return { canvas, incompleta };
      } catch (e) {
        soltarCanvas(canvas);
        throw e;
      } finally {
        s.removeEventListener('abort', parar);
        pagina.cleanup();
      }
    };

    const desenharComLimite = (n: number, largura: number, s: AbortSignal) =>
      comLimite(
        async (signal, renovar) => {
          let vez = new AbortController();
          const pagina = { renovar, recomecar: () => vez.abort() };
          signal.addEventListener('abort', () => vez.abort(signal.reason), { once: true });
          desenhando.add(pagina);
          try {
            for (;;) {
              const doc = atual!;
              vez = new AbortController();
              try {
                return await desenhar(await doc, n, largura, vez.signal, renovar);
              } catch (e) {
                // Recomeça só se o documento mudou no meio.
                if (signal.aborted || doc === atual) throw e;
              }
            }
          } finally {
            desenhando.delete(pagina);
            if (desenhando.size === 0) redeTravada = false;
          }
        },
        s,
        () => pecasAChegar > 0,
      );

    primeira = (await Promise.race([desenhar(pdf, 1, larguraCss, sinal), interrompido])).canvas;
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
    // Neste worker, o decodificador que faltou à primeira página não é mais pedido. As outras o pedem noutro.
    if (faltouAoAbrir) {
      atual = outroDocumento(COM_DECODIFICADORES);
      atual.catch(() => {});
    }
    const padrao = lidas.find((m) => m !== null) ?? { largura: 1, altura: 1 };
    return {
      medidas: lidas.map((m) => m ?? padrao),
      tomarPrimeira: () => {
        const canvas = primeira;
        primeira = null;
        return canvas;
      },
      desenhar: (n, largura, s) => (n === 1 ? desenhar(pdf, n, largura, s) : desenharComLimite(n, largura, s)),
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
