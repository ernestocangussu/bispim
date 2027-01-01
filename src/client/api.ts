// Chamadas à API de viagens, convites e pessoas (F14). Os erros chegam como `{"erro": codigo}`.
import { normalizarToken } from '../shared/convite';
import { textos } from '../shared/textos';
import type { Alcance } from '../shared/checklist';
import type { Cidade, DadosDaCapa, Enquadramento, TemaDaCapa } from '../shared/capa';
import { ErroConta } from './conta';
import { comPrazo, ESPERA_DA_LEITURA_MS, ESPERA_DO_TRECHO_MS, ESPERA_SEM_PROGRESSO_MS, PrazoVencido } from './prazo';
import { comecarLeitura } from './rede';
import type { Acerto, Gasto, GastoTirado, Moeda, Taxas, VersaoDoGasto } from '../shared/gasto';
import type { TipoLugar } from '../shared/ponto-osm';
import type { TipoArquivo, TipoReserva } from '../shared/reserva';
import type { Ponto } from '../shared/rota-maps';
import type { RespostaDaBuscaDeVoo } from '../shared/transporte';
import type { Papel } from '../shared/viagem';

export interface ResumoViagem {
  id: string;
  nome: string;
  dataInicio: string;
  dataFim: string;
  papel: Papel;
  membros: number;
}

export interface Membro {
  id: string;
  nome: string;
  papel: Papel;
}

export { ESPERA_DA_LEITURA_MS, ESPERA_DO_TRECHO_MS, ESPERA_SEM_PROGRESSO_MS };

/** Capa com o mapa de uma cidade (F16, PR 4b). As imagens vêm de `baixarCapa`. */
export interface CapaDaViagem extends Enquadramento {
  id: string;
  cidade: string;
}

export interface Viagem {
  id: string;
  nome: string;
  dataInicio: string;
  dataFim: string;
  papel: Papel;
  membrosConvidam: boolean;
  podeConvidar: boolean;
  membros: Membro[];
  /** null: a foto padrão. Opcional: logo depois de uma publicação, a viagem pode vir de um servidor sem ela. */
  capa?: CapaDaViagem | null;
}

export interface ConvitePendente {
  id: string;
  criadoPor: string;
  expiraEm: number;
}

export interface ConviteNovo {
  id: string;
  link: string;
  expiraEm: number;
}

export interface Pessoa {
  id: string;
  nome: string;
}

export interface ConviteDeViagem {
  viagem: string;
  convidadoPor: string;
  jaParticipa: boolean;
}

export interface DadosViagem {
  nome: string;
  dataInicio: string;
  dataFim: string;
}

/** Erro com mensagem pronta para a tela. `status` 0: a requisição não chegou a uma resposta. */
export class ErroApi extends Error {
  constructor(
    mensagem: string,
    readonly status: number,
    readonly codigo: string | null = null,
    /** Só no 409 `nota_mudou` (F10, PR 6): a nota de agora; null, se foi apagada. */
    readonly nota: string | null = null,
    /** O corpo inteiro da recusa, para o que mais ela disser (ex.: `total`, nos gastos). */
    readonly corpo: Readonly<Record<string, unknown>> = {},
  ) {
    super(mensagem);
  }
}

/** Sem internet: nada foi enviado, nada foi gravado. */
export class ErroSemConexao extends ErroApi {
  constructor() {
    super(textos.erros.semConexao, 0);
  }
}

/** A escrita saiu, mas a resposta não chegou, ou não diz se valeu (`gravacaoIncerta`): pode ter sido gravada. */
export class ErroRespostaPerdida extends ErroApi {
  constructor(
    /** O erro da resposta que chegou sem dizer se valeu. */
    readonly resposta: ErroApi | null = null,
  ) {
    super(textos.viagem.semResposta, 0);
  }
}

/** Numa gravação, esta resposta deixa a dúvida se valeu? O banco pode ter gravado antes de o servidor falhar (I15). */
export const gravacaoIncerta = (status: number, codigo: string | null): boolean =>
  status >= 500 && (codigo === null || codigo === 'erro_interno');

/** Para quem trata a falha do servidor de outro jeito que a resposta perdida: o erro da resposta, se ela chegou. */
export const erroDaResposta = (e: unknown): unknown => (e instanceof ErroRespostaPerdida && e.resposta) || e;

/** Para o que se repete sem efeito novo: sem resposta, basta tentar de novo. */
function erroSemDuvida(e: unknown): unknown {
  const erro = erroDaResposta(e);
  return erro instanceof ErroRespostaPerdida ? new ErroSemConexao() : erro;
}

export function mensagemDe(erro: unknown): string {
  return erro instanceof ErroApi || erro instanceof ErroConta ? erro.message : textos.erros.generico;
}

function mensagemDoCodigo(codigo: unknown): string {
  const mapa: Record<string, string> = textos.errosApi;
  return typeof codigo === 'string' && Object.hasOwn(mapa, codigo) ? mapa[codigo]! : textos.erros.generico;
}

/** O que a tela que mostra uma conta faz quando a API diz que a sessão acabou (401) ou é de outra conta (409). */
export interface SessaoNaTela {
  aoPerder: () => void;
  /** A sessão do navegador é de outra conta (P64): relê a conta e refaz a tela, sem repetir a ação. */
  aoMudarConta: () => void;
}

