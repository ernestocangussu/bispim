import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Page } from 'konsta/react';
import { textos } from '../shared/textos';
import { Admin } from './Admin';
import { AvisoDoCodigo, useCodigo } from './CodigoDaConta';
import { Mensagens } from './camadas';
import type { Usuario } from './conta';
import { DetalheViagem } from './DetalheViagem';
import { quantosFaltam } from './envios';
import { antesDeSair, aoContinuarEditando } from './guarda';
import { guardarAnexosSozinho } from './guardar-anexos';
import { Icone } from './icones';
import { Inicio } from './Inicio';
import { guardarLeitorSozinho } from './leitor-guardado';
import { antesDeMudar, caminhoDaSecao, caminhoDaViagem, useLocal, type Rota } from './rota';
import { SuaConta } from './SuaConta';
import { SuasViagens } from './SuasViagens';
import { Avatar, BotaoRedondo, Link, useMensagens } from './ui';
import { viagemLida } from './useViagens';

interface Props {
  usuario: Usuario;
  rota: Rota;
  principal: RefObject<HTMLElement | null>;
  /** Uma ação de conta (sair, gerar código) está em curso. */
  ocupado: boolean;
  /** Essa ação terminou, e a sessão está sendo relida: a folha da conta já pode ser fechada. */
  relendo: boolean;
  executar: (acao: () => Promise<void>) => Promise<boolean>;
  aoSair: () => void;
  aoTrocarNome: (conta: string, nome: string) => void;
  /** O app ainda pode abrir sozinho a viagem atual ou a próxima? */
  podeAbrir: () => boolean;
  aoDecidirAbertura: () => void;
  /** A tela do convite, que vem antes de qualquer outra. */
  children?: ReactNode;
}

const noop = () => {};

const ICONE_DA_ABA = {
  roteiro: 'route',
  reservas: 'tickets',
  lugares: 'map-pin',
  gastos: 'wallet',
  grupo: 'users',
} as const;
type Aba = keyof typeof ICONE_DA_ABA;
type SecaoNoIphone = Aba | 'checklist';

/** Barra inferior do iPhone. O Roteiro é o endereço da viagem, sem aba. O checklist abre dentro dele, e a aba dele fica marcada. */
function Abas({ viagem, secao }: { viagem: string; secao: SecaoNoIphone }) {
  const atual: Aba = secao === 'checklist' ? 'roteiro' : secao;
  return (
    <nav aria-label={textos.viagem.abas} className="abas">
      <div className="vidro">
        {(['roteiro', 'reservas', 'lugares', 'gastos', 'grupo'] as const).map((a) => (
          <Link
            key={a}
            para={a === 'roteiro' ? caminhoDaViagem(viagem, false) : caminhoDaSecao(viagem, a, false)}
            atual={a === atual ? 'page' : undefined}
            // Tocar na aba já aberta não é trocar de aba: voltar cairia na mesma tela.
            substituir={a === secao}
            data-testid={`aba-${a}`}
          >
            <Icone nome={ICONE_DA_ABA[a]} />
            {textos.viagem.secoes[a]}
          </Link>
        ))}
      </div>
    </nav>
  );
}

/**
 * O app com alguém conectado: no iPhone (`/`) ou no computador (`/admin`), com a conta no avatar. Use `key` com a
 * conta: nada de uma fica na tela da outra.
 */
