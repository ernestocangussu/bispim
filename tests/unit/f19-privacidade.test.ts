import { describe, expect, it, vi } from 'vitest';
import type { Resposta } from './aparelho';
import { exigir, pessoa, semSessao, V } from './f03-apoio';
import { comEnv, comNoMeio, emCadaPonto } from './f05-apoio';
import { entrarPor, type Pessoa } from './f14-apoio';
import {
  adicionar,
  apagar,
  C,
  cena,
  encherItens,
  estado,
  inteira,
  ler,
  LIMITE,
  marcar,
  mudar,
  nadaMuda,
  novo,
  pedirLista,
  pedirMarca,
  postar,
  sair,
  type Alcance,
} from './f19-apoio';

// F19, PR 1, pela API: C6 ("Só você vê") e C7 (ex-membro e estranho). Para quem não pode ver, a resposta inteira (código,
// corpo e cabeçalhos) tem de ser igual à de um id que não existe, em todas as rotas e com qualquer corpo.

vi.setConfig({ testTimeout: 60_000 });
const TEXTO = 'Segredo inventado';

/** Todo pedido sobre um item, com corpos certos e errados: uma ordem de conferências diferente também revelaria. */
const pedidos = (autor: string): [string, (p: Pessoa, viagem: string, id: string) => Promise<Resposta>][] => [
  ['marcar', (p, v, i) => pedirMarca(p, v, i, { marcada: true })],
  ['desmarcar', (p, v, i) => pedirMarca(p, v, i, { marcada: false })],
  ['desmarcar com o autor', (p, v, i) => pedirMarca(p, v, i, { marcada: false, de: autor })],
  ['desmarcar com quem pede', (p, v, i) => pedirMarca(p, v, i, { marcada: false, de: p.id })],
  ['marcar com corpo errado', (p, v, i) => pedirMarca(p, v, i, { marcada: 'sim' })],
  ['editar com o texto certo', (p, v, i) => mudar(p, v, i, 'Novo', TEXTO)],
  ['editar com o texto errado', (p, v, i) => mudar(p, v, i, 'Novo', 'Chute')],
  ['editar para o mesmo texto', (p, v, i) => mudar(p, v, i, TEXTO, 'Chute')],
  ['editar com texto vazio', (p, v, i) => mudar(p, v, i, '', TEXTO)],
  ['editar sem antes', (p, v, i) => mudar(p, v, i, 'Novo', undefined)],
  ['excluir', (p, v, i) => apagar(p, v, i)],
];
/** Os cinco que, com um id inexistente, a spec manda responder 404. */
const VALIDOS = ['marcar', 'desmarcar com o autor', 'editar com o texto certo', 'editar com o texto errado', 'excluir'];

async function igualAoInexistente(p: Pessoa, viagem: string, id: string, autor: string, rotulo: string) {
  for (const [nome, pedir] of pedidos(autor)) {
    const nada = inteira(await pedir(p, viagem, crypto.randomUUID()));
    if (VALIDOS.includes(nome)) expect(nada.status, `${rotulo}, ${nome}, id inexistente`).toBe(404);
    expect(inteira(await nadaMuda(() => pedir(p, viagem, id), `${rotulo}, ${nome}`)), `${rotulo}, ${nome}`).toEqual(
      nada,
    );
  }
}

