import { expect, it, vi } from 'vitest';

// I15, PR 1: a função pura `gravacaoIncerta` (Interface da spec): depois de qual resposta a uma gravação o app não sabe se o
// servidor gravou. Com tela: tests/e2e/i15-erro-500.spec.ts.

// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
const CAMINHO = '../../src/client/api.ts';
const local = { hash: '', href: 'http://localhost/', pathname: '/', search: '', origin: 'http://localhost' };
vi.stubGlobal('window', { addEventListener: () => {}, location: local });
vi.stubGlobal('location', local);
const { gravacaoIncerta } = (await import(/* @vite-ignore */ CAMINHO)) as {
  gravacaoIncerta(status: number, codigo: string | null): boolean;
};
vi.unstubAllGlobals();

it.each([
  ['C1 a C5', 500, 'erro_interno'],
  ['C6', 502, null],
  ['C6', 500, null],
  ['C6', 503, null],
  ['C6', 504, null],
] as const)('%s: %i com código %s: não se sabe se gravou', (_, status, codigo) => {
  expect(gravacaoIncerta(status, codigo)).toBe(true);
});

it.each([
  [400, 'corpo_invalido'],
  [401, 'sem_sessao'],
  [403, 'sem_permissao'],
  [404, 'nao_encontrado'],
  [409, 'reserva_mudou'],
  [429, 'muitas_tentativas'],
  [503, 'falha_ao_guardar'],
  [503, 'busca_indisponivel'],
  [503, 'link_curto_indisponivel'],
  [503, 'sem_cotacao'],
  [507, 'espaco_esgotado'],
  // Recusa sem corpo do app: abaixo de 500 não gravou.
  [404, null],
  [429, null],
] as const)('C7: %i com código %s: recusa conhecida, não gravou', (status, codigo) => {
  expect(gravacaoIncerta(status, codigo)).toBe(false);
});
