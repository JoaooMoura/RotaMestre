import {resolverUrlEstiloMapa} from '../src/configuracao';
import {formatarDistancia, formatarDuracao, limitesDasCoordenadas} from '../src/mapa';
import {Coordenada} from '../src/tipos';

test('limites cobrem todas as coordenadas, na ordem oeste, sul, leste, norte', () => {
  expect(
    limitesDasCoordenadas([
      [-45.9, -23.2],
      [-45.5, -23.0],
      [-45.7, -23.4],
    ]),
  ).toEqual([-45.9, -23.4, -45.5, -23.0]);
});

test('limites de uma geometria enorme (200 mil pontos) não estouram a pilha', () => {
  const coordenadas: Coordenada[] = Array.from({length: 200000}, (_, i) => [-46 + (i % 1000) / 1000, -23 + Math.floor(i / 1000) / 1000]);

  expect(limitesDasCoordenadas(coordenadas)).toEqual([-46, -23, -45.001, -22.801]);
});

test('limites de um único ponto são o próprio ponto', () => {
  expect(limitesDasCoordenadas([[-45.9, -23.2]])).toEqual([-45.9, -23.2, -45.9, -23.2]);
});

test('limites com coordenadas todas negativas e positivas misturadas', () => {
  expect(
    limitesDasCoordenadas([
      [10, -5],
      [-20, 30],
      [0, 0],
    ]),
  ).toEqual([-20, -5, 10, 30]);
});

test('sem coordenadas não há limites', () => {
  expect(limitesDasCoordenadas([])).toBeNull();
});

test('distância em metros abaixo de 1 km e em km com vírgula acima', () => {
  expect(formatarDistancia(850.4)).toBe('850 m');
  expect(formatarDistancia(1000)).toBe('1,0 km');
  expect(formatarDistancia(54321)).toBe('54,3 km');
});

test('duração em minutos, horas e horas com minutos, nunca zero', () => {
  expect(formatarDuracao(10)).toBe('1 min');
  expect(formatarDuracao(25 * 60)).toBe('25 min');
  expect(formatarDuracao(60 * 60)).toBe('1 h');
  expect(formatarDuracao(95 * 60)).toBe('1 h 35 min');
});

test('estilo do mapa: dev usa o servidor local, release exige URL HTTPS', () => {
  expect(resolverUrlEstiloMapa(true)).toBe('http://127.0.0.1:8080/styles/rotamestre/style.json');
  expect(() => resolverUrlEstiloMapa(false, '')).toThrow('não configurada');
  expect(() => resolverUrlEstiloMapa(false, 'http://x.com/style.json')).toThrow('precisa usar HTTPS');
  expect(resolverUrlEstiloMapa(false, 'https://x.com/style.json')).toBe('https://x.com/style.json');
});
