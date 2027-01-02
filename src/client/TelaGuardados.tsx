// O que está guardado no iPhone, na tela (F20, PR 2): o botão que aparece quando a rede falha, a tela de consulta, e a
// chave "Guardar neste iPhone" com o resumo.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { textos } from '../shared/textos';
import { ErroSemConexao, type AnexoReserva } from './api';
import { Camada, Confirmacao } from './camadas';
import { abrirConteudo } from './conteudo-do-anexo';
import { trajetoDe } from './DetalheReserva';
import { periodoPorExtenso } from './datas';
import { resumo, semSuporte, type ReservaGuardada, type ViagemGuardada } from './guardados';
import {
  abrirGuardados,
  fecharGuardados,
  lerCopia,
  mudarChave,
  useGuardados,
  useLeitorPronto,
  type Dados,
} from './guardar-anexos';
import { agruparPorDia, horarioDaReserva, tituloDoDia } from './horarioReserva';
import { Icone, IconeDoTipo } from './icones';
import { ErroLeitor, ErroPdfComSenha, largarLeitorPreso } from './leitorPdf';
import { semInternet } from './rede';
import { Botao, seletorDe, useFoco, useMensagens, useTrava } from './ui';
import { VisorAnexo, type ConteudoDoVisor } from './VisorAnexo';

const tg = textos.guardados;
const ta = textos.reservas.anexos;

const ESPERA_MS = 2000;
/** Desde que a pessoa abriu o app: com a rede presa, a tela guardada já levou 3 s para aparecer. */
const LIMITE_AO_ABRIR_MS = 4000;

/** A espera passou do tempo de oferecer os guardados? São 2 s, ou menos, se o app já demorou para abrir. */
export function useDemorou(esperando: boolean): boolean {
  const [passou, setPassou] = useState(false);
  useEffect(() => {
    if (!esperando) return;
    const aberto = performance.now();
    const espera =
      aberto < LIMITE_AO_ABRIR_MS + ESPERA_MS
        ? Math.min(ESPERA_MS, Math.max(300, LIMITE_AO_ABRIR_MS - aberto))
        : ESPERA_MS;
    const relogio = setTimeout(() => setPassou(true), espera);
    return () => {
      clearTimeout(relogio);
      setPassou(false);
    };
  }, [esperando]);
  return esperando && passou;
}

/** Abre a tela dos guardados. Nada, se não há reservas guardadas desta conta. */
export function BotaoGuardados({ conta, ocupado }: { conta: string | null; ocupado?: boolean }) {
  const { temAlgo } = useGuardados(conta);
  const { erro, aviso } = useMensagens();
  if (!temAlgo) return null;
  return (
    <Botao
      tipo="suave"
      icone="tickets"
      data-testid="abrir-guardados"
      ocupado={ocupado}
      onClick={() => {
        // A mensagem é da tela de baixo, que continua dizendo o que falhou.
        erro(null);
        aviso(null);
        abrirGuardados();
      }}
    >
      {tg.titulo}
    </Botao>
  );
}

/** Na tela de entrada, com a sessão encerrada: diz de quem são os guardados. */
export function GuardadosNaEntrada({ ocupado }: { ocupado: boolean }) {
  const { dados, temAlgo } = useGuardados(null);
  if (!dados || !temAlgo) return null;
  return (
    <section className="cartao pilha-curta">
      <p>{tg.sessaoEncerrada(dados.nome)}</p>
      <BotaoGuardados conta={null} ocupado={ocupado} />
    </section>
  );
}

// ---- Resumo e chave ----

function Resumo({ dados, baixando, semEspaco }: { dados: Dados; baixando: boolean; semEspaco: boolean }) {
  const leitor = useLeitorPronto();
  const t = tg.resumo;
  const reservas = dados.viagens.flatMap((v) => v.reservas ?? []);
  const r = resumo(reservas, dados.anexos, leitor);
  // Os arquivos que já estão aqui, mesmo os PDFs que ainda esperam pelo leitor.
  const arquivos = resumo(reservas, dados.anexos, true).prontos;
  const faltam = r.total - arquivos;
  const frases: string[] = [];
  if (faltam > 0) {
    if (semEspaco) frases.push(t.semEspaco);
    frases.push(t.noIphone(arquivos, r.total), t.faltam(faltam));
    if (!leitor && reservas.some((v) => v.anexos.some((a) => a.tipo === 'pdf'))) frases.push(t.semLeitor);
    if (baixando) frases.push(t.baixando);
  } else if (dados.viagens.some((v) => v.reservas === null)) frases.push(t.naoLidas);
  else if (r.total === 0) frases.push(t.nenhum);
  else if (!leitor) frases.push(t.noIphone(arquivos, r.total), t.semLeitor);
  else frases.push(t.pronto(r.total));
  if (r.semSuporte > 0) frases.push(t.semSuporte(r.semSuporte));
  return (
    <p data-testid="resumo-guardados" role="status" className="mini">
      {frases.join(' ')}
    </p>
  );
}