describe('C6: "Só você vê"', () => {
  it('C6: para o criador da viagem e outro membro, o item não está na lista, e tudo responde como a um id inexistente', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const antes = [inteira(await pedirLista(ana, viagem)), inteira(await pedirLista(caio, viagem))];
    const [solto, marcado] = [await adicionar(beto, viagem, 'eu', TEXTO), await adicionar(beto, viagem, 'eu', TEXTO)];
    await marcar(beto, viagem, marcado);
    expect([inteira(await pedirLista(ana, viagem)), inteira(await pedirLista(caio, viagem))]).toEqual(antes);
    for (const p of [ana, caio])
      for (const id of [solto, marcado]) await igualAoInexistente(p, viagem, id, beto.id, p.nome);
    expect((await ler(beto, viagem)).map((i) => [i.texto, i.marcas])).toEqual([
      [TEXTO, []],
      [TEXTO, [beto.id]],
    ]);
  });

  it('C6: também para o ex-membro (outro ou o próprio autor), o estranho e depois de transferir a viagem', async () => {
    const { viagem, ana, beto, caio } = await cena();
    const id = await adicionar(beto, viagem, 'eu', TEXTO);
    await sair(viagem, caio);
    const estranho = await pessoa('Estranho');
    for (const p of [caio, estranho]) await igualAoInexistente(p, viagem, id, beto.id, p.nome);
    const duda = await entrarPor(ana, viagem, await pessoa('Duda'));
    exigir(await ana.transferir(viagem, duda.id), 200);
    for (const p of [ana, duda]) await igualAoInexistente(p, viagem, id, beto.id, `${p.nome}, viagem transferida`);
    await sair(viagem, beto);
    await igualAoInexistente(beto, viagem, id, beto.id, 'o autor, fora da viagem');
    expect(await ler(duda, viagem), 'o autor saiu').toEqual([]);
  });

  it('C6: nenhuma outra leitura da viagem muda nem traz o texto quando o item particular nasce, é marcado ou some', async () => {
    const { viagem, ana, beto } = await cena();
    const rotas = ['', '/checklist', '/reservas', '/lugares', '/ordem', '/trechos', '/gastos', '/convites'];
    const tudo = async () => {
      const r = [inteira(await ana.pedir('GET', '/api/viagens'))];
      for (const c of rotas) r.push(inteira(await ana.pedir('GET', `${V(viagem)}${c}`)));
      return r;
    };
    const antes = await tudo();
    expect(antes.map((r) => r.status)).toEqual(antes.map(() => 200));
    const id = await adicionar(beto, viagem, 'eu', TEXTO);
    expect(await tudo(), 'criado').toEqual(antes);
    await marcar(beto, viagem, id);
    expect(await tudo(), 'marcado').toEqual(antes);
    exigir(await apagar(beto, viagem, id), 204);
    expect(await tudo(), 'excluído').toEqual(antes);
  });

  it('C6 e C20: nem o teto revela: com 100 particulares do Beto, a Ana ainda chega a 100 do grupo e a 100 dela', async () => {
    const { viagem, ana, beto } = await cena();
    await encherItens(viagem, beto.id, 'eu', LIMITE);
    for (const a of ['cada', 'eu'] as const) {
      await encherItens(viagem, ana.id, a, LIMITE - 1);
      await adicionar(ana, viagem, a);
      exigir(await postar(ana, viagem, novo(a)), 409);
    }
  });

  it('C6: usar o id de um item particular alheio responde igual a usar o de um item comum', async () => {
    const { viagem, ana, beto } = await cena();
    const [particular, comum] = [
      await adicionar(beto, viagem, 'eu', TEXTO),
      await adicionar(beto, viagem, 'cada', TEXTO),
    ];
    for (const a of ['cada', 'eu'] as const) {
      const [x, y] = [particular, comum].map((id) => () => postar(ana, viagem, novo(a, TEXTO, id)));
      const r = inteira(await nadaMuda(x!));
      expect(r).toEqual(inteira(await nadaMuda(y!)));
      expect([r.status, r.texto]).toEqual([409, '{"erro":"item_ja_salvo"}']);
    }
  });
});

