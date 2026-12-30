import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { exigir, pessoa } from './f03-apoio';
import { entrarPor, type Pessoa } from './f14-apoio';
import {
  apagar,
  cena,
  corpo,
  corpoDe,
  type Dados,
  dia,
  dupla,
  editar,
  G,
  type Gasto,
  gravarCotacao,
  lancar,
  ler,
  mudar,
  nadaMuda,
  pedirVersoes,
  postar,
  sair,
  type Tirado,
  umGasto,
  versoes,
  voltar,
} from './f05-apoio';
import { corpoAcerto, marcar, saldos } from './f05-acertos-apoio';

// F05, PR 3, pela API: o histórico de um gasto e quem foi tirado dele (G27, G29), com a privacidade de cada resposta (G8).

vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => {
  await env.DB.prepare('DELETE FROM cotacao').run();
});

const inteira = (r: Resposta) => ({
  status: r.status,
  texto: r.texto,
  cabecalhos: [...r.cabecalhos].filter(([k]) => !/^(date|x-request-id|cf-ray|server-timing)$/.test(k)).sort(),
});
const dados = (g: Gasto): Dados => {
  const { pagador, descricao, dia, moeda, valor, moedaTotal, total, taxaDia, informado, partes } = g;
  return { pagador, descricao, dia, moeda, valor, moedaTotal, total, taxaDia, informado, partes };
};
const pausa = () => new Promise((ok) => setTimeout(ok, 5));
const nomes = (l: { nome: string }[]) => l.map((p) => p.nome).sort();
/** Troca por "#" os UUIDs e os horários em ms, que mudam a cada rodada e podem conter por acaso o número procurado. */
const semIdsNemHoras = (texto: string) =>
  texto.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '#').replace(/\b1[7-9]\d{11}\b/g, '#');

