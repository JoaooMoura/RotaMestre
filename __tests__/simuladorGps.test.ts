import {leitura} from '../__mocks__/localizacaoFalsa';
import {criarStore, Diagnostico, diagnosticoInicial, iniciarRastreamento, EstadoLocalizacao} from '../src/viewmodels/rastreamentoLocalizacao';
import {criarPrimeiroPlanoFalso, criarObservadorDeAppStateFalso} from '../__mocks__/localizacaoFalsa';
import {deslocar, distanciaMetros, projetarNoSegmento} from '../src/geo';
import {LeituraBruta, Posicao} from '../src/localizacao';
import {criarSimuladorGps} from '../src/servicos/servicoLocalizacaoSimulado';

beforeEach(() => {
  jest.useFakeTimers({now: 5_000_000});
});

afterEach(() => {
  jest.useRealTimers();
});

const INICIO = {latitude: -23.18, longitude: -45.88};
const FIM = deslocar(INICIO, 0, 2000);

function coletar(simulador: ReturnType<typeof criarSimuladorGps>, intervaloMs = 1000) {
  const leituras: LeituraBruta[] = [];
  const erros: string[] = [];
  const coleta = simulador.servico.iniciarColeta({intervaloMs}, l => leituras.push(l), e => erros.push(e));
  return {leituras, erros, coleta};
}

describe('GPS simulado', () => {
  test('em movimento a 40 km/h avança ~11,1 m por segundo, na direção da rota', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM], velocidadeKmh: 40});
    const {leituras} = coletar(simulador);

    jest.advanceTimersByTime(5000);

    expect(leituras).toHaveLength(5);
    expect(distanciaMetros(INICIO, leituras[4])).toBeCloseTo((40 / 3.6) * 5, 0);
    expect(leituras[4].latitude).toBeGreaterThan(leituras[0].latitude);
    expect(leituras[0].velocidadeMs).toBeCloseTo(40 / 3.6, 6);
    expect(leituras[0].rumoGraus).toBeCloseTo(0, 0);
  });

  test('parado repete a posição com velocidade zero', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM]});
    const {leituras} = coletar(simulador);
    jest.advanceTimersByTime(3000);
    simulador.definirCenario('parado');
    jest.advanceTimersByTime(3000);

    const paradas = leituras.slice(3);
    expect(paradas.every(l => l.velocidadeMs === 0)).toBe(true);
    expect(new Set(paradas.map(l => `${l.latitude},${l.longitude}`)).size).toBe(1);
  });

  test('desvio fica a ~80 m ao lado da rota', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM]});
    const {leituras} = coletar(simulador);
    jest.advanceTimersByTime(3000);
    simulador.definirCenario('desvio');
    jest.advanceTimersByTime(2000);

    const desviada = leituras[leituras.length - 1];
    expect(projetarNoSegmento(desviada, INICIO, FIM).distanciaM).toBeCloseTo(80, 0);
    expect(projetarNoSegmento(leituras[0], INICIO, FIM).distanciaM).toBeLessThan(1);
  });

  test('sem sinal avisa uma única vez e não emite leituras; ao voltar, retoma', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM]});
    const {leituras, erros} = coletar(simulador);
    jest.advanceTimersByTime(2000);
    simulador.definirCenario('semSinal');
    jest.advanceTimersByTime(5000);

    expect(erros).toEqual(['gpsIndisponivel']);
    expect(leituras).toHaveLength(2);

    simulador.definirCenario('movimento');
    jest.advanceTimersByTime(2000);
    expect(leituras).toHaveLength(4);
  });

  test('ao fim da rota fica parado no último ponto', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM], velocidadeKmh: 360});
    const {leituras} = coletar(simulador);
    jest.advanceTimersByTime(30_000);

    const ultima = leituras[leituras.length - 1];
    expect(distanciaMetros(ultima, FIM)).toBeLessThan(0.01);
    expect(ultima.velocidadeMs).toBe(0);
  });

  test('a permissão simulada é configurável', async () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM]});
    expect(await simulador.servico.verificarPermissao()).toBe('concedida');
    simulador.definirPermissao('negadaPermanente');
    expect(await simulador.servico.solicitarPermissao()).toBe('negadaPermanente');
  });

  test('parar a coleta interrompe as leituras', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM]});
    const {leituras, coleta} = coletar(simulador);
    jest.advanceTimersByTime(2000);
    coleta.parar();
    jest.advanceTimersByTime(5000);
    expect(leituras).toHaveLength(2);
  });

  test('definir outra rota recomeça do início', () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM]});
    const {leituras} = coletar(simulador);
    jest.advanceTimersByTime(5000);
    simulador.definirRota([FIM, INICIO]);
    jest.advanceTimersByTime(1000);
    expect(distanciaMetros(leituras[leituras.length - 1], FIM)).toBeCloseTo(40 / 3.6, 0);
  });
});