let sessaoNaTela: SessaoNaTela | null = null;
/** Quantas vezes um pedido descobriu que a sessão na tela acabou ou é de outra conta. */
let perdas = 0;

let sessaoAberta = new AbortController();

/** Cancelado quando a sessão na tela termina: para o que continua com a tela fechada (o download no computador). */
export const sinalDaSessao = () => sessaoAberta.signal;

export function cancelarOQueEraDaSessao() {
  sessaoAberta.abort();
  sessaoAberta = new AbortController();
}

/**
 * Cada sessão mostrada na tela registra a sua; um pedido só avisa quem estava registrado quando ele saiu. Assim o
 * 401 ou 409 atrasado de um pedido de antes de sair (ou de antes de a conta mudar) não derruba a sessão de agora.
 */
export function ouvirSessao(s: SessaoNaTela | null) {
  // A tela deixou de mostrar aquela conta, seja qual for o caminho.
  if (sessaoNaTela) cancelarOQueEraDaSessao();
  sessaoNaTela = s;
}

/** Avisa a perda da sessão a `ouvinte`, se ele ainda é o da sessão na tela. */
function avisarSessaoPerdida(ouvinte: SessaoNaTela | null) {
  if (!ouvinte || ouvinte !== sessaoNaTela) return;
  perdas += 1;
  cancelarOQueEraDaSessao();
  ouvinte.aoPerder();
}

function avisarContaMudou(ouvinte: SessaoNaTela | null) {
  if (!ouvinte || ouvinte !== sessaoNaTela) return;
  perdas += 1;
  // Já aqui: a troca está provada, mesmo que a releitura da conta falhe.
  cancelarOQueEraDaSessao();
  ouvinte.aoMudarConta();
}

/**
 * Para quem confere a conta fora de `pedir` (ex.: releitura de /api/me depois de uma resposta perdida): guarda o
 * ouvinte de agora e avisa só a ele, como `pedir` faz.
 */
export function guardarSessaoNaTela() {
  const ouvinte = sessaoNaTela;
  const antes = perdas;
  return {
    perdeu: () => avisarSessaoPerdida(ouvinte),
    mudouConta: () => avisarContaMudou(ouvinte),
    /** A sessão terminou, e quem chama já cuida da tela: só cancela o que era dela. */
    terminou: () => {
      if (ouvinte && ouvinte === sessaoNaTela) cancelarOQueEraDaSessao();
    },
    /** A sessão na tela ainda é a mesma, e nenhum pedido descobriu que ela acabou? */
    vale: () => ouvinte !== null && ouvinte === sessaoNaTela && perdas === antes,
  };
}

/** Lê o corpo JSON de um texto, ou {} se não for JSON. */
function lerCorpoErro(texto: string): CorpoErro {
  try {
    const corpo: unknown = JSON.parse(texto);
    return typeof corpo === 'object' && corpo !== null ? (corpo as CorpoErro) : {};
  } catch {
    return {};
  }
}

interface CorpoErro extends Record<string, unknown> {
  erro?: unknown;
  mensagem?: unknown;
  nota?: unknown;
}

/** O erro de uma resposta que não é 2xx, avisando a tela da sessão perdida (401) ou da conta trocada (409). */
function erroDoStatus(status: number, corpoErro: CorpoErro, ouvinte: SessaoNaTela | null): ErroApi {
  if (status === 429) return new ErroApi(textos.errosApi.muitas_tentativas, 429, 'muitas_tentativas');
  if (status === 401) avisarSessaoPerdida(ouvinte);
  if (status === 409 && corpoErro.erro === 'conta_mudou') avisarContaMudou(ouvinte);
  const mensagem =
    corpoErro.erro === 'nome_invalido' && typeof corpoErro.mensagem === 'string'
      ? corpoErro.mensagem
      : mensagemDoCodigo(corpoErro.erro);
  return new ErroApi(
    mensagem,
    status,
    typeof corpoErro.erro === 'string' ? corpoErro.erro : null,
    typeof corpoErro.nota === 'string' ? corpoErro.nota : null,
    corpoErro,
  );
}

/** O de uma escrita: se a resposta não diz que nada foi gravado, é como se ela tivesse se perdido. */
function erroDaEscrita(status: number, corpoErro: CorpoErro, ouvinte: SessaoNaTela | null): ErroApi {
  const erro = erroDoStatus(status, corpoErro, ouvinte);
  return gravacaoIncerta(erro.status, erro.codigo) ? new ErroRespostaPerdida(erro) : erro;
}

/** O corpo não chegou inteiro numa leitura: basta tentar de novo. Só o 401 já diz tudo sem ele. */
function erroSemCorpo(resposta: Response | undefined, ouvinte: SessaoNaTela | null): ErroApi {
  return resposta?.status === 401 ? erroDoStatus(401, { erro: 'sem_sessao' }, ouvinte) : new ErroSemConexao();
}

/**
 * `conta`: a conta que a tela mostra (P64). Vai no `X-Conta`; com a sessão de outra conta a API responde 409
 * `conta_mudou` sem gravar nada. É a da tela, não a lida agora: senão a conferência não protege nada.
 * `limiteMs`: sem a resposta inteira até lá, é como se a rede tivesse caído. Uma escrita só tem limite se quem chama der:
 * desistir dela deixa a dúvida se valeu (I14).
 * `leitura`: não grava nada, mesmo por POST: sem resposta, basta tentar de novo.
 */
