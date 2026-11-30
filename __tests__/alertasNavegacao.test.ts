import {criarVozFalsa} from '../__mocks__/localizacaoFalsa';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {deslocar} from '../src/geo';
import {Posicao} from '../src/localizacao';
import {GuiaDeNavegacao} from '../src/navegacao';
import {TipoDeAlertaSonoro} from '../src/servicos/alertaTipos';
import {iniciarGuia} from '../src/viewmodels/guiaDeNavegacao';
import {criarStore} from '../src/viewmodels/rastreamentoLocalizacao';

// Limites: 0–1000 m = 60 km/h; 1000–1800 m = sem limite validado; 1800 m em diante = 40 km/h.
const LIMITES = [
  {indice: 0, kmh: 60},
  {indice: 100, kmh: null},
  {indice: 180, kmh: 40},
];

async function montar() {
  const rota = criarRotaDeReferencia(LIMITES);
  const {voz, falas} = criarVozFalsa('disponivel');
  const posicaoStore = criarStore<Posicao | null>(null);
  const sinais: TipoDeAlertaSonoro[] = [];
  const guias: GuiaDeNavegacao[] = [];
  const guia = iniciarGuia({
    plano: rota.plano,
    posicaoStore,
    voz,
    alerta: {sinalizar: tipo => sinais.push(tipo)},
    aoGuia: g => guias.push(g),
    aoEstadoDaVoz: () => {},
  });
  await Promise.resolve();
  await Promise.resolve();
  let relogio = 1_000_000;
  /** Uma leitura de GPS por segundo, no ponto do progresso, com a velocidade informada pelo GPS (km/h). */
  const ler = async (progressoM: number, kmh: number, extra: Partial<Posicao> = {}) => {
    relogio += 1000;
    posicaoStore.definir({
      ...rota.pontoEm(progressoM),
      precisaoM: 5,
      velocidadeMs: kmh / 3.6,
      rumoGraus: 90,
      registradaEm: relogio,
      recebidaEm: relogio,
      ...extra,
    });
    await Promise.resolve();
  };
  return {...rota, guia, falas, sinais, guias, ler, ultima: () => guias[guias.length - 1]};
}

const FALA_EXCESSO = (limite: number) => `Velocidade acima do limite de ${limite} quilômetros por hora.`;

describe('excesso de velocidade durante o percurso', () => {
  test('a 80 km/h num trecho de 60: avisa por voz e vibração uma vez, e a tela marca o excesso', async () => {
    const m = await montar();
    await m.ler(0, 50);
    for (let i = 1; i <= 10; i++) {
      await m.ler(i * 22, 80);
    }
    expect(m.falas.filter(f => f.texto === FALA_EXCESSO(60))).toHaveLength(1);
    expect(m.sinais.filter(s => s === 'velocidade')).toHaveLength(1);
    expect(m.ultima().velocidade).toEqual({kmh: expect.closeTo(80, 0), limiteKmh: 60, excesso: true});
  });

  test('ao reduzir a velocidade o excesso termina e o aviso não se repete', async () => {
    const m = await montar();
    for (let i = 0; i <= 5; i++) {
      await m.ler(i * 22, 80);
    }
    for (let i = 6; i <= 10; i++) {
      await m.ler(i * 15, 50);
    }
    expect(m.ultima().velocidade.excesso).toBe(false);
    expect(m.falas.filter(f => f.texto === FALA_EXCESSO(60))).toHaveLength(1);
  });

  test('em trecho sem limite validado, 120 km/h não gera alerta e o limite é indisponível', async () => {
    const m = await montar();
    for (let i = 0; i < 8; i++) {
      await m.ler(1050 + i * 33, 120);
    }
    expect(m.falas.some(f => f.texto.startsWith('Velocidade acima'))).toBe(false);
    expect(m.sinais).not.toContain('velocidade');
    expect(m.ultima().velocidade).toEqual({kmh: expect.closeTo(120, 0), limiteKmh: null, excesso: false});
  });

  test('o limite muda com o trecho: 60 antes, indisponível no meio, 40 no fim', async () => {
    const m = await montar();
    await m.ler(500, 30);
    expect(m.ultima().velocidade.limiteKmh).toBe(60);
    await m.ler(1400, 30);
    expect(m.ultima().velocidade.limiteKmh).toBeNull();
    await m.ler(2000, 30);
    expect(m.ultima().velocidade.limiteKmh).toBe(40);
    for (let i = 0; i < 3; i++) {
      await m.ler(2000 + i * 20, 70);
    }
    expect(m.falas.map(f => f.texto)).toContain(FALA_EXCESSO(40));
  });

  test('velocidade sem leitura do GPS é calculada entre duas posições (sem inventar quando falta)', async () => {
    const m = await montar();
    await m.ler(100, 0, {velocidadeMs: null});
    expect(m.ultima().velocidade.kmh).toBeNull();
    await m.ler(100 + 25, 0, {velocidadeMs: null}); // 25 m em 1 s = 90 km/h
    expect(m.ultima().velocidade.kmh).toBeCloseTo(90, 0);
  });

  test('fora da rota o limite não é conhecido e não há alerta de velocidade', async () => {
    const m = await montar();
    for (let i = 0; i < 6; i++) {
      const ponto = deslocar(m.pontoEm(300 + i * 20), 0, 120);
      await m.ler(0, 90, {latitude: ponto.latitude, longitude: ponto.longitude});
    }
    expect(m.ultima().foraDaRota).toBe(true);
    expect(m.ultima().velocidade.limiteKmh).toBeNull();
    expect(m.sinais).not.toContain('velocidade');
  });

  test('voz desligada: não fala, mas a vibração e a marca visual continuam', async () => {
    const m = await montar();
    m.guia.definirVozLigada(false);
    for (let i = 0; i <= 5; i++) {
      await m.ler(i * 22, 80);
    }
    expect(m.falas.filter(f => f.texto === FALA_EXCESSO(60))).toHaveLength(0);
    expect(m.sinais).toContain('velocidade');
    expect(m.ultima().velocidade.excesso).toBe(true);
  });
});

describe('aproximação e desvio com sinal físico', () => {
  test('aproximando da parada 2: vibra aos 300 m e aos 50 m, e na chegada', async () => {
    const m = await montar();
    for (let p = 0; p <= 1800; p += 10) {
      await m.ler(p, 30);
    }
    expect(m.sinais.filter(s => s === 'aproximacao').length).toBeGreaterThanOrEqual(3);
    expect(m.sinais).not.toContain('desvio');
  });

  test('desvio confirmado (3 leituras a mais de 50 m) fala, vibra e a tela marca fora da rota', async () => {
    const m = await montar();
    await m.ler(100, 30);
    for (let i = 0; i < 3; i++) {
      const ponto = deslocar(m.pontoEm(200 + i * 10), 0, 80);
      await m.ler(0, 30, {latitude: ponto.latitude, longitude: ponto.longitude});
    }
    expect(m.sinais).toContain('desvio');
    expect(m.falas.map(f => f.texto)).toContain('Você saiu da rota.');
    expect(m.ultima().foraDaRota).toBe(true);
  });
});
