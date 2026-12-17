// Gera um convite para criar conta (F02) e imprime o link.
//
//   npm run convite -- --local                         D1 local; origem do .dev.vars
//   npm run convite -- --local --persist-to <pasta>    D1 local em outra pasta (ex.: banco dos testes e2e)
//   npm run convite -- --remote                        D1 de produção; origem de BISPIM_ORIGEM
//   npm run convite -- --teste                         D1 do ambiente de teste; origem de BISPIM_ORIGEM_TESTE
//
// --remote e --teste exigem CLOUDFLARE_ACCOUNT_ID, porque o token pode enxergar mais de uma conta.
// O token (32 bytes aleatórios, base64url) só aparece no link impresso; o banco guarda o hash SHA-256.
// A saída padrão tem só o link (use `npm run -s` para não misturar o cabeçalho do npm);
// avisos e a saída do wrangler vão para a saída de erro.
// Roda direto no Node (>= 22.18), sem compilar: só sintaxe TypeScript que o Node apaga.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { falhar, gravar, lerArgumentos, nomearComando, obterOrigem } from './comum.ts';

const VALIDADE_MS = 7 * 24 * 60 * 60 * 1000;

nomearComando('convite');
const destino = lerArgumentos(process.argv.slice(2));
// A origem é conferida antes de gravar: sem origem, nada vai para o banco.
const origem = obterOrigem(destino.alvo);

const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
const criadoEm = Date.now();
const expiraEm = criadoEm + VALIDADE_MS;
// Valores gerados aqui (uuid, hex e inteiros): seguros para entrar direto no SQL.
const sql =
  `INSERT INTO convite (id, token_hash, criado_em, expira_em) ` +
  `VALUES ('${randomUUID()}', '${hash}', ${criadoEm}, ${expiraEm});`;

if (!gravar(destino, sql)) falhar('o wrangler não gravou o convite.');

const link = new URL('/', origem);
link.searchParams.set('convite', token);
console.log(link.toString());