async function pedir<T>(
  conta: string | null,
  metodo: string,
  caminho: string,
  corpo?: unknown,
  limiteMs: number | undefined = metodo === 'GET' ? ESPERA_DA_LEITURA_MS : undefined,
  leitura = metodo === 'GET',
): Promise<T> {
  if (navigator.onLine === false) throw new ErroSemConexao();
  const ouvinte = sessaoNaTela;
  const leu = metodo === 'GET' ? comecarLeitura() : () => {};
  const cabecalhos: Record<string, string> = {};
  // O navegador põe o do formulário, com a divisa das partes.
  const formulario = corpo instanceof FormData;
  if (corpo !== undefined && !formulario) cabecalhos['content-type'] = 'application/json';
  if (conta !== null) cabecalhos['x-conta'] = conta;
  const veio: { resposta?: Response } = {};
  const enviar = async (signal?: AbortSignal) => {
    const resposta = await fetch(caminho, {
      method: metodo,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: cabecalhos,
      body: corpo === undefined || formulario ? corpo : JSON.stringify(corpo),
      signal,
    });
    veio.resposta = resposta;
    return { resposta, texto: resposta.status === 429 ? '' : await resposta.text() };
  };
  let lido: Awaited<ReturnType<typeof enviar>>;
  try {
    lido = await (limiteMs === undefined ? enviar() : comPrazo(limiteMs, enviar));
  } catch (e) {
    leu(false);
    // Falha de rede ou limite vencido, antes da resposta ou no meio do corpo.
    if (leitura) throw erroSemCorpo(veio.resposta, ouvinte);
    // Uma escrita pode ter sido gravada, a não ser que o status já diga que não.
    if (!veio.resposta || veio.resposta.ok || e instanceof PrazoVencido) throw new ErroRespostaPerdida();
    throw erroDaEscrita(veio.resposta.status, {}, ouvinte);
  }
  const { resposta, texto } = lido;
  leu(resposta.status < 500 && resposta.status !== 429);
  if (!resposta.ok) throw (leitura ? erroDoStatus : erroDaEscrita)(resposta.status, lerCorpoErro(texto), ouvinte);
  if (resposta.status === 204) return undefined as T;
  try {
    return JSON.parse(texto) as T;
  } catch {
    // A página de entrada de um Wi-Fi no lugar da resposta.
    leu(false);
    throw leitura ? new ErroApi(textos.erros.generico, resposta.status) : new ErroRespostaPerdida();
  }
}

const rota = (id: string) => `/api/viagens/${encodeURIComponent(id)}`;

export const listarViagens = (conta: string) => pedir<ResumoViagem[]>(conta, 'GET', '/api/viagens');
/** `id`: criado no aparelho. Já usado, a API responde 409 `ja_salvo`, sem gravar nada: repetir o pedido não duplica. */
export const criarViagem = (conta: string, dados: DadosViagem & { id: string }) =>
  pedir<{ id: string }>(conta, 'POST', '/api/viagens', dados);
export const abrirViagem = (conta: string, id: string) => pedir<Viagem>(conta, 'GET', rota(id));
export const editarViagem = (conta: string, id: string, dados: DadosViagem & { membrosConvidam: boolean }) =>
  pedir<{ ok: true }>(conta, 'PATCH', rota(id), dados);
export const excluirViagem = (conta: string, id: string) => pedir<void>(conta, 'DELETE', rota(id));

export const criarConvite = (conta: string, id: string) =>
  pedir<ConviteNovo>(conta, 'POST', `${rota(id)}/convites`, undefined);
export const listarConvites = (conta: string, id: string) =>
  pedir<ConvitePendente[]>(conta, 'GET', `${rota(id)}/convites`);
export const cancelarConvite = (conta: string, id: string, conviteId: string) =>
  pedir<void>(conta, 'DELETE', `${rota(id)}/convites/${encodeURIComponent(conviteId)}`);
export const cancelarTodosConvites = (conta: string, id: string) =>
  pedir<void>(conta, 'DELETE', `${rota(id)}/convites`);

// ---- Capa com o mapa (F16, PR 4b) ----

/** Quanto a tela espera pela busca e pelas imagens. Num envio, depois disso, vale a resposta perdida. */
const ESPERA_DA_BUSCA_MS = 10_000;
const ESPERA_DO_ENVIO_MS = 30_000;

const rotaCapa = (id: string, capaId: string) => `${rota(id)}/capa/${encodeURIComponent(capaId)}`;

/** Não grava nada: sem resposta, basta tentar de novo. */
export async function buscarCidades(conta: string, id: string, texto: string): Promise<Cidade[]> {
  try {
    const corpo = { texto };
    return (await pedir<{ cidades: Cidade[] }>(conta, 'POST', `${rota(id)}/capa/cidades`, corpo, ESPERA_DA_BUSCA_MS))
      .cidades;
  } catch (e) {
    throw erroSemDuvida(e);
  }
}

