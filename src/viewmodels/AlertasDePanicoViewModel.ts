import {useCallback, useEffect, useRef, useState} from 'react';
import {AppState} from 'react-native';
import {POLITICA_PANICO} from '../panico';
import * as api from '../servicos/api';
import {AlertaDePanico, ListaDeAlertas} from '../tipos';
import {ObservadorDePrimeiroPlano, useConsultaPeriodica} from './consultaPeriodica';

export type ServicoAlertas = {
  listar: () => Promise<ListaDeAlertas>;
  atender: (id: number) => Promise<AlertaDePanico>;
};

export const servicoAlertasApi: ServicoAlertas = {
  listar: api.buscarAlertasDePanico,
  atender: api.atenderAlertaDePanico,
};

export type DependenciasAlertas = {
  servico: ServicoAlertas;
  observarAppState: ObservadorDePrimeiroPlano;
  intervaloMs: number;
};

export const dependenciasAlertasPadrao: DependenciasAlertas = {
  servico: servicoAlertasApi,
  observarAppState: aoMudar => {
    const assinatura = AppState.addEventListener('change', estado => aoMudar(estado === 'active'));
    return () => assinatura.remove();
  },
  intervaloMs: POLITICA_PANICO.consultaMs,
};

export type AlertasViewModel = {
  /** Alertas abertos, do mais recente para o mais antigo. */
  abertos: AlertaDePanico[];
  /** A última consulta falhou: os alertas mostrados podem estar desatualizados. */
  semAtualizacao: boolean;
  atendendo: number | null;
  atender: (id: number) => Promise<{ok: true} | {ok: false; mensagem: string}>;
  atualizar: () => Promise<void>;
};

/** Alertas de pânico abertos para o gestor: consulta a cada 10 s com o app em primeiro plano. */
export function useAlertasDePanicoViewModel(
  ativo = true,
  dependencias: DependenciasAlertas = dependenciasAlertasPadrao,
): AlertasViewModel {
  const {servico, observarAppState, intervaloMs} = dependencias;
  const [abertos, setAbertos] = useState<AlertaDePanico[]>([]);
  const [semAtualizacao, setSemAtualizacao] = useState(false);
  const [atendendo, setAtendendo] = useState<number | null>(null);
  const consulta = useRef(0);
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  const atualizar = useCallback(async () => {
    const minha = ++consulta.current;
    try {
      const {alertas} = await servico.listar();
      if (vivo.current && minha === consulta.current) {
        setAbertos(alertas.filter(a => a.status === 'aberto'));
        setSemAtualizacao(false);
      }
    } catch {
      if (vivo.current && minha === consulta.current) {
        setSemAtualizacao(true);
      }
    }
  }, [servico]);

  useConsultaPeriodica(
    () => {
      atualizar();
    },
    intervaloMs,
    ativo,
    observarAppState,
  );

  const atender = useCallback(
    async (id: number) => {
      setAtendendo(id);
      try {
        await servico.atender(id);
        consulta.current += 1;
        if (vivo.current) {
          setAbertos(atuais => atuais.filter(a => a.id !== id));
        }
        return {ok: true as const};
      } catch (falha) {
        const mensagem =
          falha instanceof api.ErroApi && falha.status === api.SEM_CONEXAO
            ? 'Sem conexão: o alerta continua aberto. Tente de novo.'
            : falha instanceof Error && falha.message
              ? falha.message
              : 'Não foi possível marcar como atendido.';
        return {ok: false as const, mensagem};
      } finally {
        if (vivo.current) {
          setAtendendo(null);
        }
      }
    },
    [servico],
  );

  return {abertos, semAtualizacao, atendendo, atender, atualizar};
}