/** Na folha da conta. Nada, se o navegador não tem onde guardar. */
export function ChaveGuardar({ conta }: { conta: string }) {
  const { disponivel, ligado, dados, baixando, semEspaco, guardadoDe } = useGuardados(conta);
  const { erro } = useMensagens();
  const { ocupado, rodar } = useTrava();
  // A posição tocada, até o banco responder.
  const [tocada, setTocada] = useState<boolean | null>(null);
  const [perguntando, setPerguntando] = useState(false);
  if (!disponivel) return null;
  const naTela = tocada ?? ligado;

  function tocar(nova: boolean) {
    if (ocupado) return;
    // Sem internet, o que for apagado não volta: a pessoa pode precisar dele agora.
    if (!nova && guardadoDe === conta && semInternet()) {
      erro(null);
      setPerguntando(true);
    } else mudar(nova);
  }

  function mudar(nova: boolean) {
    void rodar(async () => {
      erro(null);
      setTocada(nova);
      const deuCerto = await mudarChave(nova);
      setTocada(null);
      if (!deuCerto) erro(nova ? tg.naoLigou : tg.naoDesligou);
    });
  }

  return (
    <section className="cartao pilha-curta">
      <label className="opcao chave">
        <span>{tg.chave}</span>
        <input
          type="checkbox"
          role="switch"
          data-testid="chave-guardar"
          checked={naTela}
          aria-disabled={ocupado || undefined}
          onChange={(e) => tocar(e.target.checked)}
        />
      </label>
      <p className="leve">{tg.paraQue}</p>
      {naTela && (
        <div className="chave-resumo">
          {dados ? (
            <Resumo dados={dados} baixando={baixando} semEspaco={semEspaco} />
          ) : (
            // Guardado, mas escondido por uma saída incerta: nem "nada guardado" nem o resumo.
            <p className="mini">{semEspaco ? tg.resumo.semEspaco : guardadoDe === null && tg.nada}</p>
          )}
        </div>
      )}
      {perguntando && (
        <Confirmacao
          titulo={tg.apagar.titulo}
          texto={tg.apagar.efeito}
          rotulo={tg.apagar.botao}
          ocupado={false}
          aoConfirmar={() => {
            setPerguntando(false);
            mudar(false);
          }}
          aoCancelar={() => setPerguntando(false)}
        />
      )}
    </section>
  );
}

// ---- A tela ----

const formatoQuando = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

interface PropsAnexo {
  anexo: AnexoReserva;
  noIphone: boolean;
  abrindo: boolean;
  ocupado: boolean;
  aoAbrir: () => void;
}

function Anexo({ anexo: a, noIphone, abrindo, ocupado, aoAbrir }: PropsAnexo) {
  const miolo = (
    <>
      <Icone nome="file-text" />
      <span className="linha-texto">
        <span className="linha-titulo">{a.nome}</span>
        <span className="linha-sub">
          {noIphone ? (
            <>
              {ta.tamanho(a.tamanho)} · <span data-testid={`no-iphone-${a.id}`}>{tg.noIphone}</span>
            </>
          ) : semSuporte(a) ? (
            tg.naoAbre
          ) : (
            tg.falta
          )}
        </span>
      </span>
    </>
  );
  const atributos = { 'data-testid': `guardado-anexo-${a.id}`, className: 'guardado-anexo' };
  if (!noIphone) return <div {...atributos}>{miolo}</div>;
  return (
    <button
      {...atributos}
      type="button"
      tabIndex={0}
      aria-haspopup="dialog"
      aria-busy={abrindo || undefined}
      aria-disabled={ocupado || undefined}
      onClick={() => !ocupado && aoAbrir()}
    >
      {miolo}
      {abrindo ? <span className="mini">{ta.abrindo}</span> : <Icone nome="chevron-right" />}
    </button>
  );
}

/** Abre um anexo guardado por cima da tela dos guardados, sem usar a rede. */
function useVisor(conta: string) {
  const { erro } = useMensagens();
  const { ocupado, rodar } = useTrava();
  const pedirFoco = useFoco();
  const [abrindo, setAbrindo] = useState<string | null>(null);
  const [visor, setVisor] = useState<{ id: string; conteudo: ConteudoDoVisor } | null>(null);
  const abertura = useRef<AbortController | null>(null);
  const aberto = useRef<ConteudoDoVisor | null>(null);

  // A tela fechou, ou os guardados sumiram: cancela o que estava abrindo e libera o que estava à vista.
  useLayoutEffect(
    () => () => {
      abertura.current?.abort();
      aberto.current?.fechar();
      aberto.current = null;
    },
    [],
  );

  function abrir(a: AnexoReserva) {
    void rodar(async () => {
      erro(null);
      const controle = new AbortController();
      abertura.current = controle;
      setAbrindo(a.id);
      try {
        const copia = await lerCopia(conta, a.id);
        if (controle.signal.aborted) return;
        if (!copia) {
          erro(tg.sumiu);
          return;
        }
        const conteudo = await abrirConteudo(a.nome, copia, controle.signal);
        if (controle.signal.aborted) {
          conteudo.fechar();
          return;
        }
        aberto.current = conteudo;
        setVisor({ id: a.id, conteudo });
      } catch (e) {
        if (controle.signal.aborted) return;
        if (e instanceof ErroSemConexao) largarLeitorPreso();
        if (e instanceof ErroSemConexao || e instanceof ErroLeitor) erro(tg.semLeitor);
        else erro(e instanceof ErroPdfComSenha ? ta.comSenha : ta.naoAbriu);
      } finally {
        setAbrindo(null);
      }
    });
  }

  function fechar() {
    if (!visor) return;
    aberto.current?.fechar();
    aberto.current = null;
    setVisor(null);
    pedirFoco([seletorDe(`guardado-anexo-${visor.id}`)], true);
  }

  return { abrir, abrindo, ocupado, visor: visor && <VisorAnexo conteudo={visor.conteudo} aoFechar={fechar} /> };
}