/**
 * `dados.anterior`: a capa que a pessoa viu; se a de agora é outra, 409 `capa_mudou`. Repetir o `capaId` não muda nada.
 * Quem envia trata a falha do servidor de um jeito, e a resposta perdida de outro.
 */
export async function gravarCapa(
  conta: string,
  id: string,
  capaId: string,
  dados: DadosDaCapa,
  imagens: Record<TemaDaCapa, Blob>,
) {
  const corpo = new FormData();
  corpo.set('dados', JSON.stringify(dados));
  corpo.set('claro', imagens.claro, 'claro.webp');
  corpo.set('escuro', imagens.escuro, 'escuro.webp');
  try {
    return await pedir<{ ok: true }>(conta, 'PUT', rotaCapa(id, capaId), corpo, ESPERA_DO_ENVIO_MS);
  } catch (e) {
    throw erroDaResposta(e);
  }
}

export const tirarCapa = (conta: string, id: string, capaId: string) =>
  pedir<void>(conta, 'DELETE', rotaCapa(id, capaId));

export const baixarCapa = (conta: string, id: string, capaId: string, tema: TemaDaCapa) =>
  baixar(conta, `${rotaCapa(id, capaId)}/${tema}`, ESPERA_DO_ENVIO_MS);

/** Remover outra pessoa, ou sair (o próprio id). */
export const removerMembro = (conta: string, id: string, userId: string) =>
  pedir<void>(conta, 'DELETE', `${rota(id)}/membros/${encodeURIComponent(userId)}`);
export const transferirViagem = (conta: string, id: string, userId: string) =>
  pedir<{ ok: true }>(conta, 'POST', `${rota(id)}/transferir`, { userId });

/** O token só vai no corpo do pedido. */
function corpoDoConvite(bruto: string): { token: string } {
  const token = normalizarToken(bruto);
  if (!token) throw new ErroApi(textos.errosApi.convite_invalido, 404, 'convite_invalido');
  return { token };
}

type Consulta = { deViagem: boolean } & Partial<ConviteDeViagem>;

/** Não grava nada. */
const lerConvite = async (conta: string | null, token: string) =>
  pedir<Consulta>(conta, 'POST', '/api/convites/consultar', corpoDoConvite(token), ESPERA_DA_LEITURA_MS, true);

/** Sem sessão: o convite é de viagem? null se não deu para saber. */
export const conviteEhDeViagem = (token: string): Promise<boolean | null> =>
  lerConvite(null, token).then(
    (c) => c.deViagem,
    () => null,
  );

/** Com sessão: a viagem do convite; null se for convite do terminal, que só cria conta. */
export async function consultarConvite(conta: string, token: string): Promise<ConviteDeViagem | null> {
  const ouvinte = sessaoNaTela;
  // Com sessão, `consultar` confere a conta esperada (P69): 409 conta_mudou segue o fluxo de `pedir`.
  const { deViagem, viagem, convidadoPor, jaParticipa } = await lerConvite(conta, token);
  if (!deViagem) return null;
  if (viagem === undefined || convidadoPor === undefined) {
    // O servidor só omite os nomes para quem não tem sessão.
    avisarSessaoPerdida(ouvinte);
    throw new ErroApi(textos.errosApi.sem_sessao, 401, 'sem_sessao');
  }
  return { viagem, convidadoPor, jaParticipa: jaParticipa === true };
}

/** Repetir não tem efeito novo: sem resposta, basta tentar de novo. */
export async function aceitarConvite(conta: string, token: string): Promise<{ viagemId: string }> {
  try {
    return await pedir<{ viagemId: string }>(conta, 'POST', '/api/convites/aceitar', corpoDoConvite(token));
  } catch (e) {
    throw erroSemDuvida(e);
  }
}

export const trocarMeuNome = (conta: string, nome: string) => pedir<Pessoa>(conta, 'PATCH', '/api/me', { nome });
export const listarPessoas = (conta: string) => pedir<Pessoa[]>(conta, 'GET', '/api/pessoas');
export const trocarNomeDaPessoa = (conta: string, id: string, nome: string) =>
  pedir<Pessoa>(conta, 'PATCH', `/api/pessoas/${encodeURIComponent(id)}`, { nome });

// ---- Reservas e anexos (F03) ----

export interface PontaReserva {
  local: string;
  fuso: string;
  utc: number;
}

/** `ativo`: membro ativo da viagem agora. */
export interface PessoaReserva {
  id: string;
  nome: string;
  ativo: boolean;
}

export interface AnexoReserva {
  id: string;
  nome: string;
  tipo: TipoArquivo;
  tamanho: number;
}

export interface Reserva {
  id: string;
  tipo: TipoReserva;
  titulo: string;
  inicio: PontaReserva;
  fim: PontaReserva | null;
  origem: string | null;
  destino: string | null;
  localizador: string | null;
  detalhes: string | null;
  mapsLink: string | null;
  ponto: Ponto | null;
  /** Lugar escolhido na busca do Google Maps, sem ponto (F08, PR 2). Opcional: logo depois de uma publicação, a lista
   * pode vir de um servidor sem ele. */
  lugarMaps?: string | null;
  /** Achado pelo nome e endereço (F10, PR 3), para estimativas; a rota não o usa. Opcional, como o de cima. */
  pontoAproximado?: Ponto | null;
  // Transporte (F17). Opcionais no tipo: logo depois de uma publicação, a lista pode vir de um servidor sem eles.
  empresa?: string | null;
  numero?: string | null;
  telefone?: string | null;
  /** Momento da última gravação (F17, PR 3): vai no PATCH, que só grava se ela não mudou. */
  versao: number;
  pessoas: PessoaReserva[];
  criadoPor: PessoaReserva;
  podeEditar: boolean;
  anexos: AnexoReserva[];
}

