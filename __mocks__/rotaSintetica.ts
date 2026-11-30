import {deslocar, distanciaMetros, PontoGeografico} from '../src/geo';
import {criarPlano, PlanoDeNavegacao} from '../src/navegacao';
import {LimiteDoTrecho, Manobra, Trajeto} from '../src/tipos';

export const ORIGEM: PontoGeografico = {latitude: -23.18, longitude: -45.88};

export type Trecho = {rumo: number; metros: number};

/** Gera pontos a cada `passoM` metros ao longo de trechos retos (rumo em graus, 90 = leste, 0 = norte). */
export function gerarGeometria(trechos: Trecho[], passoM = 10, inicio: PontoGeografico = ORIGEM) {
  const pontos: PontoGeografico[] = [inicio];
  let atual = inicio;
  const fins: number[] = [];
  for (const {rumo, metros} of trechos) {
    const passos = Math.round(metros / passoM);
    for (let i = 0; i < passos; i++) {
      atual = deslocar(atual, rumo, passoM);
      pontos.push(atual);
    }
    fins.push(pontos.length - 1);
  }
  return {pontos, fins};
}

export const manobra = (parcial: Partial<Manobra> & Pick<Manobra, 'tipo' | 'indice'>): Manobra => ({
  modificador: null,
  saida: null,
  via: '',
  distanciaM: 0,
  duracaoS: 0,
  perna: 0,
  ...parcial,
});

export function criarTrajeto(pontos: PontoGeografico[], manobras: Manobra[], duracaoS = 600): Trajeto {
  let total = 0;
  for (let i = 1; i < pontos.length; i++) {
    total += distanciaMetros(pontos[i - 1], pontos[i]);
  }
  return {
    rotaId: 'RT-TESTE',
    geometria: {type: 'LineString', coordinates: pontos.map(p => [p.longitude, p.latitude])},
    distanciaM: Math.round(total),
    duracaoS,
    calculadoEm: 0,
    manobras,
    paradas: [],
  };
}

/**
 * Rota de referência com 3 paradas (A, B, C):
 *   perna 0: A → leste 1000 m → vira à esquerda → norte 800 m → B
 *   perna 1: B → norte 200 m → vira à direita → leste 400 m → C
 * Total: 2400 m.
 */
export function criarRotaDeReferencia(limites?: LimiteDoTrecho[]): {plano: PlanoDeNavegacao; trajeto: Trajeto; pontoEm: (progressoM: number) => PontoGeografico} {
  const {pontos, fins} = gerarGeometria([
    {rumo: 90, metros: 1000},
    {rumo: 0, metros: 800},
    {rumo: 0, metros: 200},
    {rumo: 90, metros: 400},
  ]);
  const trajeto = criarTrajeto(pontos, [
    manobra({tipo: 'depart', indice: 0, via: 'Rua A', distanciaM: 1000}),
    manobra({tipo: 'turn', modificador: 'left', indice: fins[0], via: 'Avenida B', distanciaM: 800}),
    manobra({tipo: 'arrive', modificador: 'right', indice: fins[1], perna: 0}),
    manobra({tipo: 'turn', modificador: 'right', indice: fins[2], via: 'Rua C', distanciaM: 400, perna: 1}),
    manobra({tipo: 'arrive', modificador: 'left', indice: fins[3], perna: 1}),
  ]);
  if (limites) {
    trajeto.limites = limites;
  }
  const plano = criarPlano(trajeto);
  return {plano, trajeto, pontoEm: progressoM => pontoNoProgresso(plano, progressoM)};
}

export function pontoNoProgresso(plano: PlanoDeNavegacao, progressoM: number): PontoGeografico {
  const alvo = Math.max(0, Math.min(plano.totalM, progressoM));
  for (let i = 0; i < plano.pontos.length - 1; i++) {
    if (alvo <= plano.acumuladoM[i + 1]) {
      const comprimento = plano.acumuladoM[i + 1] - plano.acumuladoM[i];
      const t = comprimento === 0 ? 0 : (alvo - plano.acumuladoM[i]) / comprimento;
      return {
        latitude: plano.pontos[i].latitude + (plano.pontos[i + 1].latitude - plano.pontos[i].latitude) * t,
        longitude: plano.pontos[i].longitude + (plano.pontos[i + 1].longitude - plano.pontos[i].longitude) * t,
      };
    }
  }
  return plano.pontos[plano.pontos.length - 1];
}
