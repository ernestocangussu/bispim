import { textos } from '../shared/textos';
import type { Lugar, Viagem } from './api';
import { ComoChegar } from './ComoChegar';
import { CreditoOsm } from './CreditoOsm';
import { diaPorExtenso } from './datas';
import { HorarioDoLugar } from './HorarioDoLugar';
import { Icone, IconeDoLugar } from './icones';
import {
  algumHorario,
  blocoDe,
  foraDaViagem,
  horarioDoLugar,
  lugaresPorDia,
  textoDoHorario,
  type Periodo,
} from './lugares';
import { NotaDoLugar } from './NotaDoLugar';
import { caminhoDaSecao } from './rota';
import { Link } from './ui';

const t = textos.lugares;

/** Um lugar numa lista: o nome abre o lugar no Google Maps; ao lado, a rota até ele. `dia` null: "Para visitar". */
export function LinhaDoLugar({ lugar: l, dia }: { lugar: Lugar; dia: string | null }) {
  const bloco = blocoDe(dia);
  const faixas = horarioDoLugar(l, dia);
  return (
    <li data-testid={`lugar-${l.id}-${bloco}`} className="linha-lugar">
      <IconeDoLugar tipo={l.tipoLugar} testid={`tipo-lugar-${l.id}-${bloco}`} />
      <div className="lugar-e-rota">
        <a
          href={l.mapsLink}
          target="_blank"
          rel="noopener noreferrer"
          // O Safari do Mac não leva o Tab a links por padrão.
          tabIndex={0}
          data-testid="ver-no-maps"
          // Substitui o texto do link para quem ouve a tela: por isso leva também o horário.
          aria-label={faixas ? t.verNoMapsComHorario(l.nome, textoDoHorario(faixas)) : t.verNoMapsO(l.nome)}
          className="linha"
        >
          <span className="linha-texto">
            <span className="linha-titulo">{l.nome}</span>
            <HorarioDoLugar lugar={l} dia={dia} />
            <span className="linha-sub">
              <Icone nome="map-pin" />
              {t.verNoMaps}
            </span>
          </span>
        </a>
        <ComoChegar
          reserva={{ tipo: 'atracao', titulo: l.nome, origem: l.nome, ponto: l.ponto, lugarMaps: l.lugarMaps }}
        />
        <NotaDoLugar lugar={l} dia={dia} />
      </div>
    </li>
  );
}

/**
 * Aba Lugares do iPhone (F10): "Para visitar" e um bloco por dia. As linhas são só para ler: adicionar e mudar são na
 * seção Lugares do `/admin`, que o link do alto abre.
 */
export function LugaresNoIphone({
  viagem,
  lugares,
}: {
  viagem: Periodo & Pick<Viagem, 'id' | 'papel'>;
  lugares: Lugar[];
}) {
  const editar = (
    <Link
      para={caminhoDaSecao(viagem.id, 'lugares', true)}
      data-testid="editar-lugares"
      className="bt bt-suave bt-largo"
      foco
    >
      <Icone nome="plus" />
      {viagem.papel === 'criador' ? t.adicionarOuEditar : t.adicionar}
    </Link>
  );
  if (lugares.length === 0) {
    return (
      <div data-testid="sem-lugares" className="nada">
        <Icone nome="map-pin" />
        <p className="nada-titulo">{t.nenhumNoIphone}</p>
        {editar}
      </div>
    );
  }
  const blocos = lugaresPorDia(lugares).map(({ dia, lugares: doBloco }) => {
    const bloco = blocoDe(dia);
    const id = `titulo-lugares-${bloco}`;
    return (
      <section key={bloco} data-testid={`lugares-${bloco}`} aria-labelledby={id}>
        <h3 id={id} className="titulo-secao titulo-bloco titulo-do-dia">
          {dia === null ? t.paraVisitar : diaPorExtenso(dia)}
        </h3>
        {dia !== null && foraDaViagem(dia, viagem) && <p className="leve nota-do-bloco">{t.foraDaViagem}</p>}
        {doBloco.length === 0 ? (
          <p className="leve nota-do-bloco">{t.nadaParaVisitar}</p>
        ) : (
          <ul className="grupo linhas">
            {doBloco.map((l) => (
              <LinhaDoLugar key={l.id} lugar={l} dia={dia} />
            ))}
          </ul>
        )}
      </section>
    );
  });
  return (
    <>
      {editar}
      {blocos}
      <CreditoOsm lugares={lugares} comHorario={algumHorario(lugares)} />
    </>
  );
}
