import {useCallback, useMemo, useState} from 'react';
import {
  ErrosDoFiltro,
  filtrarViagens,
  filtroAtivo,
  FiltroDoHistorico,
  FILTRO_VAZIO,
  validarFiltro,
} from '../historico';
import {ArmazenamentoViagens, armazenamentoViagensSeguro} from '../servicos/armazenamentoViagens';
import {ResumoDaViagem} from '../viagens';
import {EstadoDasViagens, useViagensViewModel} from './ViagensViewModel';

export type HistoricoViewModel = {
  estado: EstadoDasViagens;
  /** Todas as viagens gravadas e as que passam pelos filtros (da mais recente para a mais antiga). */
  total: number;
  viagens: ResumoDaViagem[];
  filtro: FiltroDoHistorico;
  erros: ErrosDoFiltro;
  filtroAtivo: boolean;
  alterarFiltro: (parcial: Partial<FiltroDoHistorico>) => void;
  limparFiltros: () => void;
  recarregar: () => Promise<void>;
  apagar: (viagem: ResumoDaViagem) => Promise<boolean>;
};

/**
 * Histórico de viagens (US09.01): lê as viagens gravadas no aparelho (sem internet) e aplica período, rota e status.
 * Os filtros são só estado da tela; um erro de data nunca derruba a lista.
 */
export function useHistoricoViewModel(
  usuarioId: string,
  armazenamento: ArmazenamentoViagens = armazenamentoViagensSeguro,
  agora: () => number = Date.now,
): HistoricoViewModel {
  const lista = useViagensViewModel(usuarioId, armazenamento);
  const [filtro, setFiltro] = useState<FiltroDoHistorico>(FILTRO_VAZIO);

  const todas = lista.estado.tipo === 'pronto' ? lista.estado.viagens : null;
  const viagens = useMemo(() => (todas ? filtrarViagens(todas, filtro, agora()) : []), [todas, filtro, agora]);
  const erros = useMemo(() => validarFiltro(filtro), [filtro]);

  const alterarFiltro = useCallback((parcial: Partial<FiltroDoHistorico>) => setFiltro(atual => ({...atual, ...parcial})), []);
  const limparFiltros = useCallback(() => setFiltro(FILTRO_VAZIO), []);

  return {
    estado: lista.estado,
    total: todas?.length ?? 0,
    viagens,
    filtro,
    erros,
    filtroAtivo: filtroAtivo(filtro),
    alterarFiltro,
    limparFiltros,
    recarregar: lista.recarregar,
    apagar: lista.apagar,
  };
}
