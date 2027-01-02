// Guarda as reservas e os anexos no iPhone sem ninguém pedir (F20, PR 2) e diz às telas o que está guardado. Nada daqui
// mostra erro nem quebra o app: sem banco no navegador, tudo segue como se nada estivesse guardado.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { baixarAnexo, ErroApi, listarReservas, listarViagens, type Reserva, type ResumoViagem } from './api';
import {
  apagarTudo,
  apagarVencidas,
  gravarAnexo,
  gravarChave,
  gravarLeitura,
  lerBanco,
  lerBytes,
  marcar,
  marcarDuvida,
  reconhecer,
  reconhecerSemSessao,
  renomear,
  type Falta,
} from './banco-guardados';
import { hojeLocal } from './datas';
import { reduzir, viagensAGuardar, type ViagemGuardada } from './guardados';
import { leitorPronto } from './leitor-guardado';

/** Depois da primeira leitura: a primeira tela tem a rede só para ela. */
const ESPERA_PARA_COMECAR_MS = 3000;
const IDADE_MAX_MS = 15 * 60_000;
/** Falhas seguidas do servidor em arquivos diferentes: é ele que está com problema, e não um arquivo. */
const FALHAS_SEGUIDAS_MAX = 3;

// ---- O que as telas veem ----

export interface Dados {
  conta: string;
  nome: string;
  viagens: ViagemGuardada[];
  /** Os ids dos anexos inteiros no aparelho. */
  anexos: string[];
}

interface Estado {
  /** false: o navegador não tem onde guardar, ou ainda não se sabe. */
  disponivel: boolean;
  ligado: boolean;
  /** null: nada guardado, ou nada que possa aparecer. */
  dados: Dados | null;
  /** Há uma marca de saída no banco: só o servidor diz se a sessão continua. */
  marcado: boolean;
  /** A conta que tem reservas ou arquivos no aparelho, mesmo que não possam aparecer agora. */
  guardadoDe: string | null;
  baixando: boolean;
  semEspaco: boolean;
  /** A tela dos guardados está aberta. */
  aberta: boolean;
}

let estado: Estado = {
  disponivel: false,
  ligado: true,
  dados: null,
  marcado: false,
  guardadoDe: null,
  baixando: false,
  semEspaco: false,
  aberta: false,
};
const ouvintes = new Set<() => void>();
function assinar(f: () => void) {
  ouvintes.add(f);
  return () => void ouvintes.delete(f);
}
function mudar(novo: Partial<Estado>) {
  estado = { ...estado, ...novo };
  // Sem nada a mostrar, a tela fecha, e não reabre sozinha se os dados voltarem.
  if (!estado.dados) estado.aberta = false;
  ouvintes.forEach((f) => f());
}

/** A pessoa tocou em Sair, e a saída ainda não terminou: nada aparece nem é gravado, mesmo se a marca não pôde ser posta. */
let saindo = false;
/** Alguém entrou, e o servidor ainda não disse quem: nada aparece, mesmo se a marca não pôde ser posta. */
let emDuvida = false;
/** Cada entrada aceita. A resposta sobre a sessão de antes não mexe na dúvida de depois. */
let entradas = 0;
let leituras = 0;

async function reler(): Promise<void> {
  const numero = ++leituras;
  try {
    const { dono, desligado, viagens, anexos } = await lerBanco();
    if (numero !== leituras) return;
    const aparece = dono !== null && dono.saida === null && !saindo && !emDuvida;
    mudar({
      disponivel: true,
      ligado: !desligado,
      marcado: dono !== null && dono.saida !== null,
      guardadoDe:
        dono !== null && (anexos.length > 0 || viagensAGuardar(viagens, hojeLocal()).some((v) => !!v.reservas?.length))
          ? dono.conta
          : null,
      dados: aparece
        ? { conta: dono.conta, nome: dono.nome, viagens: viagensAGuardar(viagens, hojeLocal()), anexos }
        : null,
    });
  } catch {
    if (numero === leituras) mudar({ disponivel: false, dados: null });
  }
}

function esconder() {
  leituras++;
  mudar({ dados: null });
}

/** As outras abas do app. */
const canal = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('bispim-guardados');
function mudou(): Promise<void> {
  canal?.postMessage('mudou');
  return reler();
}

