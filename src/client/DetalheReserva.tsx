import { useState } from 'react';
import { textos } from '../shared/textos';
import { AnexosNoIphone } from './AnexosNoIphone';
import type { PessoaReserva, Reserva } from './api';
import { Camada } from './camadas';
import { ComoChegar } from './ComoChegar';
import { DadosDoTransporte } from './DadosDoTransporte';
import { duracaoDaReserva } from './datas';
import { pontasDaReserva } from './horarioReserva';
import { Icone } from './icones';
import { Botao, useMensagens, useVivo } from './ui';

const tr = textos.reservas;

/** Origem e destino, ou o único dos dois que há. null sem nenhum. */
export const trajetoDe = (r: Pick<Reserva, 'origem' | 'destino'>) =>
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

interface Props {
  reserva: Reserva;
  conta: string;
  viagemId: string;
  tentativas: Map<string, number>;
  reler: () => Promise<unknown>;
  aoFechar: () => void;
}

/** Folha com tudo de uma reserva, só para ler. Os anexos abrem por cima dela. */
export function DetalheReserva({ reserva: r, aoFechar, ...anexos }: Props) {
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

        <ComoChegar reserva={r} emLinha />

        <DadosDoTransporte reserva={r} emLinha />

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
          <AnexosNoIphone {...anexos} reservaId={r.id} anexos={r.anexos} />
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
