import { useRef, useState } from 'react';
import { chaveDoLugar } from '../shared/rota-maps';
import { textos } from '../shared/textos';
import {
  criarLugar,
  editarLugar,
  ErroApi,
  ErroRespostaPerdida,
  excluirLugar,
  gravarNota,
  listarLugares,
  mensagemDe,
  type DadosLugar,
  type Lugar,
  type Viagem,
} from './api';
import { Camada, Confirmacao } from './camadas';
import { ComoChegar } from './ComoChegar';
import { CreditoOsm } from './CreditoOsm';
import { diaEMesCurto } from './datas';
import { DialogoNota, type FimDaNota } from './DialogoNota';
import { EscolhaDeDias, type AcoesDosDias } from './EscolhaDeDias';
import { conferirNomeDoLugar, FormLugar } from './FormLugar';
import { HorarioDoLugar } from './HorarioDoLugar';
import { tituloDoDia } from './horarioReserva';
import { Icone, IconeDoLugar } from './icones';
import { algumHorario, blocoDe, foraDaViagem, horarioDoLugar, lugaresPorDia, ondeEsta } from './lugares';
import { NotaDoLugar } from './NotaDoLugar';
import type { Rota } from './rota';
import { Botao, BotaoRedondo, Campo, focoAtual, seletorDe, useFoco, useMensagens, type DestinoDeFoco } from './ui';
import { telaSemConta, type ParteDaViagem } from './useReservas';
import { useSalvamento } from './useSalvamento';

const t = textos.lugares;

interface Props {
  viagemId: string;
  /** A conta que a tela mostra (P64): vai em todo pedido. */
  conta: string;
  leitura: ParteDaViagem<Lugar[]>;
  viagem: Viagem;
  /** Relê a viagem (datas e papel); null se não deu. */
  relerViagem: () => Promise<Viagem | null>;
}

/** O que está aberto por cima da lista. `bloco`: onde a pessoa tocou, porque o mesmo lugar aparece em vários. */
type Pedido =
  | { tipo: 'menu'; lugar: Lugar; bloco: string }
  | { tipo: 'excluir'; lugar: Lugar; bloco: string }
  | { tipo: 'dias'; lugar: Lugar; bloco: string; dias: string[] }
  | { tipo: 'nome'; lugar: Lugar; bloco: string; nome: string }
  | { tipo: 'nota'; lugar: Lugar; bloco: string }
  | null;

const botaoDosDias = (id: string, bloco: string) => `escolher-dias-${id}-${bloco}`;
const botaoDoMenu = (id: string, bloco: string) => `opcoes-lugar-${id}-${bloco}`;
const mesmosDias = (a: string[], b: string[]) => a.join() === b.join();

/**
 * Seção "Lugares" da viagem aberta no computador (F10): adicionar pelo link do Google Maps, escolher os dias, renomear e
 * excluir; e a nota, que qualquer membro escreve (PR 6). Quem não pode fazer uma ação não vê o botão dela; a proteção de
 * verdade é o servidor.
 */
