import { ALHEIA, CASOS, RECUSAS, VIAGEM, VOO_DO_POST, VOO_GRAVADO, type Caso } from '../unit/i09-casos';
import { linkDoLugar, MundoF03 } from './f03-tela-apoio';
import { expect, test } from './helpers';

// P315 (F12, C10): a regra das datas da viagem no servidor falso das telas (f03-tela-apoio.ts) obedece à mesma tabela da
// função (tests/scripts/i09-datas.test.ts) e da API (tests/unit/i09-api.test.ts), pelos mesmos pedidos. Sem página.

test.beforeEach(({ page: _ }, info) => {
  test.skip(info.project.name !== 'desktop', 'sem tela: roda uma vez só');
});

const LONDRES = 'Europe/London';
const em = (local: string, fuso = LONDRES) => ({ local, fuso });
const comLink = (tipo: string) =>
  ['hospedagem', 'restaurante', 'atracao', 'evento'].includes(tipo)
    ? { mapsLink: linkDoLugar('Museu', 12.3456, -45.6789) }
    : {};

function mundo(viagem: Caso['viagem']) {
  const m = new MundoF03();
  const p = {
    ana: m.pessoa('Ana'),
    autor: m.pessoa('Autor'),
    outro: m.pessoa('Outro'),
    estranho: m.pessoa('Estranho'),
  };
  const v = m.viagem({ criador: p.ana, outros: [p.autor, p.outro], ...viagem });
  m.entrarComo(p.autor);
  return { m, p, v, url: `/api/viagens/${v.id}/reservas` };
}

test('C10/P315: as datas presas à viagem: todos os casos da tabela comum, pelo POST e pelo PATCH do servidor falso', () => {
  expect(CASOS.length).toBeGreaterThan(80);
  const obtido = CASOS.map((c) => {
    const { m, p, v, url } = mundo(c.viagem);
    const { nova: n, gravada: g } = c;
    let r;
    if (g) {
      const { id, versao } = m.reserva(v, p.autor, {
        tipo: g.tipo,
        inicio: em(g.inicio),
        ...(g.fim === null ? {} : { fim: em(g.fim) }),
        ...comLink(g.tipo),
      });
      // Só o que muda, como em i09-api.test.ts.
      r = m.responder('PATCH', `${url}/${id}`, {
        versao,
        ...(n.tipo === g.tipo ? {} : { tipo: n.tipo, ...comLink(n.tipo) }),
        ...(n.inicio === g.inicio ? {} : { inicio: em(n.inicio) }),
        ...(n.fim === g.fim ? {} : { fim: n.fim === null ? null : em(n.fim) }),
      });
    } else
      r = m.responder('POST', url, {
        tipo: n.tipo,
        titulo: 'Caso',
        inicio: em(n.inicio, c.fusoInicio),
        fim: n.fim === null ? null : em(n.fim, c.fusoFim),
        ...comLink(n.tipo),
      });
    return [c.nome, r!.status, r!.status < 300 ? null : r!.json];
  });
  expect(obtido).toEqual(
    CASOS.map((c) => [c.nome, c.esperado ? 400 : c.gravada ? 200 : 201, c.esperado && { erro: c.esperado }]),
  );
});

test('C10/P315: a ordem das recusas: todos os casos da tabela comum, sem gravar nada', () => {
  const { m, p, v, url } = mundo(VIAGEM);
  const { id, versao } = m.reserva(v, p.autor, VOO_GRAVADO);
  const antes = structuredClone(m.reservas);
  const obtido = RECUSAS.map((x) => {
    m.entrarComo(p[x.quem]);
    const corpo = { ...x.corpo, ...(x.corpo.pessoas === ALHEIA ? { pessoas: [p.estranho.id] } : {}) };
    const r =
      x.metodo === 'POST'
        ? m.responder('POST', url, { ...VOO_DO_POST, ...corpo })
        : m.responder('PATCH', `${url}/${id}`, { versao: x.velha ? versao - 1 : versao, ...corpo });
    expect(m.reservas, x.nome).toEqual(antes);
    return [`${x.metodo} ${x.nome}`, r!.status, r!.json];
  });
  expect(obtido).toEqual(RECUSAS.map((x) => [`${x.metodo} ${x.nome}`, x.esperado[0], { erro: x.esperado[1] }]));
});
