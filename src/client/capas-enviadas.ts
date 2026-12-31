/**
 * A capa que vale no servidor (`deAgora`; null: a foto padrão) é uma das que esta tela enviou? Um envio pode ter valido
 * sem a resposta chegar: aí não foi outra tela que trocou a capa.
 */
export function ehCapaEnviada(deAgora: string | null | undefined, enviadas: readonly string[]): deAgora is string {
  return typeof deAgora === 'string' && enviadas.includes(deAgora);
}
