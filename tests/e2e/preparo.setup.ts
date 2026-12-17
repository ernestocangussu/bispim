import { arquivoDoBanco, expect, TEM_BANCO, test } from './helpers';

// Projeto "preparo": todos os projetos dependem dele, e o projeto serial `chromium-passkey-banco` é o seu
// teardown. Assim os testes que escrevem no banco no meio do teste rodam sozinhos, depois de todos os
// outros terminarem (passando ou não). Ver playwright.config.ts e helpers.prepararBanco.
test('preparo: banco dos testes acessível', () => {
  test.skip(!TEM_BANCO, 'sem banco local com BASE_URL externo');
  expect(arquivoDoBanco()).toBeDefined();
});
