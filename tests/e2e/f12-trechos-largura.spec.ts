import { naOrdem } from './f12-apoio';
import {
  abrirTrechos,
  DIA_CHEIO,
  diaCheio,
  diaDe,
  linhas as linhasDoDia,
  simularTempos,
  telaDe,
} from './f12-trechos-apoio';
import { alturasDosControles, conferirDentroDaTela } from './f14-tela-apoio';
import { contrastes, contrastesForaDaBarra } from './f16-contraste';
import { esperarParada } from './f16-navegar';
import { expect, test } from './helpers';

// F12, C18: as linhas entre os itens em 393 px (iphone-pro), 440 px (iphone-pro-max) e 899 px (desktop), com a letra em 100%
// e 125%, nos dois temas, sem e com o tempo de transporte (PR 3b: C19 e C26): nada cortado nem sobreposto, 44 px de toque e contraste. API simulada.

test.use({ serviceWorkers: 'block', timezoneId: 'America/Sao_Paulo' });

const LARGURAS: Record<string, number> = { 'iphone-pro': 393, 'iphone-pro-max': 440, desktop: 899 };

for (const tema of ['light', 'dark'] as const)
  for (const [letra, comTempo] of [
    [100, false],
    [125, false],
    [100, true],
    [125, true],
  ] as const)
    test(`${comTempo ? 'C19 e C26, com o tempo de transporte' : 'C18'}: tema ${tema === 'light' ? 'claro' : 'escuro'}, letra em ${letra}%: linhas inteiras, sem sobrepor, com 44 px e contraste`, async ({
      page,
    }, info) => {
      const tela = telaDe(info);
      const largura = LARGURAS[info.project.name]!;
      if (tela === 'iPhone') expect(page.viewportSize()!.width, 'largura do perfil').toBe(largura);
      await page.setViewportSize({ width: largura, height: 2400 });
      await page.emulateMedia({ colorScheme: tema });
      await abrirTrechos(page, tela, (c) => {
        diaCheio(c);
        // No topo do dia, uma hospedagem: a primeira linha fica entre ela e o primeiro item.
        c.reserva('hotel', 'hospedagem', [-1, '15:00'], {
          titulo: 'Hotel Exemplo',
          ponto: { lat: 12.2, lng: -45.6 },
          fim: [2, '11:00'],
        });
        for (const id of ['cafe', 'mirante']) c.m.lugarPorId(id)!.nome = 'W'.repeat(120);
        // Um tempo de três algarismos na linha do topo.
        if (comTempo) simularTempos(c.m, (par) => (par === 'hotel>praca' ? 125 : 35));
      });
      await naOrdem(page, diaDe(tela, 0), DIA_CHEIO);
      if (comTempo) {
        const textos = async () => (await linhasDoDia(page, diaDe(tela, 0))).map((l) => l[1]);
        await expect.poll(textos).toContain('cerca de 125 min de transporte');
        await expect.poll(textos).toContain('cerca de 35 min de transporte');
        await expect(page.getByTestId('credito-transitous').filter({ visible: true })).toBeVisible();
      }
      await page.evaluate((f) => {
        const raiz = document.documentElement;
        raiz.style.setProperty('font-size', `${parseFloat(getComputedStyle(raiz).fontSize) * f}px`, 'important');
      }, letra / 100);
      await esperarParada(page);

      const { ruins, linhas } = await page.evaluate(
        (dia) => {
          const ruins: string[] = [];
          const alvos = [
            ...document.querySelectorAll<HTMLElement>(
              `[data-testid="dia-${dia}"] :is([data-testid^="hospedagem-"], [data-testid^="reserva-"], [data-testid^="lugar-"], [data-testid^="trecho-"])`,
            ),
          ];
          const trechos = alvos.filter((e) => e.dataset.testid!.startsWith('trecho-'));
          for (const e of trechos) {
            const id = e.dataset.testid!;
            const r = e.getBoundingClientRect();
            if (r.height < 43.99) ruins.push(`${id}: ${r.height} px de altura`);
            for (const outro of alvos) {
              if (outro === e) continue;
              const o = outro.getBoundingClientRect();
              if (Math.min(r.bottom, o.bottom) - Math.max(r.top, o.top) > 0.5)
                ruins.push(`${id} sobre ${outro.dataset.testid}`);
            }
            const passo = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
            let textos = 0;
            while (passo.nextNode()) {
              const pai = passo.currentNode.parentElement!;
              if (!passo.currentNode.textContent!.trim() || pai.closest('.so-leitor')) continue;
              const f = document.createRange();
              f.selectNodeContents(passo.currentNode);
              for (const c of f.getClientRects()) {
                if (c.width <= 1) continue;
                textos++;
                if (
                  c.left < r.left - 0.5 ||
                  c.right > r.right + 0.5 ||
                  c.top < r.top - 0.5 ||
                  c.bottom > r.bottom + 0.5
                )
                  ruins.push(`${id}: texto fora da linha`);
                for (const s of e.querySelectorAll('svg')) {
                  const i = s.getBoundingClientRect();
                  if (Math.min(i.right, c.right) - Math.max(i.left, c.left) > 0.5)
                    ruins.push(`${id}: ícone sobre o texto`);
                }
              }
            }
            if (textos === 0) ruins.push(`${id}: sem texto à vista`);
            if (e.scrollWidth > e.clientWidth + 1) ruins.push(`${id}: cortado`);
          }
          return { ruins, linhas: trechos.length };
        },
        diaDe(tela, 0),
      );
      expect(ruins).toEqual([]);
      expect(linhas, 'com a da hospedagem').toBe(8);

      await conferirDentroDaTela(page, 'Roteiro com trechos');
      expect((await alturasDosControles(page)).filter((a) => a.altura < 43.99)).toEqual([]);
      const medidas = await (tela === 'iPhone' ? contrastesForaDaBarra(page) : contrastes(page));
      expect(medidas.length).toBeGreaterThanOrEqual(10);
      expect(medidas.filter((x) => x.ratio < x.minimo).map((x) => `${x.o}: ${x.ratio} ${x.cor} em ${x.fundo}`)).toEqual(
        [],
      );
    });
