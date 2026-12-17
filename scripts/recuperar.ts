// Gera um link de recuperação de conta (F15), para quem perdeu o passkey e não guardou um código.
//
//   npm run recuperar -- --listar --local            contas: id, nome e data de criação
//   npm run recuperar -- --usuario <id> --local      mostra o nome, pede confirmação e imprime o link
//
// Alvos, origem do link, CLOUDFLARE_ACCOUNT_ID e --persist-to: como no comando convite (scripts/convite.ts).
// O link vale 24 horas, uma vez, e anula o anterior. O código só aparece no link; o banco guarda o hash SHA-256.
// Quem tiver o link entra na conta e remove o acesso antigo: confirme antes quem está pedindo.
// Ao gerar, a saída padrão tem só o link (use `npm run -s`); o resto vai para a saída de erro.
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { FRAGMENTO_RECUPERAR, formatarCodigo, gerarCodigo } from '../src/shared/recuperacao.ts';
import { avisar, consultar, falhar, gravar, lerArgumentos, nomearComando, obterOrigem, paraTerminal } from './comum.ts';

const VALIDADE_MS = 24 * 60 * 60 * 1000;
/** Formato dos ids de usuário. Sem aspas nem espaços: seguro para entrar no SQL. */
const FORMATO_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** "2026-01-31 14:05 UTC" */
function data(ms: unknown): string {
  const d = new Date(Number(ms));
  return Number.isNaN(d.getTime()) ? '?' : `${d.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** Só `s` e Enter confirmam; qualquer outra resposta, ou o fim da entrada, cancela. */
function confirmar(pergunta: string): Promise<boolean> {
  return new Promise((ok) => {
    const leitor = createInterface({ input: process.stdin, output: process.stderr });
    leitor.once('close', () => ok(false));
    leitor.question(pergunta, (resposta) => {
      ok(resposta.trim() === 's');
      leitor.close();
    });
  });
}

nomearComando('recuperar');
let listar = false;
let usuario: string | undefined;
const destino = lerArgumentos(process.argv.slice(2), (arg, valor) => {
  if (arg === '--listar') listar = true;
  else if (arg === '--usuario') usuario = valor() ?? '';
  else return false;
  return true;
});
if (listar === (usuario !== undefined)) falhar('escolha --listar ou --usuario <id>.');
if (usuario !== undefined && !FORMATO_ID.test(usuario)) falhar('--usuario precisa de um id de conta válido.');
const origem = obterOrigem(destino.alvo);

if (usuario === undefined) {
  for (const { id, name, created_at } of consultar(
    destino,
    'SELECT id, name, created_at FROM "user" ORDER BY created_at',
  )) {
    console.log(`${paraTerminal(id)}  ${data(created_at)}  ${paraTerminal(name)}`);
  }
} else {
  const [conta] = consultar(destino, `SELECT id, name, created_at FROM "user" WHERE id = '${usuario}'`);
  if (!conta) falhar('não existe conta com esse id. Nada foi gravado.');
  const lugar = { local: 'banco local', teste: 'ambiente de teste', remote: 'PRODUÇÃO' }[destino.alvo];
  avisar(`${lugar}: conta de ${paraTerminal(conta.name)}, criada em ${data(conta.created_at)}.`);
  if (
    !(await confirmar('Gerar o link de recuperação desta conta? Um link anterior deixa de valer. (s para confirmar) '))
  ) {
    falhar('cancelado. Nada foi gravado.');
  }

  const codigo = gerarCodigo();
  const hash = createHash('sha256').update(codigo).digest('hex');
  const criadoEm = Date.now();
  // Só valores gerados aqui e o id já conferido. Sem a conta, a chave estrangeira recusa a linha.
  const sql =
    `INSERT INTO recuperacao (user_id, tipo, id, codigo_hash, criado_em, expira_em) ` +
    `VALUES ('${usuario}', 'link', '${randomUUID()}', '${hash}', ${criadoEm}, ${criadoEm + VALIDADE_MS}) ` +
    `ON CONFLICT (user_id, tipo) DO UPDATE SET id = excluded.id, codigo_hash = excluded.codigo_hash, ` +
    `criado_em = excluded.criado_em, expira_em = excluded.expira_em;`;
  if (!gravar(destino, sql)) falhar('o wrangler não gravou o link.');

  console.log(`${origem}/${FRAGMENTO_RECUPERAR}${formatarCodigo(codigo)}`);
}