/** Enquanto o app do iPhone está aberto, com ou sem conta: tira as viagens vencidas e acompanha o que muda no banco. */
export function acompanharGuardados(): () => void {
  const conferir = () => {
    if (document.visibilityState !== 'visible') return;
    apagarVencidas(hojeLocal()).then(reler, reler);
  };
  const aoMudar = () => void reler();
  conferir();
  document.addEventListener('visibilitychange', conferir);
  canal?.addEventListener('message', aoMudar);
  return () => {
    document.removeEventListener('visibilitychange', conferir);
    canal?.removeEventListener('message', aoMudar);
  };
}

export const abrirGuardados = () => mudar({ aberta: true });
export const fecharGuardados = () => mudar({ aberta: false });

/** `conta`: a que está na tela; null: não se sabe de quem é a sessão, ou não há uma. Os de outra conta nunca aparecem. */
export function useGuardados(conta: string | null): Estado & { temAlgo: boolean } {
  const e = useSyncExternalStore(assinar, () => estado);
  const dados = e.dados && (conta === null || e.dados.conta === conta) ? e.dados : null;
  const temAlgo = dados !== null && dados.viagens.some((v) => v.reservas !== null && v.reservas.length > 0);
  return { ...e, dados, aberta: e.aberta && dados !== null, temAlgo };
}

const CONFERIR_LEITOR_MS = 2000;

/** O leitor de PDF está inteiro no aparelho? Confere de novo enquanto não estiver. */
export function useLeitorPronto(): boolean {
  const [pronto, setPronto] = useState(false);
  useEffect(() => {
    if (pronto) return;
    let ativo = true;
    const conferir = () =>
      void leitorPronto().then((sim) => {
        if (ativo && sim) setPronto(true);
      });
    conferir();
    const relogio = setInterval(conferir, CONFERIR_LEITOR_MS);
    return () => {
      ativo = false;
      clearInterval(relogio);
    };
  }, [pronto]);
  return pronto;
}

/** A cópia do arquivo no aparelho, se houver. Nunca rejeita. */
export async function lerCopia(conta: string, id: string): Promise<Blob | null> {
  if (saindo || emDuvida || !estado.dados?.anexos.includes(id)) return null;
  const bytes = await lerBytes(conta, id).catch(() => null);
  return bytes && !saindo && !emDuvida ? new Blob([bytes]) : null;
}

// ---- Baixar ----

interface Guardador {
  conta: string;
  /** Lê tudo de novo ou, com `viagemId`, só as reservas dela, e baixa o que faltar. */
  pedir: (viagemId?: string) => void;
  parar: () => void;
}
let atual: Guardador | null = null;
/** O download em curso, para interrompê-lo. */
let controle = new AbortController();

const semConta = (e: unknown) => e instanceof ErroApi && (e.status === 401 || e.codigo === 'conta_mudou');
const semRede = (e: unknown) => !(e instanceof ErroApi) || e.status === 0 || e.status === 429;
const semLugar = (e: unknown) => e instanceof Error && e.name === 'QuotaExceededError';

/**
 * Guarda e mantém em dia as viagens atuais e futuras desta conta: agora, ao voltar ao app depois de 15 min e quando a
 * lista na tela muda. Se uma tentativa não termina, a próxima volta ao app continua dali. Uma tentativa por vez, um
 * arquivo por vez; as voltas durante uma delas valem, juntas, por mais uma só, se ela falhar. Devolve como parar.
 */