describe('G27: o histórico', () => {
  it('G27 e G29: da mais nova à mais antiga, com quem, quando, a ação e o antes e depois inteiros', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia(), 837_180, 6_123_450, dia(-1));
    const euro = { moeda: 'EUR', valor: 5000, total: 4186, pagador: beto.id };
    const antes = Date.now();
    const g1 = await lancar(ana, viagem, [ana, beto], euro);
    expect(await versoes(ana, viagem, g1.id)).toEqual({ pessoas: [], versoes: [] });
    const g2 = await editar(ana, viagem, g1, { valor: 6000, total: 5100, informado: true });
    exigir(await apagar(beto, viagem, g1.id, g2.rev), 204);
    exigir(await voltar(ana, viagem, g1.id, g2.rev + 1), 200);
    const v = await versoes(beto, viagem, g1.id);
    const em = expect.any(Number) as number;
    expect(v.versoes).toEqual([
      { rev: g1.rev + 2, acao: 'restaurou', por: ana.id, em, antes: dados(g2), depois: dados(g2) },
      { rev: g1.rev + 1, acao: 'excluiu', por: beto.id, em, antes: dados(g2), depois: dados(g2) },
      { rev: g1.rev, acao: 'editou', por: ana.id, em, antes: dados(g1), depois: dados(g2) },
    ]);
    const ems = v.versoes.map((x) => x.em);
    expect(ems).toEqual([...ems].sort((a, b) => b - a));
    expect(Math.min(...ems)).toBeGreaterThanOrEqual(antes - 1000);
    expect(Math.max(...ems)).toBeLessThanOrEqual(Date.now() + 1000);
    expect([...v.pessoas].sort((a, b) => a.nome.localeCompare(b.nome))).toEqual([
      { id: ana.id, nome: 'Ana' },
      { id: beto.id, nome: 'Beto' },
    ]);
    expect(await versoes(ana, viagem, g1.id)).toEqual(v);
  });

  it('G27: o histórico continua à vista com o gasto excluído, e com ex-membro citado pelo nome', async () => {
    const { viagem, ana, beto } = await dupla();
    const g = await lancar(ana, viagem, [ana, beto]);
    const g2 = await editar(ana, viagem, g, { pessoas: [ana.id] });
    exigir(await apagar(ana, viagem, g.id, g2.rev), 204);
    await sair(viagem, beto);
    const v = await versoes(ana, viagem, g.id);
    expect(v.versoes.map((x) => x.acao)).toEqual(['excluiu', 'editou']);
    expect(nomes(v.pessoas)).toEqual(['Ana', 'Beto']);
  });

  it('G27: só as versões em que a pessoa estava; "antes" e "depois" nulos na entrada e na saída; nada do meio, nem os nomes', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const g1 = await lancar(ana, viagem, [ana, beto, caio], { valor: 900 });
    // Tira o Caio e, na mesma mudança, põe a Duda e troca o texto.
    const g2 = await editar(ana, viagem, g1, { pessoas: [ana.id, beto.id, duda.id], descricao: 'Segredo um.' });
    const g3 = await editar(ana, viagem, g2, { descricao: 'Segredo dois.', valor: 777, total: 777 });
    // Põe o Caio de volta; a Duda sai na mesma mudança.
    const g4 = await editar(ana, viagem, g3, {
      pessoas: [ana.id, caio.id],
      descricao: 'Jantar',
      valor: 800,
      total: 800,
    });
    const g5 = await editar(ana, viagem, g4, { valor: 600, total: 600 });
    const r = await pedirVersoes(caio, viagem, g1.id);
    exigir(r, 200);
    const v = r.json as unknown as Awaited<ReturnType<typeof versoes>>;
    // A resposta inteira (P531): um campo a mais, em qualquer nível, aparece aqui.
    const daAna = { acao: 'editou', por: ana.id, em: expect.any(Number) as number };
    expect({ ...v, pessoas: [...v.pessoas].sort((a, b) => a.nome.localeCompare(b.nome)) }).toEqual({
      pessoas: [ana, beto, caio].map((p) => ({ id: p.id, nome: p.nome })),
      versoes: [
        { ...daAna, rev: g4.rev, antes: dados(g4), depois: dados(g5) },
        { ...daAna, rev: g3.rev, antes: null, depois: dados(g4) },
        { ...daAna, rev: g1.rev, antes: dados(g1), depois: null },
      ],
    });
    // O Beto está na versão em que o Caio também estava; a Duda, só nas que ele não vê.
    expect(nomes(v.pessoas)).toEqual(['Ana', 'Beto', 'Caio']);
    for (const pista of ['Segredo', duda.id, 'Duda']) expect(r.texto.includes(pista), pista).toBe(false);
    expect(semIdsNemHoras(r.texto), 'o valor do meio, em qualquer campo').not.toContain('777');
    expect(Object.values(g3.partes), 'a parte de cada um na versão escondida').toEqual([259, 259, 259]);
    expect(semIdsNemHoras(r.texto), 'a parte do meio, em qualquer campo (P531)').not.toContain('259');

    // Quem esteve em todas vê todas.
    expect((await versoes(ana, viagem, g1.id)).versoes.map((x) => x.rev)).toEqual(
      [4, 3, 2, 1].map((n) => g1.rev + n - 1),
    );
    expect(nomes((await versoes(ana, viagem, g1.id)).pessoas)).toEqual(['Ana', 'Beto', 'Caio', 'Duda']);
    // Quem foi tirado no meio e não voltou: 404.
    for (const p of [beto, duda]) exigir(await pedirVersoes(p, viagem, g1.id), 404, 'nao_encontrado');
  });

  it('G27: quem entrou só depois não vê o que houve antes, nem quem saiu antes', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g1 = await lancar(ana, viagem, [ana, beto], { descricao: 'Segredo' });
    const g2 = await editar(ana, viagem, g1, { pessoas: [ana.id], descricao: 'Segredo dois' });
    const g3 = await editar(ana, viagem, g2, { pessoas: [ana.id, caio.id], descricao: 'Jantar' });
    const r = await pedirVersoes(caio, viagem, g1.id);
    exigir(r, 200);
    expect(r.json).toMatchObject({ versoes: [{ rev: g2.rev, antes: null, depois: dados(g3) }] });
    expect(nomes(r.json!.pessoas as { nome: string }[])).toEqual(['Ana', 'Caio']);
    for (const pista of ['Segredo', beto.id, 'Beto']) expect(r.texto.includes(pista), pista).toBe(false);
  });
});

