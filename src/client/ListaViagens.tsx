import { Block } from 'konsta/react';
import { textos } from '../shared/textos';
import type { ResumoViagem } from './api';
import { formatarData, hojeLocal, separarViagens } from './datas';
import type { EstadoLista } from './useViagens';
import { caminhoDaViagem } from './rota';
import { Link } from './ui';

interface Props {
  estado: EstadoLista;
  admin: boolean;
  /** Viagem aberta, para marcá-la na lista. */
  selecionada?: string;
  aoTentarDeNovo: () => void;
}

function Grupo({
  titulo,
  viagens,
  admin,
  selecionada,
}: {
  titulo: string;
  viagens: ResumoViagem[];
  admin: boolean;
  selecionada?: string;
}) {
  if (viagens.length === 0) return null;
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-sm font-semibold uppercase text-gray-600">{titulo}</h2>
      <ul className="space-y-2">
        {viagens.map((v) => (
          <li key={v.id}>
            <Link
              para={caminhoDaViagem(v.id, admin)}
              selecionado={v.id === selecionada}
              data-testid={`viagem-${v.id}`}
              className={`block min-h-11 rounded-xl p-3 break-words ${v.id === selecionada ? 'bg-blue-100' : 'bg-white'}`}
            >
              <span className="block text-[17px] font-semibold">{v.nome}</span>
              <span className="block text-sm text-gray-700">
                {textos.viagens.periodo(formatarData(v.dataInicio), formatarData(v.dataFim))}
              </span>
              <span className="block text-sm text-gray-700">
                {textos.viagens.papel[v.papel]} · {textos.viagens.quantasPessoas(v.membros)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Próximas e em andamento primeiro, passadas depois. "Hoje" é o dia do aparelho. */
export function ListaViagens({ estado, admin, selecionada, aoTentarDeNovo }: Props) {
  if (estado.tipo === 'carregando') return <p className="text-base">{textos.viagens.carregando}</p>;
  if (estado.tipo === 'falhou') {
    return (
      <button type="button" className="min-h-11 rounded-xl bg-white px-4 text-base" onClick={aoTentarDeNovo}>
        {textos.viagens.tentarDeNovo}
      </button>
    );
  }
  const { proximas, passadas } = separarViagens(estado.viagens, hojeLocal());
  return (
    <div data-testid="lista-viagens" className="space-y-4">
      {estado.desatualizada && (
        <div data-testid="lista-desatualizada" role="status" className="space-y-2">
          <p className="text-base">{textos.viagens.desatualizada}</p>
          <button type="button" className="min-h-11 rounded-xl bg-white px-4 text-base" onClick={aoTentarDeNovo}>
            {textos.viagens.tentarDeNovo}
          </button>
        </div>
      )}
      {estado.viagens.length === 0 && (
        <Block className="!m-0">
          <p data-testid="sem-viagens" className="text-base">
            {textos.viagens.semViagens}
          </p>
        </Block>
      )}
      <Grupo titulo={textos.viagens.proximas} viagens={proximas} admin={admin} selecionada={selecionada} />
      <Grupo titulo={textos.viagens.passadas} viagens={passadas} admin={admin} selecionada={selecionada} />
    </div>
  );
}
