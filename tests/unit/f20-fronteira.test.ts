import { beforeAll, describe, expect, it } from 'vitest';

// F20, PR 3a (C29), sem tela: se uma resposta sobre a sessão, ou uma lista, ainda vale, pela hora em que foi pedida.

const TIPOS = ['mesma-conta', 'outra-conta', 'sem-sessao', 'listas'] as const;
type Tipo = (typeof TIPOS)[number];
type RespostaVale = (
  pedidaEm: number | null,
  fronteira: { em: number; saindo: boolean } | null,
  tipo: Tipo,
  agora: number,
) => boolean;
// Caminho numa variável: o tsconfig destes testes não aceita o código da tela, e o TypeScript não o segue assim.
const caminho = '../../src/client/guardados';
let respostaVale: RespostaVale;
beforeAll(async () => {
  ({ respostaVale } = (await import(caminho)) as { respostaVale: RespostaVale });
});

const S = 1000;
const EM = Date.UTC(2027, 5, 15, 12);
const AGORA = EM + 3600 * S;
/** Os tipos que têm carência depois de um Sair sem resposta. */
const COM_CARENCIA: Tipo[] = ['mesma-conta', 'listas'];

describe.each(TIPOS)('C29: respostaVale, %s', (tipo) => {
  const comCarencia = COM_CARENCIA.includes(tipo);

  it.each([
    ['1 ms antes', -1, false],
    ['na mesma hora', 0, false],
    ['1 ms depois', 1, true],
    ['1 min antes', -60 * S, false],
    ['1 min depois', 60 * S, true],
  ])('C29: sem saída em aberto, pedida %s da fronteira: %i ms → %s', (_, ms, vale) => {
    expect(respostaVale(EM + ms, { em: EM, saindo: false }, tipo, AGORA)).toBe(vale);
  });

  it.each([
    ['antes', -1, false],
    ['na mesma hora', 0, false],
    ['1 ms depois', 1, !comCarencia],
    ['29 s depois', 29 * S, !comCarencia],
    // Interpretação do dev, na spec: com exatamente 30 s ainda não vale.
    ['30 s depois', 30 * S, !comCarencia],
    ['31 s depois', 31 * S, true],
  ])('C29: com Sair sem resposta, pedida %s: %i ms → %s', (_, ms, vale) => {
    expect(respostaVale(EM + ms, { em: EM, saindo: true }, tipo, AGORA)).toBe(vale);
  });

  it('C29: a carência conta a hora do pedido, e não a da chegada', () => {
    expect(respostaVale(EM + 29 * S, { em: EM, saindo: true }, tipo, EM + 29 * S)).toBe(!comCarencia);
    expect(respostaVale(EM + 29 * S, { em: EM, saindo: true }, tipo, EM + 300 * S)).toBe(!comCarencia);
  });

  it.each([
    ['sem fronteira', null],
    ['com fronteira', { em: EM, saindo: false }],
    ['com Sair sem resposta', { em: EM, saindo: true }],
  ])('C29: hora desconhecida, %s: não vale', (_, fronteira) => {
    expect(respostaVale(null, fronteira, tipo, AGORA)).toBe(false);
  });

  it.each([
    ['sem fronteira', null],
    ['com fronteira', { em: EM, saindo: false }],
    ['com Sair sem resposta', { em: EM, saindo: true }],
  ])('C29: pedida no futuro (o relógio voltou), %s: não vale; pedida agora, vale', (_, fronteira) => {
    expect(respostaVale(AGORA + 1, fronteira, tipo, AGORA)).toBe(false);
    expect(respostaVale(AGORA + 3600 * S, fronteira, tipo, AGORA)).toBe(false);
    expect(respostaVale(AGORA, fronteira, tipo, AGORA)).toBe(true);
  });

  it('C29: sem fronteira: vale', () => {
    expect(respostaVale(EM, null, tipo, AGORA)).toBe(true);
  });
});
