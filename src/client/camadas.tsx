// O que se abre por cima da tela (folhas, confirmações, menus, barra lateral estreita) e onde aparecem as mensagens.
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { textos } from '../shared/textos';
import { ligarFolha, type Folha } from './folha';
import { fecharFalhas, useFalhas, useSalvandoFora } from './fora-da-tela';
import { Icone } from './icones';
import { segurarVoltar } from './rota';
import { Botao, BotaoRedondo } from './ui';

// ---- Mensagens na camada mais alta ----

interface NaTela {
  erro: string | null;
  aviso: string | null;
  /** A camada aberta por último, ou null com a tela livre. */
  topo: string | null;
  /** A última que não é uma pergunta nem um menu: as falhas que ficam até serem fechadas não aparecem neles. */
  topoDasFalhas: string | null;
  /** Registra uma camada aberta; devolve como tirá-la. `breve`: uma pergunta ou um menu. */
  empilhar: (id: string, breve?: boolean) => () => void;
}

const NaTelaContext = createContext<NaTela>({
  erro: null,
  aviso: null,
  topo: null,
  topoDasFalhas: null,
  empilhar: () => () => {},
});

/** Guarda as mensagens do App e a pilha de camadas abertas. */
export function ComCamadas({
  erro,
  aviso,
  children,
}: {
  erro: string | null;
  aviso: string | null;
  children: ReactNode;
}) {
  const [pilha, setPilha] = useState<{ id: string; breve: boolean }[]>([]);
  const empilhar = useCallback((id: string, breve = false) => {
    setPilha((p) => [...p, { id, breve }]);
    return () => setPilha((p) => p.filter((x) => x.id !== id));
  }, []);
  const topo = pilha.at(-1)?.id ?? null;
  const topoDasFalhas = pilha.findLast((x) => !x.breve)?.id ?? null;
  const valor = useMemo(
    () => ({ erro, aviso, topo, topoDasFalhas, empilhar }),
    [erro, aviso, topo, topoDasFalhas, empilhar],
  );
  return <NaTelaContext.Provider value={valor}>{children}</NaTelaContext.Provider>;
}

/** Há erro ou aviso na tela, ou uma camada aberta? */
export function useTelaOcupada(): boolean {
  const { erro, aviso, topo } = useContext(NaTelaContext);
  const falhas = useFalhas();
  return erro !== null || aviso !== null || topo !== null || falhas.length > 0;
}

/** A mensagem de erro à vista. */
export const useErroNaTela = () => useContext(NaTelaContext).erro;

/**
 * Erro e aviso. Cada camada tem o seu lugar para eles, e só o da mais alta mostra: com uma folha ou confirmação aberta,
 * a mensagem por baixo dela não seria vista. Sem `camada`, é o lugar da tela. `espera`: um aviso só desta camada, que some
 * com ela. Também mostra o que é de uma tela de que a pessoa já saiu (fora-da-tela.ts).
 */
