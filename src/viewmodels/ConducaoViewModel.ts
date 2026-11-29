import {useCallback, useEffect, useMemo, useState} from 'react';
import {EstimativaDaParada, estimarParada, proximaParada, textoDaInstrucao} from '../conducao';
import {Parada, Rota, Trajeto} from '../tipos';
import {ServicoVoz} from '../servicos/vozTipos';
import {usePosicaoAtual, useRestricaoPorMovimento} from './LocalizacaoViewModel';
import {usePreferencias} from './PreferenciasViewModel';

export type MotivoDoModoConducao = 'movimento' | 'manual';

export type ModoConducao = {
  ativo: boolean;
  motivo: MotivoDoModoConducao | null;
  /** "Não estou dirigindo": sai do modo ligado pelo movimento até o veículo parar. Não desliga o interruptor manual. */
  dispensar: () => void;
};

/**
 * Quando mostrar a tela de condução (US11.01): só com a rota em andamento e se o veículo está em movimento (a partir de
 * 8 km/h) ou o motorista ligou o interruptor no Perfil. Ao parar (3 leituras abaixo de 2 km/h) o movimento deixa de
 * valer e a tela normal volta sozinha; o interruptor manual continua valendo até ser desligado.
 */
export function useModoConducao(rotaEmAndamento: boolean): ModoConducao {
  const emMovimento = useRestricaoPorMovimento();
  const {conducaoManual, definirConducaoManual} = usePreferencias();
  const [dispensado, setDispensado] = useState(false);

  // Parou: a próxima vez que andar, o modo volta a ligar.
  useEffect(() => {
    if (!emMovimento) {
      setDispensado(false);
    }
  }, [emMovimento]);

  const dispensar = useCallback(() => {
    setDispensado(true);
    definirConducaoManual(false);
  }, [definirConducaoManual]);

  const ativo = rotaEmAndamento && (conducaoManual || (emMovimento && !dispensado));
  const motivo: MotivoDoModoConducao | null = !ativo ? null : conducaoManual ? 'manual' : 'movimento';
  return {ativo, motivo, dispensar};
}

export type InstrucaoFalada =
  | {tipo: 'nenhuma'}
  | {tipo: 'falada'; texto: string}
  /** A voz não está disponível ou falhou: o texto continua na tela. */
  | {tipo: 'semVoz'; texto: string; motivo: string};

export type ConducaoViewModel = {
  parada: Parada | null;
  estimativa: EstimativaDaParada | null;
  instrucao: InstrucaoFalada;
  ouvir: () => Promise<void>;
};

type Opcoes = {
  rota: Rota;
  /** Trajeto da rota (do servidor ou baixado); sem ele, a estimativa é só a distância em linha reta. */
  trajeto: Trajeto | null;
  voz: ServicoVoz;
  agora?: () => number;
};

/** Dados da tela de condução: próxima parada, distância e tempo, e a instrução falada. */
export function useConducaoViewModel({rota, trajeto, voz, agora = Date.now}: Opcoes): ConducaoViewModel {
  const posicao = usePosicaoAtual();
  const [instrucao, setInstrucao] = useState<InstrucaoFalada>({tipo: 'nenhuma'});
  const parada = useMemo(() => proximaParada(rota), [rota]);
  const latitude = posicao?.latitude;
  const longitude = posicao?.longitude;

  const estimativa = useMemo(
    () =>
      latitude !== undefined && longitude !== undefined && parada
        ? estimarParada(trajeto, {latitude, longitude}, parada, agora())
        : null,
    [trajeto, latitude, longitude, parada, agora],
  );

  const ouvir = useCallback(async () => {
    const texto = textoDaInstrucao(parada, estimativa);
    try {
      const disponibilidade = await voz.verificarDisponibilidade();
      if (disponibilidade !== 'disponivel') {
        setInstrucao({
          tipo: 'semVoz',
          texto,
          motivo:
            disponibilidade === 'semPortugues'
              ? 'Sem voz em português neste aparelho. Leia a instrução na tela.'
              : 'Voz indisponível neste aparelho. Leia a instrução na tela.',
        });
        return;
      }
      setInstrucao({tipo: 'falada', texto});
      await voz.falar(texto, {interromper: true});
    } catch {
      setInstrucao({tipo: 'semVoz', texto, motivo: 'Não foi possível falar a instrução. Leia na tela.'});
    }
  }, [parada, estimativa, voz]);

  return {parada, estimativa, instrucao, ouvir};
}
