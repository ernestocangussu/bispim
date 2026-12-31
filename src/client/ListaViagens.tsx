import { textos } from '../shared/textos';
import type { ResumoViagem } from './api';
import { formatarData, hojeLocal, periodoPorExtenso, separarViagens } from './datas';
import { Icone } from './icones';
import { caminhoDaSecao, caminhoDaViagem, type Secao } from './rota';
import { Botao, Link } from './ui';
import type { EstadoLista } from './useViagens';

interface Props {
  estado: EstadoLista;
  /** Na barra lateral do computador: linhas compactas, e as seções debaixo da viagem aberta. */
  admin: boolean;
  aberta?: { id: string; secao: Secao };
  /** Em "Suas viagens", no iPhone: a viagem aberta, e o que fecha a folha. Tocar na aberta só fecha. */
  troca?: { id: string; caminho: string; aoNavegar: () => void };
  aoTentarDeNovo: () => void;
}

const periodoDe = (v: ResumoViagem) => textos.viagens.periodo(formatarData(v.dataInicio), formatarData(v.dataFim));

/** Uma linha de "Suas viagens". */
function LinhaDeTroca({ viagem: v, troca }: { viagem: ResumoViagem; troca: NonNullable<Props['troca']> }) {
  const atual = troca.id === v.id;
  return (
    <Link
      para={atual ? troca.caminho : caminhoDaViagem(v.id, false)}
      atual={atual ? 'true' : undefined}
      aoNavegar={troca.aoNavegar}
      data-testid={`viagem-${v.id}`}
      className="linha"
    >
      <span className="linha-texto">
        <span className="linha-titulo">{v.nome}</span>
        <span className="linha-sub">{periodoPorExtenso(v.dataInicio, v.dataFim)}</span>
      </span>
      {atual && <Icone nome="check" />}
    </Link>
  );
}

function Cartao({ viagem: v }: { viagem: ResumoViagem }) {
  return (
    <Link para={caminhoDaViagem(v.id, false)} data-testid={`viagem-${v.id}`} className="cartao cartao-viagem">
      <span>
        <span className="serifa">{v.nome}</span>
        <span className="leve">{periodoDe(v)}</span>
        <span className="leve">
          {textos.viagens.papel[v.papel]} · {textos.viagens.quantasPessoas(v.membros)}
        </span>
      </span>
      <Icone nome="chevron-right" />
    </Link>
  );
}

const ICONE_DA_SECAO = {
  geral: 'grade',
  roteiro: 'route',
  reservas: 'tickets',
  lugares: 'map-pin',
  checklist: 'check-circle',
  gastos: 'wallet',
  grupo: 'users',
} as const;

function Linha({ viagem: v, aberta }: { viagem: ResumoViagem; aberta?: Secao }) {
  return (
    <>
      <Link
        para={caminhoDaViagem(v.id, true)}
        atual={aberta && 'true'}
        data-testid={`viagem-${v.id}`}
        className="lado-item lado-viagem"
      >
        <span>
          <span className="block font-semibold">{v.nome}</span>
          <span className="mini block">{periodoDe(v)}</span>
          <span className="mini block">
            {textos.viagens.papel[v.papel]} · {textos.viagens.quantasPessoas(v.membros)}
          </span>
        </span>
      </Link>
      {aberta && (
        <ul className="lado-secoes">
          {(['geral', 'roteiro', 'reservas', 'lugares', 'checklist', 'gastos', 'grupo'] as const).map((s) => (
            <li key={s}>
              <Link
                para={s === 'geral' ? caminhoDaViagem(v.id, true) : caminhoDaSecao(v.id, s, true)}
                atual={s === aberta ? 'page' : undefined}
                data-testid={`aba-${s}`}
                className="lado-item"
              >
                <Icone nome={ICONE_DA_SECAO[s]} />
                {textos.viagem.secoes[s]}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** Próximas e em andamento primeiro, passadas depois. "Hoje" é o dia do aparelho. */
export function ListaViagens({ estado, admin, aberta, troca, aoTentarDeNovo }: Props) {
  if (estado.tipo === 'carregando') return <p className="leve">{textos.viagens.carregando}</p>;
  const tentar = (
    <Botao tipo="suave" onClick={aoTentarDeNovo}>
      {textos.viagens.tentarDeNovo}
    </Botao>
  );
  if (estado.tipo === 'falhou') return tentar;
  const { proximas, passadas } = separarViagens(estado.viagens, hojeLocal());
  const grupos = [
    [textos.viagens.proximas, proximas],
    [textos.viagens.passadas, passadas],
  ] as const;
  return (
    <div data-testid="lista-viagens" className={admin ? 'pilha-curta' : 'pilha'}>
      {estado.desatualizada && (
        <div data-testid="lista-desatualizada" role="status" className="pilha-curta">
          <p>{textos.viagens.desatualizada}</p>
          {tentar}
        </div>
      )}
      {estado.viagens.length === 0 && (
        <p data-testid="sem-viagens" className={admin ? 'leve' : 'vazio'}>
          {textos.viagens.semViagens}
        </p>
      )}
      {troca && estado.viagens.length > 0 && (
        <ul className="grupo linhas">
          {[...proximas, ...passadas].map((v) => (
            <li key={v.id}>
              <LinhaDeTroca viagem={v} troca={troca} />
            </li>
          ))}
        </ul>
      )}
      {!troca &&
        grupos.map(
          ([titulo, viagens]) =>
            viagens.length > 0 && (
              <section key={titulo} className={admin ? '' : 'pilha-curta'}>
                <h2 className="titulo-lista">{titulo}</h2>
                <ul className={admin ? '' : 'pilha-curta'}>
                  {viagens.map((v) => (
                    <li key={v.id}>
                      {admin ? (
                        <Linha viagem={v} aberta={aberta?.id === v.id ? aberta.secao : undefined} />
                      ) : (
                        <Cartao viagem={v} />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            ),
        )}
    </div>
  );
}