export function Mensagens({ camada = null, espera = null }: { camada?: string | null; espera?: string | null }) {
  const naTela = useContext(NaTelaContext);
  const todasAsFalhas = useFalhas();
  const salvandoFora = useSalvandoFora();
  const noTopo = camada === naTela.topo;
  const aqui = camada === naTela.topoDasFalhas;
  const erro = noTopo ? naTela.erro : null;
  const aviso = noTopo ? (espera ?? naTela.aviso) : null;
  const falhas = aqui ? todasAsFalhas : [];
  const salvando = aqui && salvandoFora;
  if (!erro && !aviso && !salvando && falhas.length === 0) return null;
  return (
    <div className="mensagens">
      {aviso && (
        <div className="mensagem">
          {/* Uma espera não é um sucesso. */}
          <Icone nome={espera ? 'circle-alert' : 'check'} />
          <p data-testid="aviso" role="status">
            {aviso}
          </p>
        </div>
      )}
      {salvando && (
        <div className="mensagem">
          <Icone nome="circle-alert" />
          <p data-testid="salvando-fora" role="status">
            {textos.envio.salvando}
          </p>
        </div>
      )}
      {falhas.length > 0 && (
        <div className="mensagem mensagem-erro">
          <Icone nome="circle-alert" />
          <div data-testid="erro" className="falhas">
            {erro && <p role="alert">{erro}</p>}
            <div role="alert">
              {falhas.map((f) => (
                <p key={f}>{f}</p>
              ))}
            </div>
          </div>
          <BotaoRedondo
            rotulo={textos.envio.fecharFalhas}
            data-testid="fechar-falhas"
            onClick={() => {
              fecharFalhas();
              document.querySelector('main')?.focus({ preventScroll: true });
            }}
          >
            <Icone nome="x" />
          </BotaoRedondo>
        </div>
      )}
      {erro && falhas.length === 0 && (
        <div className="mensagem mensagem-erro">
          <Icone nome="circle-alert" />
          <p data-testid="erro" role="alert">
            {erro}
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * O painel da reserva não é uma camada (a lista ao lado continua valendo), mas as mensagens aparecem nele. Devolve o que
 * passar a `Mensagens`.
 */
export function useLugarDasMensagens(aVista: boolean): string {
  const id = useId();
  const { empilhar } = useContext(NaTelaContext);
  useLayoutEffect(() => (aVista ? empilhar(id) : undefined), [aVista, empilhar, id]);
  return id;
}

// ---- Camadas ----

interface CamadaProps {
  /** `visor`: um arquivo na tela toda. */
  tipo: 'folha' | 'dialogo' | 'menu' | 'lateral' | 'visor';
  titulo: string;
  testid: string;
  /** Uma ação desta camada está em curso: nada a fecha. */
  travada?: boolean;
  /** Folha mais larga no computador. */
  larga?: boolean;
  /** Tocar fora também pede para fechar. */
  foraFecha?: boolean;
  /** Menu: `data-testid` do botão que o abriu; ele aparece logo abaixo. */
  ancora?: string;
  /** A camada tem endereço: abri-la criou uma entrada no histórico, e voltar já a fecha. */
  noEndereco?: boolean;
  /** Folha com a alça no alto: no iPhone, fecha ao ser arrastada, e desce antes de sumir. */
  alca?: boolean;
  /** `aoFechar` abre uma pergunta em vez de fechar: a folha fica no lugar. */
  pergunta?: boolean;
  /** false: voltar não troca de tela nem fecha a camada; ela espera uma resposta. */
  voltarFecha?: boolean;
  /** Um botão no alto, ao lado do X. */
  acao?: ReactNode;
  /** `data-testid` do X. */
  testidFechar?: string;
  /** Esc, voltar, tocar fora ou X. Quem abriu decide se fecha. */
  aoFechar: () => void;
  /** Um aviso só desta camada, enquanto a ação dela não termina. */
  espera?: string | null;
  /** Botões fixos no pé, sempre à vista. */
  pe?: ReactNode;
  /** id do texto que explica a camada. */
  descricao?: string;
  children: ReactNode;
}

/**
 * Camada modal sobre `<dialog>`: o navegador prende o foco nela, deixa o resto da tela inerte e, ao fechar, devolve o
 * foco a quem a abriu. Enquanto está aberta, voltar a fecha, em vez de trocar de tela.
 */
export function Camada({
  tipo,
  titulo,
  testid,
  travada = false,
  larga = false,
  foraFecha = true,
  ancora,
  noEndereco = false,
  alca = false,
  pergunta = false,
  voltarFecha = true,
  acao,
  testidFechar = 'fechar-folha',
  aoFechar,
  espera,
  pe,
  descricao,
  children,
}: CamadaProps) {
  const id = useId();
  const { empilhar } = useContext(NaTelaContext);
  const el = useRef<HTMLDialogElement>(null);
  const pedirFechar = useRef(() => {});
  const fecharJa = useRef(() => {});
  const folha = useRef<Folha>(null);
  const agora = useRef({ alca, travada, voltarFecha });
  // Selecionar um texto e soltar o dedo fora da caixa não é tocar fora: o toque precisa começar lá.
  const comecouFora = useRef(false);
  useLayoutEffect(() => {
    agora.current = { alca, travada, voltarFecha };
    // Confere de novo no fim da saída: uma ação pode ter começado, ou o código aparecido, com a folha descendo.
    fecharJa.current = () => {
      if (travada || pergunta) folha.current?.voltar();
      if (!travada) aoFechar();
    };
    pedirFechar.current = () => {
      if (!alca || travada || pergunta) fecharJa.current();
      else folha.current?.sair(() => fecharJa.current());
    };
  });

  // No visor, o dedo rola e amplia o arquivo: nada a barrar.
  useLayoutEffect(() => {
    if (tipo === 'visor') return;
    const f = ligarFolha(el.current!, {
      alca: () => agora.current.alca,
      travada: () => agora.current.travada,
      aoPedir: () => pedirFechar.current(),
    });
    folha.current = f;
    return () => {
      f.desligar();
      folha.current = null;
    };
  }, [tipo]);

  useLayoutEffect(() => {
    const d = el.current!;
    const botao = ancora !== undefined && document.querySelector(`[data-testid="${ancora}"]`)?.getBoundingClientRect();
    if (botao) d.style.right = `${Math.max(16, document.documentElement.clientWidth - botao.right)}px`;
    d.showModal();
    if (botao) {
      // Abaixo do botão ou, sem lugar, acima dele. Sem lugar nos dois, encosta no pé da tela.
      const alto = d.offsetHeight;
      const limite = document.documentElement.clientHeight - 16 - alto;
      const abaixo = botao.bottom + 6;
      const acima = botao.top - 6 - alto;
      d.style.top = `${abaixo <= limite ? abaixo : acima >= 16 ? acima : Math.max(16, limite)}px`;
    }
    // O navegador poria o foco no primeiro controle (o X, quase sempre). Fica no controle que a camada escolhe ou, sem
    // escolha, nela mesma: o leitor de tela lê o título, e o Tab segue dali.
    (d.querySelector<HTMLElement>('[data-foco-inicial]') ?? d).focus();
    const desempilhar = empilhar(id, tipo === 'dialogo' || tipo === 'menu');
    const soltar = noEndereco
      ? null
      : segurarVoltar(() => {
          if (!agora.current.voltarFecha) return;
          // O navegador já animou a volta.
          if (folha.current?.saindo()) folha.current.apressar();
          else fecharJa.current();
        });
    return () => {
      soltar?.();
      desempilhar();
      // Ainda na página: é o que faz o navegador devolver o foco.
      d.close();
    };
  }, [id, empilhar, tipo, ancora, noEndereco]);

  return (
    <dialog
      ref={el}
      tabIndex={-1}
      role={tipo === 'dialogo' ? 'alertdialog' : undefined}
      aria-labelledby={`${id}-titulo`}
      aria-describedby={descricao}
      data-testid={testid}
      className={`camada ${tipo}${alca ? ' com-alca' : ''}${larga ? ' folha-larga' : ''}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        pedirFechar.current();
      }}
      onCancel={(e) => {
        // O cancelar de um campo de arquivo também sobe até aqui.
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        pedirFechar.current();
      }}
      onClose={(e) => {
        // O navegador fechou sozinho (no Chrome, o segundo Esc ignora o preventDefault): quem decide é a tela.
        if (e.target !== e.currentTarget || !el.current?.isConnected || el.current.open) return;
        el.current.showModal();
        if (folha.current?.saindo()) folha.current.apressar();
        else pedirFechar.current();
      }}
      onPointerDown={(e) => {
        comecouFora.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (foraFecha && comecouFora.current && e.target === e.currentTarget) pedirFechar.current();
      }}
    >
      <div className="camada-caixa">
        <header className={tipo === 'menu' ? 'so-leitor' : 'camada-topo'}>
          <h2 id={`${id}-titulo`}>{titulo}</h2>
          {acao}
          {(tipo === 'folha' || tipo === 'lateral' || tipo === 'visor') && (
            <BotaoRedondo
              rotulo={textos.botoes.fechar}
              data-testid={testidFechar}
              aria-disabled={travada || undefined}
              onClick={() => pedirFechar.current()}
            >
              <Icone nome="x" />
            </BotaoRedondo>
          )}
        </header>
        <Mensagens camada={id} espera={espera} />
        <div className="camada-corpo">{children}</div>
        {pe && <footer className="camada-pe">{pe}</footer>}
      </div>
    </dialog>
  );
}

interface ConfirmacaoProps {
  titulo: string;
  texto: string;
  /** Informação ou botão extra entre o texto e os botões. */
  extra?: ReactNode;
  rotulo: string;
  /** O botão que não confirma, se "Cancelar" não diz o que ele faz. */
  rotuloCancelar?: string;
  /** Com false, só um dos botões ou Esc responde. */
  voltarFecha?: boolean;
  ocupado: boolean;
  /** A ação demorou: já dá para fechar, mas não para confirmar de novo. */
  liberada?: boolean;
  /** Um aviso só desta confirmação, enquanto a ação não termina. */
  espera?: string | null;
  /** O que se confirma apaga ou tira algo: o botão fica vermelho. */
  perigo?: boolean;
  aoConfirmar: () => void;
  aoCancelar: () => void;
}

/**
 * Confirmação: diz o que acontece. O foco começa em Cancelar; Esc e voltar cancelam. Por ser modal, não há como abrir
 * outra com ela na tela (P104).
 */
export function Confirmacao({
  titulo,
  texto,
  extra,
  rotulo,
  rotuloCancelar = textos.botoes.cancelar,
  voltarFecha,
  ocupado,
  liberada = false,
  espera,
  perigo = true,
  aoConfirmar,
  aoCancelar,
}: ConfirmacaoProps) {
  const descricao = useId();
  const travada = ocupado && !liberada;
  return (
    <Camada
      tipo="dialogo"
      titulo={titulo}
      testid="confirmacao"
      descricao={descricao}
      travada={travada}
      foraFecha={false}
      voltarFecha={voltarFecha}
      aoFechar={aoCancelar}
      espera={espera}
      pe={
        <>
          <Botao tipo="suave" data-testid="cancelar" data-foco-inicial ocupado={travada} onClick={aoCancelar}>
            {rotuloCancelar}
          </Botao>
          <Botao
            tipo={perigo ? 'perigo-cheio' : 'cheio'}
            data-testid="confirmar"
            ocupado={ocupado}
            onClick={aoConfirmar}
          >
            {rotulo}
          </Botao>
        </>
      }
    >
      <p id={descricao}>{texto}</p>
      {extra}
    </Camada>
  );
}
