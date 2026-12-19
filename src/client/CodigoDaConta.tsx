import { useEffect, useState } from 'react';
import { textos } from '../shared/textos';
import { buscarSituacao, type Situacao } from './recuperacao';
import { Botao, useMensagens, useVivo } from './ui';

const formatoData = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'long', timeStyle: 'short' });

export interface CodigoDaConta {
  /** null enquanto não se sabe (carregando ou sem internet): nesse caso não avisa. */
  temCodigo: boolean | null;
  /** Sabe-se que a pessoa não tem código. */
  falta: boolean;
  recuperadaEm: number | null;
  marcarGerado: () => void;
  avisoFechado: boolean;
  fecharAviso: () => void;
}

/** Situação do código de recuperação de quem está conectado. Vale para o app todo, até a conta mudar. */
export function useCodigo(): CodigoDaConta {
  const [situacao, setSituacao] = useState<Situacao | null>(null);
  const [gerou, setGerou] = useState(false);
  const [avisoFechado, setAvisoFechado] = useState(false);

  useEffect(() => {
    let ativo = true;
    buscarSituacao()
      .then((s) => {
        if (ativo) setSituacao(s);
      })
      .catch(() => {
        // Sem a situação, a tela segue útil: gerar continua disponível.
      });
    return () => {
      ativo = false;
    };
  }, []);

  const temCodigo = gerou || (situacao?.temCodigo ?? null);
  return {
    temCodigo,
    falta: temCodigo === false,
    recuperadaEm: situacao?.recuperadaEm ?? null,
    marcarGerado: () => setGerou(true),
    avisoFechado,
    fecharAviso: () => setAvisoFechado(true),
  };
}

/** Quando a conta foi recuperada. Serve de alerta: pode não ter sido a própria pessoa. */
export function RecuperadaEm({ codigo }: { codigo: CodigoDaConta }) {
  if (codigo.recuperadaEm === null) return null;
  return (
    <p data-testid="recuperada-em" className="leve">
      {textos.codigo.recuperadaEm(formatoData.format(codigo.recuperadaEm))}
      {codigo.falta && ` ${textos.codigo.gereOutro}`}
    </p>
  );
}

/** Lembrete no topo da tela, para quem não tem código. "Agora não" vale até a próxima abertura do app. */
export function AvisoDoCodigo({
  codigo,
  comData,
  aoAbrirConta,
}: {
  codigo: CodigoDaConta;
  /** Com a folha da conta aberta, é ela que mostra a data da recuperação. */
  comData: boolean;
  aoAbrirConta: () => void;
}) {
  if (!codigo.falta || codigo.avisoFechado) return comData ? <RecuperadaEm codigo={codigo} /> : null;
  return (
    <section className="cartao pilha-curta">
      <p data-testid="avisar-codigo" className="font-semibold">
        {textos.codigo.aviso}
      </p>
      {comData && <RecuperadaEm codigo={codigo} />}
      <div className="lado-a-lado">
        <Botao tipo="suave" onClick={aoAbrirConta}>
          {textos.codigo.guardar}
        </Botao>
        <Botao tipo="texto" data-testid="fechar-aviso" onClick={codigo.fecharAviso}>
          {textos.codigo.fecharAviso}
        </Botao>
      </div>
    </section>
  );
}

/** O código recém-gerado, para copiar, compartilhar e guardar. */
export function CodigoNaTela({
  codigo,
  ocupado,
  aoGuardar,
}: {
  codigo: string;
  ocupado: boolean;
  aoGuardar: () => void;
}) {
  const { erro } = useMensagens();
  const vivo = useVivo();
  const [copiado, setCopiado] = useState(false);

  // Direto no toque: o iPhone só libera a área de transferência e o compartilhar a partir dele.
  async function copiar() {
    setCopiado(false);
    erro(null);
    try {
      await navigator.clipboard.writeText(codigo);
      setCopiado(true);
    } catch {
      if (vivo.current) erro(textos.erros.naoCopiou);
    }
  }

  async function compartilhar() {
    erro(null);
    try {
      await navigator.share({ text: codigo });
    } catch (e) {
      // Fechar o menu de compartilhar não é erro.
      if (!vivo.current || (e instanceof Error && e.name === 'AbortError')) return;
      erro(textos.erros.naoCompartilhou);
    }
  }

  return (
    <div className="pilha">
      <p data-testid="codigo" className="cartao codigo">
        {codigo}
      </p>
      <p>{textos.codigo.orientacao}</p>
      <div className="pilha-curta">
        <Botao data-testid="copiar-codigo" disabled={ocupado} onClick={() => void copiar()}>
          {copiado ? textos.codigo.copiado : textos.codigo.copiar}
        </Botao>
        {typeof navigator.share === 'function' && (
          <Botao tipo="suave" data-testid="compartilhar-codigo" disabled={ocupado} onClick={() => void compartilhar()}>
            {textos.codigo.compartilhar}
          </Botao>
        )}
        <Botao tipo="texto" data-testid="codigo-guardado" onClick={aoGuardar}>
          {textos.codigo.guardado}
        </Botao>
      </div>
    </div>
  );
}
