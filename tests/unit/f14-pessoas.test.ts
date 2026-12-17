import { env } from 'cloudflare:test';
import { expect, it } from 'vitest';
import { textos } from '../../src/shared/textos';
import { comDono, conta, entrarPor, exigir, Pessoa, semMudar } from './f14-apoio';

// F14, "Nome das pessoas" (C20 a C23), pela API.

const usuario = (id: string) =>
  env.DB.prepare('SELECT * FROM "user" WHERE id = ?').bind(id).first<Record<string, unknown>>();
const semNome = (u: Record<string, unknown> | null) => ({ ...u, name: '', updated_at: 0 });

it('C20: trocar o próprio nome → vale em /api/me e na lista de membros no pedido seguinte; sessão e passkey continuam', async () => {
  const ana = new Pessoa();
  ana.id = await ana.criarConta('Ana');
  const criador = await conta('Criador');
  const viagem = await criador.criarViagem();
  await entrarPor(criador, viagem, ana);
  const antes = await usuario(ana.id);

  const r = await ana.pedir('PATCH', '/api/me', { nome: '  Ana Júlia 🇧🇷 ' });
  expect([r.status, r.json]).toEqual([200, { id: ana.id, nome: 'Ana Júlia 🇧🇷' }]);
  expect(await ana.eu()).toEqual({ status: 200, id: ana.id, nome: 'Ana Júlia 🇧🇷' });
  expect((await criador.abrir(viagem)).json!.membros).toContainEqual({
    id: ana.id,
    nome: 'Ana Júlia 🇧🇷',
    papel: 'membro',
  });
  expect(semNome(await usuario(ana.id))).toEqual(semNome(antes));
  const outro = new Pessoa();
  expect((await outro.entrar(ana.passkeys[0])).status).toBe(200);
  expect((await outro.eu()).nome).toBe('Ana Júlia 🇧🇷');
});

it('C21: o dono lista as contas e troca o nome de outra pessoa, sem mudar mais nada nela', async () => {
  const [dono, ana, bruno] = [await conta('Dono'), await conta('Ana'), await conta('Bruno')];
  dono.enviar = comDono(dono.id);
  const lista = await dono.pedir('GET', '/api/pessoas');
  expect(lista.status).toBe(200);
  for (const p of [dono, ana, bruno]) expect(lista.json).toContainEqual({ id: p.id, nome: p.nome });

  const [antesAna, antesBruno] = [await usuario(ana.id), await usuario(bruno.id)];
  const r = await dono.pedir('PATCH', `/api/pessoas/${ana.id}`, { nome: ' Aninha ' });
  expect([r.status, r.json]).toEqual([200, { id: ana.id, nome: 'Aninha' }]);
  expect(await ana.eu()).toEqual({ status: 200, id: ana.id, nome: 'Aninha' });
  expect(semNome(await usuario(ana.id))).toEqual(semNome(antesAna));
  expect(await usuario(bruno.id)).toEqual(antesBruno);
  expect((await dono.pedir('PATCH', '/api/me', { nome: 'Dono 2' })).status).toBe(200);

  exigir(
    await semMudar(() => dono.pedir('PATCH', '/api/pessoas/nao-existe', { nome: 'X' })),
    404,
    'nao_encontrado',
    'conta que não existe',
  );
});

it('C22: quem não é dono recebe 404, inclusive o criador de viagem com a pessoa; sem DONO_ID, todos; sem sessão, 401', async () => {
  const [dono, criador, ana] = [await conta('Dono'), await conta('Criador'), await conta('Ana')];
  await entrarPor(criador, await criador.criarViagem(), ana);
  const sem = new Pessoa();
  for (const [rotulo, enviar, quem] of [
    ['com DONO_ID', comDono(dono.id), [criador, ana]],
    ['sem DONO_ID', sem.enviar, [dono, criador, ana]],
    ['DONO_ID vazio', comDono(''), [dono, ana]],
  ] as const) {
    for (const p of quem) {
      p.enviar = enviar;
      const onde = `${rotulo}, ${p.nome}`;
      exigir(await p.pedir('GET', '/api/pessoas'), 404, 'nao_encontrado', onde);
      // O corpo inválido também: quem não é dono recebe 404 antes da conferência do corpo.
      for (const corpo of [{ nome: 'Invasor' }, { nome: '' }, '{'])
        for (const alvo of [ana.id, p.id, 'nao-existe'])
          exigir(
            await semMudar(() => p.pedir('PATCH', `/api/pessoas/${alvo}`, corpo), onde),
            404,
            'nao_encontrado',
            onde,
          );
    }
    sem.enviar = enviar;
    exigir(await sem.pedir('GET', '/api/pessoas'), 401, 'sem_sessao', rotulo);
    exigir(
      await semMudar(() => sem.pedir('PATCH', `/api/pessoas/${ana.id}`, { nome: 'X' })),
      401,
      'sem_sessao',
      rotulo,
    );
  }
  exigir(await semMudar(() => new Pessoa().pedir('PATCH', '/api/me', { nome: 'X' })), 401, 'sem_sessao');
});

it('C23: nome inválido ou campo a mais → 400 nas duas rotas, com a mensagem da F00, e nada muda', async () => {
  const [dono, ana] = [await conta('Dono'), await conta('Ana')];
  dono.enviar = comDono(dono.id);
  for (const [p, rota] of [
    [ana, '/api/me'],
    [dono, `/api/pessoas/${ana.id}`],
  ] as const) {
    for (const [nome, mensagem] of [
      ['   ', textos.nome.vazio],
      ['a'.repeat(41), textos.nome.longoDemais(40)],
      ['Ana\nMaria', textos.nome.naoAceito],
    ]) {
      const r = await semMudar(() => p.pedir('PATCH', rota, { nome }), rota);
      expect([r.status, r.json], rota).toEqual([400, { erro: 'nome_invalido', mensagem }]);
    }
    for (const corpo of [{ nome: 'Ana', email: 'a@exemplo.test' }, { nome: 'Ana', id: dono.id }, '[]', '{'])
      expect((await semMudar(() => p.pedir('PATCH', rota, corpo), rota)).status, JSON.stringify(corpo)).toBe(400);
  }
});

it('C14: trocar nome com Origin de outro site → 403, nada gravado', async () => {
  const dono = await conta('Dono');
  dono.enviar = comDono(dono.id);
  for (const rota of ['/api/me', `/api/pessoas/${dono.id}`])
    for (const Origin of ['https://invasor.exemplo.test', null])
      exigir(
        await semMudar(() => dono.pedir('PATCH', rota, { nome: 'X' }, { Origin })),
        403,
        'origem_invalida',
        `${rota} ${Origin}`,
      );
});
