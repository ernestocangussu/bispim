import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { consulta, criarConvite, ip, ORIGEM, retrato } from './helpers';

// F00, C2 (P41): regras do nome conferidas pelo servidor em generate-register-options.
// A tela, com as mensagens e a cerimônia completa, fica em tests/e2e/f00-conta.passkey.spec.ts.
// Caracteres invisíveis sempre como escapes \u.

const DIGITE = 'Digite seu nome.';
const LONGO = 'O nome pode ter no máximo 40 caracteres.';
const NAO_ACEITO = 'O nome tem caracteres que não são aceitos.';

/** 1 caractere como o usuário vê, 11 unidades UTF-16. */
const FAMILIA = '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}';
const BANDEIRA = '🇧🇷';

const codigo = (n: number) => `U+${n.toString(16).toUpperCase().padStart(4, '0')}`;
const noMeio = (n: number) => `Ana${String.fromCodePoint(n)}Maria`;

function opcoes(nome: string, convite: string): Promise<Response> {
  return SELF.fetch(`${ORIGEM}/api/auth/passkey/generate-register-options${consulta(nome, convite)}`, {
    headers: { Origin: ORIGEM, 'CF-Connecting-IP': ip() },
  });
}

const CONTROLES = [0x00, 0x01, 0x09, 0x0a, 0x0d, 0x1f, 0x7f, 0x80, 0x85, 0x9f, 0x2028, 0x2029];
const DIRECAO = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];

const RECUSADOS: [regra: string, rotulo: string, nome: string, mensagem: string][] = [
  ['regra 1', 'vazio', '', DIGITE],
  ['regra 1', 'só espaços', '     ', DIGITE],
  ['regra 2', 'só U+200B', '\u200B', DIGITE],
  ['regra 2', 'só U+3164', '\u3164', DIGITE],
  ['regra 2', 'só acentos soltos', '\u0301\u0303', DIGITE],
  ['regra 2', 'só U+2800', '\u2800', DIGITE],
  ['regra 2', 'só U+200D', '\u200D', DIGITE],
  ['regra 2', 'só U+FE0F', '\uFE0F', DIGITE],
  ['regra 2', 'só U+E0041 (fora do plano básico)', '\u{E0041}', DIGITE],
  ['regra 2', 'mistura dos quatro grupos', '\u200B \u2800\u0301\u3000\u3164', DIGITE],
  ['regra 3', '41 letras', 'A'.repeat(41), LONGO],
  ['regra 3', '41 bandeiras (164 unidades)', BANDEIRA.repeat(41), LONGO],
  ['regra 3', '19 famílias (209 unidades)', FAMILIA.repeat(19), LONGO],
  ['regra 3', '201 unidades em 21 caracteres', `${FAMILIA.repeat(18)}Ana`, LONGO],
  ['regra 3', '201 unidades em 1 caractere', `a${'\u0301'.repeat(200)}`, LONGO],
  ...CONTROLES.map((n): [string, string, string, string] => ['regra 4', `${codigo(n)} no meio`, noMeio(n), NAO_ACEITO]),
  ...DIRECAO.map((n): [string, string, string, string] => ['regra 4', `${codigo(n)} no meio`, noMeio(n), NAO_ACEITO]),
  ['regra 4', 'só NUL (não está nos grupos da regra 2)', '\u0000', NAO_ACEITO],
  ['ordem', 'só U+202E → regra 2, não 4', '\u202E', DIGITE],
  ['ordem', 'só U+2066 → regra 2, não 4', '\u2066', DIGITE],
  ['ordem', '201 U+200B → regra 2, não 3', '\u200B'.repeat(201), DIGITE],
  ['ordem', '41 caracteres com tabulação → regra 3, não 4', `${'A'.repeat(20)}\t${'A'.repeat(20)}`, LONGO],
  ['ordem', '201 unidades com U+202E → regra 3, não 4', `${FAMILIA.repeat(18)}A\u202EB`, LONGO],
];

describe('C2: nomes recusados pelo servidor', () => {
  for (const [regra, rotulo, nome, mensagem] of RECUSADOS) {
    it(`C2 (${regra}): ${rotulo} → 400 NOME_INVALIDO, nada criado e convite não gasto`, async () => {
      const convite = await criarConvite();
      const antes = await retrato();
      const res = await opcoes(nome, convite);
      const corpo = await res.text();
      expect(res.status, corpo).toBe(400);
      expect(JSON.parse(corpo)).toMatchObject({ code: 'NOME_INVALIDO', message: mensagem });
      // O retrato inclui a tabela convite: usado_em e usado_por continuam nulos.
      expect(await retrato()).toEqual(antes);
    });
  }
});

const ACEITOS: [rotulo: string, nome: string][] = [
  ['40 letras', 'A'.repeat(40)],
  ['40 letras com espaços nas pontas', `   ${'A'.repeat(40)}   `],
  ['tabulação e quebra de linha só nas pontas', '\tAna\n'],
  ['40 bandeiras (160 unidades)', BANDEIRA.repeat(40)],
  ['uma família (U+200D no meio)', `Ana ${FAMILIA}`],
  ['18 famílias (198 unidades)', FAMILIA.repeat(18)],
  ['200 unidades em 20 caracteres', `${FAMILIA.repeat(18)}Zé`],
  ['200 unidades em 1 caractere', `a${'\u0301'.repeat(199)}`],
  ['acentos', 'João Antônio'],
  ['acentos decompostos', 'Joa\u0303o'],
  ['árabe', 'مريم'],
  ['hindi', 'प्रिया'],
  ['japonês', 'さくら 桜'],
  ['letra com U+200B e U+2800', 'A\u200B\u2800'],
  // Vizinhos das faixas da regra 4: a spec não os recusa.
  ...[0xa0, 0x200e, 0x200f, 0x2027, 0x202f, 0x2065, 0x206a].map((n): [string, string] => [
    `${codigo(n)} no meio (vizinho da regra 4)`,
    noMeio(n),
  ]),
];

describe('C2: nomes que continuam aceitos pelo servidor', () => {
  for (const [rotulo, nome] of ACEITOS) {
    it(`C2 (aceito): ${rotulo} → 200 com as opções de cadastro`, async () => {
      const res = await opcoes(nome, await criarConvite());
      const corpo = await res.text();
      expect(res.status, corpo).toBe(200);
      expect(JSON.parse(corpo)).toHaveProperty('challenge');
      // O servidor apara sozinho: aqui não há tela para fazer isso antes.
      expect(JSON.parse(corpo)).toMatchObject({ user: { name: nome.trim(), displayName: nome.trim() } });
    });
  }
});