export function Casca(props: Props) {
  const { usuario, rota, principal, ocupado, executar, children: convite } = props;
  const { erro, aviso } = useMensagens();
  const codigo = useCodigo();
  const [contaAberta, setContaAberta] = useState(false);
  useEffect(() => aoContinuarEditando(() => setContaAberta(false)), []);

  const admin = rota.tipo === 'admin' || rota.tipo === 'admin-nova' || rota.tipo === 'admin-viagem';
  // Só o iPhone mostra PDF no app, e só ele guarda reservas e anexos. Depois da primeira leitura, com ou sem sucesso: antes
  // dela, a rede é da primeira tela.
  const [leu, setLeu] = useState(false);
  const aoTerminarDeLer = useCallback(() => setLeu(true), []);
  const guarda = leu && !admin;
  useEffect(() => (guarda ? guardarLeitorSozinho() : undefined), [guarda]);
  const nome = useRef(usuario.nome);
  useLayoutEffect(() => {
    nome.current = usuario.nome;
  });
  useEffect(() => (guarda ? guardarAnexosSozinho(usuario.id, () => nome.current) : undefined), [guarda, usuario.id]);

  const viagem = rota.tipo === 'viagem' && !convite ? rota.id : null;
  const secao: SecaoNoIphone = rota.tipo !== 'viagem' || rota.secao === 'geral' ? 'roteiro' : rota.secao;
  // O nome no topo: o da viagem lida ou, enquanto ela carrega, o da lista.
  const [lida, setLida] = useState<{ id: string; nome: string } | null>(null);
  const nomeDaViagem =
    viagem === null
      ? ''
      : ((lida?.id === viagem ? lida : viagemLida(usuario.id, viagem))?.nome ?? textos.viagens.titulo);

  // A moldura continua a mesma de uma tela para outra, e guardaria a rolagem da anterior. Só as abas da mesma viagem
  // voltam ao ponto em que estavam.
  const local = useLocal();
  const { caminho } = local;
  const rolagens = useRef<{ viagem: string | null; abas: Partial<Record<Aba, number>> }>({ viagem: null, abas: {} });
  useLayoutEffect(
    () =>
      antesDeMudar(() => {
        // O checklist abre sempre do alto, e a rolagem do Roteiro continua guardada.
        if (viagem === null || secao === 'checklist') return;
        rolagens.current.abas[secao] = principal.current?.closest('.k-page')?.scrollTop;
      }),
    [viagem, secao, principal],
  );
  useLayoutEffect(() => {
    if (viagem === null || rolagens.current.viagem !== viagem) rolagens.current = { viagem, abas: {} };
    principal.current
      ?.closest('.k-page, .meio')
      ?.scrollTo(0, (secao !== 'checklist' && rolagens.current.abas[secao]) || 0);
  }, [caminho, viagem, secao, principal]);

  const [trocando, setTrocando] = useState(false);
  // Uma navegação por outro caminho (ex.: a pessoa foi removida da viagem) também fecha "Suas viagens".
  useEffect(() => setTrocando(false), [local]);

  function abrirViagens() {
    erro(null);
    aviso(null);
    setTrocando(true);
  }

  function abrirConta() {
    // O que estava na tela não é sobre a conta: não vai junto para a folha.
    erro(null);
    aviso(null);
    setContaAberta(true);
  }

  const rotuloDaConta = codigo.falta ? textos.conta.abrirSemCodigo : textos.conta.titulo;
  const avatar = (
    <>
      <Avatar pessoa={usuario} />
      {codigo.falta && <span className="ponto" />}
    </>
  );

  const folha = contaAberta && (
    <SuaConta
      usuario={usuario}
      codigo={codigo}
      ocupado={ocupado}
      relendo={props.relendo}
      executar={executar}
      noComputador={admin}
      aoSair={() => antesDeSair(props.aoSair, quantosFaltam())}
      aoTrocarNome={props.aoTrocarNome}
      aoFechar={() => setContaAberta(false)}
    />
  );

  if (admin && !convite) {
    return (
      <>
        <Admin
          rota={rota}
          usuario={usuario}
          principal={principal}
          conta={{ avatar, rotulo: rotuloDaConta, abrir: abrirConta }}
        />
        {folha}
      </>
    );
  }

  const avisos = (
    <>
      <Mensagens />
      {!convite && <AvisoDoCodigo codigo={codigo} comData={!contaAberta} aoAbrirConta={abrirConta} />}
    </>
  );

  return (
    <>
      <Page className={viagem === null ? '' : 'com-abas'}>
        <header className="topo">
          {viagem !== null ? (
            <button
              type="button"
              tabIndex={0}
              data-testid="trocar-viagem"
              aria-label={textos.viagens.trocar(nomeDaViagem)}
              aria-haspopup="dialog"
              className="pilula vidro troca"
              onClick={abrirViagens}
            >
              <span>{nomeDaViagem}</span>
              <Icone nome="chevron-down" />
            </button>
          ) : (
            <span className="marca">{textos.app.titulo}</span>
          )}
          <BotaoRedondo rotulo={rotuloDaConta} data-testid="abrir-conta" className="vidro" onClick={abrirConta}>
            {avatar}
          </BotaoRedondo>
        </header>
        <main ref={principal} tabIndex={-1} className="coluna">
          {rota.tipo === 'viagem' && !convite ? (
            <DetalheViagem
              key={rota.id}
              id={rota.id}
              admin={false}
              secao={secao}
              avisos={avisos}
              usuario={usuario}
              aoMudar={noop}
              aoLer={setLida}
              aoTerminarDeLer={aoTerminarDeLer}
            />
          ) : (
            <>
              {avisos}
              {convite || (
                <Inicio
                  usuario={usuario}
                  podeAbrir={props.podeAbrir}
                  aoDecidirAbertura={props.aoDecidirAbertura}
                  aoTerminarDeLer={aoTerminarDeLer}
                />
              )}
            </>
          )}
        </main>
      </Page>
      {viagem !== null && <Abas viagem={viagem} secao={secao} />}
      {viagem !== null && trocando && (
        <SuasViagens conta={usuario.id} aberta={{ id: viagem, caminho }} aoFechar={() => setTrocando(false)} />
      )}
      {folha}
    </>
  );
}