describe('G27: quem foi tirado', () => {
  it('G27: a linha tem o papel e o valor que tinha, quem tirou e quando; e nada do que mudou junto ou depois', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    // O Beto divide; o Caio só paga.
    const g1 = await lancar(ana, viagem, [ana, beto], { pagador: caio.id, descricao: 'Jantar', valor: 900 });
    const antes = Date.now();
    const g2 = await editar(caio, viagem, g1, { pessoas: [ana.id], descricao: 'Segredo um', valor: 700, total: 700 });
    const lidoBeto = await ler(beto, viagem);
    const comum = { gastoId: g1.id, descricao: 'Jantar', dia: g1.dia, moeda: 'GBP', total: 900 };
    const em = expect.any(Number) as number;
    expect(lidoBeto.tirados).toEqual([
      { ...comum, por: caio.id, porNome: 'Caio', em, pagou: false, parte: g1.partes[beto.id] },
    ]);
    expect(lidoBeto.tirados[0]!.em).toBeGreaterThanOrEqual(antes - 1000);
    expect(lidoBeto.gastos).toEqual([]);
    expect(await saldos(beto, viagem), 'não muda saldo').toEqual({});

    const doBeto = async () => (await beto.pedir('GET', G(viagem))).texto;
    const texto = await doBeto();
    const g3 = await editar(ana, viagem, g2, {
      pagador: ana.id,
      pessoas: [ana.id, duda.id],
      descricao: 'Segredo dois',
    });
    exigir(await apagar(ana, viagem, g1.id, g3.rev), 204);
    exigir(await voltar(ana, viagem, g1.id, g3.rev + 1), 200);
    expect(await doBeto(), 'nada do que veio depois').toBe(texto);
    expect(texto).not.toContain('Segredo');

    expect((await ler(caio, viagem)).tirados).toEqual([
      { ...comum, por: ana.id, porNome: 'Ana', em, descricao: 'Segredo um', total: 700, pagou: true, parte: null },
    ]);
    for (const p of [ana, duda]) expect((await ler(p, viagem)).tirados).toEqual([]);
  });

  it('G27: num gasto convertido, a moeda e o total são os da divisão', async () => {
    const { viagem, ana, beto } = await dupla();
    await gravarCotacao(dia());
    const g = await lancar(ana, viagem, [ana, beto], { moeda: 'EUR', valor: 5000, total: 4186, pagador: beto.id });
    await editar(ana, viagem, g, { pagador: ana.id, pessoas: [ana.id], moedaGrupo: null, total: 5000 });
    expect((await ler(beto, viagem)).tirados).toMatchObject([{ moeda: 'GBP', total: 4186, pagou: true, parte: 2093 }]);
  });

  it('G27: a linha some se a pessoa volta; tirada de novo, vale a última versão em que estava', async () => {
    const { viagem, ana, beto } = await dupla();
    const g1 = await lancar(ana, viagem, [ana, beto], { descricao: 'Primeiro' });
    const sem = { pessoas: [ana.id] };
    const com = { pessoas: [ana.id, beto.id] };
    const g2 = await editar(ana, viagem, g1, sem);
    expect((await ler(beto, viagem)).tirados).toHaveLength(1);
    const g3 = await editar(ana, viagem, g2, { ...com, descricao: 'Segundo', valor: 600, total: 600 });
    expect((await ler(beto, viagem)).tirados).toEqual([]);
    expect((await ler(beto, viagem)).gastos).toHaveLength(1);
    // Excluído, continua sendo dele.
    exigir(await apagar(ana, viagem, g1.id, g3.rev), 204);
    expect((await ler(beto, viagem)).tirados).toEqual([]);
    exigir(await voltar(ana, viagem, g1.id, g3.rev + 1), 200);
    await editar(ana, viagem, await umGasto(ana, viagem, g1.id), sem);
    expect((await ler(beto, viagem)).tirados).toMatchObject([
      { gastoId: g1.id, descricao: 'Segundo', total: 600, parte: 300 },
    ]);
  });

  it('G27: no máximo 20, os mais recentes primeiro, pela hora em que a pessoa foi tirada', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const gastos: Gasto[] = [];
    for (let i = 0; i < 22; i++) gastos.push(await lancar(ana, viagem, [ana, beto, caio], { dia: dia(-i) }));
    // Tirado na ordem contrária à do lançamento; o primeiro a sair muda de novo no fim, e isso não o traz para cima.
    const ordem = [...gastos].reverse();
    let primeiro!: Gasto;
    for (const [i, g] of ordem.entries()) {
      const novo = await editar(ana, viagem, g, { pessoas: [ana.id, caio.id] });
      if (i === 0) primeiro = novo;
      await pausa();
    }
    await editar(ana, viagem, primeiro, { descricao: 'Mudou depois' });
    const { tirados } = await ler(beto, viagem);
    expect(tirados.map((t: Tirado) => t.gastoId)).toEqual(
      ordem
        .map((g) => g.id)
        .reverse()
        .slice(0, 20),
    );
  });

  it('G27: tirado por quem depois saiu da viagem: o nome continua; e quem saiu não lê nada', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const g = await lancar(caio, viagem, [caio, beto]);
    await editar(caio, viagem, g, { pessoas: [caio.id, ana.id] });
    await sair(viagem, caio);
    expect((await ler(beto, viagem)).tirados).toMatchObject([{ por: caio.id, porNome: 'Caio' }]);
    exigir(await caio.pedir('GET', G(viagem)), 404, 'nao_encontrado');
  });
});