describe('percurso completo: simulador + rastreamento', () => {
  test('anda, para no semáforo (frequência cai), volta a andar (frequência sobe), perde o sinal e se recupera', async () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM], velocidadeKmh: 40});
    const estados: EstadoLocalizacao[] = [];
    const posicaoStore = criarStore<Posicao | null>(null);
    const diagnosticoStore = criarStore<Diagnostico>(diagnosticoInicial());
    const espiaIniciarColeta = jest.spyOn(simulador.servico, 'iniciarColeta');

    const rastreamento = iniciarRastreamento({
      servico: simulador.servico,
      primeiroPlano: criarPrimeiroPlanoFalso(),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
      posicaoStore,
      diagnosticoStore,
      aoEstado: estado => estados.push(estado),
      aoPrimeiroPlano: () => {},
    });
    const intervalosPedidos = () => espiaIniciarColeta.mock.calls.map(([opcoes]) => opcoes.intervaloMs);
    const ultimo = () => estados[estados.length - 1];

    await jest.advanceTimersByTimeAsync(6000);
    expect(ultimo()).toMatchObject({tipo: 'ativa', modo: 'emMovimento'});
    expect(intervalosPedidos()).toEqual([1000]);
    const antesDeParar = posicaoStore.obter()!;

    simulador.definirCenario('parado');
    await jest.advanceTimersByTimeAsync(4000);
    expect(ultimo()).toMatchObject({modo: 'parado'});
    expect(intervalosPedidos()).toEqual([1000, 10000]);
    expect(distanciaMetros(antesDeParar, posicaoStore.obter()!)).toBeLessThan(15);

    simulador.definirCenario('movimento');
    await jest.advanceTimersByTimeAsync(10_000);
    expect(ultimo()).toMatchObject({modo: 'emMovimento'});
    expect(intervalosPedidos()).toEqual([1000, 10000, 1000]);

    simulador.definirCenario('semSinal');
    await jest.advanceTimersByTimeAsync(3000);
    expect(ultimo()).toMatchObject({tipo: 'ativa', desatualizada: false});
    await jest.advanceTimersByTimeAsync(17_000);
    expect(ultimo()).toEqual({tipo: 'gpsIndisponivel'});

    simulador.definirCenario('movimento');
    await jest.advanceTimersByTimeAsync(2000);
    expect(ultimo()).toMatchObject({tipo: 'ativa'});

    rastreamento.parar();
    expect(jest.getTimerCount()).toBe(0);
    expect(posicaoStore.obter()).toBeNull();
  });

  test('permissão negada no simulador: o percurso nem começa', async () => {
    const simulador = criarSimuladorGps({rota: [INICIO, FIM], permissao: 'negada'});
    const estados: EstadoLocalizacao[] = [];
    iniciarRastreamento({
      servico: simulador.servico,
      primeiroPlano: criarPrimeiroPlanoFalso(),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
      posicaoStore: criarStore<Posicao | null>(null),
      diagnosticoStore: criarStore<Diagnostico>(diagnosticoInicial()),
      aoEstado: estado => estados.push(estado),
      aoPrimeiroPlano: () => {},
    });
    await jest.advanceTimersByTimeAsync(5000);

    expect(estados[estados.length - 1]).toEqual({tipo: 'permissaoNegada', permanente: false});
    expect(jest.getTimerCount()).toBe(0);
  });

  test('utilitário de leitura gera leitura válida', () => {
    expect(leitura({velocidadeMs: 3}).velocidadeMs).toBe(3);
  });
});
