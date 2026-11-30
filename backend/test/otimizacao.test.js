const assert = require('node:assert/strict');
const {test} = require('node:test');
const {criarServicoRoteamento} = require('../src/roteamento');
const {
  criarServicoOtimizacao,
  doisOpt,
  haversineM,
  inicioDaJanela,
  vizinhoMaisProximo,
} = require('../src/otimizacao');

// Cinco pontos numa linha leste-oeste (0,01° ≈ 1,02 km): a ordem ótima a partir de A é A,B,C,D,E.
const A = {id: 'A', latitude: -23.2, longitude: -45.90};
const B = {id: 'B', latitude: -23.2, longitude: -45.89};
const C = {id: 'C', latitude: -23.2, longitude: -45.88};
const D = {id: 'D', latitude: -23.2, longitude: -45.87};
const E = {id: 'E', latitude: -23.2, longitude: -45.86};

/** Roteamento falso: o "trip" ordena por longitude crescente a partir do primeiro. */
function roteamentoFalso({falhaTrip = false, falhaRota = false} = {}) {
  const chamadas = {trip: 0, rota: 0};
  return {
    chamadas,
    async otimizarTrip(pontos) {
      chamadas.trip++;
      if (falhaTrip) {
        const erro = new Error('fora');
        erro.status = 503;
        throw erro;
      }
      const ordem = pontos.map((_, i) => i).sort((x, y) => pontos[x].longitude - pontos[y].longitude);
      return {ordem, distanciaM: 4000, duracaoS: 400};
    },
    async consultarRota(pontos) {
      chamadas.rota++;
      if (falhaRota) {
        throw new Error('fora');
      }
      let soma = 0;
      for (let i = 1; i < pontos.length; i++) {
        soma += haversineM(pontos[i - 1], pontos[i]);
      }
      return {distanciaM: Math.round(soma), duracaoS: Math.round(soma / 10)};
    },
  };
}

test('OSRM trip: reordena, devolve totais e a economia em relação à ordem original', async () => {
  const servico = criarServicoOtimizacao({servicoRoteamento: roteamentoFalso()});
  const resultado = await servico.otimizar([A, D, B, E, C]);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C', 'D', 'E']);
  assert.equal(resultado.metodo, 'osrm');
  assert.equal(resultado.mudou, true);
  assert.equal(resultado.distanciaM, 4000);
  assert.equal(resultado.duracaoS, 400);
  assert.ok(resultado.distanciaOriginalM > 4000);
  assert.equal(resultado.economiaM, resultado.distanciaOriginalM - 4000);
  assert.deepEqual(resultado.semCoordenadas, []);
  assert.equal(resultado.aviso, null);
});

test('ordem já ótima: mudou=false e economia nula ou desprezível', async () => {
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso()}).otimizar([A, B, C, D]);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C', 'D']);
  assert.equal(resultado.mudou, false);
});

test('a primeira parada localizada é a origem e fica no lugar', async () => {
  const resultado = await criarServicoOtimizacao({
    servicoRoteamento: roteamentoFalso({falhaTrip: true}),
  }).otimizar([C, A, E, B, D]);
  assert.equal(resultado.ordem[0], 'C');
});

test('paradas sem coordenadas ficam fora e são listadas no aviso', async () => {
  const semGps = {id: 'X', janela: '09:00 - 10:00'};
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso()}).otimizar([A, semGps, C, B]);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C']);
  assert.deepEqual(resultado.semCoordenadas, ['X']);
  assert.match(resultado.aviso, /1 parada\(s\) sem endereço localizado/);
});

test('menos de duas paradas localizadas: erro 422', async () => {
  await assert.rejects(
    criarServicoOtimizacao({servicoRoteamento: roteamentoFalso()}).otimizar([A, {id: 'X'}, {id: 'Y'}]),
    erro => erro.status === 422,
  );
});