export function guardarAnexosSozinho(conta: string, nome: () => string): () => void {
  let parado = false;
  let comecou = false;
  let tentando = false;
  let voltou = false;
  let incompleta = false;
  let lidaEm = 0;
  let pedido: { tudo: boolean; viagens: Set<string> } | null = null;

  /** Lê as listas e as grava. Devolve o que falta baixar; null: nada a fazer. */
  async function ler(tudo: boolean, quais: Set<string>, sinal: AbortSignal): Promise<Falta[] | null> {
    const { dono, desligado } = await lerBanco();
    if (desligado) return null;
    const hoje = hojeLocal();
    const viagens: ResumoViagem[] | null = tudo ? viagensAGuardar(await listarViagens(conta), hoje) : null;
    const lidas = new Map<string, Reserva[]>();
    for (const id of viagens?.map((v) => v.id) ?? quais) {
      if (sinal.aborted) return null;
      try {
        lidas.set(id, await listarReservas(conta, id));
      } catch (e) {
        if (semConta(e)) throw e;
        incompleta = true;
        if (semRede(e)) break;
      }
    }
    if (sinal.aborted) return null;
    const falta = await gravarLeitura({ conta, nome: nome(), visto: dono, viagens, lidas, agora: Date.now() });
    if (tudo && falta) lidaEm = Date.now();
    return falta;
  }

  /** `seguir`: o próximo arquivo ainda pode dar certo. */
  async function baixar(f: Falta, sinal: AbortSignal): Promise<'gravou' | 'seguir' | 'parar'> {
    let bytes: ArrayBuffer;
    try {
      const arquivo = await baixarAnexo(conta, f.viagemId, f.reservaId, f.id, sinal, 'low');
      bytes = await arquivo.arrayBuffer();
    } catch (e) {
      return sinal.aborted || semConta(e) || semRede(e) ? 'parar' : 'seguir';
    }
    // Cortado no meio, ou a página de entrada de um Wi-Fi no lugar do arquivo.
    if (bytes.byteLength !== f.tamanho) return 'seguir';
    if (sinal.aborted) return 'parar';
    try {
      return (await gravarAnexo(conta, f, bytes)) ? 'gravou' : 'seguir';
    } catch (e) {
      if (semLugar(e)) mudar({ semEspaco: true });
      return 'parar';
    }
  }

  async function rodar() {
    if (tentando || parado || saindo || !pedido) return;
    tentando = true;
    voltou = false;
    incompleta = false;
    controle = new AbortController();
    const sinal = controle.signal;
    const falharam = new Set<string>();
    let seguidas = 0;
    let plano: Falta[] = [];
    if (estado.semEspaco) mudar({ semEspaco: false });
    try {
      while (!parado && !sinal.aborted) {
        if (pedido) {
          const { tudo, viagens } = pedido;
          pedido = null;
          const falta = await ler(tudo, viagens, sinal);
          if (!falta) break;
          plano = falta.filter((f) => !falharam.has(f.id));
          await mudou();
          continue;
        }
        const proximo = plano.shift();
        if (!proximo) break;
        if (!estado.baixando) mudar({ baixando: true });
        const fim = await baixar(proximo, sinal);
        if (fim === 'gravou') {
          seguidas = 0;
          await mudou();
          continue;
        }
        incompleta = true;
        falharam.add(proximo.id);
        if (fim === 'parar' || ++seguidas >= FALHAS_SEGUIDAS_MAX) break;
      }
    } catch (e) {
      incompleta = true;
      if (semLugar(e)) mudar({ semEspaco: true });
    }
    tentando = false;
    if (estado.baixando) mudar({ baixando: false });
    // Interrompida por uma saída que não valeu, ou pela chave: o pedido feito nesse meio-tempo ainda vale.
    if (sinal.aborted) void rodar();
    else {
      pedido = null;
      if (voltou && incompleta) pedir();
    }
  }

  function pedir(viagemId?: string) {
    pedido ??= { tudo: false, viagens: new Set() };
    if (viagemId === undefined) pedido.tudo = true;
    else pedido.viagens.add(viagemId);
    if (comecou) void rodar();
  }

  const aoVoltar = () => {
    if (document.visibilityState !== 'visible') return;
    if (tentando) voltou = true;
    // Sem espaço, tentar a cada volta só repetiria o mesmo download.
    else if ((incompleta && !estado.semEspaco) || estado.marcado || Date.now() - lidaEm >= IDADE_MAX_MS) pedir();
  };

  const relogio = setTimeout(() => {
    comecou = true;
    document.addEventListener('visibilitychange', aoVoltar);
    pedir();
  }, ESPERA_PARA_COMECAR_MS);

  const este: Guardador = {
    conta,
    // Antes de começar, a primeira leitura já traz tudo.
    pedir: (viagemId) => {
      if (comecou) pedir(viagemId);
    },
    parar: () => {
      parado = true;
      clearTimeout(relogio);
      document.removeEventListener('visibilitychange', aoVoltar);
      controle.abort();
      if (atual === este) atual = null;
    },
  };
  atual = este;
  return este.parar;
}

