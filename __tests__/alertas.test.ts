import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {
  alertaDeAproximacao,
  avaliarVelocidade,
  ESTADO_INICIAL_DA_VELOCIDADE,
  EstadoDaVelocidade,
  limiteEm,
  POLITICA_ALERTAS,
} from '../src/alertas';
import {criarPlano, GuiaDeNavegacao} from '../src/navegacao';

// Rota de referência com pontos a cada 10 m: ponto 0–100 (leste), 100–180 (norte), 180–200, 200–240.
const LIMITES = [
  {indice: 0, kmh: 60},
  {indice: 100, kmh: null},
  {indice: 180, kmh: 40},
];

describe('limite validado ao longo da rota', () => {
  const {plano} = criarRotaDeReferencia(LIMITES);

  test('cada trecho tem o limite do ponto em que começa; onde é nulo, é indisponível', () => {
    expect(limiteEm(plano, 0)).toBe(60);
    expect(limiteEm(plano, 999)).toBe(60);
    expect(limiteEm(plano, 1000)).toBeNull();
    expect(limiteEm(plano, 1799)).toBeNull();
    expect(limiteEm(plano, 1800)).toBe(40);
    expect(limiteEm(plano, 2400)).toBe(40);
  });

  test('trajeto sem limites (baixado antes da US05.05) não tem limite em lugar nenhum', () => {
    const semLimites = criarPlano({...criarRotaDeReferencia().trajeto, limites: undefined});
    expect(semLimites.limites).toEqual([]);
    expect(limiteEm(semLimites, 500)).toBeNull();
  });

  test('limites malformados são ignorados em vez de derrubar a navegação', () => {
    const base = criarRotaDeReferencia().trajeto;
    const plano2 = criarPlano({...base, limites: [{indice: -1, kmh: 50}, {indice: 0, kmh: 0}, {indice: 2.5, kmh: 50}, {indice: 0, kmh: 30}]});
    expect(plano2.limites).toEqual([{deM: 0, kmh: 30}]);
  });
});

function ler(estado: EstadoDaVelocidade, kmh: number | null, limiteKmh: number | null, agora = 0, precisaoM: number | null = 5) {
  return avaliarVelocidade(estado, {kmh, limiteKmh, precisaoM, agora});
}

