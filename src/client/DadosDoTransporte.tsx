import { textos } from '../shared/textos';
import { camposDoTipo, linkDeTelefone, rotuloCurto, rotulosDoTipo } from '../shared/transporte';
import type { Reserva } from './api';
import { AtribuicaoDoVoo } from './BuscaDeVoo';
import { Icone } from './icones';

const tr = textos.reservas;

/** Empresa e número que o tipo usa e estão preenchidos, com o rótulo do tipo (sem a nota entre parênteses). */
function linhas(r: Reserva) {
  const campos = camposDoTipo(r.tipo);
  const rotulos = rotulosDoTipo(r.tipo);
  return (['empresa', 'numero'] as const)
    .filter((c) => campos.includes(c) && r[c])
    .map((c) => ({ campo: c, rotulo: rotuloCurto(rotulos[c] ?? ''), valor: r[c]! }));
}

/** Telefone do traslado: link `tel:` se o número serve; senão, só o texto. */
function telefoneDe(r: Reserva) {
  const texto = camposDoTipo(r.tipo).includes('telefone') ? r.telefone : null;
  return texto ? { texto, link: linkDeTelefone(texto) } : null;
}

/**
 * Dados de transporte da reserva (F17): empresa, número e telefone, nos campos que o tipo usa. No iPhone (`emLinha`),
 * um cartão e a linha de ligar, como "Como chegar"; no computador, linhas de texto e um botão.
 */
export function DadosDoTransporte({ reserva: r, emLinha = false }: { reserva: Reserva; emLinha?: boolean }) {
  const dados = linhas(r);
  const telefone = telefoneDe(r);
  if (dados.length === 0 && !telefone) return null;
  // Voo com número: a atribuição da AeroDataBox, mesmo que a pessoa tenha digitado (mais simples que guardar a origem).
  const atribuicao = r.tipo === 'voo' && dados.some((d) => d.campo === 'numero') ? <AtribuicaoDoVoo /> : null;

  const ligar = telefone?.link
    ? {
        href: telefone.link,
        // O Safari do Mac não leva o Tab a links por padrão.
        tabIndex: 0,
        'data-testid': 'ligar',
        'aria-label': tr.ligarPara(telefone.texto),
      }
    : null;

  if (!emLinha) {
    return (
      <>
        {dados.map((d) => (
          <p key={d.campo}>
            {`${d.rotulo}: `}
            <span data-testid={`detalhe-${d.campo}`}>{d.valor}</span>
          </p>
        ))}
        {telefone &&
          (ligar ? (
            // Rótulo antes do valor, como empresa e número (esclarecimento 5).
            <div className="acoes com-rotulo">
              <span>{`${tr.telefone}:`}</span>
              <a {...ligar} className="bt bt-suave">
                <Icone nome="phone" />
                <span>{telefone.texto}</span>
              </a>
            </div>
          ) : (
            <p>{`${tr.telefone}: ${telefone.texto}`}</p>
          ))}
        {atribuicao}
      </>
    );
  }

  return (
    <>
      {dados.length > 0 && (
        <section className="cartao">
          <dl className="pilha-curta">
            {dados.map((d) => (
              <div key={d.campo}>
                <dt className="mini">{d.rotulo}</dt>
                <dd data-testid={`detalhe-${d.campo}`}>{d.valor}</dd>
              </div>
            ))}
          </dl>
          {atribuicao}
        </section>
      )}
      {telefone && (
        <div className="grupo">
          {ligar ? (
            <a {...ligar} className="linha">
              <span className="ladrilho tipo-convite">
                <Icone nome="phone" />
              </span>
              <span className="linha-texto">
                <span className="mini block">{tr.telefone}</span>
                <span className="linha-titulo">{telefone.texto}</span>
              </span>
              <Icone nome="chevron-right" />
            </a>
          ) : (
            <p className="linha">
              <span className="linha-texto">
                <span className="mini block">{tr.telefone}</span>
                <span className="linha-titulo">{telefone.texto}</span>
              </span>
            </p>
          )}
        </div>
      )}
    </>
  );
}