/** A tela leu as reservas de uma viagem: se não são as guardadas, elas são atualizadas. */
export function conferirLista(
  conta: string,
  viagem: Pick<ResumoViagem, 'id' | 'dataInicio' | 'dataFim'>,
  lista: Reserva[],
) {
  if (atual?.conta !== conta || !estado.disponivel || !estado.ligado || estado.dados?.conta !== conta) return;
  if (viagensAGuardar([viagem], hojeLocal()).length === 0) return;
  const guardada = estado.dados.viagens.find((v) => v.id === viagem.id);
  if (!guardada) atual.pedir();
  else if (JSON.stringify(guardada.reservas) !== JSON.stringify(lista.map(reduzir))) atual.pedir(viagem.id);
}

// ---- A chave "Guardar neste iPhone" ----

/** Desligar interrompe o que estiver baixando e apaga tudo. Devolve se deu certo. */
export async function mudarChave(ligado: boolean): Promise<boolean> {
  if (!ligado) controle.abort();
  let deuCerto = true;
  try {
    await gravarChave(ligado);
  } catch {
    deuCerto = false;
  }
  await mudou();
  // Ligada, ou a que não desligou: segue guardando.
  if (estado.ligado) atual?.pedir();
  return deuCerto;
}

// ---- Sair e entrar ----

/** Um banco preso não pode segurar a saída da conta, nem a entrada. */
const ESPERA_DA_MARCA_MS = 3000;
const deuCertoLogo = (gravacao: Promise<unknown>): Promise<boolean> =>
  Promise.race([
    gravacao.then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((ok) => setTimeout(() => ok(false), ESPERA_DA_MARCA_MS)),
  ]);

let marcou = false;
/** Cada toque em Sair. Uma conferência da saída anterior não mexe na seguinte. */
let saidas = 0;

/** A pessoa tocou em Sair: esconde já, e a promessa termina com a marca gravada, ou sem poder gravá-la. Nunca rejeita. */
export async function comecarSaida(): Promise<number> {
  const numero = ++saidas;
  saindo = true;
  esconder();
  controle.abort();
  marcou = await deuCertoLogo(marcar(crypto.randomUUID()));
  canal?.postMessage('mudou');
  return numero;
}

/** A saída falhou, e a sessão continua: tudo volta. */
export async function desfazerSaida(numero: number): Promise<void> {
  if (numero !== saidas || !saindo) return;
  await marcar(null).catch(() => {});
  if (numero !== saidas) return;
  saindo = false;
  await mudou();
  atual?.pedir();
}

/** Não se sabe se a saída valeu: continua escondido até o servidor responder a esta conta, ou dizer que não há sessão. */
export async function saidaIncerta(numero: number): Promise<void> {
  // Sem a marca no banco, só esta variável esconde.
  if (numero !== saidas || !marcou) return;
  saindo = false;
  await reler();
}

/** A saída valeu. Se apagar falhar, a marca continua escondendo, e a próxima abertura do app apaga. */
export async function terminarSaida(): Promise<void> {
  await deuCertoLogo(apagarTudo());
  canal?.postMessage('mudou');
}

/**
 * Alguém acabou de entrar, e o servidor ainda não disse quem: pode ser outra conta. Esconde já, e a promessa termina com a
 * marca gravada, ou sem poder gravá-la. Nada é apagado: se é a mesma conta, `sessaoLida` mostra tudo de novo. Nunca rejeita.
 */
export async function esconderNaDuvida(): Promise<void> {
  entradas++;
  emDuvida = true;
  esconder();
  await deuCertoLogo(marcarDuvida());
  canal?.postMessage('mudou');
}

/** O servidor aceitou o nome novo desta conta: só o nome muda. */
export async function nomeTrocado(conta: string, nome: string): Promise<void> {
  await renomear(conta, nome).catch(() => {});
  await mudou();
}

/** O servidor disse de quem é a sessão, ou que não há uma. */
export async function sessaoLida(usuario: { id: string; nome: string } | null): Promise<void> {
  const numero = entradas;
  try {
    await (usuario ? reconhecer(usuario.id, usuario.nome) : reconhecerSemSessao(saindo));
    saindo = false;
  } catch {
    // Com uma saída em curso, continua escondido; sem ela, a conta é conferida ao mostrar.
  }
  if (numero === entradas) emDuvida = false;
  await mudou();
}
