import type { Page } from '@playwright/test';

/**
 * Começa com "Guardar neste iPhone" desligada no aparelho (F20, C14): sem ela, 3 s depois da primeira leitura o app relê as
 * viagens e baixa os anexos, e isso entra nas contagens de pedidos e gasta as falhas de uma vez só. Só para o teste, fora da F20,
 * que conta pedidos ou usa falha única. Chame antes de abrir a página.
 *
 * Cria o banco do app antes dele, com a mesma versão e as mesmas tabelas; f20-guardar.spec.ts confere que são iguais às do app.
 */
export const semFundo = (page: Page) =>
  page.addInitScript(() => {
    try {
      const r = indexedDB.open('bispim-guardados', 1);
      r.onupgradeneeded = () => {
        const dono = r.result.createObjectStore('dono');
        r.result.createObjectStore('viagens', { keyPath: 'id' });
        r.result.createObjectStore('anexos', { keyPath: 'id' });
        dono.put(true, 'desligado');
      };
      r.onsuccess = () => r.result.close();
    } catch {
      // about:blank não tem banco.
    }
  });
