import { useId, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { NOME_LUGAR_MAX } from '../shared/lugar';
import { conferirNome } from '../shared/nome';
import { textos } from '../shared/textos';
import { alterado } from './alterado';
import type { DadosLugar } from './api';
import { CampoLinkMaps, useLinkMaps } from './CampoLinkMaps';
import { EscolhaDeDias, type AcoesDosDias } from './EscolhaDeDias';
import { antesDeDescartar, useFaseDoTexto, useTextoAberto, type TextoAberto } from './guarda';
import type { Periodo } from './lugares';
import { Botao, Campo } from './ui';

const t = textos.lugares.form;
const PARTE = 'lugar';

const TESTIDS_DO_LINK = {
  campo: 'lugar-maps-link',
  erro: 'erro-lugar-link',
  lendo: 'lendo-lugar-link',
  lido: 'lugar-link-lido',
};

/** O nome conferido, sem espaços nas pontas, ou a mensagem do que está errado. */
export function conferirNomeDoLugar(bruto: string): { nome: string } | { erro: string } {
  const conferido = conferirNome(bruto, NOME_LUGAR_MAX);
  if ('nome' in conferido) return conferido;
  const { problema } = conferido;
  return { erro: problema === 'vazio' ? t.nomeVazio : problema === 'longoDemais' ? t.nomeLongo : t.nomeNaoAceito };
}

interface Props {
  conta: string;
  viagem: Periodo;
  /** Só o criador da viagem escolhe os dias. */
  souCriador: boolean;
  /** Ficam com quem abriu o formulário, que desmarca os que saírem da viagem. */
  dias: string[];
  aoMudarDias: (dias: string[]) => void;
  ocupado: boolean;
  continuaEm: TextoAberto['continuaEm'];
  /** `recusarNoCampo` mostra no campo a recusa que é dele; false: vale o erro geral. */
  aoSalvar: (dados: DadosLugar, recusarNoCampo: (codigo: string | null) => boolean) => void;
  /** Fecha o formulário; a pergunta, se houver texto, já foi respondida. */
  aoFechar: () => void;
  aoLimparErro: () => void;
}

/** Adicionar um lugar (só no computador). Abre com o foco no link; Enter envia, Esc cancela. */
export function FormLugar({
  conta,
  viagem,
  souCriador,
  dias,
  aoMudarDias,
  ocupado,
  continuaEm,
  aoSalvar,
  aoFechar,
  aoLimparErro,
}: Props) {
  const id = useId();
  const [nome, setNome] = useState('');
  // Salvar com o nome errado cobra o campo; enquanto a pessoa digita, ele não reclama.
  const [erroDoNome, setErroDoNome] = useState<string | null>(null);
  const campoNome = useRef<HTMLDivElement>(null);
  const escolha = useRef<AcoesDosDias>(null);
  const mudarNome = (novo: string) => {
    setNome(novo);
    setErroDoNome(null);
  };
  const focarNome = () => campoNome.current?.querySelector('input')?.focus();
  const linkMaps = useLinkMaps({
    conta,
    inicial: '',
    regra: 'obrigatorio',
    nome,
    nomeMax: NOME_LUGAR_MAX,
    aoLerNome: mudarNome,
    avisoSemLink: t.semLink,
  });

  const focarLink = useRef(linkMaps.focar);
  useLayoutEffect(() => focarLink.current(), []);

  const form = useRef<HTMLFormElement>(null);
  const { fase, salvando, comecar } = useFaseDoTexto(ocupado);
  // A data digitada e ainda não acrescentada também é texto.
  const [pendente, setPendente] = useState('');
  const valores = { link: linkMaps.texto, nome, dias, pendente };
  const [iniciais] = useState(valores);
  useTextoAberto(
    { parte: PARTE, onde: t.onde, fase, continuaEm, descartar: aoFechar, alterado: alterado(iniciais, valores) },
    form,
    salvando,
  );
  const cancelar = () => antesDeDescartar(aoFechar, PARTE);

  function enviar(e: FormEvent) {
    e.preventDefault();
    if (ocupado || linkMaps.faltaLer) return;
    linkMaps.cobrar();
    const conferido = conferirNomeDoLugar(nome);
    setErroDoNome('erro' in conferido ? conferido.erro : null);
    // Antes do link e do nome: com mais de um erro, o foco fica no primeiro campo.
    const diasProntos = escolha.current?.conferir() ?? true;
    if (linkMaps.temProblema || !linkMaps.link || 'erro' in conferido || !diasProntos) {
      // As mensagens ficam nos campos.
      aoLimparErro();
      if (linkMaps.temProblema) linkMaps.focar();
      else if ('erro' in conferido) focarNome();
      return;
    }
    const envio = linkMaps.registrarEnvio();
    comecar();
    aoSalvar({ mapsLink: linkMaps.link, nome: conferido.nome, dias: souCriador ? dias : [] }, (codigo) => {
      if (codigo !== 'nome_invalido') return envio.recusar(codigo);
      setErroDoNome(textos.errosApi.nome_invalido);
      focarNome();
      return true;
    });
  }

  return (
    <form
      ref={form}
      noValidate
      onSubmit={enviar}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !ocupado) {
          e.preventDefault();
          cancelar();
        }
      }}
      aria-labelledby={`${id}-titulo`}
      data-testid="form-lugar"
      className="cartao formulario pilha"
    >
      <h3 id={`${id}-titulo`} className="font-semibold">
        {t.titulo}
      </h3>
      <CampoLinkMaps estado={linkMaps} testids={TESTIDS_DO_LINK} travado={salvando} />
      <div ref={campoNome}>
        <Campo
          rotulo={t.nome}
          valor={nome}
          aoMudar={mudarNome}
          testid="lugar-nome"
          extras={{
            readOnly: salvando,
            'aria-required': true,
            'aria-invalid': erroDoNome !== null,
            'aria-describedby': erroDoNome ? `${id}-erro-nome` : undefined,
          }}
        />
        {erroDoNome && (
          <div className="notas-do-campo">
            <p id={`${id}-erro-nome`} role="alert" data-testid="erro-lugar-nome" className="erro-do-campo">
              {erroDoNome}
            </p>
          </div>
        )}
      </div>
      {souCriador ? (
        <EscolhaDeDias
          ref={escolha}
          testid="lugar-dias"
          viagem={viagem}
          escolhidos={dias}
          travado={salvando}
          aoMudar={aoMudarDias}
          aoMudarPendente={setPendente}
        />
      ) : (
        <p data-testid="lugar-sem-dias" className="leve">
          {t.soParaVisitar}
        </p>
      )}
      <div className="acoes">
        <Botao envia curto data-testid="salvar-lugar" ocupado={ocupado || linkMaps.faltaLer}>
          {t.salvar}
        </Botao>
        <Botao tipo="suave" curto data-testid="cancelar-lugar" ocupado={ocupado} onClick={cancelar}>
          {textos.botoes.cancelar}
        </Botao>
      </div>
    </form>
  );
}
