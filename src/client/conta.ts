// Conta: chamadas à API e cerimônias de passkey (WebAuthn) no navegador.
import {
  startAuthentication,
  startRegistration,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { textos } from '../shared/textos';

export interface Usuario {
  id: string;
  nome: string;
}

export const MENSAGEM_CANCELADO = textos.erros.cancelado;
export const MENSAGEM_SEM_CONEXAO = textos.erros.semConexao;

/** Erro com mensagem pronta para a tela. */
export class ErroConta extends Error {}

const AUTH = '/api/auth';

function semConexao(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

async function chamar(caminho: string, init?: RequestInit): Promise<Response> {
  if (semConexao()) throw new ErroConta(MENSAGEM_SEM_CONEXAO);
  try {
    return await fetch(caminho, { credentials: 'same-origin', ...init });
  } catch {
    // fetch só rejeita por falha de rede.
    throw new ErroConta(MENSAGEM_SEM_CONEXAO);
  }
}

async function json<T>(resposta: Response): Promise<T> {
  if (resposta.ok) return (await resposta.json()) as T;
  let mensagem: string = textos.erros.generico;
  try {
    const corpo = (await resposta.json()) as {
      message?: unknown;
      code?: unknown;
    };
    if (corpo.code === 'NOME_INVALIDO' && typeof corpo.message === 'string') mensagem = corpo.message;
  } catch {
    // corpo não é JSON
  }
  throw new ErroConta(mensagem);
}

function postJson(caminho: string, corpo: unknown): Promise<Response> {
  return chamar(caminho, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corpo),
  });
}

/** Cancelar o prompt (ou deixá-lo expirar) chega como NotAllowedError ou AbortError. */
function erroDaCerimonia(erro: unknown): ErroConta {
  if (semConexao()) return new ErroConta(MENSAGEM_SEM_CONEXAO);
  const nome = erro instanceof Error ? erro.name : '';
  const causa = erro instanceof WebAuthnError && erro.cause instanceof Error ? erro.cause.name : '';
  if (
    nome === 'NotAllowedError' ||
    nome === 'AbortError' ||
    causa === 'NotAllowedError' ||
    causa === 'AbortError' ||
    (erro instanceof WebAuthnError && erro.code === 'ERROR_CEREMONY_ABORTED')
  ) {
    return new ErroConta(MENSAGEM_CANCELADO);
  }
  if (erro instanceof WebAuthnError && erro.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') {
    return new ErroConta(textos.erros.passkeyJaCadastrado);
  }
  return new ErroConta(textos.erros.passkeyNaoFuncionou);
}

/** Sessão atual, ou null sem sessão. */
export async function buscarUsuario(): Promise<Usuario | null> {
  const resposta = await chamar('/api/me', { cache: 'no-store' });
  if (resposta.status === 401) return null;
  return json<Usuario>(resposta);
}

/** Cria a conta só com passkey. O nome já deve estar validado. */
export async function criarConta(nome: string): Promise<void> {
  const parametros = new URLSearchParams({ context: nome });
  const opcoes = await json<PublicKeyCredentialCreationOptionsJSON>(
    await chamar(`${AUTH}/passkey/generate-register-options?${parametros.toString()}`),
  );
  let credencial;
  try {
    credencial = await startRegistration({ optionsJSON: opcoes });
  } catch (erro) {
    throw erroDaCerimonia(erro);
  }
  const { clientExtensionResults: _extensoes, ...resposta } = credencial;
  await json(
    await postJson(`${AUTH}/passkey/verify-registration`, {
      response: resposta,
      createSession: true,
    }),
  );
}

/** Entra com um passkey já salvo no aparelho (credencial descobrível, sem nome de usuário). */
export async function entrar(): Promise<void> {
  const opcoes = await json<PublicKeyCredentialRequestOptionsJSON>(
    await chamar(`${AUTH}/passkey/generate-authenticate-options`),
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
  if (!verificacao.ok) throw new ErroConta(textos.erros.passkeyNaoReconhecido);
}

export async function sair(): Promise<void> {
  await json(await postJson(`${AUTH}/sign-out`, {}));
}
