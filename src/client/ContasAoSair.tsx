import { useEffect, useState } from 'react';
import { textos } from '../shared/textos';
import { lerContasDoMembro, listarGastos, type Membro } from './api';
import { fraseDoSaldo, paresAbertos } from './gastos';

const t = textos.gastos.aoSair;

/**
 * Na confirmação de remover `alvo` da viagem, ou de sair dela (sem `alvo`): avisa das contas abertas nos gastos, e não
 * impede (F05, G22). Da dívida de `alvo` com os outros, só diz que existe.
 */
export function ContasAoSair({ conta, viagemId, alvo }: { conta: string; viagemId: string; alvo: Membro | null }) {
  const [frases, setFrases] = useState<string[]>([t.conferindo]);
  const alvoId = alvo?.id;
  const nomeDoAlvo = alvo?.nome;

  useEffect(() => {
    let vale = true;
    Promise.all([listarGastos(conta, viagemId), alvoId ? lerContasDoMembro(conta, viagemId, alvoId) : null]).then(
      ([lista, doAlvo]) => {
        if (!vale) return;
        const { moeda } = lista;
        const pares = paresAbertos(lista, conta).filter((p) => alvoId === undefined || p.id === alvoId);
        const minhas = moeda ? pares.map((p) => fraseDoSaldo(p.saldo, p.nome, moeda)) : [];
        setFrases([
          ...(minhas.length > 0 ? [t.abertas(minhas), alvoId ? t.depoisDeRemover : t.depoisDeSair] : []),
          ...(doAlvo?.abertasComOutros && nomeDoAlvo ? [t.comOutros(nomeDoAlvo)] : []),
        ]);
      },
      () => vale && setFrases([t.naoConferiu]),
    );
    return () => {
      vale = false;
    };
  }, [conta, viagemId, alvoId, nomeDoAlvo]);

  return (
    <div role="status" data-testid="contas-ao-sair" className="contas-ao-sair">
      {frases.map((frase) => (
        <p key={frase}>{frase}</p>
      ))}
    </div>
  );
}