describe('C7: ex-membro e estranho', () => {
  it('C7: 404 em todas as rotas, igual ao de uma viagem que não existe, e nada gravado', async () => {
    const { viagem, beto, caio } = await cena();
    const ids: [Alcance, string][] = [];
    for (const a of ['cada', 'grupo', 'eu'] as const) {
      ids.push([a, await adicionar(beto, viagem, a, TEXTO)]);
      ids.push([a, await adicionar(caio, viagem, a, TEXTO)]);
    }
    await marcar(caio, viagem, ids[1]![1]);
    await sair(viagem, caio);
    const estranho = await pessoa('Estranho');
    const nenhuma = crypto.randomUUID();
    for (const p of [caio, estranho]) {
      for (const pedir of [
        (v: string) => pedirLista(p, v),
        ...(['cada', 'grupo', 'eu'] as const).map((a) => (v: string) => postar(p, v, novo(a))),
      ]) {
        const r = inteira(await nadaMuda(() => pedir(viagem), p.nome));
        expect(r.status).toBe(404);
        expect(r).toEqual(inteira(await pedir(nenhuma)));
      }
      for (const [a, id] of ids) await igualAoInexistente(p, viagem, id, beto.id, `${p.nome}, ${a}`);
    }
  });

  it('C7: sem sessão, 401 em todas as rotas, e nada gravado', async () => {
    const { viagem, ana } = await cena();
    const id = await adicionar(ana, viagem, 'cada', TEXTO);
    const sem = semSessao();
    exigir(await nadaMuda(() => pedirLista(sem, viagem)), 401);
    exigir(await nadaMuda(() => postar(sem, viagem, novo('cada'))), 401);
    exigir(await nadaMuda(() => pedirMarca(sem, viagem, id, { marcada: true })), 401);
    exigir(await nadaMuda(() => mudar(sem, viagem, id, 'Novo', TEXTO)), 401);
    exigir(await nadaMuda(() => apagar(sem, viagem, id)), 401);
  });

  it('C7 e borda: o item de uma viagem pedido por outra, em que a pessoa está: como um id inexistente', async () => {
    const { viagem, ana } = await cena();
    const outra = await ana.criarViagem('Serra');
    for (const a of ['cada', 'grupo', 'eu'] as const) {
      const id = await adicionar(ana, viagem, a, TEXTO);
      await igualAoInexistente(ana, outra, id, ana.id, `${a}, pela outra viagem`);
    }
  });

  it('C7: removido em qualquer ponto do meio do pedido: nada é gravado depois da remoção', async () => {
    const casos: [string, (p: Pessoa, v: string, id: string) => Promise<Resposta>][] = [
      ['adicionar', (p, v) => postar(p, v, novo('cada'))],
      ['adicionar só para si', (p, v) => postar(p, v, novo('eu'))],
      ['marcar', (p, v, i) => pedirMarca(p, v, i, { marcada: true })],
      ['editar', (p, v, i) => mudar(p, v, i, 'Novo', TEXTO)],
      ['excluir', (p, v, i) => apagar(p, v, i)],
    ];
    for (const [nome, pedir] of casos) {
      const vistos = new Set<number>();
      await emCadaPonto(async (n) => {
        const { viagem, ana, beto } = await cena();
        const id = await adicionar(beto, viagem, 'cada', TEXTO);
        let naSaida: Awaited<ReturnType<typeof estado>> | undefined;
        const { e, idas } = comNoMeio(n, async () => {
          exigir(await ana.remover(viagem, beto.id), 204);
          naSaida = await estado();
        });
        const r = await comEnv(beto, e, () => pedir(beto, viagem, id));
        vistos.add(r.status);
        if (naSaida) {
          const { item, marca } = await estado();
          expect({ item, marca }, `${nome}, ponto ${n}: ${r.status}`).toEqual({
            item: naSaida.item,
            marca: naSaida.marca,
          });
        }
        return idas();
      });
      expect([...vistos], nome).toContain(404);
    }
  });

  it('C7: a leitura não traz nada a quem foi removido em qualquer ponto do meio dela', async () => {
    await emCadaPonto(async (n) => {
      const { viagem, ana, beto } = await cena();
      await adicionar(ana, viagem, 'cada', TEXTO);
      const { e, idas } = comNoMeio(n, async () => exigir(await ana.remover(viagem, beto.id), 204));
      const r = await comEnv(beto, e, () => pedirLista(beto, viagem));
      const saiuAntesDoFim = idas() >= n;
      if (saiuAntesDoFim && r.status === 200) {
        expect(r.texto, `ponto ${n}`).not.toContain(TEXTO);
      } else if (saiuAntesDoFim) expect(r.status, `ponto ${n}`).toBe(404);
      return idas();
    });
  });

  it('C7: a rota sem o item (C) segue o mesmo caminho para id malformado', async () => {
    const { viagem, ana } = await cena();
    exigir(await nadaMuda(() => ana.pedir('DELETE', C(viagem, 'nao-e-uuid'))), 404);
  });
});
