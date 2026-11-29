import {distanciaMetros, PontoGeografico} from './geo';
import {formatarDistancia, formatarDuracao} from './mapa';
import {criarPlano, POLITICA_NAVEGACAO, projetar} from './navegacao';
import {calcularPrevisoes} from './previsao';
import {Parada, Rota, Trajeto} from './tipos';

/**
 * Modo condução (US11.01): tela simplificada para quem está dirigindo. Valores de projeto: texto de pelo menos
 * 20 sp, alvos de toque de pelo menos 64 dp. O gatilho de movimento é o mesmo da restrição de digitação
 * (a partir de 8 km/h; volta ao normal depois de 3 leituras abaixo de 2 km/h).
 */
export const POLITICA_CONDUCAO = {
  textoMinimoSp: 20,
  alvoMinimoDp: 64,
} as const;

/** Primeira parada que ainda não foi encerrada (a próxima a atender). */
export function proximaParada(rota: Rota): Parada | null {
  return rota.paradas.find(p => p.status === 'Pendente' || p.status === 'Em andamento') ?? null;
}

export type EstimativaDaParada = {
  distanciaM: number;
  /** Tempo de viagem até a parada, em segundos; nulo quando só dá para medir em linha reta. */
  duracaoS: number | null;
  /** `rota`: medida pelo trajeto; `linhaReta`: sem trajeto, distância direta (aproximada). */
  origem: 'rota' | 'linhaReta';
  /** Texto da próxima manobra do trajeto ("Vire à direita..."), se houver. */
  manobra: string | null;
};

/**
 * Distância e tempo até a parada. Com trajeto e o veículo perto dele: posição projetada na rota (distância pelas vias e
 * tempo pela velocidade média do trajeto). Longe do trajeto ou sem trajeto, mas com a parada geolocalizada: só a distância em linha reta. Sem posição: nulo.
 */
export function estimarParada(
  trajeto: Trajeto | null,
  posicao: PontoGeografico | null,
  parada: Parada,
  agora: number,
): EstimativaDaParada | null {
  if (!posicao) {
    return null;
  }
  if (trajeto && trajeto.geometria.coordinates.length >= 2) {
    const plano = criarPlano(trajeto);
    const projecao = projetar(plano, posicao, null);
    const alvo = trajeto.paradas.find(p => p.id === parada.id);
    // Longe do trajeto a conta pelas vias não vale (a posição projetada seria a de um ponto qualquer da rota).
    if (projecao && alvo && projecao.distanciaDaRotaM <= POLITICA_NAVEGACAO.desvioM) {
      const previsao = calcularPrevisoes(plano, trajeto.paradas, projecao.progressoM, agora).find(p => p.paradaId === parada.id);
      if (previsao && previsao.chegadaEm !== null) {
        const proxima = plano.manobras.find(m => m.posicaoM > projecao.progressoM + 5 && m.tipo !== 'depart');
        return {
          distanciaM: previsao.distanciaM,
          duracaoS: Math.max(0, Math.round((previsao.chegadaEm - agora) / 1000)),
          origem: 'rota',
          manobra: proxima?.texto ?? null,
        };
      }
    }
  }
  if (parada.latitude !== undefined && parada.longitude !== undefined) {
    return {
      distanciaM: distanciaMetros(posicao, {latitude: parada.latitude, longitude: parada.longitude}),
      duracaoS: null,
      origem: 'linhaReta',
      manobra: null,
    };
  }
  return null;
}

export const descreverDistancia = (estimativa: EstimativaDaParada | null) =>
  estimativa ? `${estimativa.origem === 'linhaReta' ? '≈ ' : ''}${formatarDistancia(estimativa.distanciaM)}` : '—';

export const descreverTempo = (estimativa: EstimativaDaParada | null) =>
  estimativa?.duracaoS !== null && estimativa?.duracaoS !== undefined ? formatarDuracao(estimativa.duracaoS) : '—';

/** O que a voz diz ao tocar "Ouvir instrução": a parada, quanto falta e, se houver, a próxima manobra. */
export function textoDaInstrucao(parada: Parada | null, estimativa: EstimativaDaParada | null): string {
  if (!parada) {
    return 'Todas as paradas foram finalizadas.';
  }
  const partes = [`Próxima parada: ${parada.destinatario}. ${parada.endereco}.`];
  if (estimativa) {
    const distancia = formatarDistancia(estimativa.distanciaM).replace(' m', ' metros').replace(' km', ' quilômetros');
    partes.push(
      estimativa.duracaoS !== null
        ? `Faltam ${distancia}, cerca de ${formatarDuracao(estimativa.duracaoS).replace(' min', ' minutos').replace(' h', ' horas')}.`
        : `Faltam cerca de ${distancia}, em linha reta.`,
    );
    if (estimativa.manobra) {
      partes.push(`Em seguida: ${estimativa.manobra}`);
    }
  } else {
    partes.push('Aguardando o sinal de GPS para calcular a distância.');
  }
  return partes.join(' ');
}
