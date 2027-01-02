// Recuperação de conta (F15): chamadas à API e o código que chega pelo link do dono.
import { CONTEXTO_RECUPERACAO, FRAGMENTO_RECUPERAR } from '../shared/recuperacao';
import { textos } from '../shared/textos';
import { guardarSessaoNaTela } from './api';
import {
  type AoAceitar,
  cadastrarPasskey,
  corpoJson,
  entrar,
  ErroCodigoInvalido,
  ErroConta,
  ErroJaConectado,
  ErroPasskeyJaCadastrado,
  ErroSessaoMudou,
  json,
  lerComPrazo,
  postJson,
} from './conta';

const API = '/api/recuperacao';

/** Lê o código de `#recuperar=` e o tira da URL na mesma hora. null sem o fragmento. */
export function tirarCodigoDaUrl(): string | null {
  const { hash, pathname, search } = window.location;
  if (!hash.startsWith(FRAGMENTO_RECUPERAR)) return null;
  window.history.replaceState(window.history.state, '', pathname + search);
  const bruto = hash.slice(FRAGMENTO_RECUPERAR.length);
  try {
    return decodeURIComponent(bruto);
  } catch {
    return bruto;
  }
}

/** Código do link que abriu a página. Lido ao carregar o módulo, antes de qualquer pedido à API. */
export const codigoInicial = tirarCodigoDaUrl();

async function erroDe(resposta: Response): Promise<unknown> {
  try {
    return ((await resposta.json()) as { erro?: unknown }).erro;
  } catch {
    return undefined;
  }
}

/** Confere o código e devolve o nome da conta. O servidor guarda a consulta num cookie por 10 minutos. */
export function consultarCodigo(codigo: string): Promise<string> {
  return lerComPrazo(`${API}/consultar`, nomeDaConsulta, corpoJson({ codigo }));
}

async function nomeDaConsulta(resposta: Response): Promise<string> {
  if (resposta.ok) return (await json<{ nome: string }>(resposta)).nome;
  const erro = await erroDe(resposta);
  if (erro === 'codigo_invalido') throw new ErroCodigoInvalido(textos.erros.codigoInvalido);
  if (erro === 'ja_conectado') throw new ErroJaConectado(textos.erros.sairParaRecuperar);
  throw new ErroConta(textos.erros.generico);
}

/** Cria o passkey novo na conta consultada e abre a sessão. */
export async function recuperarConta(aoAceitar: AoAceitar): Promise<void> {
  try {
    await cadastrarPasskey(CONTEXTO_RECUPERACAO, aoAceitar);
  } catch (erro) {
    if (erro instanceof ErroJaConectado) throw new ErroJaConectado(textos.erros.sairParaRecuperar);
    if (erro instanceof ErroPasskeyJaCadastrado) throw new ErroPasskeyJaCadastrado(textos.erros.passkeyNoAparelho);
    throw erro;
  }
}

export interface Situacao {
  temCodigo: boolean;
  criadoEm: number | null;
  recuperadaEm: number | null;
}

export async function buscarSituacao(): Promise<Situacao> {
  const sessao = guardarSessaoNaTela();
  const ler = (resposta: Response) => {
    if (resposta.status === 401) sessao.terminou();
    return json<Situacao>(resposta);
  };
  return lerComPrazo(API, ler, { cache: 'no-store' });
}

/**
 * Gera um código para a conta que a tela mostra. Se a sessão não for recente, pede o passkey e tenta de novo
 * com a mesma conta: se o passkey for de outra, o servidor recusa. `aoAceitar`: o passkey abriu uma sessão nova.
 */
export async function gerarCodigo(usuarioId: string, aoAceitar: AoAceitar = async () => {}): Promise<string> {
  const sessao = guardarSessaoNaTela();
  const pedir = async () => {
    const resposta = await postJson(`${API}/codigo`, { usuarioId });
    // Sem sessão, ou a de outra conta: provado aqui, mesmo que a releitura da conta falhe.
    if (resposta.status === 401 || resposta.status === 409) sessao.terminou();
    return resposta;
  };
  let resposta = await pedir();
  if (resposta.status === 403 && (await erroDe(resposta)) === 'confirme_passkey') {
    try {
      // Com a sessão aberta, o servidor só aceita o passkey da mesma conta, e o pedido seguinte confere de quem ela é.
      await entrar(aoAceitar);
    } catch (erro) {
      if (erro instanceof ErroJaConectado) throw new ErroConta(textos.erros.passkeyDeOutraConta);
      throw erro;
    }
    try {
      resposta = await pedir();
    } catch (erro) {
      // A sessão já é a do passkey usado, que pode ser de outra conta: a tela precisa reler.
      throw new ErroSessaoMudou(erro instanceof ErroConta ? erro.message : textos.erros.generico);
    }
  }
  if (resposta.ok) return (await json<{ codigo: string }>(resposta)).codigo;
  throw new ErroSessaoMudou(resposta.status === 409 ? textos.erros.passkeyDeOutraConta : textos.erros.generico);
}
