import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// F12, PR 3b, C26: nenhum teste, no Mac ou no CI, chama o Transitous de verdade. O endereço real está no wrangler.jsonc, e
// todo servidor de teste precisa trocá-lo.

const RAIZ = path.resolve(import.meta.dirname, '../..');
const ler = (f: string) => readFileSync(path.join(RAIZ, f), 'utf8');
const { scripts } = JSON.parse(ler('package.json')) as { scripts: Record<string, string> };

interface Ambiente {
  vars?: Record<string, unknown>;
  secrets?: { required?: string[] };
}
const config = ts.parseConfigFileTextToJson('wrangler.jsonc', ler('wrangler.jsonc')).config as Ambiente & {
  env: { teste: Ambiente };
};

describe('C26: configuração do Transitous', () => {
  it('Interface: TRANSITOUS_URL nos dois ambientes; REPOSITORIO_URL é segredo opcional, fora de vars e dos obrigatórios', () => {
    for (const a of [config, config.env.teste]) {
      expect(a.vars!.TRANSITOUS_URL).toBe('https://api.transitous.org');
      expect(Object.keys(a.vars!)).not.toContain('REPOSITORIO_URL');
      expect(a.secrets!.required).not.toContain('REPOSITORIO_URL');
    }
  });

  it('C26: todo servidor que o Playwright abre com o Wrangler aponta para esta máquina', () => {
    const comandos = [...ler('playwright.config.ts').matchAll(/servidor\('npm run ([\w:]+)'/g)].map((m) => m[1]!);
    expect(comandos).toEqual(['e2e:server', 'e2e:server:teste']);
    for (const nome of comandos) {
      const valores = [...scripts[nome]!.matchAll(/--var TRANSITOUS_URL:(\S*)/g)].map((m) => m[1]);
      expect(valores, nome).toEqual(['http://localhost:8793']);
      // O endereço do repositório de verdade também não vai a lugar nenhum.
      expect(scripts[nome], nome).toMatch(/--var REPOSITORIO_URL:https:\/\/\S+\.test(\s|$)/);
    }
  });

  it('C26: o Vitest troca o endereço por um que não existe', () => {
    const vitest = ler('vitest.config.ts');
    expect(vitest).toMatch(/TRANSITOUS_URL: TRANSITOUS_FALSO/);
    expect(vitest).toContain("TRANSITOUS_FALSO = 'http://transitous.falso.test'");
  });

  it('C26: o CI só roda os testes por esses comandos e não define o endereço', () => {
    expect(scripts['test:e2e']).toBe('playwright test');
    expect(scripts['test:unit']).toBe('vite build && vitest run');
    for (const f of readdirSync(path.join(RAIZ, '.github/workflows'))) {
      const ci = ler(`.github/workflows/${f}`);
      expect(ci, f).not.toMatch(/transitous/i);
      expect(ci, f).not.toMatch(/wrangler (dev|deploy)|npm run (dev|deploy)|BASE_URL/);
    }
    for (const f of ['vitest.config.ts', 'playwright.config.ts', 'package.json'])
      expect(ler(f), f).not.toContain('transitous.org');
  });
});