export interface PontaDigitada {
  local: string;
  fuso: string;
}

/** Corpo do POST (tipo, título e início obrigatórios) e do PATCH (só o que muda; `null` apaga um opcional). */
export interface DadosReserva {
  tipo?: TipoReserva;
  titulo?: string;
  inicio?: PontaDigitada;
  fim?: PontaDigitada | null;
  origem?: string | null;
  destino?: string | null;
  localizador?: string | null;
  detalhes?: string | null;
  mapsLink?: string | null;
  empresa?: string | null;
  numero?: string | null;
  telefone?: string | null;
  pessoas?: string[];
}

const rotaReservas = (id: string) => `${rota(id)}/reservas`;
const rotaReserva = (id: string, reservaId: string) => `${rotaReservas(id)}/${encodeURIComponent(reservaId)}`;
const rotaAnexo = (id: string, reservaId: string, anexoId: string) =>
  `${rotaReserva(id, reservaId)}/anexos/${encodeURIComponent(anexoId)}`;

export const listarReservas = (conta: string, id: string) => pedir<Reserva[]>(conta, 'GET', rotaReservas(id));
/** `dados.id`: como em `criarViagem`. */
export const criarReserva = (conta: string, id: string, dados: DadosReserva & { id: string }) =>
  pedir<{ id: string }>(conta, 'POST', rotaReservas(id), dados);
/** `versao`: a da reserva lida pela tela. Se outra gravação veio antes, a API responde 409 `reserva_mudou`. */
export const editarReserva = (conta: string, id: string, reservaId: string, versao: number, dados: DadosReserva) =>
  pedir<{ ok: true }>(conta, 'PATCH', rotaReserva(id, reservaId), { ...dados, versao });
export const excluirReserva = (conta: string, id: string, reservaId: string) =>
  pedir<void>(conta, 'DELETE', rotaReserva(id, reservaId));
export const apagarAnexo = (conta: string, id: string, reservaId: string, anexoId: string) =>
  pedir<void>(conta, 'DELETE', rotaAnexo(id, reservaId, anexoId));

// ---- Lugares (F10) ----

export interface Lugar {
  id: string;
  nome: string;
  mapsLink: string;
  ponto: Ponto | null;
  /** Lugar escolhido na busca do Google Maps (nome e endereço), sem ponto. */
  lugarMaps: string | null;
  // Achados depois, pelo servidor (F10, PR 3). Opcionais: logo depois de uma publicação, a lista pode vir sem eles.
  /** Ponto achado pelo nome e endereço, para estimativas; a rota não o usa. */
  pontoAproximado?: Ponto | null;
  tipoLugar?: TipoLugar | null;
  /** `opening_hours` do OpenStreetMap, como veio (F10, PR 4). Quem lê é `horarioDoLugar`. */
  horario?: string | null;
  /** Uma por lugar, do grupo todo (F10, PR 6). Opcional, como os de cima. */
  nota?: string | null;
  /** AAAA-MM-DD, em ordem. Vazio: "Para visitar". */
  dias: string[];
  criadoPor: PessoaReserva;
  podeEditar: boolean;
  podeExcluir: boolean;
}

export interface DadosLugar {
  mapsLink: string;
  nome: string;
  dias: string[];
}

const rotaLugares = (id: string) => `${rota(id)}/lugares`;
const rotaLugar = (id: string, lugarId: string) => `${rotaLugares(id)}/${encodeURIComponent(lugarId)}`;

export const listarLugares = (conta: string, id: string) => pedir<Lugar[]>(conta, 'GET', rotaLugares(id));
export const criarLugar = (conta: string, id: string, dados: DadosLugar) =>
  pedir<{ id: string }>(conta, 'POST', rotaLugares(id), dados);
/** `dias` é a lista inteira: repetir o pedido dá o mesmo resultado. */
export const editarLugar = (conta: string, id: string, lugarId: string, dados: Partial<Pick<Lugar, 'nome' | 'dias'>>) =>
  pedir<{ ok: true }>(conta, 'PATCH', rotaLugar(id, lugarId), dados);
/**
 * `antes`: a nota que a pessoa viu. Se a gravada é outra, a API responde 409 `nota_mudou`, com ela, a não ser que já seja
 * igual à nova: repetir o pedido dá o mesmo resultado.
 */
export const gravarNota = (conta: string, id: string, lugarId: string, nota: string | null, antes: string | null) =>
  pedir<{ nota: string | null }>(conta, 'PUT', `${rotaLugar(id, lugarId)}/nota`, { nota: nota ?? '', antes });
/** `nota`: a que a confirmação mostrou. Se a gravada é outra, 409 `nota_mudou`, e nada é apagado. */
export const excluirLugar = (conta: string, id: string, lugarId: string, nota: string | null) =>
  pedir<void>(conta, 'DELETE', rotaLugar(id, lugarId), { nota });

