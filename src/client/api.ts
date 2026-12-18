// Chamadas à API de viagens, convites e pessoas (F14). Os erros chegam como `{"erro": codigo}`.
import { normalizarToken } from '../shared/convite';
import { textos } from '../shared/textos';
import { ErroConta } from './conta';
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

export interface Viagem {
  id: string;
  nome: string;
  dataInicio: string;
  dataFim: string;
  papel: Papel;
  membrosConvidam: boolean;
  podeConvidar: boolean;
  membros: Membro[];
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

/** A escrita saiu, mas a resposta não chegou: pode ter sido gravada. */
export class ErroRespostaPerdida extends ErroApi {
  constructor() {
    super(textos.viagem.semResposta, 0);
  }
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

/**
 * Cada sessão mostrada na tela registra a sua; um pedido só avisa quem estava registrado quando ele saiu. Assim o
 * 401 ou 409 atrasado de um pedido de antes de sair (ou de antes de a conta mudar) não derruba a sessão de agora.
 */
export function ouvirSessao(s: SessaoNaTela | null) {
  sessaoNaTela = s;
}

/** Avisa a perda da sessão a `ouvinte`, se ele ainda é o da sessão na tela. */
function avisarSessaoPerdida(ouvinte: SessaoNaTela | null) {
  if (ouvinte && ouvinte === sessaoNaTela) ouvinte.aoPerder();
}

function avisarContaMudou(ouvinte: SessaoNaTela | null) {
  if (ouvinte && ouvinte === sessaoNaTela) ouvinte.aoMudarConta();
}

/**
 * Para quem confere a conta fora de `pedir` (ex.: releitura de /api/me depois de uma resposta perdida): guarda o
 * ouvinte de agora e avisa só a ele, como `pedir` faz.
 */
export function guardarSessaoNaTela() {
  const ouvinte = sessaoNaTela;
  return {
    perdeu: () => avisarSessaoPerdida(ouvinte),
    mudouConta: () => avisarContaMudou(ouvinte),
  };
}

/**
 * `conta`: a conta que a tela mostra (P64). Vai no `X-Conta`; com a sessão de outra conta a API responde 409
 * `conta_mudou` sem gravar nada. É a da tela, não a lida agora: senão a conferência não protege nada.
 */
async function pedir<T>(conta: string | null, metodo: string, caminho: string, corpo?: unknown): Promise<T> {
  if (navigator.onLine === false) throw new ErroSemConexao();
  const ouvinte = sessaoNaTela;
  const cabecalhos: Record<string, string> = {};
  if (corpo !== undefined) cabecalhos['content-type'] = 'application/json';
  if (conta !== null) cabecalhos['x-conta'] = conta;
  const leitura = metodo === 'GET';
  let resposta: Response;
  try {
    resposta = await fetch(caminho, {
      method: metodo,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: cabecalhos,
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
  } catch {
    // fetch só rejeita por falha de rede. Numa escrita, ela pode ter sido gravada.
    throw leitura ? new ErroSemConexao() : new ErroRespostaPerdida();
  }
  if (resposta.status === 429) throw new ErroApi(textos.errosApi.muitas_tentativas, 429, 'muitas_tentativas');
  if (!resposta.ok) {
    let corpoErro: { erro?: unknown; mensagem?: unknown } = {};
    try {
      corpoErro = (await resposta.json()) as typeof corpoErro;
    } catch {
      // sem corpo JSON
    }
    if (resposta.status === 401) avisarSessaoPerdida(ouvinte);
    if (resposta.status === 409 && corpoErro.erro === 'conta_mudou') avisarContaMudou(ouvinte);
    const mensagem =
      corpoErro.erro === 'nome_invalido' && typeof corpoErro.mensagem === 'string'
        ? corpoErro.mensagem
        : mensagemDoCodigo(corpoErro.erro);
    throw new ErroApi(mensagem, resposta.status, typeof corpoErro.erro === 'string' ? corpoErro.erro : null);
  }
  if (resposta.status === 204) return undefined as T;
  try {
    return (await resposta.json()) as T;
  } catch {
    throw leitura ? new ErroApi(textos.erros.generico, resposta.status) : new ErroRespostaPerdida();
  }
}

const rota = (id: string) => `/api/viagens/${encodeURIComponent(id)}`;

export const listarViagens = (conta: string) => pedir<ResumoViagem[]>(conta, 'GET', '/api/viagens');
export const criarViagem = (conta: string, dados: DadosViagem) =>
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

/** Remover outra pessoa, ou sair (o próprio id). */
export const removerMembro = (conta: string, id: string, userId: string) =>
  pedir<void>(conta, 'DELETE', `${rota(id)}/membros/${encodeURIComponent(userId)}`);
export const transferirViagem = (conta: string, id: string, userId: string) =>
  pedir<{ ok: true }>(conta, 'POST', `${rota(id)}/transferir`, { userId });

/** POST que se pode repetir sem efeito novo: sem resposta, basta tentar de novo. O token só vai no corpo. */
async function enviarConvite<T>(conta: string | null, acao: 'consultar' | 'aceitar', bruto: string): Promise<T> {
  const token = normalizarToken(bruto);
  if (!token) throw new ErroApi(textos.errosApi.convite_invalido, 404, 'convite_invalido');
  try {
    return await pedir<T>(conta, 'POST', `/api/convites/${acao}`, { token });
  } catch (e) {
    throw e instanceof ErroRespostaPerdida ? new ErroSemConexao() : e;
  }
}

type Consulta = { deViagem: boolean } & Partial<ConviteDeViagem>;

/** Sem sessão: o convite é de viagem? null se não deu para saber. */
export const conviteEhDeViagem = (token: string): Promise<boolean | null> =>
  enviarConvite<Consulta>(null, 'consultar', token).then(
    (c) => c.deViagem,
    () => null,
  );

/** Com sessão: a viagem do convite; null se for convite do terminal, que só cria conta. */
export async function consultarConvite(conta: string, token: string): Promise<ConviteDeViagem | null> {
  const ouvinte = sessaoNaTela;
  // Com sessão, `consultar` confere a conta esperada (P69): 409 conta_mudou segue o fluxo de `pedir`.
  const { deViagem, viagem, convidadoPor, jaParticipa } = await enviarConvite<Consulta>(conta, 'consultar', token);
  if (!deViagem) return null;
  if (viagem === undefined || convidadoPor === undefined) {
    // O servidor só omite os nomes para quem não tem sessão.
    avisarSessaoPerdida(ouvinte);
    throw new ErroApi(textos.errosApi.sem_sessao, 401, 'sem_sessao');
  }
  return { viagem, convidadoPor, jaParticipa: jaParticipa === true };
}

export const aceitarConvite = (conta: string, token: string) =>
  enviarConvite<{ viagemId: string }>(conta, 'aceitar', token);

export const trocarMeuNome = (conta: string, nome: string) => pedir<Pessoa>(conta, 'PATCH', '/api/me', { nome });
export const listarPessoas = (conta: string) => pedir<Pessoa[]>(conta, 'GET', '/api/pessoas');
export const trocarNomeDaPessoa = (conta: string, id: string, nome: string) =>
  pedir<Pessoa>(conta, 'PATCH', `/api/pessoas/${encodeURIComponent(id)}`, { nome });
