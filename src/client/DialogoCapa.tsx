import { useId, useRef, useState } from 'react';
import { LARGURA_KM, lerNomeDaCidade, type Cidade, type Enquadramento } from '../shared/capa';
import { textos } from '../shared/textos';
import { buscarCidades, type CapaDaViagem } from './api';
import { Camada } from './camadas';
import { ErroDoMapa, maisLonge, maisPerto, navegadorDesenha, type ImagensDaCapa } from './imagens-da-capa';
import { PreviaDoMapa } from './PreviaDoMapa';
import { Botao, Campo, comEnter, ErroDoCampo, seletorDe, useFoco, useVivo } from './ui';

const t = textos.capa;
const fora = { target: '_blank', rel: 'noopener noreferrer', tabIndex: 0 };

export type CapaEscolhida = Omit<CapaDaViagem, 'id'>;

/** O crédito que a licença dos mapas pede. */
export function CreditoDoMapa() {
  return (
    <>
      <a {...fora} href="https://openmaptiles.org/">
        {t.openMapTiles}
      </a>{' '}
      <a {...fora} href="https://www.openstreetmap.org/copyright">
        {t.openStreetMap}
      </a>
    </>
  );
}

interface Props {
  conta: string;
  viagemId: string;
  /** A capa de agora; null: a foto padrão. */
  capa: CapaDaViagem | null;
  /** Salvando ou removendo: nada mais responde, e o diálogo não fecha. */
  ocupado: boolean;
  /** `desenhar` faz as imagens; se rejeitar com ErroDoMapa, o diálogo já diz o que houve. */
  aoSalvar: (capa: CapaEscolhida, desenhar: () => Promise<ImagensDaCapa>) => void;
  aoRemover: () => void;
  /** A busca da cidade foi recusada ou falhou. */
  aoFalharBusca: (e: unknown) => void;
  aoLimparErro: () => void;
  aoFechar: () => void;
}