// ---- Ordem do dia no Roteiro (F12) ----

export interface OrdemDoDia {
  /** Ids de reservas e lugares. Pode ter algum que já saiu do dia. */
  itens: string[];
  /** Sobe a cada gravação que muda a lista. */
  rev: number;
}

/** Por dia (AAAA-MM-DD), só os que têm ordem gravada. */
export type OrdemDaViagem = Record<string, OrdemDoDia>;

export const lerOrdem = (conta: string, id: string) => pedir<OrdemDaViagem>(conta, 'GET', `${rota(id)}/ordem`);
/**
 * `rev`: a lida pela tela (0: o dia não tem ordem). Se não é a atual, a API responde 409 `ordem_mudou`, a não ser que a
 * lista seja igual à gravada: repetir o pedido dá o mesmo resultado.
 */
export const gravarOrdem = (conta: string, id: string, dia: string, itens: string[], rev: number) =>
  pedir<{ ok: true; rev: number }>(conta, 'PUT', `${rota(id)}/ordem/${encodeURIComponent(dia)}`, { itens, rev });

// ---- Tempo de transporte entre os itens do Roteiro (F12, PR 3b) ----

/** Minutos por trecho (chaveDoTrecho); null: não há rota. O que não está aqui ainda não foi buscado. */
export type TemposDeTransporte = Record<string, number | null>;

export type RespostaDoTrecho =
  | { chave: string; minutos: number | null }
  /** `trecho`: só este espera. `falhou`: o pedido saiu agora e falhou. `servico`: não adianta pedir outro agora. */
  | { estado: 'aguarde'; motivo: 'trecho' | 'falhou' | 'servico' };

export const lerTrechos = (conta: string, id: string) => pedir<TemposDeTransporte>(conta, 'GET', `${rota(id)}/trechos`);
/** `de` e `para`: ids de itens. Os pontos são os que o servidor tem: a `chave` da resposta diz quais. */
export const pedirTrecho = (conta: string, id: string, de: string, para: string) =>
  pedir<RespostaDoTrecho>(conta, 'POST', `${rota(id)}/trechos`, { de, para }, ESPERA_DO_TRECHO_MS, true);

// ---- Gastos (F05) ----

/** Os da pessoa: os outros não aparecem nem como contagem. */
export interface GastosDaViagem {
  /** Em que o grupo divide; null: o próximo gasto dividido escolhe. */
  moeda: Moeda | null;
  /** Os membros ativos e quem já saiu, se está num gasto ou num acerto da lista. */
  pessoas: PessoaReserva[];
  /** Do mais novo ao mais antigo, com os excluídos. */
  gastos: Gasto[];
  /** Também do mais novo ao mais antigo, com os desfeitos. */
  acertos: Acerto[];
  /** De que tiraram a pessoa, como eram quando ela ainda estava neles. Fora das contas. */
  tirados: GastoTirado[];
}

export interface NovoGasto extends Pick<Gasto, 'id' | 'descricao' | 'dia' | 'moeda' | 'valor' | 'pagador'> {
  pessoas: string[];
  moedaGrupo: Moeda | null;
  /** O que a tela mostrou que seria dividido. */
  total: number;
  /** O total foi digitado. */
  informado: boolean;
  /**
   * Por valores: quanto cabe a cada um, como a tela mostrou, somando `total`. Por igual, não vai; null só ao corrigir um
   * gasto que era por valores.
   */
  partes?: Record<string, number> | null;
}

/** Como lançar, com a `rev` do gasto que a pessoa viu. */
export type GastoCorrigido = Omit<NovoGasto, 'id'> & { rev: number };

export interface HistoricoDoGasto {
  /** Quem aparece nas versões. */
  pessoas: { id: string; nome: string }[];
  /** Da mais nova à mais antiga, só com o que a pessoa podia ver. */
  versoes: VersaoDoGasto[];
}

export interface NovoAcerto extends Pick<Acerto, 'id' | 'de' | 'para' | 'valor'> {
  /** Quanto `de` devia a `para` quando a folha abriu: se mudou, nada é gravado. */
  dividaVista: number;
  /** Em que moeda. */
  moedaVista: Moeda;
}

export interface Cotacao extends Taxas {
  /** O dia útil em que a taxa foi publicada. */
  taxaDia: string;
}

/** Quanto a tela espera por um pedido de gasto. Depois disso, vale a resposta perdida (F05, G12). */
export const ESPERA_DO_GASTO_MS = 10_000;

const rotaGastos = (id: string) => `${rota(id)}/gastos`;
const rotaDoGasto = (id: string, gastoId: string) => `${rotaGastos(id)}/${encodeURIComponent(gastoId)}`;

export const listarGastos = (conta: string, id: string) =>
  pedir<GastosDaViagem>(conta, 'GET', rotaGastos(id), undefined, ESPERA_DO_GASTO_MS);
/** Repetir o pedido com o mesmo `id` não duplica: volta o gasto gravado, talvez já excluído por alguém. */
export const criarGasto = (conta: string, id: string, gasto: NovoGasto) =>
  pedir<{ gasto: Gasto }>(conta, 'POST', rotaGastos(id), gasto, ESPERA_DO_GASTO_MS);
