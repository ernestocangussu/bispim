// O que dizer de um arquivo enviado (F16, PR 3e, D31 e D33). A lista da API não diz qual envio criou cada anexo, nem o
// conteúdo dele: a conta é feita pelo nome, pelo tamanho e pelo que já se conhecia quando o envio começou.

/** Um anexo, como a lista o mostra. */
export interface AnexoNaLista {
  id: string;
  nome: string;
  tamanho: number;
}

/** Um envio que começou. */
export interface Envio {
  arquivo: { name: string; size: number };
  /** Os anexos que não são dele: os conhecidos quando começou e os que se soube depois que são outros. */
  antes: ReadonlySet<string>;
}

/**
 * `gravou`: o servidor confirmou. `recusado`: o app respondeu que não. `incompleto`: a conexão caiu, ou a pessoa cancelou,
 * antes de o arquivo sair inteiro. `incerto`: saiu inteiro, e a resposta se perdeu ou não diz se gravou. `de-novo`: ainda
 * não saiu; é o mesmo arquivo de um envio que acabou sem resposta.
 */
export type FimDoEnvio = 'gravou' | 'recusado' | 'incompleto' | 'incerto' | 'de-novo';

/**
 * `confira`: pode ter entrado. `igual`: há um de mesmo nome e tamanho que pode ser ele ou outro. `enviar`: só para
 * `de-novo`.
 */
export type Decisao = 'anexado' | 'nao-salvo' | 'confira' | 'igual' | 'enviar';

const igualA = ({ arquivo, antes }: Envio, a: AnexoNaLista) =>
  !antes.has(a.id) && a.nome === arquivo.name && a.tamanho === arquivo.size;

/** Os anexos da lista que podem ser este envio. */
export const podemSer = (envio: Envio, lista: readonly AnexoNaLista[]) => lista.filter((a) => igualA(envio, a));

/**
 * `lista`: os anexos da reserva, lidos depois do fim; null se não deu para ler. `outros`: os outros envios da mesma reserva
 * que acabaram sem resposta.
 */
export function decidirEnvio(
  envio: Envio,
  fim: FimDoEnvio,
  lista: readonly AnexoNaLista[] | null,
  outros: readonly Envio[] = [],
): Decisao {
  if (fim === 'gravou') return 'anexado';
  if (fim === 'recusado') return 'nao-salvo';
  if (!lista) return 'confira';
  const iguais = podemSer(envio, lista);
  if (iguais.length === 0) return fim === 'de-novo' ? 'enviar' : fim === 'incompleto' ? 'nao-salvo' : 'confira';
  if (fim === 'de-novo') return 'igual';
  // Cada um dos outros pode ter posto um destes.
  const disputam = outros.filter(({ arquivo, antes }) => podemSer({ arquivo, antes }, iguais).length > 0);
  return iguais.length > disputam.length ? 'anexado' : 'igual';
}