/** Trocar a capa da viagem pelo mapa de uma cidade (F16, PR 4b): buscar, enquadrar e salvar. */
export function DialogoCapa({ conta, viagemId, capa, ocupado, aoSalvar, aoRemover, aoFechar, ...props }: Props) {
  const id = useId();
  const raiz = useRef<HTMLDivElement>(null);
  const pedirFoco = useFoco(raiz);
  const vivo = useVivo();
  const [desenha] = useState(navegadorDesenha);
  const [texto, setTexto] = useState(capa?.cidade ?? '');
  const [vazio, setVazio] = useState(false);
  const [buscando, setBuscando] = useState(false);
  const [achadas, setAchadas] = useState<Cidade[] | null>(null);
  const [escolhida, setEscolhida] = useState<CapaEscolhida | null>(capa);
  const [falha, setFalha] = useState<ErroDoMapa['motivo'] | null>(null);
  // Cada tentativa é um mapa novo: o que falhou não pede de novo os pedaços que faltam.
  const [tentativa, setTentativa] = useState(0);

  async function buscar() {
    if (buscando || ocupado) return;
    props.aoLimparErro();
    setAchadas(null);
    const nome = lerNomeDaCidade(texto);
    setVazio(nome === null);
    if (nome === null) return;
    setBuscando(true);
    try {
      const cidades = await buscarCidades(conta, viagemId, nome);
      if (vivo.current) setAchadas(cidades);
    } catch (e) {
      if (vivo.current) props.aoFalharBusca(e);
    } finally {
      setBuscando(false);
    }
  }

  function escolher({ nome, lat, lng }: Cidade) {
    if (ocupado) return;
    setTexto(nome);
    setAchadas(null);
    setEscolhida({ cidade: nome, lat, lng, larguraKm: LARGURA_KM.inicial });
    if (falha) tentarDeNovo();
    // A lista some: as setas já movem o mapa.
    pedirFoco([seletorDe('previa-capa')], true);
  }

  function enquadrar(novo: Partial<Enquadramento>) {
    if (ocupado) return;
    setEscolhida((e) => e && { ...e, ...novo });
    // Outro enquadramento pode caber.
    setFalha((f) => (f === 'pesada' ? null : f));
  }

  function tentarDeNovo() {
    setFalha(null);
    setTentativa((n) => n + 1);
  }

  function salvar() {
    if (!escolhida) return;
    aoSalvar(escolhida, async () => {
      try {
        const { desenharCapa } = await import('./mapa/mapa');
        return await desenharCapa(escolhida);
      } catch (e) {
        const erro = e instanceof ErroDoMapa ? e : new ErroDoMapa('mapa', { cause: e });
        if (vivo.current) setFalha(erro.motivo);
        throw erro;
      }
    });
  }

  const perto = escolhida && maisPerto(escolhida.larguraKm);
  const longe = escolhida && maisLonge(escolhida.larguraKm);
  const aproximar = () => perto && enquadrar({ larguraKm: perto });
  const afastar = () => longe && enquadrar({ larguraKm: longe });

  const busca = (
    <>
      <div>
        <div className="busca-cidade">
          <Campo
            rotulo={t.cidade}
            valor={texto}
            aoMudar={(novo) => {
              setTexto(novo);
              setVazio(false);
            }}
            testid="cidade-capa"
            aoTeclar={comEnter(() => void buscar())}
            extras={{
              maxLength: 100,
              readOnly: ocupado,
              enterKeyHint: 'search',
              'aria-invalid': vazio,
              'aria-describedby': `${id}-vazio`,
              ...{ 'data-foco-inicial': true },
            }}
          />
          <Botao
            tipo="suave"
            curto
            data-testid="buscar-cidade"
            ocupado={buscando || ocupado}
            onClick={() => void buscar()}
          >
            {buscando ? t.buscando : t.buscar}
          </Botao>
        </div>
        <ErroDoCampo id={`${id}-vazio`} testid="erro-cidade-capa" mensagem={vazio ? t.semTexto : null} />
      </div>
      <div role="status">{achadas?.length === 0 && <p>{t.nenhuma}</p>}</div>
      {achadas && achadas.length > 0 && (
        <ul aria-label={t.achadas} className="grupo linhas">
          {achadas.map((c, n) => (
            <li key={n}>
              <Botao tipo="linha" data-testid={`cidade-${n}`} ocupado={ocupado} onClick={() => escolher(c)}>
                <span className="linha-texto">
                  <span className="linha-titulo">{c.nome}</span>{' '}
                  <span className="linha-sub">{[c.regiao, c.pais].filter(Boolean).join(', ')}</span>
                </span>
              </Botao>
            </li>
          ))}
        </ul>
      )}
    </>
  );

  const mapa = escolhida && (
    <div className="pilha-curta">
      <PreviaDoMapa
        key={tentativa}
        cidade={escolhida.cidade}
        enquadramento={escolhida}
        travada={ocupado}
        aoMover={enquadrar}
        aoAproximar={aproximar}
        aoAfastar={afastar}
        aoFalhar={() => setFalha('mapa')}
      />
      {falha && (
        <div className="cartao pilha-curta">
          <p role="alert" data-testid="erro-mapa" className="erro-do-campo">
            {falha === 'mapa' ? t.mapaFalhou : t.pesada}
          </p>
          {falha === 'mapa' && (
            <Botao tipo="suave" curto data-testid="tentar-mapa" ocupado={ocupado} onClick={tentarDeNovo}>
              {textos.viagens.tentarDeNovo}
            </Botao>
          )}
        </div>
      )}
      <div className="acoes com-rotulo">
        <Botao tipo="suave" curto data-testid="aproximar" ocupado={ocupado || !perto} onClick={aproximar}>
          {t.aproximar}
        </Botao>
        <Botao tipo="suave" curto data-testid="afastar" ocupado={ocupado || !longe} onClick={afastar}>
          {t.afastar}
        </Botao>
        <p role="status" className="leve">
          {t.largura(escolhida.larguraKm)}
        </p>
      </div>
      <p className="mini">{t.ajuda}</p>
    </div>
  );

  return (
    <Camada
      tipo="folha"
      larga
      titulo={t.trocar}
      testid="dialogo-capa"
      travada={ocupado}
      foraFecha
      aoFechar={aoFechar}
      pe={
        <>
          {capa && (
            <Botao tipo="perigo" data-testid="remover-capa" ocupado={ocupado} onClick={aoRemover}>
              {t.remover}
            </Botao>
          )}
          {desenha && (
            <Botao data-testid="salvar-capa" ocupado={ocupado || !escolhida || falha !== null} onClick={salvar}>
              {ocupado ? t.salvando : t.salvar}
            </Botao>
          )}
        </>
      }
    >
      <div ref={raiz} className="pilha-curta">
        {desenha ? (
          <>
            {busca}
            {mapa}
            <p className="mini credito-osm">
              {`${t.busca} `}
              <a {...fora} href="https://www.geoapify.com/">
                {textos.lugares.credito.geoapify}
              </a>
              {`. ${t.mapa} `}
              <CreditoDoMapa />
            </p>
          </>
        ) : (
          <p role="alert" data-testid="sem-desenho">
            {t.useOChrome}
          </p>
        )}
      </div>
    </Camada>
  );
}
