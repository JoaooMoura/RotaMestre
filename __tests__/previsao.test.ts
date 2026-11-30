import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {calcularPrevisoes, formatarHorario, POLITICA_PREVISAO} from '../src/previsao';
import {ParadaNoMapa} from '../src/tipos';

const AGORA = 1_000_000_000_000;
const SERVICO_MS = POLITICA_PREVISAO.servicoPorParadaS * 1000;

const parada = (id: string, status: ParadaNoMapa['status'] = 'Pendente'): ParadaNoMapa => ({
  id,
  tipo: 'Entrega',
  destinatario: `Cliente ${id}`,
  endereco: `Rua ${id}`,
  status,
  latitude: 0,
  longitude: 0,
});

// Rota de referência: 2400 m em 600 s (4 m/s); chegada à parada B em 1800 m e à C em 2400 m.
const {plano} = criarRotaDeReferencia();
const paradas = [parada('A'), parada('B'), parada('C')];

describe('calcularPrevisoes', () => {
  test('antes de sair: distância ÷ velocidade média + 3 min de serviço por parada anterior', () => {
    const [a, b, c] = calcularPrevisoes(plano, paradas, 0, AGORA);

    expect(a.chegadaEm).toBe(AGORA);
    expect(b.chegadaEm).toBeCloseTo(AGORA + 450_000 + SERVICO_MS, -2);
    expect(c.chegadaEm).toBeCloseTo(AGORA + 600_000 + 2 * SERVICO_MS, -2);
    expect(b.distanciaM).toBeCloseTo(1800, 0);
  });

  test('paradas concluídas saem da lista e não somam tempo de serviço', () => {
    const previsoes = calcularPrevisoes(plano, [parada('A', 'Concluída'), parada('B'), parada('C')], 1000, AGORA);

    expect(previsoes.map(p => p.paradaId)).toEqual(['B', 'C']);
    expect(previsoes[0].chegadaEm).toBeCloseTo(AGORA + 200_000, -2);
    expect(previsoes[1].chegadaEm).toBeCloseTo(AGORA + 350_000 + SERVICO_MS, -2);
  });

  test('o progresso atualiza a previsão: andar 400 m adianta 100 s', () => {
    const antes = calcularPrevisoes(plano, paradas, 100, AGORA)[2].chegadaEm as number;
    const depois = calcularPrevisoes(plano, paradas, 500, AGORA)[2].chegadaEm as number;
    expect(antes - depois).toBeCloseTo(100_000, -2);
  });

  test('parada ficou para trás sem ser concluída: chega "agora" e não soma serviço às seguintes', () => {
    const previsoes = calcularPrevisoes(plano, paradas, 1900, AGORA);
    const [a, b, c] = previsoes;

    expect(a.chegadaEm).toBe(AGORA);
    expect(b.chegadaEm).toBe(AGORA);
    expect(b.distanciaM).toBe(0);
    expect(c.chegadaEm).toBeCloseTo(AGORA + 125_000, -2);
  });

  test('parada ainda dentro do raio de chegada (30 m) soma o serviço', () => {
    const [, c] = calcularPrevisoes(plano, [parada('A', 'Concluída'), parada('B'), parada('C')], 1790, AGORA);
    expect(c.chegadaEm).toBeCloseTo(AGORA + 152_500 + SERVICO_MS, -2);
  });

  test('trajeto novo (recálculo bem-sucedido) gera nova previsão com o mesmo cálculo', () => {
    const rapido = {...plano, duracaoS: 300};
    const normal = calcularPrevisoes(plano, paradas, 0, AGORA)[2].chegadaEm as number;
    const novo = calcularPrevisoes(rapido, paradas, 0, AGORA)[2].chegadaEm as number;
    expect(normal - novo).toBeCloseTo(300_000, -2);
  });

  test('sem duração, sem manobra de chegada ou tudo concluído: sem estimativa em vez de inventar', () => {
    expect(calcularPrevisoes({...plano, duracaoS: 0}, paradas, 0, AGORA).every(p => p.chegadaEm === null)).toBe(true);
    const semChegadas = {...plano, manobras: plano.manobras.filter(m => m.tipo !== 'arrive')};
    const [a, b] = calcularPrevisoes(semChegadas, paradas, 0, AGORA);
    expect(a.chegadaEm).toBe(AGORA);
    expect(b.chegadaEm).toBeNull();
    expect(calcularPrevisoes(plano, paradas.map(p => ({...p, status: 'Concluída' as const})), 0, AGORA)).toEqual([]);
  });
});

test('formatarHorario usa 24 h com zero à esquerda', () => {
  expect(formatarHorario(new Date(2026, 10, 7, 9, 5).getTime())).toBe('09:05');
  expect(formatarHorario(new Date(2026, 10, 7, 18, 40).getTime())).toBe('18:40');
});

describe('trajeto recalculado: numeração original das paradas (US05.04)', () => {
  test('a posição de partida não aparece e as paradas mantêm o número da rota', () => {
    const {plano} = criarRotaDeReferencia();
    const paradas = [
      {...parada('origem', 'Concluída'), origem: true, numero: 0},
      {...parada('B'), numero: 2},
      {...parada('C'), numero: 3},
    ];
    const previsoes = calcularPrevisoes(plano, paradas, 0, AGORA);
    expect(previsoes.map(p => p.numero)).toEqual([2, 3]);
    expect(previsoes.map(p => p.paradaId)).toEqual(['B', 'C']);
  });
});
