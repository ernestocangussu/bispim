import { Icone, type NomeIcone } from './icones';
import type { TrechoNaTela } from './trechos';

const ICONES = { pe: 'walking', transporte: 'train-front' } as const satisfies Record<string, NomeIcone>;

/** Entre dois itens do dia: quanto se leva de um ao outro. Tocar abre a rota no Google Maps, fora do app. */
export function LinhaDoTrecho({
  trecho: { n, modo, texto, rotulo, link },
  dia,
}: {
  trecho: TrechoNaTela;
  dia: string;
}) {
  const testid = `trecho-${dia}-${n}`;
  const conteudo = (
    <>
      <Icone nome={modo ? ICONES[modo] : 'navigation'} />
      <span>{texto}</span>
    </>
  );
  return (
    <li className="trecho">
      {link ? (
        <a
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          // O Safari do Mac não leva o Tab a links por padrão.
          tabIndex={0}
          data-testid={testid}
          aria-label={rotulo}
        >
          {conteudo}
          <Icone nome="chevron-right" />
        </a>
      ) : (
        <p data-testid={testid}>{conteudo}</p>
      )}
    </li>
  );
}
