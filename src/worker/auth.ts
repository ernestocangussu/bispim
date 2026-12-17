// Better Auth: só passkey. E-mail e senha ficam desligados porque o hash de senha
// estoura os 10 ms de CPU do plano gratuito.
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { passkey } from '@better-auth/passkey';
import { drizzle } from 'drizzle-orm/d1';
import { schema } from '../db/schema';
import { lerContexto } from '../shared/convite';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';
import {
  criarUsuarioComConvite,
  desfazerCadastro,
  entrarNaViagem,
  idDoConviteDisponivel,
  lerContextoServidor,
  montarContextoServidor,
} from './convite';
import {
  apagarCookie,
  apagarSobras,
  concluirRecuperacao,
  contaARecuperar,
  desfazerRecuperacao,
  donoDoPasskey,
  lerContextoRecuperacao,
  lerCookie,
  montarContextoRecuperacao,
  passkeyExiste,
  pedeRecuperacao,
  sessaoDoLoginVale,
  type RecuperacaoEmAndamento,
} from './recuperacao';

const DIA = 60 * 60 * 24;

const ROTA_OPCOES_CADASTRO = '/passkey/generate-register-options';
const ROTA_VERIFICAR_CADASTRO = '/passkey/verify-registration';
const ROTA_VERIFICAR_LOGIN = '/passkey/verify-authentication';

function conviteInvalido(): APIError {
  return new APIError('FORBIDDEN', { message: textos.erros.conviteInvalido, code: 'CONVITE_INVALIDO' });
}

const ERRO_CODIGO = { message: textos.erros.codigoInvalido, code: 'CODIGO_INVALIDO' };

/**
 * Corpo de verify-registration como o app o envia: só `response` e `createSession: true`. O plugin
 * aceitaria também um `name` sem limite de tamanho, gravado junto do passkey, e criar conta sem sessão.
 */
function corpoDoCadastroValido(corpo: unknown): boolean {
  if (typeof corpo !== 'object' || corpo === null) return false;
  const { response, createSession, ...extras } = corpo as Record<string, unknown>;
  if (createSession !== true || Object.keys(extras).length > 0) return false;
  const transports = (response as { response?: { transports?: unknown } } | undefined)?.response?.transports;
  return (
    transports === undefined ||
    (Array.isArray(transports) &&
      transports.length <= 10 &&
      transports.every((t) => typeof t === 'string' && t.length <= 20))
  );
}

function jaConectado(): APIError {
  return new APIError('FORBIDDEN', { message: textos.erros.jaConectado, code: 'JA_CONECTADO' });
}

export interface ConfigAuth {
  DB: D1Database;
  RP_ID: string;
  ORIGIN: string;
  BETTER_AUTH_SECRET: string;
}

/**
 * Conclui a recuperação depois que o plugin gravou o passkey e a sessão, ou desfaz os dois (F15).
 * Devolve null se valeu, ou o status do erro.
 */
async function concluirOuDesfazer(
  db: D1Database,
  recuperacao: RecuperacaoEmAndamento,
  tokenNovo: string | undefined,
): Promise<403 | 500 | null> {
  let falha: 403 | 500 = 500;
  let semResposta = false;
  try {
    if (tokenNovo) {
      if (await concluirRecuperacao(db, recuperacao, tokenNovo)) return null;
      falha = 403;
    }
  } catch (erro) {
    semResposta = true;
    console.error('Falha ao concluir a recuperação', erro);
  }
  try {
    const desfez = await desfazerRecuperacao(db, recuperacao, tokenNovo);
    // O batch tinha sido gravado; só a resposta dele se perdeu.
    if (!desfez && semResposta) return null;
  } catch (erro) {
    console.error('Falha ao desfazer recuperação incompleta', erro);
  }
  return falha;
}

