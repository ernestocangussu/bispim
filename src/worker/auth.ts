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
  idDoConviteDisponivel,
  lerContextoServidor,
  montarContextoServidor,
} from './convite';

const DIA = 60 * 60 * 24;

const ROTA_OPCOES_CADASTRO = '/passkey/generate-register-options';
const ROTA_VERIFICAR_CADASTRO = '/passkey/verify-registration';

function conviteInvalido(): APIError {
  return new APIError('FORBIDDEN', { message: textos.erros.conviteInvalido, code: 'CONVITE_INVALIDO' });
}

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

export function criarAuth(env: ConfigAuth) {
  const db = drizzle(env.DB, { schema });

  // Cadastros desta requisição que já criaram usuário e consumiram convite, mas ainda não
  // terminaram (passkey e sessão). A chave é o contexto da requisição no Better Auth, o mesmo
  // objeto que chega em afterVerification e no hook `after` da mesma requisição.
  const cadastrosEmAndamento = new WeakMap<object, { userId: string; conviteId: string }>();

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
        const dados = lerContexto(query.context);
        const conviteId = dados ? await idDoConviteDisponivel(env.DB, dados.convite) : null;
        return { context: { query: { ...query, context: montarContextoServidor(dados?.nome, conviteId) } } };
      }),
      // C13: se o cadastro falhar depois de criar o usuário e consumir o convite (erro ao gravar
      // o passkey ou a sessão), apaga o usuário e libera o convite. O plugin transforma qualquer
      // erro dessa etapa em APIError, e o Better Auth roda os hooks `after` também com erro.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== ROTA_VERIFICAR_CADASTRO) return;
        const cadastro = cadastrosEmAndamento.get(ctx.context);
        if (!cadastro) return;
        cadastrosEmAndamento.delete(ctx.context);
        const resultado: unknown = ctx.context.returned;
        if (!isAPIError(resultado) && !(resultado instanceof Error)) return;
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
        registration: {
          requireSession: false,
          // Cadastro passkey-first, só com convite. O cliente manda `context` = {"nome", "convite"};
          // o hook `before` já o trocou por {"nome", "conviteId"} (convite disponível) ou
          // {"nome", "conviteId": null}. Aqui nada é gravado: o usuário nasce, e o convite é
          // consumido, depois que o passkey é verificado (afterVerification).
          // Com sessão, o hook `before` já recusou o pedido.
          resolveUser: async ({ context }) => {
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
          afterVerification: async ({ ctx, user, context }) => {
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
