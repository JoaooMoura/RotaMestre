import {useCallback, useEffect, useRef, useState} from 'react';
import {MINIMO_CARACTERES_BUSCA, paraOtimizar, temLocalizacao} from '../roteirizacao';
import * as api from '../servicos/api';
import {CandidatoDeEndereco, Parada, ParadaParaOtimizar, ResultadoDaOtimizacao} from '../tipos';

export type ServicoRoteirizacao = {
  geocodificar: (endereco: string) => Promise<CandidatoDeEndereco[]>;
  otimizar: (paradas: ParadaParaOtimizar[]) => Promise<ResultadoDaOtimizacao>;
};

export const servicoRoteirizacaoApi: ServicoRoteirizacao = {
  geocodificar: async endereco => (await api.geocodificarEndereco(endereco)).candidatos,
  otimizar: api.otimizarParadas,
};

function mensagemDeErro(falha: unknown, padrao: string) {
  return falha instanceof Error && falha.message ? falha.message : padrao;
}

// ---------------------------------------------------------------------------------------------------------------
// Busca de endereço (sugestões)
// ---------------------------------------------------------------------------------------------------------------

export type EstadoDaBusca =
  | {tipo: 'ocioso'}
  | {tipo: 'carregando'}
  | {tipo: 'vazio'}
  | {tipo: 'erro'; mensagem: string}
  | {tipo: 'pronto'; candidatos: CandidatoDeEndereco[]};

export type BuscaDeEnderecoViewModel = {
  estado: EstadoDaBusca;
  buscar: (endereco: string) => Promise<void>;
  limpar: () => void;
};

/** Sugestões de local para o endereço digitado. Respostas atrasadas (de uma busca já substituída) são descartadas. */
export function useBuscaDeEndereco(servico: ServicoRoteirizacao = servicoRoteirizacaoApi): BuscaDeEnderecoViewModel {
  const [estado, setEstado] = useState<EstadoDaBusca>({tipo: 'ocioso'});
  const busca = useRef(0);
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  const buscar = useCallback(
    async (endereco: string) => {
      const texto = endereco.trim();
      const minha = ++busca.current;
      if (texto.length < MINIMO_CARACTERES_BUSCA) {
        setEstado({tipo: 'erro', mensagem: `Digite pelo menos ${MINIMO_CARACTERES_BUSCA} caracteres do endereço para buscar.`});
        return;
      }
      setEstado({tipo: 'carregando'});
      try {
        const candidatos = await servico.geocodificar(texto);
        if (!vivo.current || minha !== busca.current) {
          return;
        }
        setEstado(candidatos.length === 0 ? {tipo: 'vazio'} : {tipo: 'pronto', candidatos});
      } catch (falha) {
        if (!vivo.current || minha !== busca.current) {
          return;
        }
        setEstado({tipo: 'erro', mensagem: mensagemDeErro(falha, 'Não foi possível buscar o endereço agora.')});
      }
    },
    [servico],
  );

  const limpar = useCallback(() => {
    busca.current++;
    setEstado({tipo: 'ocioso'});
  }, []);

  return {estado, buscar, limpar};
}

// ---------------------------------------------------------------------------------------------------------------
// Otimização da ordem
// ---------------------------------------------------------------------------------------------------------------

export type EstadoDaOtimizacao =
  | {tipo: 'ocioso'}
  | {tipo: 'carregando'; etapa: 'localizando' | 'otimizando'}
  | {tipo: 'erro'; mensagem: string}
  | {
      tipo: 'pronto';
      resultado: ResultadoDaOtimizacao;
      /** As paradas já com as coordenadas encontradas durante a otimização (aceitando ou não a nova ordem). */
      paradas: Parada[];
      /** Paradas cujo endereço não foi localizado (o gestor pode corrigir o endereço). */
      naoLocalizadas: string[];
    };

export type OtimizacaoViewModel = {
  estado: EstadoDaOtimizacao;
  otimizar: (paradas: Parada[]) => Promise<void>;
  /** Fecha o resultado (aceito ou descartado) e volta ao estado inicial. */
  encerrar: () => void;
};

/**
 * "Otimizar ordem": primeiro localiza no mapa as paradas que ainda não têm coordenadas (primeiro candidato do
 * endereço, uma por vez — o servidor espaça os pedidos), depois pede ao servidor a melhor sequência. Quem decide
 * é o gestor: o resultado só é aplicado quando ele aceita.
 */
export function useOtimizacao(servico: ServicoRoteirizacao = servicoRoteirizacaoApi): OtimizacaoViewModel {
  const [estado, setEstado] = useState<EstadoDaOtimizacao>({tipo: 'ocioso'});
  const execucao = useRef(0);
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    return () => {
      vivo.current = false;
    };
  }, []);

  const otimizar = useCallback(
    async (paradas: Parada[]) => {
      const minha = ++execucao.current;
      const atual = () => vivo.current && minha === execucao.current;
      setEstado({tipo: 'carregando', etapa: 'localizando'});

      const localizadas: Parada[] = [];
      const naoLocalizadas: string[] = [];
      let servicoFora = false;
      for (const parada of paradas) {
        if (temLocalizacao(parada)) {
          localizadas.push(parada);
          continue;
        }
        if (servicoFora) {
          naoLocalizadas.push(parada.id);
          localizadas.push(parada);
          continue;
        }
        try {
          const [primeiro] = await servico.geocodificar(parada.endereco);
          if (!atual()) {
            return;
          }
          if (primeiro) {
            localizadas.push({...parada, latitude: primeiro.latitude, longitude: primeiro.longitude});
          } else {
            naoLocalizadas.push(parada.id);
            localizadas.push(parada);
          }
        } catch {
          if (!atual()) {
            return;
          }
          servicoFora = true;
          naoLocalizadas.push(parada.id);
          localizadas.push(parada);
        }
      }

      setEstado({tipo: 'carregando', etapa: 'otimizando'});
      try {
        const resultado = await servico.otimizar(paraOtimizar(localizadas));
        if (!atual()) {
          return;
        }
        setEstado({tipo: 'pronto', resultado, paradas: localizadas, naoLocalizadas});
      } catch (falha) {
        if (!atual()) {
          return;
        }
        setEstado({tipo: 'erro', mensagem: mensagemDeErro(falha, 'Não foi possível otimizar a ordem agora.')});
      }
    },
    [servico],
  );

  const encerrar = useCallback(() => {
    execucao.current++;
    setEstado({tipo: 'ocioso'});
  }, []);

  return {estado, otimizar, encerrar};
}