test('reserva: se o trip falha, usa haversine + vizinho mais próximo + 2-opt e avisa que é estimativa', async () => {
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso({falhaTrip: true})}).otimizar([A, D, B, E, C]);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C', 'D', 'E']);
  assert.equal(resultado.metodo, 'estimativa');
  assert.match(resultado.aviso, /linha reta/);
  assert.ok(resultado.economiaM > 0);
  assert.ok(resultado.distanciaM > 0 && resultado.duracaoS > 0);
});

test('reserva: se só a consulta de distância falha, tudo vem da estimativa (sem misturar unidades)', async () => {
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso({falhaRota: true})}).otimizar([A, D, B, E, C]);
  assert.equal(resultado.metodo, 'estimativa');
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C', 'D', 'E']);
});

test('reserva: serviço de roteamento sem trip (indisponível) também cai na estimativa', async () => {
  const resultado = await criarServicoOtimizacao({servicoRoteamento: {}}).otimizar([A, C, B]);
  assert.equal(resultado.metodo, 'estimativa');
});

test('2-opt remove cruzamentos que o vizinho mais próximo deixa', () => {
  // Pontos em zigue-zague: o vizinho mais próximo cria um cruzamento que o 2-opt desfaz.
  const pontos = [
    {latitude: 0, longitude: 0},
    {latitude: 0.01, longitude: 0.02},
    {latitude: 0.01, longitude: 0},
    {latitude: 0, longitude: 0.02},
  ];
  const tamanho = ordem => ordem.slice(1).reduce((s, p, i) => s + haversineM(pontos[ordem[i]], pontos[p]), 0);
  const inicial = [0, 1, 2, 3];
  const melhorada = doisOpt([...inicial], pontos);
  assert.ok(tamanho(melhorada) < tamanho(inicial));
  assert.equal(melhorada[0], 0);
  assert.deepEqual([...melhorada].sort(), [0, 1, 2, 3]);
  assert.deepEqual([...vizinhoMaisProximo(pontos)].sort(), [0, 1, 2, 3]);
});

test('janelas: janela mais cedo vem antes quando o custo é parecido (até +10%)', async () => {
  // C e D quase equidistantes; D tem janela 2h mais cedo. Caminho A,B,C,D vira A,B,D,C se o custo subir pouco.
  const pontos = [
    {id: 'A', latitude: -23.2, longitude: -45.9},
    {id: 'B', latitude: -23.2, longitude: -45.89},
    {id: 'C', latitude: -23.2, longitude: -45.8801, janela: '15:00 - 16:00'},
    {id: 'D', latitude: -23.2, longitude: -45.8799, janela: '08:00 - 09:00'},
  ];
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso({falhaTrip: true})}).otimizar(pontos);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'D', 'C']);
});

test('janelas: não troca quando isso aumenta o caminho além de 10%', async () => {
  const pontos = [
    {id: 'A', latitude: -23.2, longitude: -45.9},
    {id: 'B', latitude: -23.2, longitude: -45.89, janela: '15:00 - 16:00'},
    {id: 'C', latitude: -23.2, longitude: -45.86, janela: '08:00 - 09:00'},
  ];
  // B,C → C,B: A→C→B (0,04+0,03) é muito mais longo que A→B→C (0,01+0,03).
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso({falhaTrip: true})}).otimizar(pontos);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C']);
});

test('janelas: paradas sem janela ou com diferença menor que 30 min não se movem', async () => {
  const pontos = [
    {id: 'A', latitude: -23.2, longitude: -45.9},
    {id: 'B', latitude: -23.2, longitude: -45.8801, janela: '10:00 - 11:00'},
    {id: 'C', latitude: -23.2, longitude: -45.8799, janela: '09:45 - 11:00'},
    {id: 'D', latitude: -23.2, longitude: -45.8700, janela: 'Sem janela definida'},
  ];
  const resultado = await criarServicoOtimizacao({servicoRoteamento: roteamentoFalso({falhaTrip: true})}).otimizar(pontos);
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C', 'D']);
  assert.equal(inicioDaJanela('08:30 - 10:00'), 510);
  assert.equal(inicioDaJanela('Sem janela definida'), null);
  assert.equal(inicioDaJanela(undefined), null);
});

