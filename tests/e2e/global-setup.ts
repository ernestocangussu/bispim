import { codificacaoDoFormato, convitePorToken, gerarConvitePeloComando, prepararBanco, TEM_BANCO } from './helpers';
import { avisoDoAtraso } from './i01-atraso';

/**
 * Roda uma vez por execução, depois de o servidor de testes subir e antes de qualquer teste:
 * 1. gera um convite pelo comando oficial e guarda a codificação do hash que ele gravou (E2E_HASH_COD,
 *    herdado pelos workers);
 * 2. prepara o banco (reservatório de convites e gatilhos do C13) numa única transação, para os testes
 *    não escreverem no banco enquanto o servidor atende outros testes (ver helpers.prepararBanco).
 */
export default async function globalSetup() {
  const aviso = avisoDoAtraso(process.env);
  if (aviso) console.log(aviso);
  if (!TEM_BANCO) return;
  const c = await gerarConvitePeloComando();
  const linha = await convitePorToken(c.token);
  if (!linha) throw new Error('global-setup: o comando convite não gravou o hash do token no banco dos testes');
  const cod = codificacaoDoFormato(linha.token_hash);
  process.env.E2E_HASH_COD = cod;
  await prepararBanco(cod, 1500, 100);
}