function Conteudo({ dados, baixando, semEspaco, semSessao }: PropsConteudo) {
  const { abrir, abrindo, ocupado, visor } = useVisor(dados.conta);
  const noIphone = new Set(dados.anexos);
  // A mais antiga das leituras: nada do que está na tela é de antes dela.
  const lidas = dados.viagens.flatMap((v) => v.lidaEm ?? []);

  const reserva = (r: ReservaGuardada) => {
    const trajeto = trajetoDe(r);
    return (
      <li key={r.id} data-testid={`guardado-reserva-${r.id}`} className="cartao guardado">
        <div className="guardado-alto">
          <IconeDoTipo tipo={r.tipo} />
          <div className="linha-texto">
            <p className="guardado-titulo">{r.titulo}</p>
            <p className="linha-sub">{textos.reservas.tipos[r.tipo]}</p>
            <p>{horarioDaReserva(r)}</p>
            {trajeto && <p className="linha-sub">{trajeto}</p>}
            {r.local && <p className="linha-sub">{r.local}</p>}
          </div>
        </div>
        {r.localizador && (
          <div className="guardado-codigo">
            <p className="mini">{textos.reservas.localizadorRotulo}</p>
            <p>{r.localizador}</p>
          </div>
        )}
        {r.anexos.length > 0 && (
          <ul>
            {r.anexos.map((a) => (
              <li key={a.id}>
                <Anexo
                  anexo={a}
                  noIphone={noIphone.has(a.id)}
                  abrindo={abrindo === a.id}
                  ocupado={ocupado}
                  aoAbrir={() => abrir(a)}
                />
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const viagem = (v: ViagemGuardada) => (
    <section key={v.id} className="pilha-curta">
      <div>
        <h3 className="titulo-secao">{v.nome}</h3>
        <p className="leve">{periodoPorExtenso(v.dataInicio, v.dataFim)}</p>
      </div>
      {v.reservas === null && <p>{tg.naoLida}</p>}
      {v.reservas?.length === 0 && <p>{tg.semReservas}</p>}
      {agruparPorDia(v.reservas ?? []).map(({ dia, reservas }) => (
        <div key={dia} className="pilha-curta">
          <h4 className="titulo-lista">{tituloDoDia(dia)}</h4>
          <ul className="pilha-curta">{reservas.map(reserva)}</ul>
        </div>
      ))}
    </section>
  );

  return (
    <div className="pilha guardados">
      <div className="pilha-curta">
        {semSessao && <p>{tg.semAtualizar}</p>}
        <div>
          <p className="font-semibold">{tg.deQuem(dados.nome)}</p>
          {lidas.length > 0 && (
            <p data-testid="guardados-atualizado" className="leve">
              {tg.atualizado(formatoQuando.format(Math.min(...lidas)))}
            </p>
          )}
        </div>
        <Resumo dados={dados} baixando={baixando} semEspaco={semEspaco} />
      </div>
      {dados.viagens.length === 0 && <p className="vazio">{tg.nada}</p>}
      {dados.viagens.map(viagem)}
      {visor}
    </div>
  );
}

interface PropsConteudo {
  dados: Dados;
  baixando: boolean;
  semEspaco: boolean;
  /** A sessão acabou: nada atualiza até a pessoa entrar de novo. */
  semSessao: boolean;
}

/** Por cima de qualquer tela do iPhone. Some sozinha se a conta na tela não é a dos guardados, ou se eles saem. */
export function TelaGuardados({ conta, semSessao }: { conta: string | null; semSessao: boolean }) {
  const { aberta, dados, baixando, semEspaco } = useGuardados(conta);
  if (!aberta || !dados) return null;
  return (
    <Camada tipo="visor" titulo={tg.titulo} testid="tela-guardados" foraFecha={false} aoFechar={fecharGuardados}>
      <Conteudo dados={dados} baixando={baixando} semEspaco={semEspaco} semSessao={semSessao} />
    </Camada>
  );
}
