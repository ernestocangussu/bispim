import { expect, it } from 'vitest';

// I14, PR 2 (K2, P549): "a capa de agora é uma das que esta tela enviou?", sem tela. Na tela: tests/e2e/i14-capa.spec.ts.

// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
const caminho = '../../src/client/capas-enviadas';
const { ehCapaEnviada } = (await import(/* @vite-ignore */ caminho)) as {
  ehCapaEnviada: (deAgora: string | null | undefined, enviadas: readonly string[]) => boolean;
};

it.each([
  ['a única enviada', 'a', ['a'], true],
  ['a primeira de três enviadas', 'a', ['a', 'b', 'c'], true],
  ['a última de três enviadas', 'c', ['a', 'b', 'c'], true],
  ['a de outra pessoa', 'x', ['a', 'b'], false],
  ['nenhuma enviada', 'a', [], false],
  ['sem capa', null, ['a'], false],
  ['versão antiga do servidor, sem o campo', undefined, ['a'], false],
  ['parte do id de uma enviada', 'capa-1', ['capa-10'], false],
  ['id vazio', '', ['a'], false],
])('K2: %s', (_, deAgora, enviadas, esperado) => {
  const copia = [...enviadas];
  expect(ehCapaEnviada(deAgora, enviadas)).toBe(esperado);
  expect(enviadas, 'a lista não muda').toEqual(copia);
});
