// Better Auth: só passkey. E-mail e senha ficam desligados porque o hash de senha
// estoura os 10 ms de CPU do plano gratuito.
import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { passkey } from '@better-auth/passkey';
import { drizzle } from 'drizzle-orm/d1';
import { schema } from '../db/schema';
import { validarNome } from '../shared/nome';
import { textos } from '../shared/textos';

const DIA = 60 * 60 * 24;

export interface ConfigAuth {
  DB: D1Database;
  RP_ID: string;
  ORIGIN: string;
  BETTER_AUTH_SECRET: string;
}

export function criarAuth(env: ConfigAuth) {
  const db = drizzle(env.DB, { schema });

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
          // Cadastro passkey-first: o nome chega em `context`. Nada é gravado aqui;
          // o usuário só nasce depois que o passkey é verificado.
          resolveUser: ({ context }) => {
            const resultado = validarNome(context);
            if (!resultado.ok) {
              throw new APIError('BAD_REQUEST', { message: resultado.erro, code: 'NOME_INVALIDO' });
            }
            return {
              id: crypto.randomUUID(),
              name: resultado.nome,
              displayName: resultado.nome,
            };
          },
          afterVerification: async ({ ctx, user }) => {
            const existente = await ctx.context.internalAdapter.findUserById(user.id);
            if (existente) return { userId: existente.id };
            const nome = user.displayName || user.name;
            const agora = new Date();
            await ctx.context.adapter.create({
              model: 'user',
              data: { id: user.id, name: nome, emailVerified: false, createdAt: agora, updatedAt: agora },
              forceAllowId: true,
            });
            return { userId: user.id };
          },
        },
      }),
    ],
  });
}

export type Auth = ReturnType<typeof criarAuth>;
