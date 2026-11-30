import {useCallback, useRef, useState} from 'react';
import {ArmazenamentoPanico, armazenamentoPanicoSeguro} from '../servicos/armazenamentoPanico';
import {ArmazenamentoPreferencias, armazenamentoPreferenciasSeguro} from '../servicos/armazenamentoPreferencias';
import {ArmazenamentoViagens, armazenamentoViagensSeguro} from '../servicos/armazenamentoViagens';
import {Papel} from '../tipos';

export type DependenciasDeApagar = {
  viagens: ArmazenamentoViagens;
  panico: ArmazenamentoPanico;
  preferencias: ArmazenamentoPreferencias;
};

export const dependenciasDeApagarPadrao: DependenciasDeApagar = {
  viagens: armazenamentoViagensSeguro,
  panico: armazenamentoPanicoSeguro,
  preferencias: armazenamentoPreferenciasSeguro,
};

/**
 * Parte de "Apagar meus dados" que mexe no estado em memória de outros ViewModels (rota baixada, alertas de pânico,
 * tamanho do texto). Cada uma já apaga também o que está guardado no aparelho.
 */
export type AcaoLocal = {nome: string; executar: () => Promise<void> | void};

export type ResumoDaLimpeza = {
  viagens: number;
  /** Etapas que falharam (nome); vazio quando tudo foi apagado. */
  falhas: string[];
};

export type EstadoDoApagar =
  | {tipo: 'ocioso'}
  | {tipo: 'apagando'}
  | {tipo: 'concluido'; resumo: ResumoDaLimpeza}
  | {tipo: 'erro'; mensagem: string};

export type ApagarDadosViewModel = {
  estado: EstadoDoApagar;
  apagar: () => Promise<ResumoDaLimpeza | null>;
  limpar: () => void;
};

/**
 * "Apagar meus dados deste aparelho" (US12): histórico de viagens, cópia local dos contatos, fila offline (rota baixada,
 * assinaturas e alertas ainda não enviados) e preferências. Nunca mexe no servidor, no login nem no aceite. Cada etapa
 * é independente: uma falha não impede as outras e é relatada pelo nome.
 */
export function useApagarDadosViewModel({
  usuarioId,
  papel,
  acoes = [],
  dependencias = dependenciasDeApagarPadrao,
}: {
  usuarioId: string;
  papel: Papel;
  acoes?: AcaoLocal[];
  dependencias?: DependenciasDeApagar;
}): ApagarDadosViewModel {
  const [estado, setEstado] = useState<EstadoDoApagar>({tipo: 'ocioso'});
  const emAndamento = useRef(false);
  const acoesRef = useRef(acoes);
  acoesRef.current = acoes;

  const apagar = useCallback(async () => {
    if (emAndamento.current) {
      return null;
    }
    emAndamento.current = true;
    setEstado({tipo: 'apagando'});
    const falhas: string[] = [];
    let viagensApagadas = 0;

    async function etapa(nome: string, tarefa: () => Promise<void> | void) {
      try {
        await tarefa();
      } catch {
        falhas.push(nome);
      }
    }

    // Primeiro o que está em memória (para de enviar, de gravar e de reenviar), depois o armazenamento.
    for (const acao of acoesRef.current) {
      await etapa(acao.nome, acao.executar);
    }
    if (papel === 'motorista') {
      await etapa('histórico de viagens', async () => {
        const viagens = await dependencias.viagens.listar(usuarioId);
        for (const viagem of viagens) {
          await dependencias.viagens.remover(viagem.id, viagem.segmentos);
          viagensApagadas++;
        }
      });
      await etapa('contatos de emergência (cópia local)', () => dependencias.panico.salvarContatos(usuarioId, []));
      await etapa('alertas de pânico não enviados', () => dependencias.panico.salvarFila(usuarioId, []));
    }
    await etapa('preferências', () => dependencias.preferencias.apagar());

    const resumo: ResumoDaLimpeza = {viagens: viagensApagadas, falhas};
    emAndamento.current = false;
    setEstado(
      falhas.length === 0
        ? {tipo: 'concluido', resumo}
        : {tipo: 'erro', mensagem: `Não foi possível apagar: ${falhas.join(', ')}. O que deu certo já foi apagado.`},
    );
    return resumo;
  }, [usuarioId, papel, dependencias]);

  const limpar = useCallback(() => setEstado({tipo: 'ocioso'}), []);

  return {estado, apagar, limpar};
}
