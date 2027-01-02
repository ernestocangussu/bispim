// Conta: chamadas à API e cerimônias de passkey (WebAuthn) no navegador.
import {
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { montarContexto } from '../shared/convite';
import { textos } from '../shared/textos';
import { comPrazo, ESPERA_DA_LEITURA_MS, ESPERA_DA_SAIDA_MS, PrazoVencido } from './prazo';
import { comecarLeitura } from './rede';

export interface Usuario {
  id: string;
  nome: string;
}

/** Erro com mensagem pronta para a tela. */
export class ErroConta extends Error {}

/** O pedido saiu, e a resposta não chegou inteira: pode ter valido. */
export class ErroSemResposta extends ErroConta {}

/** A pessoa cancelou o prompt do passkey, ou ele expirou. */
export class ErroCancelado extends ErroConta {}

/** O servidor já tem sessão para este navegador (ex.: a pessoa entrou em outra aba). */
export class ErroJaConectado extends ErroConta {}

/** A sessão não é mais a que a tela mostrava: saiu, venceu ou é de outra conta. */
export class ErroSessaoMudou extends ErroConta {}

/** Convite que não cria conta: errado, vencido, usado ou já reservado, talvez por esta mesma pessoa. */
export class ErroConviteInvalido extends ErroConta {}

/** Código de recuperação errado, usado ou vencido, ou consulta feita há mais de 10 minutos. */
export class ErroCodigoInvalido extends ErroConta {}

/** O aparelho já tem um passkey desta conta. */
export class ErroPasskeyJaCadastrado extends ErroConta {}

const AUTH = '/api/auth';

function semConexao(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export async function chamar(caminho: string, init?: RequestInit): Promise<Response> {
  if (semConexao()) throw new ErroConta(textos.erros.semConexao);
  let resposta: Response;
  try {
    resposta = await fetch(caminho, { credentials: 'same-origin', ...init });
  } catch {
    // fetch só rejeita por falha de rede.
    throw new ErroSemResposta(textos.erros.semConexao);
  }
  // Limite de tentativas em /api/auth/* e /api/recuperacao/*.
  if (resposta.status === 429) throw new ErroConta(textos.erros.muitasTentativas);
  return resposta;
}

export async function json<T>(resposta: Response): Promise<T> {
  if (resposta.ok) return (await resposta.json()) as T;
  let mensagem: string = textos.erros.generico;
  let codigo: unknown;
  try {
    const corpo = (await resposta.json()) as {
      message?: unknown;
      code?: unknown;
    };
    if (corpo.code === 'NOME_INVALIDO' && typeof corpo.message === 'string') mensagem = corpo.message;
    codigo = corpo.code;
  } catch {
    // corpo não é JSON
  }
  if (codigo === 'JA_CONECTADO') throw new ErroJaConectado(textos.erros.jaConectado);
  if (codigo === 'CONVITE_INVALIDO') throw new ErroConviteInvalido(textos.erros.conviteInvalido);
  if (codigo === 'CODIGO_INVALIDO') throw new ErroCodigoInvalido(textos.erros.codigoInvalido);
  throw new ErroConta(mensagem);
}

export const corpoJson = (corpo: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(corpo),
});

export function postJson(caminho: string, corpo: unknown): Promise<Response> {
  return chamar(caminho, corpoJson(corpo));
}

/** Leitura com limite de tempo, da saída do pedido ao fim do corpo, que `ler` lê. */
export async function lerComPrazo<T>(
  caminho: string,
  ler: (resposta: Response) => Promise<T>,
  init?: RequestInit,
  limiteMs = ESPERA_DA_LEITURA_MS,
): Promise<T> {
  try {
    return await comPrazo(limiteMs, async (signal) => ler(await chamar(caminho, { ...init, signal })));
  } catch (e) {
    // SyntaxError: o corpo chegou inteiro e não é JSON. O resto é a rede, que caiu ou travou.
    if (e instanceof ErroConta || e instanceof SyntaxError) throw e;
    throw new ErroConta(textos.erros.semConexao);
  }
}

/** Cancelar o prompt (ou deixá-lo expirar) chega como NotAllowedError ou AbortError. */
function erroDaCerimonia(erro: unknown): ErroConta {
  if (semConexao()) return new ErroConta(textos.erros.semConexao);
  const nome = erro instanceof Error ? erro.name : '';
  const causa = erro instanceof WebAuthnError && erro.cause instanceof Error ? erro.cause.name : '';
  if (
    nome === 'NotAllowedError' ||
    nome === 'AbortError' ||
    causa === 'NotAllowedError' ||
    causa === 'AbortError' ||
    (erro instanceof WebAuthnError && erro.code === 'ERROR_CEREMONY_ABORTED')
  ) {
    return new ErroCancelado(textos.erros.cancelado);
  }
  if (erro instanceof WebAuthnError && erro.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return new ErroPasskeyJaCadastrado(textos.erros.passkeyJaCadastrado);
  }
  return new ErroConta(textos.erros.passkeyNaoFuncionou);
}

/** Sessão atual, ou null sem sessão. */
export function buscarUsuario(limiteMs?: number): Promise<Usuario | null> {
  const leu = comecarLeitura();
  const lida = lerComPrazo(
    '/api/me',
    async (resposta) => (resposta.status === 401 ? null : json<Usuario>(resposta)),
    { cache: 'no-store' },
    limiteMs,
  );
  lida.then(
    () => leu(true),
    () => leu(false),
  );
  return lida;
}

/**
 * Roda assim que o servidor aceita uma entrada, antes de qualquer outra leitura: a sessão já pode ser de outra pessoa. Quem
 * entra espera por ele; não pode rejeitar nem demorar sem limite.
 */
export type AoAceitar = () => Promise<void>;

/** Cria a conta só com passkey e convite. O nome já deve estar validado. */
export function criarConta(nome: string, convite: string, aoAceitar: AoAceitar): Promise<void> {
  return cadastrarPasskey(montarContexto(nome, convite), aoAceitar);
}

/** Cria um passkey e abre a sessão. O `context` diz ao servidor se é conta nova ou recuperação. */
export async function cadastrarPasskey(contexto: string, aoAceitar: AoAceitar): Promise<void> {
  const parametros = new URLSearchParams({ context: contexto });
  const opcoes = await lerComPrazo(
    `${AUTH}/passkey/generate-register-options?${parametros.toString()}`,
    json<PublicKeyCredentialCreationOptionsJSON>,
  );
  let credencial;
  try {
    credencial = await startRegistration({ optionsJSON: opcoes });
  } catch (erro) {
    throw erroDaCerimonia(erro);
  }
  const { clientExtensionResults: _extensoes, ...resposta } = credencial;
  const verificacao = await postJson(`${AUTH}/passkey/verify-registration`, {
    response: resposta,
    createSession: true,
  });
  // Antes do corpo: se ele não chegar inteiro, a sessão já existe.
  if (verificacao.ok) await aoAceitar();
  await json(verificacao);
}

/** Entra com um passkey já salvo no aparelho (credencial descobrível, sem nome de usuário). */
export async function entrar(aoAceitar: AoAceitar): Promise<void> {
  const opcoes = await lerComPrazo(
    `${AUTH}/passkey/generate-authenticate-options`,
    json<PublicKeyCredentialRequestOptionsJSON>,
  );
  let credencial;
  try {
    credencial = await startAuthentication({ optionsJSON: opcoes });
  } catch (erro) {
    throw erroDaCerimonia(erro);
  }
  const { clientExtensionResults: _extensoes, ...resposta } = credencial;
  const verificacao = await postJson(`${AUTH}/passkey/verify-authentication`, {
    response: resposta,
  });
  if (verificacao.ok) return aoAceitar();
  const { code } = (await verificacao.json().catch(() => ({}))) as { code?: unknown };
  // Com sessão aberta (ex.: em outra aba), o servidor só aceita o passkey da conta atual.
  if (code === 'OUTRA_CONTA') throw new ErroJaConectado(textos.erros.sairParaEntrar);
  throw new ErroConta(textos.erros.passkeyNaoReconhecido);
}

/** Encerra a sessão. Rejeita com `ErroSemResposta` se não dá para saber se ela acabou. */
export async function sair(): Promise<void> {
  const veio: { resposta?: Response } = {};
  try {
    await comPrazo(ESPERA_DA_SAIDA_MS, async (signal) => {
      veio.resposta = await chamar(`${AUTH}/sign-out`, { ...corpoJson({}), signal });
      await json(veio.resposta);
    });
  } catch (e) {
    if (veio.resposta?.ok) throw new ErroSemResposta(textos.erros.generico);
    if (!(e instanceof PrazoVencido)) throw e;
    // O servidor recusou, e só o motivo não chegou; ou nada chegou.
    throw veio.resposta ? new ErroConta(textos.erros.generico) : new ErroSemResposta(textos.erros.semConexao);
  }
}