/** Repetir o pedido com a mesma `rev` devolve o gasto como ficou. */
export const editarGasto = (conta: string, id: string, gastoId: string, gasto: GastoCorrigido) =>
  pedir<{ gasto: Gasto }>(conta, 'PUT', rotaDoGasto(id, gastoId), gasto, ESPERA_DO_GASTO_MS);
export const excluirGasto = (conta: string, id: string, gastoId: string, rev: number) =>
  pedir<void>(conta, 'DELETE', rotaDoGasto(id, gastoId), { rev }, ESPERA_DO_GASTO_MS);
export const restaurarGasto = (conta: string, id: string, gastoId: string, rev: number) =>
  pedir<{ gasto: Gasto }>(conta, 'POST', `${rotaDoGasto(id, gastoId)}/restaurar`, { rev }, ESPERA_DO_GASTO_MS);
export const lerVersoes = (conta: string, id: string, gastoId: string) =>
  pedir<HistoricoDoGasto>(conta, 'GET', `${rotaDoGasto(id, gastoId)}/versoes`, undefined, ESPERA_DO_GASTO_MS);
/** Repetir o pedido com o mesmo `id` não duplica: volta o acerto gravado, talvez já desfeito por alguém. */
export const criarAcerto = (conta: string, id: string, acerto: NovoAcerto) =>
  pedir<{ acerto: Acerto }>(conta, 'POST', `${rota(id)}/acertos`, acerto, ESPERA_DO_GASTO_MS);
export const desfazerAcerto = (conta: string, id: string, acertoId: string) =>
  pedir<void>(conta, 'DELETE', `${rota(id)}/acertos/${encodeURIComponent(acertoId)}`, undefined, ESPERA_DO_GASTO_MS);
/** Só para o criador, sobre outro membro ativo: ele tem contas abertas com alguém que não é quem pede? */
export const lerContasDoMembro = (conta: string, id: string, userId: string) =>
  pedir<{ abertasComOutros: boolean }>(
    conta,
    'GET',
    `${rota(id)}/membros/${encodeURIComponent(userId)}/contas`,
    undefined,
    ESPERA_DO_GASTO_MS,
  );
export const lerCotacao = (conta: string, id: string, dia: string) =>
  pedir<Cotacao>(conta, 'GET', `${rota(id)}/cotacao?dia=${encodeURIComponent(dia)}`, undefined, ESPERA_DO_GASTO_MS);

// ---- Checklist da viagem (F19) ----

export interface ItemDoChecklist {
  id: string;
  texto: string;
  alcance: Alcance;
  /** Ids dos membros ativos que marcaram. Em `grupo`, sempre vazia. */
  marcas: string[];
  /** Só em `grupo`. `ativo` false: a pessoa saiu da viagem, e o item continua feito. */
  feitoPor: { id: string; nome: string; ativo: boolean } | null;
  podeEditar: boolean;
}

/** Depois disto, vale a resposta perdida: uma rede travada não pode prender a fila das marcas nem o campo. */
const ESPERA_DO_CHECKLIST_MS = 10_000;

const rotaChecklist = (id: string) => `${rota(id)}/checklist`;
const rotaDoItem = (id: string, itemId: string) => `${rotaChecklist(id)}/${encodeURIComponent(itemId)}`;

/** Só os que a pessoa vê, na ordem em que entraram. */
export const listarChecklist = (conta: string, id: string) => pedir<ItemDoChecklist[]>(conta, 'GET', rotaChecklist(id));
/** Repetir o pedido com o mesmo `id` não duplica. */
export const criarItem = (conta: string, id: string, item: Pick<ItemDoChecklist, 'id' | 'texto' | 'alcance'>) =>
  pedir<{ id: string }>(conta, 'POST', rotaChecklist(id), item, ESPERA_DO_CHECKLIST_MS);
/** `de`: ao desmarcar em `grupo`, quem a pessoa viu como autor; se a marca já é de outro, 409 `marca_mudou`. */
export const marcarItem = (conta: string, id: string, itemId: string, marcada: boolean, de?: string) =>
  pedir<{ ok: true }>(conta, 'PUT', `${rotaDoItem(id, itemId)}/marca`, { marcada, de }, ESPERA_DO_CHECKLIST_MS);
/** `antes`: o texto que a pessoa viu; se já é outro, 409 `item_mudou`, com o de agora em `corpo.texto`. */
export const editarItem = (conta: string, id: string, itemId: string, texto: string, antes: string) =>
  pedir<{ ok: true }>(conta, 'PATCH', rotaDoItem(id, itemId), { texto, antes }, ESPERA_DO_CHECKLIST_MS);
export const excluirItem = (conta: string, id: string, itemId: string) =>
  pedir<void>(conta, 'DELETE', rotaDoItem(id, itemId), undefined, ESPERA_DO_CHECKLIST_MS);

/** Link longo do link curto do botão Compartilhar do Google Maps (F08, PR 2). Não grava nada. */
export const lerLinkLongo = (conta: string, link: string) =>
  pedir<{ link: string }>(conta, 'POST', '/api/maps/link-longo', { link }, ESPERA_DA_LEITURA_MS, true);

