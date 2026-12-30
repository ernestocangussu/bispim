// Único acesso do Worker ao armazenamento dos anexos (hoje o Workers KV, binding ANEXOS). Trocar o KV por outro
// serviço muda só este arquivo. Chave = crypto.randomUUID(), valor = os bytes, sem metadados; nunca lista nem reescreve.

/** Resultado de `guardar`: gravado, bytes recebidos diferentes do esperado, ou falha do armazenamento. */
export type Guardado = 'ok' | 'tamanho_errado' | 'falha';

/**
 * Grava o corpo em fluxo, sem carregá-lo inteiro na memória e sem nenhum pedaço passar pelo JS: `pipeTo` de um fluxo
 * nativo (o corpo do pedido) para um FixedLengthStream (também nativo) é bombeado pelo runtime, fora do isolate, e o KV
 * lê o lado legível. O JS faz um número fixo de chamadas por envio; o CPU não cresce com o tamanho (C15).
 *
 * O FixedLengthStream confere o tamanho: bytes a mais fazem a escrita falhar (o tubo rejeita); bytes a menos fazem o
 * fechamento falhar. O tubo usa `preventClose` e o fechamento é feito aqui, porque a falha do fechamento automático do
 * `pipeTo` não chega à promessa do tubo (código do workerd). Em toda falha o lado legível dá erro, o put falha e o KV
 * não grava o valor.
 *
 * Classificação: se o put falha, o tubo é abortado com um motivo próprio (solta o tubo, que pode estar esperando o KV
 * ler). Tubo rejeitado com esse motivo = o KV parou primeiro (`falha`); outra falha do tubo ou do fechamento, ou o put
 * recusado pela contagem do FixedLengthStream, veio da entrada (`tamanho_errado`). Toda promessa tem dono.
 */
export async function guardar(
  kv: KVNamespace,
  chave: string,
  corpo: ReadableStream<Uint8Array>,
  tamanho: number,
): Promise<Guardado> {
  const ponte = new FixedLengthStream(tamanho);
  const parar = new AbortController();
  const motivo = new Error('anexos: o KV parou de ler');
  const tubo = (async (): Promise<'ok' | 'entrada' | 'kv'> => {
    try {
      await corpo.pipeTo(ponte.writable, { preventClose: true, signal: parar.signal });
    } catch (erro) {
      return erro === motivo ? 'kv' : 'entrada';
    }
    try {
      await ponte.writable.close();
    } catch (erro) {
      return erro === motivo ? 'kv' : 'entrada';
    }
    return 'ok';
  })();

  let gravou = false;
  let erroPut: unknown;
  try {
    await kv.put(chave, ponte.readable);
    gravou = true;
  } catch (erro) {
    erroPut = erro;
    // O KV parou: solta o tubo (preso numa escrita) ou o fechamento (preso esperando leitura).
    parar.abort(motivo);
    ponte.writable.abort(motivo).catch(() => undefined);
  }
  const fim = await tubo;
  if (fim === 'entrada') return 'tamanho_errado';
  // Corpo que termina antes do Content-Length pode fechar o tubo sem erro e chegar ao put só como a recusa do
  // runtime à contagem de bytes (visto no Miniflare). Só a mensagem distingue isso de uma falha do KV; se o texto
  // mudar, a resposta vira 503 em vez de 400, e nada é gravado do mesmo jeito.
  if (!gravou && erroPut instanceof Error && /FixedLengthStream/.test(erroPut.message)) return 'tamanho_errado';
  if (gravou) return 'ok';
  console.error('anexos: falha ao guardar', erroPut);
  return 'falha';
}

/** Grava arquivos pequenos, já na memória. false: algum falhou, e os outros podem ter sido gravados. */
export async function guardarBytes(kv: KVNamespace, arquivos: readonly [string, ArrayBuffer][]): Promise<boolean> {
  const resultados = await Promise.allSettled(arquivos.map(([chave, bytes]) => kv.put(chave, bytes)));
  const falha = resultados.find((r) => r.status === 'rejected');
  if (falha) console.error('anexos: falha ao guardar', falha.reason);
  return !falha;
}

/** Bytes do arquivo em fluxo; null se a chave não está no KV ou se a leitura falhou. */
export async function ler(kv: KVNamespace, chave: string): Promise<ReadableStream | null> {
  try {
    return await kv.get(chave, 'stream');
  } catch (erro) {
    console.error('anexos: falha ao ler', erro);
    return null;
  }
}

/** Apaga as chaves, todas tentadas; as falhas vão para o log e nunca viram erro (o arquivo fica órfão e invisível). */
export async function apagar(kv: KVNamespace, chaves: readonly string[]): Promise<void> {
  const resultados = await Promise.allSettled(chaves.map((chave) => kv.delete(chave)));
  const falhas = resultados.filter((r) => r.status === 'rejected');
  if (falhas.length > 0) {
    console.error(`anexos: ${falhas.length} de ${chaves.length} chaves não foram apagadas`, falhas[0]!.reason);
  }
}
