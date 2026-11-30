import {deslocar, distanciaMetros, projetarNoSegmento, rumoGraus} from '../src/geo';
import {
  descreverIdade,
  ESTADO_INICIAL_DA_RESTRICAO,
  ESTADO_INICIAL_DO_MODO,
  proximaRestricao,
  estaDesatualizada,
  limiteDeDesatualizacaoMs,
  msParaKmh,
  Posicao,
  proximoModo,
  temBaixaPrecisao,
  velocidadeKmh,
} from '../src/localizacao';
import {leitura} from '../__mocks__/localizacaoFalsa';

const posicao = (recebidaEm: number, precisaoM: number | null = 5): Posicao => ({...leitura({precisaoM}), recebidaEm});

describe('geo', () => {
  test('um grau de latitude mede cerca de 111,2 km', () => {
    expect(distanciaMetros({latitude: 0, longitude: 0}, {latitude: 1, longitude: 0})).toBeCloseTo(111195, -2);
  });

  test('distância é simétrica e zero para o mesmo ponto', () => {
    const a = {latitude: -23.18, longitude: -45.88};
    const b = {latitude: -23.0, longitude: -45.55};
    expect(distanciaMetros(a, b)).toBeCloseTo(distanciaMetros(b, a), 6);
    expect(distanciaMetros(a, a)).toBe(0);
  });

  test('deslocar anda a distância pedida na direção pedida', () => {
    const origem = {latitude: -23.18, longitude: -45.88};
    const leste = deslocar(origem, 90, 100);
    expect(distanciaMetros(origem, leste)).toBeCloseTo(100, 1);
    expect(rumoGraus(origem, leste)).toBeCloseTo(90, 0);
    expect(deslocar(origem, 0, 100).latitude).toBeGreaterThan(origem.latitude);
  });

  test('projeção no segmento: ponto ao lado, antes do início e depois do fim', () => {
    const a = {latitude: -23.18, longitude: -45.88};
    const b = deslocar(a, 90, 1000);
    const lateral = deslocar(deslocar(a, 90, 500), 0, 30);
    const meio = projetarNoSegmento(lateral, a, b);
    expect(meio.t).toBeCloseTo(0.5, 2);
    expect(meio.distanciaM).toBeCloseTo(30, 0);

    expect(projetarNoSegmento(deslocar(a, 270, 50), a, b).t).toBe(0);
    expect(projetarNoSegmento(deslocar(b, 90, 50), a, b).t).toBe(1);
    expect(projetarNoSegmento(a, a, a).t).toBe(0);
  });
});

describe('velocidade', () => {
  test('usa a velocidade informada pelo GPS (m/s para km/h)', () => {
    expect(velocidadeKmh(leitura({velocidadeMs: 10}))).toBeCloseTo(36, 6);
    expect(msParaKmh(0)).toBe(0);
  });

  test('sem velocidade do GPS, calcula pela distância e pelo tempo entre leituras', () => {
    const anterior = leitura({registradaEm: 1000, velocidadeMs: null});
    const atual = leitura({...deslocar(anterior, 90, 11.11), registradaEm: 2000, velocidadeMs: null});
    expect(velocidadeKmh(atual, anterior)).toBeCloseTo(40, 0);
  });

  test('não inventa velocidade: sem leitura anterior, tempo curto ou tempo negativo devolve nulo', () => {
    expect(velocidadeKmh(leitura({velocidadeMs: null}))).toBeNull();
    const a = leitura({registradaEm: 1000, velocidadeMs: null});
    expect(velocidadeKmh(leitura({registradaEm: 1300, velocidadeMs: null}), a)).toBeNull();
    expect(velocidadeKmh(leitura({registradaEm: 500, velocidadeMs: null}), a)).toBeNull();
  });

  test('velocidade negativa ou inválida do GPS é descartada em favor do cálculo', () => {
    const a = leitura({registradaEm: 0, velocidadeMs: null});
    const b = leitura({registradaEm: 1000, velocidadeMs: -1});
    expect(velocidadeKmh(b, a)).toBe(0);
    expect(velocidadeKmh(leitura({velocidadeMs: NaN}))).toBeNull();
  });
});