/** Busca do voo pelo código e pela data (F17). Os erros chegam como ErroApi com o código da API. */
export const buscarVoo = (conta: string, numero: string, data: string) =>
  pedir<RespostaDaBuscaDeVoo>(
    conta,
    'GET',
    `/api/voos?numero=${encodeURIComponent(numero)}&data=${encodeURIComponent(data)}`,
  );

/**
 * Baixa o arquivo por `fetch`, com o `X-Conta` (abrir a URL direto não leva o cabeçalho). O 503
 * `anexo_indisponivel` chega como ErroApi com esse código: a tela escolhe o texto pelo número de tentativas.
 * Cancelado por `sinal`, o pedido para e rejeita com o motivo do cancelamento, e não com um ErroApi.
 */
export const baixarAnexo = (
  conta: string,
  id: string,
  reservaId: string,
  anexoId: string,
  sinal?: AbortSignal,
  prioridade?: RequestPriority,
) =>
  baixar(conta, rotaAnexo(id, reservaId, anexoId), ESPERA_SEM_PROGRESSO_MS, { porProgresso: true, sinal, prioridade });

/** O corpo aos pedaços, avisando a cada um. O tipo é o mesmo de `resposta.blob()`. */
export async function lerComProgresso(resposta: Response, aoReceber: () => void): Promise<Blob> {
  const leitor = resposta.body?.getReader();
  const partes: Uint8Array<ArrayBuffer>[] = [];
  while (leitor) {
    const { done, value } = await leitor.read();
    if (done) break;
    if (value.byteLength > 0) aoReceber();
    partes.push(value);
  }
  return new Blob(partes, { type: resposta.headers.get('content-type') ?? '' });
}

/** `porProgresso`: `limiteMs` é o tempo sem chegar nada, e não o total. `sinal`: quem chama desistiu; rejeita com o motivo. */
async function baixar(
  conta: string,
  caminho: string,
  limiteMs: number,
  {
    porProgresso = false,
    sinal,
    prioridade,
  }: { porProgresso?: boolean; sinal?: AbortSignal; prioridade?: RequestPriority } = {},
): Promise<Blob> {
  sinal?.throwIfAborted();
  if (navigator.onLine === false) throw new ErroSemConexao();
  const ouvinte = sessaoNaTela;
  const leu = comecarLeitura();
  const veio: { resposta?: Response } = {};
  const receber = async (signal: AbortSignal, renovar: () => void) => {
    const resposta = await fetch(caminho, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'x-conta': conta },
      signal,
      priority: prioridade,
    });
    veio.resposta = resposta;
    if (porProgresso) renovar();
    if (!resposta.ok) return { resposta, texto: resposta.status === 429 ? '' : await resposta.text() };
    return porProgresso ? lerComProgresso(resposta, renovar) : resposta.blob();
  };
  let lido: Awaited<ReturnType<typeof receber>>;
  try {
    lido = await comPrazo(limiteMs, receber, sinal);
    // Com resposta, mesmo de erro, há internet: um arquivo pode faltar só no servidor.
    leu(true);
  } catch {
    sinal?.throwIfAborted();
    leu(false);
    // A rede caiu ou travou, antes da resposta ou no meio do arquivo.
    throw erroSemCorpo(veio.resposta, ouvinte);
  }
  if (lido instanceof Blob) return lido;
  throw erroDoStatus(lido.resposta.status, lerCorpoErro(lido.texto), ouvinte);
}

/** O servidor do app está ao alcance? Separa "sem internet" de "o arquivo que o app pediu já não existe". */
export async function servidorResponde(): Promise<boolean> {
  try {
    return (await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(10_000) })).ok;
  } catch {
    return false;
  }
}

/**
 * Envia um arquivo por XMLHttpRequest: o `fetch` não informa o progresso do envio. O nome vai na URL, e o
 * navegador põe o Content-Length. Sem resposta (rede caiu, ou a resposta se perdeu): ErroRespostaPerdida, e a tela
 * relê a lista antes de dizer o que houve. `sinal` interrompe o envio, que termina como se a resposta tivesse se perdido.
 */
export function enviarAnexo(
  conta: string,
  id: string,
  reservaId: string,
  arquivo: File,
  aoProgredir: (enviados: number, total: number) => void,
  sinal?: AbortSignal,
): Promise<AnexoReserva> {
  if (navigator.onLine === false) return Promise.reject(new ErroSemConexao());
  const ouvinte = sessaoNaTela;
  return new Promise((pronto, falhou) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${rotaReserva(id, reservaId)}/anexos?nome=${encodeURIComponent(arquivo.name)}`);
    xhr.setRequestHeader('x-conta', conta);
    xhr.responseType = 'text';
    xhr.upload.onprogress = (e) => aoProgredir(e.loaded, e.lengthComputable ? e.total : arquivo.size);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          pronto(JSON.parse(xhr.responseText) as AnexoReserva);
        } catch {
          falhou(new ErroRespostaPerdida());
        }
        return;
      }
      falhou(erroDoStatus(xhr.status, lerCorpoErro(xhr.responseText), ouvinte));
    };
    xhr.onerror = () => falhou(new ErroRespostaPerdida());
    xhr.onabort = () => falhou(new ErroRespostaPerdida());
    xhr.ontimeout = () => falhou(new ErroRespostaPerdida());
    sinal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(arquivo);
  });
}
