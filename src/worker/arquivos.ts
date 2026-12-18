// Único acesso do Worker ao armazenamento dos anexos (hoje o Workers KV, binding ANEXOS). Trocar o KV por outro
// serviço muda só este arquivo. Chave = crypto.randomUUID(), valor = os bytes, sem metadados; nunca lista nem reescreve.

/** Resultado de `guardar`: gravado, bytes recebidos diferentes do esperado, ou falha do armazenamento. */
export type Guardado = 'ok' | 'tamanho_errado' | 'falha';

/**
 * Grava o corpo em fluxo, sem carregá-lo inteiro na memória. Os bytes são copiados à mão para um FixedLengthStream
 * (nativo do runtime) e contados no caminho: com bytes a mais, o pedaço excedente é recusado; com bytes a menos ou
 * fluxo cortado, o fechamento é recusado. Nos dois casos o put falha e o KV não grava o valor.
 *
 * Nenhum erro é lançado dentro de um TransformStream em JS: lá, o erro rejeitava promessas internas do runtime que
 * ninguém observava ("Uncaught (in promise)"). Aqui toda promessa tem dono.
 */
export async function guardar(
  kv: KVNamespace,
  chave: string,
  corpo: ReadableStream<Uint8Array>,
  tamanho: number,
): Promise<Guardado> {
  const ponte = new FixedLengthStream(tamanho);
  const escritor = ponte.writable.getWriter();
  const leitor = corpo.getReader();
  const calar = (): void => {
    escritor.closed.catch(() => undefined);
    escritor.ready.catch(() => undefined);
    leitor.closed.catch(() => undefined);
  };
  calar();

  let tamanhoErrado = false;
  const bomba = (async (): Promise<void> => {
    let recebidos = 0;
    try {
      for (;;) {
        const { done, value } = await leitor.read();
        if (done) break;
        recebidos += value.byteLength;
        if (recebidos > tamanho) {
          tamanhoErrado = true;
          leitor.cancel().catch(() => undefined);
          // Bytes a mais: o FixedLengthStream recusa este pedaço e o put falha.
          await escritor.write(value).catch(() => undefined);
          break;
        }
        await escritor.write(value);
      }
      if (recebidos !== tamanho) tamanhoErrado = true;
    } catch {
      // Fluxo de entrada cortado ou KV desistiu de ler: o put abaixo falha e decide a resposta.
    }
    // Fecha sempre, sem abort: com bytes a menos o FixedLengthStream recusa o fechamento e o put falha.
    await escritor.close().catch(() => undefined);
  })();

  let gravou = false;
  let erroPut: unknown;
  try {
    await kv.put(chave, ponte.readable);
    gravou = true;
  } catch (erro) {
    erroPut = erro;
    // O KV parou de ler: libera a bomba, que pode estar esperando um write.
    await Promise.allSettled([escritor.abort(erro), leitor.cancel(erro)]);
    calar();
  }
  await bomba;
  if (tamanhoErrado) return 'tamanho_errado';
  if (gravou) return 'ok';
  console.error('anexos: falha ao guardar', erroPut);
  return 'falha';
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