describe('excesso de velocidade', () => {
  test('dentro do limite ou na tolerância de 5 km/h não alerta', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    for (const kmh of [50, 60, 62, 65, 65, 65, 65]) {
      const r = ler(estado, kmh, 60);
      estado = r.estado;
      expect(r.alertar).toBe(false);
      expect(r.info.excesso).toBe(false);
    }
  });

  test('alerta uma única vez, na 3ª leitura seguida acima do limite + 5 km/h', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    const alertas: boolean[] = [];
    for (let i = 0; i < 6; i++) {
      const r = ler(estado, 80, 60, i * 1000);
      estado = r.estado;
      alertas.push(r.alertar);
      expect(r.info.excesso).toBe(i >= 2);
    }
    expect(alertas).toEqual([false, false, true, false, false, false]);
  });

  test('uma leitura isolada acima do limite (ruído do GPS) não alerta', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    for (const kmh of [80, 55, 80, 55, 80, 55]) {
      const r = ler(estado, kmh, 60);
      estado = r.estado;
      expect(r.alertar).toBe(false);
    }
  });

  test('repete o aviso só depois de 60 s de excesso contínuo', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    const instantes: number[] = [];
    for (let s = 0; s <= 130; s++) {
      const r = ler(estado, 80, 60, s * 1000);
      estado = r.estado;
      if (r.alertar) {
        instantes.push(s);
      }
    }
    expect(instantes).toEqual([2, 62, 122]);
  });

  test('o excesso só termina após 3 leituras seguidas dentro do limite; a tolerância não libera', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    for (let i = 0; i < 3; i++) {
      estado = ler(estado, 80, 60, i * 1000).estado;
    }
    expect(estado.excesso).toBe(true);
    estado = ler(estado, 63, 60).estado; // entre o limite e a tolerância
    expect(estado.excesso).toBe(true);
    estado = ler(estado, 58, 60).estado;
    estado = ler(estado, 58, 60).estado;
    expect(estado.excesso).toBe(true);
    const r = ler(estado, 58, 60);
    expect(r.info.excesso).toBe(false);
    // Depois de liberado, um novo excesso volta a alertar.
    let novo = r.estado;
    let alertou = false;
    for (let i = 0; i < 3; i++) {
      const x = ler(novo, 90, 60, 200_000 + i * 1000);
      novo = x.estado;
      alertou = alertou || x.alertar;
    }
    expect(alertou).toBe(true);
  });

  test('sem limite validado nunca há alerta, mesmo em velocidade alta, e o estado é zerado', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    for (let i = 0; i < 5; i++) {
      const r = ler(estado, 140, null, i * 1000);
      estado = r.estado;
      expect(r.alertar).toBe(false);
      expect(r.info).toEqual({kmh: 140, limiteKmh: null, excesso: false});
    }
    expect(estado).toEqual(ESTADO_INICIAL_DA_VELOCIDADE);
  });

  test('ao sair de um trecho com limite para um sem limite o excesso em curso é encerrado', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    for (let i = 0; i < 3; i++) {
      estado = ler(estado, 80, 60, i * 1000).estado;
    }
    expect(estado.excesso).toBe(true);
    expect(ler(estado, 80, null).info.excesso).toBe(false);
  });

  test('leitura sem velocidade ou com precisão ruim não decide nada', () => {
    let estado = ESTADO_INICIAL_DA_VELOCIDADE;
    for (let i = 0; i < 2; i++) {
      estado = ler(estado, 80, 60, i * 1000).estado;
    }
    const semVelocidade = ler(estado, null, 60, 3000);
    expect(semVelocidade.estado).toBe(estado);
    expect(semVelocidade.alertar).toBe(false);
    const imprecisa = ler(estado, 80, 60, 3000, POLITICA_ALERTAS.precisaoMaximaM + 1);
    expect(imprecisa.estado).toBe(estado);
    expect(imprecisa.alertar).toBe(false);
    // Com precisão aceitável, a 3ª leitura boa alerta.
    expect(ler(estado, 80, 60, 3000, POLITICA_ALERTAS.precisaoMaximaM).alertar).toBe(true);
  });
});

describe('alerta visual de aproximação da parada', () => {
  const {plano} = criarRotaDeReferencia();
  const guiaPara = (indiceManobra: number, distanciaAteManobraM: number, parcial: Partial<GuiaDeNavegacao> = {}): GuiaDeNavegacao => ({
    progressoM: 0,
    manobra: plano.manobras[indiceManobra],
    seguinte: null,
    distanciaAteManobraM,
    restanteM: 0,
    restanteS: 0,
    foraDaRota: false,
    distanciaDaRotaM: 0,
    chegou: false,
    velocidade: {kmh: null, limiteKmh: null, excesso: false},
    ...parcial,
  });

  test('a parada intermediária aparece a até 300 m, com o número da parada', () => {
    expect(alertaDeAproximacao(guiaPara(2, 300))).toEqual({titulo: 'Chegando à parada 2', distanciaM: 300, final: false});
    expect(alertaDeAproximacao(guiaPara(2, 301))).toBeNull();
  });

  test('o destino final diz "destino"', () => {
    expect(alertaDeAproximacao(guiaPara(4, 120))?.titulo).toBe('Chegando ao destino');
  });

  test('manobra comum, desvio, chegada e ausência de guia não geram aviso de parada', () => {
    expect(alertaDeAproximacao(guiaPara(1, 100))).toBeNull();
    expect(alertaDeAproximacao(guiaPara(2, 100, {foraDaRota: true}))).toBeNull();
    expect(alertaDeAproximacao(guiaPara(4, 10, {chegou: true}))).toBeNull();
    expect(alertaDeAproximacao(null)).toBeNull();
  });
});
