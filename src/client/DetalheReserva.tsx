import { useState } from 'react';
import { textos } from '../shared/textos';
import type { PessoaReserva, Reserva } from './api';
import { Camada } from './camadas';
import { duracaoDaReserva } from './datas';
import { pontasDaReserva } from './horarioReserva';
import { Icone } from './icones';
import { Botao, useMensagens, useVivo } from './ui';

const tr = textos.reservas;

/** Origem e destino, ou o único dos dois que há. null sem nenhum. */
export const trajetoDe = (r: Reserva) =>
  r.origem && r.destino ? tr.trajeto(r.origem, r.destino) : (r.origem ?? r.destino);

export const nomeNaReserva = (p: PessoaReserva) => (p.ativo ? p.nome : tr.exMembro(p.nome));

function Localizador({ codigo }: { codigo: string }) {
  const { erro } = useMensagens();
  const vivo = useVivo();
  const [copiado, setCopiado] = useState(false);

  // Direto no toque: o iPhone só libera a área de transferência a partir dele.
  async function copiar() {
    setCopiado(false);
    erro(null);
    try {
      await navigator.clipboard.writeText(codigo);
      setCopiado(true);
    } catch {
      if (vivo.current) erro(textos.erros.naoCopiouLocalizador);
    }
  }

  return (
    <section className="cartao localizador">
      <div>
        <h4 className="mini">{tr.localizadorRotulo}</h4>
        <p>{codigo}</p>
      </div>
      <Botao
        tipo="suave"
        curto
        icone={copiado ? 'check' : 'copy'}
        data-testid="copiar-localizador"
        aria-label={copiado ? undefined : tr.copiarLocalizador}
        onClick={() => void copiar()}
      >
        {copiado ? tr.copiado : tr.copiar}
      </Botao>
    </section>
  );
}

/** Folha com tudo de uma reserva, só para ler. Os anexos são listados; abri-los no iPhone ainda não existe. */
export function DetalheReserva({ reserva: r, aoFechar }: { reserva: Reserva; aoFechar: () => void }) {
  const trajeto = trajetoDe(r);
  const pontas = pontasDaReserva(r);
  const duracao = duracaoDaReserva(r);
  return (
    <Camada
      tipo="folha"
      titulo={tr.tipos[r.tipo]}
      testid="detalhe-reserva"
      testidFechar="fechar-detalhe"
      noEndereco
      alca
      aoFechar={aoFechar}
    >
      <div className="pilha-curta detalhe">
        <header>
          <h3 className="serifa">{r.titulo}</h3>
          {trajeto && <p className="leve">{trajeto}</p>}
        </header>

        {r.localizador && <Localizador key={r.localizador} codigo={r.localizador} />}

        <section className="cartao">
          <div className="horarios">
            <dl>
              {pontas.map((p) => (
                <div key={p.rotulo}>
                  <dt className="mini">{p.rotulo}</dt>
                  <dd>
                    <span className="hora">
                      {p.hora}
                      {p.sigla && (
                        <>
                          {' '}
                          <small>{p.sigla}</small>
                        </>
                      )}
                    </span>
                    <span className="leve block">{p.dia}</span>
                  </dd>
                </div>
              ))}
            </dl>
            {pontas.length > 1 && <Icone nome="arrow-right" />}
          </div>
          {duracao && <p className="mini duracao">{tr.duracao(duracao)}</p>}
        </section>

        <section className="cartao">
          <h4 className="mini">{tr.anexos.titulo}</h4>
          {r.anexos.length === 0 ? (
            <p>{tr.anexos.nenhum}</p>
          ) : (
            <>
              <ul className="arquivos">
                {r.anexos.map((a) => (
                  <li key={a.id} data-testid={`anexo-${a.id}`}>
                    <Icone nome="file-text" />
                    <p>
                      {a.nome} <span className="mini block">{tr.anexos.tamanho(a.tamanho)}</span>
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mini">{tr.anexos.soNoComputador}</p>
            </>
          )}
        </section>

        <section className="cartao pilha-curta">
          <div>
            <h4 className="mini">{tr.paraQuem}</h4>
            <p>{r.pessoas.length === 0 ? tr.grupoInteiro : r.pessoas.map(nomeNaReserva).join(', ')}</p>
          </div>
          {r.detalhes && (
            <div>
              <h4 className="mini">{tr.detalhes}</h4>
              <p className="whitespace-pre-wrap">{r.detalhes}</p>
            </div>
          )}
          <p className="mini">{tr.cadastradaPor(nomeNaReserva(r.criadoPor))}</p>
        </section>
      </div>
    </Camada>
  );
}