describe('G8: o PR 3 não revela o que é alheio', () => {
  it('G8 e G27: quem foi tirado, quem nunca esteve e quem é de fora: 404 em toda rota, igual ao id que não existe', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const estranho = await pessoa('Estranho');
    const g = await lancar(beto, viagem, [beto, ana, caio], { pagador: ana.id });
    // A Ana, que criou a viagem e pagava, foi tirada pelo Beto.
    const vivo = await editar(beto, viagem, g, { pagador: beto.id, pessoas: [beto.id, caio.id] });
    const m1 = await lancar(beto, viagem, [beto, ana]);
    const morto = await editar(beto, viagem, m1, { pessoas: [beto.id, caio.id] });
    exigir(await apagar(beto, viagem, morto.id, morto.rev), 204);
    const nenhum = crypto.randomUUID();
    for (const p of [ana, duda, estranho])
      for (const [x, rev] of [
        [vivo, vivo.rev],
        [morto, morto.rev + 1],
      ] as const) {
        const meu = corpoDe(x, { pagador: p.id, pessoas: [p.id], rev });
        const rotas: [string, string, unknown][] = [
          ['PUT', '', meu],
          ['PUT', '', { ...meu, rev: 1 }],
          ['PUT', '', { ...meu, descricao: '' }],
          ['PUT', '', {}],
          ['DELETE', '', { rev }],
          ['POST', '/restaurar', { rev }],
          ['POST', '/restaurar', {}],
          ['GET', '/versoes', undefined],
          ['GET', '', undefined],
        ];
        for (const [m, fim, c] of rotas) {
          const pedir = (id: string) => p.pedir(m, `${G(viagem, id)}${fim}`, c);
          const [r, nada] = [await nadaMuda(() => pedir(x.id)), await pedir(nenhum)];
          const rotulo = `${p.nome} ${m} ${fim} ${JSON.stringify(c)?.slice(0, 80)}`;
          expect.soft(r.status, rotulo).toBe(404);
          expect.soft(inteira(r), rotulo).toEqual(inteira(nada));
        }
      }
    // Nem relançando com o mesmo id.
    const r = await nadaMuda(() => postar(ana, viagem, corpo(ana, [ana], { id: vivo.id })));
    expect([r.status, r.texto]).toEqual([409, '{"erro":"gasto_ja_salvo"}']);
  });

  it('G8: editar, excluir e restaurar um gasto alheio não muda nada do que os outros leem, nem a criadora', async () => {
    const c = await cena();
    const todos = [c.ana, c.beto, c.caio, c.duda];
    await lancar(c.ana, c.viagem, todos);
    const oQueLe = async (p: Pessoa) => [
      (await p.pedir('GET', G(c.viagem))).texto,
      (await p.abrir(c.viagem)).texto,
      (await p.pedir('GET', '/api/viagens')).texto,
    ];
    const g = await lancar(c.beto, c.viagem, [c.beto, c.caio]);
    const antes = [await oQueLe(c.ana), await oQueLe(c.duda)];
    const g2 = await editar(c.beto, c.viagem, g, { descricao: 'Segredo', valor: 7, total: 7 });
    exigir(await apagar(c.beto, c.viagem, g.id, g2.rev), 204);
    exigir(await voltar(c.beto, c.viagem, g.id, g2.rev + 1), 200);
    expect([await oQueLe(c.ana), await oQueLe(c.duda)]).toEqual(antes);
  });

  it('G8 e G10: ex-membro tirado, ou citado no histórico, não aparece em "pessoas" de quem não o vê', async () => {
    const { viagem, ana, beto, caio, duda } = await cena();
    const g = await lancar(ana, viagem, [ana, beto, caio]);
    await editar(ana, viagem, g, { pessoas: [ana.id, beto.id] });
    await sair(viagem, caio);
    for (const p of [beto, duda])
      expect(nomes((await ler(p, viagem)).pessoas), p.nome).toEqual(['Ana', 'Beto', 'Duda']);
    // Voltando à viagem, continua tirado do gasto.
    await entrarPor(ana, viagem, caio);
    expect((await ler(caio, viagem)).tirados).toHaveLength(1);
    exigir(await mudar(caio, viagem, g.id, corpoDe(g)), 404, 'nao_encontrado');
  });
});

it('P487 e G22: pagamento com ex-membro sem nenhum lançamento: saldo_mudou com zero; com quem nunca foi da viagem, 404', async () => {
  const { viagem, ana, beto, caio } = await cena();
  await sair(viagem, caio);
  const semMoeda = await nadaMuda(() => marcar(ana, viagem, corpoAcerto(caio, ana)));
  expect([semMoeda.status, semMoeda.json]).toEqual([409, { erro: 'saldo_mudou', divida: 0, moeda: null }]);
  await lancar(ana, viagem, [ana, beto]);
  for (const c of [corpoAcerto(caio, ana), corpoAcerto(ana, caio)]) {
    const r = await nadaMuda(() => marcar(ana, viagem, c));
    expect([r.status, r.json]).toEqual([409, { erro: 'saldo_mudou', divida: 0, moeda: 'GBP' }]);
  }
  const estranho = await pessoa('Estranho');
  exigir(await nadaMuda(() => marcar(ana, viagem, corpoAcerto(estranho, ana))), 404, 'nao_encontrado');
});