describe('modo de coleta (histerese)', () => {
  const rapido = leitura({precisaoM: 5});

  test('três leituras seguidas abaixo de 2 km/h entram em "parado"', () => {
    let estado = ESTADO_INICIAL_DO_MODO;
    estado = proximoModo(estado, rapido, 1);
    estado = proximoModo(estado, rapido, 1.9);
    expect(estado.modo).toBe('emMovimento');
    estado = proximoModo(estado, rapido, 0);
    expect(estado.modo).toBe('parado');
  });

  test('uma leitura rápida no meio zera a contagem de leituras lentas', () => {
    let estado = ESTADO_INICIAL_DO_MODO;
    estado = proximoModo(estado, rapido, 0);
    estado = proximoModo(estado, rapido, 0);
    estado = proximoModo(estado, rapido, 3);
    estado = proximoModo(estado, rapido, 0);
    estado = proximoModo(estado, rapido, 0);
    expect(estado.modo).toBe('emMovimento');
  });

  test('entre 2 e 8 km/h mantém o modo atual, em ambos os sentidos', () => {
    expect(proximoModo({modo: 'parado', leiturasLentas: 0}, rapido, 7.9).modo).toBe('parado');
    expect(proximoModo({modo: 'emMovimento', leiturasLentas: 0}, rapido, 2).modo).toBe('emMovimento');
  });

  test('de "parado" volta a "em movimento" com uma leitura a partir de 8 km/h e boa precisão', () => {
    expect(proximoModo({modo: 'parado', leiturasLentas: 0}, rapido, 8).modo).toBe('emMovimento');
  });

  test('precisão pior que 30 m não tira do "parado" (ruído de GPS parado)', () => {
    const ruim = leitura({precisaoM: 31});
    expect(proximoModo({modo: 'parado', leiturasLentas: 0}, ruim, 20).modo).toBe('parado');
    expect(proximoModo({modo: 'parado', leiturasLentas: 0}, leitura({precisaoM: 30}), 20).modo).toBe('emMovimento');
    expect(proximoModo({modo: 'parado', leiturasLentas: 0}, leitura({precisaoM: null}), 20).modo).toBe('emMovimento');
  });

  test('velocidade desconhecida não muda nada', () => {
    const estado = {modo: 'emMovimento' as const, leiturasLentas: 2};
    expect(proximoModo(estado, rapido, null)).toBe(estado);
  });
});

describe('desatualização e precisão', () => {
  test('limite: no mínimo 15 s; em "parado" são 3 intervalos (30 s)', () => {
    expect(limiteDeDesatualizacaoMs('emMovimento')).toBe(15000);
    expect(limiteDeDesatualizacaoMs('parado')).toBe(30000);
  });

  test('está desatualizada só depois do limite (fronteira exata ainda vale)', () => {
    expect(estaDesatualizada(posicao(0), 15000, 'emMovimento')).toBe(false);
    expect(estaDesatualizada(posicao(0), 15001, 'emMovimento')).toBe(true);
    expect(estaDesatualizada(posicao(0), 30000, 'parado')).toBe(false);
    expect(estaDesatualizada(posicao(0), 30001, 'parado')).toBe(true);
  });

  test('relógio que anda para trás não gera idade negativa', () => {
    expect(estaDesatualizada(posicao(10000), 5000, 'emMovimento')).toBe(false);
  });

  test('baixa precisão acima de 50 m; nulo não é baixa precisão', () => {
    expect(temBaixaPrecisao(posicao(0, 50))).toBe(false);
    expect(temBaixaPrecisao(posicao(0, 51))).toBe(true);
    expect(temBaixaPrecisao(posicao(0, null))).toBe(false);
  });

  test('descrição da idade em segundos, minutos e horas', () => {
    expect(descreverIdade(45000)).toBe('45 s');
    expect(descreverIdade(125000)).toBe('2 min');
    expect(descreverIdade(3725000)).toBe('1 h 2 min');
  });
});

describe('restrição de digitação em movimento (US05.06)', () => {
  const ler = (precisaoM: number | null = 10) => ({
    latitude: 0,
    longitude: 0,
    precisaoM,
    velocidadeMs: null,
    rumoGraus: null,
    registradaEm: 0,
  });
  const percorrer = (velocidades: (number | null)[], precisaoM: number | null = 10) =>
    velocidades.reduce((estado, v) => proximaRestricao(estado, ler(precisaoM), v), ESTADO_INICIAL_DA_RESTRICAO);

  test('começa liberada e continua liberada abaixo de 8 km/h', () => {
    expect(percorrer([]).restrito).toBe(false);
    expect(percorrer([0, 3, 7.9, 5]).restrito).toBe(false);
  });

  test('1 leitura a partir de 8 km/h restringe', () => {
    expect(percorrer([8]).restrito).toBe(true);
    expect(percorrer([0, 40]).restrito).toBe(true);
  });

  test('leitura de movimento com precisão ruim (> 30 m) não restringe', () => {
    expect(percorrer([50], 80).restrito).toBe(false);
  });

  test('só libera após 3 leituras seguidas abaixo de 2 km/h', () => {
    expect(percorrer([30, 1, 1]).restrito).toBe(true);
    expect(percorrer([30, 1, 1, 1]).restrito).toBe(false);
  });

  test('parada em semáforo com arranque no meio reinicia a contagem', () => {
    expect(percorrer([30, 1, 1, 5, 1, 1]).restrito).toBe(true);
    expect(percorrer([30, 1, 1, 15, 1, 1, 1]).restrito).toBe(false);
  });

  test('entre 2 e 8 km/h mantém o estado (histerese)', () => {
    expect(percorrer([30, 5, 5, 5, 5]).restrito).toBe(true);
    expect(percorrer([0, 5, 5]).restrito).toBe(false);
  });

  test('velocidade desconhecida nunca muda o estado', () => {
    expect(percorrer([30, null, null, null, null]).restrito).toBe(true);
    expect(percorrer([null, null]).restrito).toBe(false);
  });
});
