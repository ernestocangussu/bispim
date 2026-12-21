import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// F17, PR 2: seção Configuração da spec, lida no wrangler.jsonc, no package.json e no vitest.config.ts.

const RAIZ = path.resolve(import.meta.dirname, '../..');
const ler = (f: string) => readFileSync(path.join(RAIZ, f), 'utf8');

interface Ambiente {
  vars?: Record<string, unknown>;
  secrets?: { required?: string[] };
  ratelimits?: { name: string; simple: { limit: number; period: number } }[];
}
const config = ts.parseConfigFileTextToJson('wrangler.jsonc', ler('wrangler.jsonc')).config as Ambiente & {
  env: Record<string, Ambiente>;
};
const teste = config.env.teste!;
const URL_REAL = 'https://aerodatabox.p.rapidapi.com';

describe('Configuração: busca de voo', () => {
  it('Configuração: AERODATABOX_URL é a da RapidAPI; VOO_BUSCAS_MES 180 na produção e 15 no teste, somando menos de 200', () => {
    expect(config.vars).toMatchObject({ AERODATABOX_URL: URL_REAL, VOO_BUSCAS_MES: 180 });
    expect(teste.vars).toMatchObject({ AERODATABOX_URL: URL_REAL, VOO_BUSCAS_MES: 15 });
    expect(Number(config.vars!.VOO_BUSCAS_MES) + Number(teste.vars!.VOO_BUSCAS_MES)).toBeLessThan(200);
  });

  it('Configuração: AERODATABOX_KEY é segredo opcional (fora de secrets.required) e nunca vai em vars', () => {
    for (const a of [config, teste]) {
      expect(a.secrets?.required ?? []).not.toContain('AERODATABOX_KEY');
      expect(Object.keys(a.vars ?? {})).not.toContain('AERODATABOX_KEY');
    }
  });

  it('C14/Configuração: LIMITE_VOOS de 10 por minuto nos dois ambientes', () => {
    for (const a of [config, teste])
      expect(a.ratelimits?.find((r) => r.name === 'LIMITE_VOOS')?.simple).toEqual({ limit: 10, period: 60 });
  });

  it('Configuração: testes e CI usam servidor falso, nunca a API real', () => {
    const { scripts } = JSON.parse(ler('package.json')) as { scripts: Record<string, string> };
    for (const nome of ['e2e:server', 'e2e:server:teste']) {
      expect(scripts[nome], nome).toContain('--var AERODATABOX_URL:http://localhost:8790');
      expect(scripts[nome], nome).not.toContain('rapidapi');
    }
    const vitest = ler('vitest.config.ts');
    expect(vitest).toMatch(/AERODATABOX_URL: AERODATABOX_FALSO/);
    expect(vitest).toContain("'http://aerodatabox.falso.test'");
    expect(ler('playwright.config.ts')).toContain("servidor('node tests/e2e/aerodatabox-falso.ts', 8790)");
  });
});