test('limite de paradas: mais de 50 → erro 400', async () => {
  const muitas = Array.from({length: 51}, (_, i) => ({id: `P${i}`, latitude: -23.2, longitude: -45.9 - i / 1000}));
  await assert.rejects(criarServicoOtimizacao({servicoRoteamento: roteamentoFalso()}).otimizar(muitas), erro => erro.status === 400);
});

// --- Integração com o serviço de roteamento real (OSRM simulado por fetch) ---

function osrmFalso(roteiro) {
  const urls = [];
  const buscar = async url => {
    urls.push(String(url));
    return roteiro(String(url));
  };
  return {urls, buscar};
}

test('roteamento: monta a URL do trip (source=first, roundtrip=false) e converte waypoint_index em ordem', async () => {
  const osrm = osrmFalso(() => ({
    ok: true,
    status: 200,
    json: async () => ({
      code: 'Ok',
      waypoints: [{waypoint_index: 0}, {waypoint_index: 2}, {waypoint_index: 1}],
      trips: [{distance: 1234.4, duration: 99.6}],
    }),
  }));
  const servico = criarServicoRoteamento({urlOsrm: 'http://osrm.local', buscar: osrm.buscar});
  const trip = await servico.otimizarTrip([A, B, C]);
  assert.deepEqual(trip, {ordem: [0, 2, 1], distanciaM: 1234, duracaoS: 100});
  assert.match(osrm.urls[0], /\/trip\/v1\/driving\/-45\.9,-23\.2;-45\.89,-23\.2;-45\.88,-23\.2\?/);
  assert.match(osrm.urls[0], /source=first/);
  assert.match(osrm.urls[0], /roundtrip=false/);
  assert.match(osrm.urls[0], /geometries=geojson/);
});

test('roteamento: trip com índices repetidos ou resposta incompleta é rejeitado (502)', async () => {
  for (const waypoints of [[{waypoint_index: 0}, {waypoint_index: 0}], [{waypoint_index: 0}]]) {
    const osrm = osrmFalso(() => ({ok: true, status: 200, json: async () => ({code: 'Ok', waypoints, trips: [{distance: 1, duration: 1}]})}));
    const servico = criarServicoRoteamento({urlOsrm: 'http://osrm.local', buscar: osrm.buscar});
    await assert.rejects(servico.otimizarTrip([A, B]), erro => erro.status === 502);
  }
});

test('roteamento: trip e rota respeitam o espaçamento de 1 pedido/s configurado (mesma fila)', async () => {
  const instantes = [];
  const buscar = async url => {
    instantes.push(Date.now());
    return String(url).includes('/trip/')
      ? {ok: true, status: 200, json: async () => ({code: 'Ok', waypoints: [{waypoint_index: 0}, {waypoint_index: 1}], trips: [{distance: 1, duration: 1}]})}
      : {ok: true, status: 200, json: async () => ({code: 'Ok', routes: [{distance: 2, duration: 2}]})};
  };
  const servico = criarServicoRoteamento({urlOsrm: 'http://osrm.local', buscar, intervaloMinimoMs: 120});
  const otimizacao = criarServicoOtimizacao({servicoRoteamento: servico});
  const resultado = await otimizacao.otimizar([A, B]);
  assert.equal(resultado.metodo, 'osrm');
  assert.equal(instantes.length, 2);
  assert.ok(instantes[1] - instantes[0] >= 100);
});

test('roteamento: 429 do OSRM no trip vira reserva (nunca erro) na otimização', async () => {
  const osrm = osrmFalso(() => ({ok: false, status: 429, json: async () => ({})}));
  const servico = criarServicoRoteamento({urlOsrm: 'http://osrm.local', buscar: osrm.buscar});
  const resultado = await criarServicoOtimizacao({servicoRoteamento: servico}).otimizar([A, C, B]);
  assert.equal(resultado.metodo, 'estimativa');
  assert.deepEqual(resultado.ordem, ['A', 'B', 'C']);
});