export function SecaoLugares(props: Props) {
  const { viagemId, conta, viagem, relerViagem } = props;
  const souCriador = viagem.papel === 'criador';
  const { erro, aviso } = useMensagens();
  const raiz = useRef<HTMLElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const pedirFoco = useFoco(raiz);
  // Para onde vai o foco quando a ação em curso terminar.
  const focoAoTerminar = useRef<DestinoDeFoco[] | null>(null);
  const onde = { raiz, conta, viagemId, nomeDaViagem: viagem.nome, listar: listarLugares };
  const { ocupado, rodar, gravar, seSair, vivo } = useSalvamento(onde, () => {
    const destinos = focoAoTerminar.current;
    focoAoTerminar.current = null;
    if (destinos) pedirFoco(destinos, true);
    else pedirFoco([seletorDe('cancelar'), titulo, 'main']);
  });
  const { lista, falhou, desatualizada, setDesatualizada, carregar, reler, aoPerder } = props.leitura;
  const [formAberto, setFormAberto] = useState(false);
  // Muda depois de salvar: o formulário recomeça vazio, com o foco no link.
  const [geracaoDoForm, setGeracaoDoForm] = useState(0);
  const [diasDoForm, setDiasDoForm] = useState<string[]>([]);
  const [pedido, setPedido] = useState<Pedido>(null);
  const diasDoDialogo = useRef<AcoesDosDias>(null);
  // As seções da viagem ficam montadas: trocar de uma para outra não perde nada.
  const continuaEm = (destino: Rota) => destino.tipo === 'admin-viagem' && destino.id === viagemId;

  // ---- Escritas ----

  /** Relê os lugares; null se não deu (e, se a viagem sumiu, avisa quem a abriu). */
  async function lerLugares(): Promise<Lugar[] | null> {
    try {
      return await carregar();
    } catch (e) {
      if (!vivo.current || telaSemConta(e)) return null;
      if (e instanceof ErroApi && e.status === 404) aoPerder.current();
      else setDesatualizada(true);
      return null;
    }
  }

  /** Depois de uma escrita que valeu: avisa e relê. */
  async function terminar(mensagem: string) {
    if (!vivo.current) return;
    aviso(mensagem);
    if ((await reler()) === 'velha') aviso(t.gravouSemAtualizar(mensagem));
  }

  /**
   * Roda uma escrita. Com a resposta perdida ou 404, relê a lista antes de mostrar erro: `conferir` diz se o que se
   * queria já está feito. 'ok': valeu; 'fim': não valeu, e a mensagem já apareceu; ErroApi: uma recusa, que quem chamou
   * explica.
   */
  async function escrever(
    acao: () => Promise<unknown>,
    conferir: (lida: Lugar[]) => boolean,
    /** O lugar mudado, ou a mensagem quando a resposta de um lugar novo se perde e ele não foi gravado. */
    alvo:
      | {
          lugarId: string;
          /** O diálogo fica aberto se o lugar sumiu, e ele mesmo diz. */
          fica?: boolean;
        }
      | { semResposta: (lida: Lugar[]) => string },
    /** O nome da escrita, se der para sair da tela antes do fim dela. */
    oQue?: string,
  ): Promise<'ok' | 'fim' | ErroApi> {
    try {
      await gravar(acao, oQue);
      return 'ok';
    } catch (e) {
      // Conta trocada em outra aba: nada foi gravado, e o App refaz a tela.
      if (!vivo.current || telaSemConta(e)) return 'fim';
      const perdida = e instanceof ErroRespostaPerdida;
      if (!perdida && !(e instanceof ErroApi && e.status === 404)) {
        if (e instanceof ErroApi) return e;
        erro(mensagemDe(e));
        return 'fim';
      }
      const lida = await lerLugares();
      if (lida && conferir(lida)) {
        seSair(null);
        return 'ok';
      }
      if (!vivo.current) return 'fim';
      if (!lida) erro(perdida ? textos.viagem.semRespostaSemAtualizar : mensagemDe(e));
      else if ('semResposta' in alvo) erro(perdida ? alvo.semResposta(lida) : mensagemDe(e));
      else if (lida.some((l) => l.id === alvo.lugarId)) erro(mensagemDe(e));
      else if (!alvo.fica) {
        setPedido(null);
        focoAoTerminar.current = [titulo];
        erro(t.naoExiste);
      }
      return 'fim';
    }
  }

  /** A viagem foi transferida com a tela aberta: relê tudo, e as ações do criador saem da tela. */
  async function perdiPermissao() {
    await relerViagem();
    if (!vivo.current) return;
    await lerLugares();
    if (!vivo.current) return;
    setDiasDoForm([]);
    if (pedido) {
      setPedido(null);
      focoAoTerminar.current = [titulo];
    }
    erro(t.soCriador);
  }

  /** As datas da viagem mudaram com a tela aberta: relê e diz quais dos `dias` saíram dela, para desmarcar. */
  async function diasQueSairam(e: ErroApi, dias: string[], lugar?: Lugar): Promise<string[]> {
    const nova = await relerViagem();
    if (!vivo.current) return [];
    const lida = await lerLugares();
    if (!vivo.current) return [];
    const doLugar = lugar ? (lida?.find((l) => l.id === lugar.id) ?? lugar).dias : [];
    const sairam = nova ? dias.filter((d) => foraDaViagem(d, nova) && !doLugar.includes(d)) : [];
    erro(sairam.length > 0 ? t.diasSairam(t.dias(sairam.map(diaEMesCurto))) : mensagemDe(e));
    return sairam;
  }

  function adicionar(dados: DadosLugar, recusarNoCampo: (codigo: string | null) => boolean) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const antes = new Set(lista?.map((l) => l.id));
      const chave = chaveDoLugar(dados.mapsLink);
      const oMesmo = (lida: Lugar[]) => lida.find((l) => chaveDoLugar(l.mapsLink) === chave);
      const resultado = await escrever(
        () => criarLugar(conta, viagemId, dados),
        (lida) => {
          const l = oMesmo(lida);
          return (
            l !== undefined &&
            !antes.has(l.id) &&
            l.criadoPor.id === conta &&
            l.nome === dados.nome &&
            mesmosDias(l.dias, dados.dias)
          );
        },
        {
          semResposta: (lida) => {
            const l = oMesmo(lida);
            return l ? t.repetidoEm(ondeEsta(l.dias)) : t.semRespostaCriar;
          },
        },
        t.oLugar(dados.nome),
      );
      if (resultado === 'fim') return;
      if (resultado !== 'ok') {
        const { codigo } = resultado;
        if (codigo === 'sem_permissao') await perdiPermissao();
        else if (codigo === 'dia_fora_da_viagem') {
          const sairam = await diasQueSairam(resultado, dados.dias);
          setDiasDoForm((dias) => dias.filter((d) => !sairam.includes(d)));
        } else if (codigo === 'lugar_repetido') {
          const lida = await lerLugares();
          if (!vivo.current) return;
          const l = lida && oMesmo(lida);
          erro(l ? t.repetidoEm(ondeEsta(l.dias)) : mensagemDe(resultado));
        } else if (!recusarNoCampo(codigo)) erro(mensagemDe(resultado));
        return;
      }
      if (!vivo.current) return;
      // Antes de reler: a pessoa já cola o próximo link enquanto a lista chega.
      setDiasDoForm([]);
      setGeracaoDoForm((g) => g + 1);
      await terminar(t.adicionado(dados.nome, ondeEsta(dados.dias)));
    });
  }

  function salvarDias({ lugar, bloco, dias }: Extract<Pedido, { tipo: 'dias' }>) {
    if (ocupado) return;
    if (diasDoDialogo.current && !diasDoDialogo.current.conferir()) {
      // A mensagem fica no campo.
      erro(null);
      return;
    }
    void rodar(async () => {
      erro(null);
      aviso(null);
      const resultado = await escrever(
        () => editarLugar(conta, viagemId, lugar.id, { dias }),
        (lida) => lida.some((l) => l.id === lugar.id && mesmosDias(l.dias, dias)),
        { lugarId: lugar.id },
      );
      if (resultado === 'fim') return;
      if (resultado !== 'ok') {
        if (resultado.codigo === 'sem_permissao') await perdiPermissao();
        else if (resultado.codigo === 'dia_fora_da_viagem') {
          const sairam = await diasQueSairam(resultado, dias, lugar);
          setPedido((p) => (p?.tipo === 'dias' ? { ...p, dias: p.dias.filter((d) => !sairam.includes(d)) } : p));
        } else erro(mensagemDe(resultado));
        return;
      }
      await terminar(t.ficouEm(lugar.nome, ondeEsta(dias)));
      if (!vivo.current) return;
      setPedido(null);
      // O lugar pode ter saído do bloco: aí, o primeiro em que ele está.
      focoAoTerminar.current = [
        seletorDe(botaoDosDias(lugar.id, bloco)),
        seletorDe(botaoDosDias(lugar.id, blocoDe(dias[0]))),
        titulo,
      ];
    });
  }

  function salvarNome({ lugar, bloco, nome: digitado }: Extract<Pedido, { tipo: 'nome' }>) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const conferido = conferirNomeDoLugar(digitado);
      if ('erro' in conferido) {
        erro(conferido.erro);
        focoAoTerminar.current = [seletorDe('lugar-nome-novo')];
        return;
      }
      const { nome } = conferido;
      const resultado = await escrever(
        () => editarLugar(conta, viagemId, lugar.id, { nome }),
        (lida) => lida.some((l) => l.id === lugar.id && l.nome === nome),
        { lugarId: lugar.id },
      );
      if (resultado === 'fim') return;
      if (resultado !== 'ok') {
        if (resultado.codigo === 'sem_permissao') await perdiPermissao();
        else erro(mensagemDe(resultado));
        return;
      }
      await terminar(t.renomeado);
      if (!vivo.current) return;
      setPedido(null);
      focoAoTerminar.current = [seletorDe(botaoDoMenu(lugar.id, bloco)), titulo];
    });
  }

  function salvarNota(
    { lugar, bloco }: Extract<Pedido, { tipo: 'nota' }>,
    nota: string | null,
    antes: string | null,
    responder: (fim: FimDaNota) => void,
  ): Promise<void> {
    return rodar(async () => {
      limparMensagens();
      const resultado = await escrever(
        () => gravarNota(conta, viagemId, lugar.id, nota, antes),
        (lida) => lida.some((l) => l.id === lugar.id && (l.nota ?? null) === nota),
        { lugarId: lugar.id, fica: true },
      );
      if (resultado === 'fim') return;
      if (resultado !== 'ok') {
        const { codigo } = resultado;
        if (codigo === 'nota_mudou') {
          responder({ atual: resultado.nota });
          // A lista por baixo também estava velha.
          await lerLugares();
        } else if (codigo === 'nota_longa' || codigo === 'nota_invalida') {
          responder({ noCampo: mensagemDe(resultado) });
        } else erro(mensagemDe(resultado));
        return;
      }
      responder('salva');
      await terminar(nota === null ? t.nota.apagada : t.nota.salva);
      if (!vivo.current) return;
      setPedido(null);
      focoAoTerminar.current = [seletorDe(botaoDoMenu(lugar.id, bloco)), titulo];
    });
  }

  /** A nota foi escrita ou trocada depois de a confirmação abrir: nada foi apagado, e ela volta com a nota de agora. */
  async function confirmarDeNovo(lugar: Lugar, nota: string | null) {
    const lida = await lerLugares();
    if (!vivo.current) return;
    const agora = lida ? lida.find((l) => l.id === lugar.id) : { ...lugar, nota };
    if (!agora) {
      setPedido(null);
      focoAoTerminar.current = [titulo];
      erro(t.naoExiste);
      return;
    }
    setPedido((p) => (p?.tipo === 'excluir' ? { ...p, lugar: agora } : p));
    // Como ao abrir: o foco sai de Excluir.
    focoAoTerminar.current = [seletorDe('cancelar')];
    erro(t.nota.mudouAntesDeExcluir);
  }

  function excluir(lugar: Lugar) {
    void rodar(async () => {
      erro(null);
      aviso(null);
      const resultado = await escrever(
        () => excluirLugar(conta, viagemId, lugar.id, lugar.nota ?? null),
        (lida) => !lida.some((l) => l.id === lugar.id),
        { lugarId: lugar.id },
      );
      if (resultado === 'fim') return;
      if (resultado !== 'ok') {
        if (resultado.codigo === 'sem_permissao') {
          await relerViagem();
          if (!vivo.current) return;
          const agora = (await lerLugares())?.find((l) => l.id === lugar.id);
          if (!vivo.current) return;
          setPedido(null);
          focoAoTerminar.current = [titulo];
          erro(agora && agora.dias.length > 0 ? t.jaTemDia : mensagemDe(resultado));
        } else if (resultado.codigo === 'nota_mudou') await confirmarDeNovo(lugar, resultado.nota);
        else erro(mensagemDe(resultado));
        return;
      }
      setPedido(null);
      focoAoTerminar.current = [titulo];
      await terminar(t.excluido);
    });
  }

  // ---- Abrir e fechar ----

  // O botão que abriu o formulário ou a camada: fechar devolve o foco a ele.
  const abridor = useRef<string | null>(null);

  function limparMensagens() {
    erro(null);
    aviso(null);
  }

  function voltarAoAbridor() {
    erro(null);
    const de = abridor.current;
    pedirFoco(de ? [seletorDe(de), titulo] : [titulo], true);
  }

  function abrirForm() {
    limparMensagens();
    abridor.current = focoAtual();
    setDiasDoForm([]);
    setFormAberto(true);
  }

  function fecharForm() {
    abridor.current = 'novo-lugar';
    setFormAberto(false);
    voltarAoAbridor();
  }

  function abrir(p: NonNullable<Pedido>) {
    limparMensagens();
    const { lugar, bloco } = p;
    abridor.current = p.tipo === 'dias' ? botaoDosDias(lugar.id, bloco) : botaoDoMenu(lugar.id, bloco);
    setPedido(p);
  }

  function fechar() {
    setPedido(null);
    voltarAoAbridor();
  }

  // ---- Tela ----

  function itemDoLugar(l: Lugar, dia: string | null) {
    const bloco = blocoDe(dia);
    const outros = l.dias.filter((d) => d !== dia);
    const { criadoPor } = l;
    return (
      <li key={l.id} data-testid={`lugar-${l.id}-${bloco}`} className="cartao reserva">
        <IconeDoLugar tipo={l.tipoLugar} testid={`tipo-lugar-${l.id}-${bloco}`} />
        <div className="pilha-curta">
          <div>
            <h4>{l.nome}</h4>
            <HorarioDoLugar lugar={l} dia={dia} />
            {outros.length > 0 && <p className="leve">{t.tambemEm(ondeEsta(outros))}</p>}
            <p className="mini">
              {t.adicionadoPor(criadoPor.ativo ? criadoPor.nome : textos.reservas.exMembro(criadoPor.nome))}
            </p>
          </div>
          <NotaDoLugar lugar={l} dia={dia} />
          <div className="acoes">
            <ComoChegar
              reserva={{ tipo: 'atracao', titulo: l.nome, origem: l.nome, ponto: l.ponto, lugarMaps: l.lugarMaps }}
            />
            <a
              href={l.mapsLink}
              target="_blank"
              rel="noopener noreferrer"
              // O Safari do Mac não leva o Tab a links por padrão.
              tabIndex={0}
              data-testid="ver-no-maps"
              aria-label={t.verNoMapsO(l.nome)}
              className="bt bt-suave"
            >
              <Icone nome="map-pin" />
              <span>{t.verNoMaps}</span>
            </a>
            {l.podeEditar && (
              <Botao
                tipo="suave"
                curto
                data-testid={botaoDosDias(l.id, bloco)}
                aria-label={t.escolherDiasDe(l.nome)}
                ocupado={ocupado}
                onClick={() => abrir({ tipo: 'dias', lugar: l, bloco, dias: l.dias })}
              >
                {t.escolherDias}
              </Botao>
            )}
            <BotaoRedondo
              rotulo={t.opcoesDe(l.nome)}
              data-testid={botaoDoMenu(l.id, bloco)}
              aria-haspopup="dialog"
              aria-disabled={ocupado || undefined}
              onClick={() => !ocupado && abrir({ tipo: 'menu', lugar: l, bloco })}
            >
              <Icone nome="ellipsis" />
            </BotaoRedondo>
          </div>
        </div>
      </li>
    );
  }

  const carregarDeNovo = (
    <Botao
      tipo="suave"
      data-testid="carregar-lugares"
      ocupado={ocupado}
      onClick={() =>
        void rodar(async () => {
          await reler();
        })
      }
    >
      {t.carregarDeNovo}
    </Botao>
  );

  function conteudo() {
    if (!lista) {
      return falhou ? (
        <div className="pilha-curta">
          <p>{t.naoCarregou}</p>
          {carregarDeNovo}
        </div>
      ) : (
        <p className="leve">{t.carregando}</p>
      );
    }
    return (
      <>
        {desatualizada && (
          <div role="status" className="cartao pilha-curta">
            <p>{textos.viagem.desatualizada}</p>
            {carregarDeNovo}
          </div>
        )}
        {formAberto && (
          <FormLugar
            key={geracaoDoForm}
            conta={conta}
            viagem={viagem}
            souCriador={souCriador}
            dias={diasDoForm}
            aoMudarDias={setDiasDoForm}
            ocupado={ocupado}
            aoSalvar={adicionar}
            continuaEm={continuaEm}
            aoFechar={fecharForm}
            aoLimparErro={() => erro(null)}
          />
        )}
        {lista.length === 0 ? (
          <p data-testid="sem-lugares" className="vazio">
            {t.nenhum}
          </p>
        ) : (
          lugaresPorDia(lista).map(({ dia, lugares }) => {
            const bloco = blocoDe(dia);
            const id = `lugares-${viagemId}-${bloco}`;
            return (
              <section key={bloco} data-testid={`lugares-${bloco}`} aria-labelledby={id} className="pilha-curta">
                <h3 id={id} className="serifa titulo-dia">
                  {dia === null ? t.paraVisitar : tituloDoDia(dia)}
                </h3>
                {dia !== null && foraDaViagem(dia, viagem) && <p className="leve">{t.foraDaViagem}</p>}
                {lugares.length === 0 ? (
                  <p className="leve">{t.nadaParaVisitar}</p>
                ) : (
                  <ul className="pilha-curta">{lugares.map((l) => itemDoLugar(l, dia))}</ul>
                )}
              </section>
            );
          })
        )}
        <CreditoOsm lugares={lista} comHorario={algumHorario(lista)} />
      </>
    );
  }

  /** Cancelar e Salvar, no pé de um diálogo. */
  const pe = (salvar: { testid: string; rotulo: string; acao: () => void }) => (
    <>
      <Botao tipo="suave" data-testid="cancelar" ocupado={ocupado} onClick={fechar}>
        {textos.botoes.cancelar}
      </Botao>
      <Botao data-testid={salvar.testid} ocupado={ocupado} onClick={salvar.acao}>
        {salvar.rotulo}
      </Botao>
    </>
  );

  function camadaDe(p: NonNullable<Pedido>) {
    const { lugar, bloco } = p;
    // A releitura pode ter trazido outra nota, outros dias ou o horário.
    const relido = lista?.find((l) => l.id === lugar.id);
    const atual = relido ?? lugar;
    if (p.tipo === 'menu') {
      return (
        <Camada
          tipo="menu"
          titulo={t.opcoesDe(lugar.nome)}
          testid="menu"
          ancora={botaoDoMenu(lugar.id, bloco)}
          aoFechar={fechar}
        >
          <button type="button" data-testid="editar-nota" onClick={() => abrir({ tipo: 'nota', lugar: atual, bloco })}>
            <Icone nome="file-text" />
            {atual.nota ? t.nota.editar : t.nota.escrever}
          </button>
          {lugar.podeEditar && (
            <button
              type="button"
              data-testid="renomear-lugar"
              onClick={() => abrir({ tipo: 'nome', lugar, bloco, nome: lugar.nome })}
            >
              <Icone nome="pencil" />
              {t.renomear}
            </button>
          )}
          {lugar.podeExcluir && (
            <button
              type="button"
              data-testid="excluir-lugar"
              className="menu-perigo"
              onClick={() => abrir({ tipo: 'excluir', lugar: atual, bloco })}
            >
              <Icone nome="trash-2" />
              {t.excluir}
            </button>
          )}
        </Camada>
      );
    }
    if (p.tipo === 'nota') {
      return (
        <DialogoNota
          lugar={lugar}
          sumiu={lista !== null && !relido}
          ocupado={ocupado}
          continuaEm={continuaEm}
          aoSalvar={(nota, antes, responder) => salvarNota(p, nota, antes, responder)}
          aoFechar={fechar}
          aoLimparErro={() => erro(null)}
        />
      );
    }
    if (p.tipo === 'excluir') {
      const efeito = lugar.dias.length > 1 ? t.efeitoExcluirDosDias(ondeEsta(lugar.dias)) : t.efeitoExcluir;
      return (
        <Confirmacao
          titulo={t.confirmarExcluir(lugar.nome)}
          texto={lugar.nota ? `${efeito} ${t.nota.tambemApagada}` : efeito}
          extra={
            lugar.nota && (
              <p data-testid="nota-a-apagar" className="nota-lugar nota-citada">
                {lugar.nota}
              </p>
            )
          }
          rotulo={t.botaoExcluir}
          ocupado={ocupado}
          aoConfirmar={() => excluir(lugar)}
          aoCancelar={fechar}
        />
      );
    }
    if (p.tipo === 'nome') {
      return (
        <Camada
          tipo="folha"
          titulo={t.dialogoNome}
          testid="dialogo-nome"
          travada={ocupado}
          foraFecha={false}
          aoFechar={fechar}
          pe={pe({ testid: 'salvar-nome-lugar', rotulo: t.salvarNome, acao: () => salvarNome(p) })}
        >
          <Campo
            rotulo={t.form.nome}
            testid="lugar-nome-novo"
            valor={p.nome}
            aoMudar={(nome) => setPedido({ ...p, nome })}
            aoTeclar={(e) => {
              if (e.key === 'Enter' && !ocupado) salvarNome(p);
            }}
            extras={{ 'data-foco-inicial': true } as object}
          />
        </Camada>
      );
    }
    return (
      <Camada
        tipo="folha"
        titulo={t.dialogoDias(lugar.nome)}
        testid="dialogo-dias"
        travada={ocupado}
        foraFecha={false}
        aoFechar={fechar}
        pe={pe({ testid: 'salvar-dias', rotulo: t.salvarDias, acao: () => salvarDias(p) })}
      >
        <EscolhaDeDias
          ref={diasDoDialogo}
          viagem={viagem}
          escolhidos={p.dias}
          doLugar={atual.dias}
          fechaEm={(dia) => horarioDoLugar(atual, dia)?.length === 0}
          aoMudar={(dias) => setPedido({ ...p, dias })}
        />
      </Camada>
    );
  }

  return (
    <section ref={raiz} data-testid="lugares" aria-labelledby={`lugares-${viagemId}`} className="pilha">
      <div className="titulo-com-acao">
        <h2 ref={titulo} id={`lugares-${viagemId}`} tabIndex={-1} className="titulo-secao">
          {t.titulo}
        </h2>
        {lista && !formAberto && (
          <Botao curto icone="plus" data-testid="novo-lugar" ocupado={ocupado} onClick={abrirForm}>
            {t.novo}
          </Botao>
        )}
      </div>
      {conteudo()}
      {pedido && camadaDe(pedido)}
    </section>
  );
}