export function criarAuth(env: ConfigAuth) {
  const db = drizzle(env.DB, { schema });

  // Cadastros desta requisição que já criaram usuário e consumiram convite, mas ainda não
  // terminaram (passkey e sessão). A chave é o contexto da requisição no Better Auth, o mesmo
  // objeto que chega em afterVerification e no hook `after` da mesma requisição.
  const cadastrosEmAndamento = new WeakMap<object, { userId: string; conviteId: string }>();
  // O mesmo para as recuperações de conta (F15), que não criam usuário.
  const recuperacoesEmAndamento = new WeakMap<object, RecuperacaoEmAndamento>();

  return betterAuth({
    appName: 'Bispim',
    baseURL: env.ORIGIN,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [env.ORIGIN],
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    telemetry: { enabled: false },
    emailAndPassword: { enabled: false },
    user: {
      // O cadastro por passkey não pede e-mail: a pessoa tem só id e nome.
      additionalFields: {
        email: { type: 'string', required: false, unique: true, input: false },
      },
    },
    session: {
      // 60 dias, renovado a cada dia de uso: na viagem o app pode ficar dias sem internet.
      expiresIn: 60 * DIA,
      updateAge: DIA,
    },
    advanced: {
      // HttpOnly e SameSite=Lax; Secure vem sozinho quando ORIGIN é https.
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
    },
    hooks: {
      // F00, C12: com sessão válida, o plugin cadastraria outro passkey na conta sem pedir confirmação.
      // C10: o plugin de passkey grava o `context` da query, como veio, na tabela `verification`.
      // Antes disso, o servidor troca o token do convite pelo id (consultado pelo hash) e
      // monta um `context` novo só com {nome, conviteId}. Nada do que o cliente mandar além de
      // `nome` e `convite` passa adiante; um `conviteId` vindo do cliente é descartado.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== ROTA_OPCOES_CADASTRO && ctx.path !== ROTA_VERIFICAR_CADASTRO) return;
        // Sem renovar: esta leitura só decide se há sessão.
        if (await getSessionFromCtx(ctx, { disableRefresh: true, disableCookieCache: true })) throw jaConectado();
        if (ctx.path === ROTA_VERIFICAR_CADASTRO) {
          if (!corpoDoCadastroValido(ctx.body)) {
            throw new APIError('BAD_REQUEST', { message: textos.erros.generico, code: 'CORPO_INVALIDO' });
          }
          return;
        }
        const query = (ctx.query ?? {}) as Record<string, unknown>;
        // F15: o cliente só sinaliza; a linha do código vem do cookie que o servidor assinou.
        if (pedeRecuperacao(query.context)) {
          const recuperacaoId = await lerCookie(ctx.headers?.get('cookie'), env.BETTER_AUTH_SECRET);
          if (!recuperacaoId) throw new APIError('FORBIDDEN', ERRO_CODIGO);
          return { context: { query: { ...query, context: montarContextoRecuperacao(recuperacaoId) } } };
        }
        const dados = lerContexto(query.context);
        const conviteId = dados ? await idDoConviteDisponivel(env.DB, dados.convite) : null;
        return { context: { query: { ...query, context: montarContextoServidor(dados?.nome, conviteId) } } };
      }),
      // C13: se o cadastro falhar depois de criar o usuário e consumir o convite (erro ao gravar
      // o passkey ou a sessão), apaga o usuário e libera o convite. O plugin transforma qualquer
      // erro dessa etapa em APIError, e o Better Auth roda os hooks `after` também com erro.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === ROTA_VERIFICAR_LOGIN) {
          const token = ctx.context.newSession?.session.token;
          if (!token) return;
          const usado = (ctx.body as { response?: { id?: unknown } } | undefined)?.response?.id;
          if (await sessaoDoLoginVale(env.DB, token, String(usado))) return;
          ctx.context.responseHeaders?.delete('set-cookie');
          return Response.json(
            { message: textos.erros.passkeyNaoReconhecido, code: 'PASSKEY_NOT_FOUND' },
            { status: 401 },
          );
        }
        if (ctx.path !== ROTA_VERIFICAR_CADASTRO) return;
        const recuperacao = recuperacoesEmAndamento.get(ctx.context);
        if (recuperacao) {
          recuperacoesEmAndamento.delete(ctx.context);
          const retorno: unknown = ctx.context.returned;
          const plugin = isAPIError(retorno) || retorno instanceof Error ? 'falhou' : 'gravou';
          // Se o plugin falhou entre o passkey e a sessão, não há o que concluir: só desfaz.
          const falha = await concluirOuDesfazer(
            env.DB,
            recuperacao,
            plugin === 'gravou' ? ctx.context.newSession?.session.token : undefined,
          );
          if (falha === null) {
            ctx.setHeader('set-cookie', apagarCookie(env.ORIGIN));
            return;
          }
          // Um erro lançado aqui sairia com o status 200 e o Set-Cookie da sessão, que o plugin já definiu.
          // Por isso o cabeçalho é limpo e a resposta de erro vai pronta.
          ctx.context.responseHeaders?.delete('set-cookie');
          if (plugin === 'falhou') return;
          const corpo = falha === 403 ? ERRO_CODIGO : { message: textos.erros.generico, code: 'ERRO_INTERNO' };
          return Response.json(corpo, { status: falha });
        }
        const cadastro = cadastrosEmAndamento.get(ctx.context);
        if (!cadastro) return;
        cadastrosEmAndamento.delete(ctx.context);
        const resultado: unknown = ctx.context.returned;
        if (!isAPIError(resultado) && !(resultado instanceof Error)) {
          // F14: com passkey e sessão gravados, conclui a entrada na viagem (convite do terminal: nada muda).
          // Se falhar, a conta fica, e reabrir o link conclui.
          try {
            await entrarNaViagem(env.DB, cadastro.conviteId, cadastro.userId);
          } catch (erro) {
            console.error('Conta criada, mas a entrada na viagem falhou', erro);
          }
          return;
        }
        try {
          await desfazerCadastro(env.DB, cadastro.conviteId, cadastro.userId);
        } catch (erro) {
          console.error('Falha ao desfazer cadastro incompleto', erro);
        }
      }),
    },
    plugins: [
      passkey({
        rpID: env.RP_ID,
        rpName: textos.app.titulo,
        origin: env.ORIGIN,
        authenticatorSelection: {
          residentKey: 'required',
          userVerification: 'required', // Face ID ou código do aparelho em todo cadastro e login
        },
        authentication: {
          // Com sessão, entrar só confirma a conta atual: o passkey de outra não troca a sessão (F15, C2).
          afterVerification: async ({ ctx, clientData }) => {
            const sessao = await getSessionFromCtx(ctx, { disableRefresh: true, disableCookieCache: true });
            if (!sessao || (await donoDoPasskey(env.DB, clientData.id)) === sessao.user.id) return;
            throw new APIError('FORBIDDEN', { message: textos.erros.jaConectado, code: 'OUTRA_CONTA' });
          },
        },
        registration: {
          requireSession: false,
          // Cadastro passkey-first, só com convite. O cliente manda `context` = {"nome", "convite"};
          // o hook `before` já o trocou por {"nome", "conviteId"} (convite disponível) ou
          // {"nome", "conviteId": null}. Aqui nada é gravado: o usuário nasce, e o convite é
          // consumido, depois que o passkey é verificado (afterVerification).
          // Com sessão, o hook `before` já recusou o pedido.
          resolveUser: async ({ context }) => {
            // Recuperação (F15): a conta é a da linha do código. O plugin lista os passkeys dela em
            // excludeCredentials, e o aparelho que ainda tem um deles avisa.
            const recuperacaoId = lerContextoRecuperacao(context);
            if (recuperacaoId) {
              const conta = await contaARecuperar(env.DB, recuperacaoId);
              if (!conta) throw new APIError('FORBIDDEN', ERRO_CODIGO);
              await apagarSobras(env.DB, conta.userId);
              return { id: conta.userId, name: conta.nome, displayName: conta.nome };
            }
            const dados = lerContextoServidor(context);
            if (!dados?.conviteId) throw conviteInvalido();
            const resultado = validarNome(dados.nome);
            if (!resultado.ok) {
              throw new APIError('BAD_REQUEST', { message: resultado.erro, code: 'NOME_INVALIDO' });
            }
            return {
              id: crypto.randomUUID(),
              name: resultado.nome,
              displayName: resultado.nome,
            };
          },
          // `context` aqui é o que o servidor guardou ao gerar as opções (já sem o token).
          afterVerification: async ({ ctx, user, context, verification }) => {
            // Única exceção à regra de que o usuário não pode existir, e só pelo contexto do servidor.
            const recuperacaoId = lerContextoRecuperacao(context);
            if (recuperacaoId) {
              const credentialId = verification.registrationInfo?.credential.id;
              const conta = await contaARecuperar(env.DB, recuperacaoId);
              if (!conta || conta.userId !== user.id) throw new APIError('FORBIDDEN', ERRO_CODIGO);
              // Um passkey que já existe não pode ser tratado como novo: o desfazer o apagaria.
              if (!credentialId || (await passkeyExiste(env.DB, credentialId))) {
                throw new APIError('BAD_REQUEST', { message: textos.erros.generico, code: 'PASSKEY_JA_CADASTRADO' });
              }
              recuperacoesEmAndamento.set(ctx.context, { recuperacaoId, userId: user.id, credentialId });
              return { userId: user.id };
            }
            // O id nasce em resolveUser; se já existe, não é um cadastro novo (C12 da F00).
            if (await ctx.context.internalAdapter.findUserById(user.id)) throw jaConectado();
            const conviteId = lerContextoServidor(context)?.conviteId;
            const nome = user.displayName || user.name; // já validado em resolveUser
            const criado = conviteId ? await criarUsuarioComConvite(env.DB, conviteId, { id: user.id, nome }) : false;
            if (!criado || !conviteId) throw conviteInvalido();
            cadastrosEmAndamento.set(ctx.context, { userId: user.id, conviteId });
            return { userId: user.id };
          },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof criarAuth>;
