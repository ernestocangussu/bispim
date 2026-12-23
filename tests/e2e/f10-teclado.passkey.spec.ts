import { percorrerNoTeclado } from './f10-apoio';
import { test } from './helpers';

// F10, C13: Lugares só com o teclado, com 1280 px e com 899 px (barra lateral atrás de um botão), no Chromium. No perfil
// desktop: f10-teclado.spec.ts. API simulada (o nome .passkey só escolhe o projeto do Chromium).

test.use({ serviceWorkers: 'block' });

for (const largura of [1280, 899])
  test.describe(`${largura} px`, () => {
    test.use({ viewport: { width: largura, height: 800 } });
    test(`C13: ${largura} px: adicionar, escolher os dias, renomear e excluir só com o teclado`, async ({ page }) => {
      test.setTimeout(60_000);
      await percorrerNoTeclado(page, 'Tab');
    });
  });
