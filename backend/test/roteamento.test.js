const assert = require('node:assert/strict');
const {test} = require('node:test');
const {
  criarServicoRoteamento,
  hashDosPontos,
  DISTANCIA_MAXIMA_ENCAIXE_M,
} = require('../src/roteamento');

const GEOMETRIA = {type: 'LineString', coordinates: [[-45.9, -23.1], [-45.8, -23.2]]};
const DOIS_PONTOS = [
  {latitude: -23.1, longitude: -45.9, rotulo: 'A'},
  {latitude: -23.2, longitude: -45.8, rotulo: 'B'},
];

function respostaOk(distancias, extra = {}) {
  return {
    ok: true,
    json: async () => ({
      code: 'Ok',
      routes: [{geometry: GEOMETRIA, distance: 100, duration: 10}],
      waypoints: distancias.map(distance => ({distance})),
      ...extra,
    }),
  };
}

function servicoCom(buscar, opcoes = {}) {
  return criarServicoRoteamento({urlOsrm: 'http://osrm.local', buscar, ...opcoes});
}

test('o limite de encaixe padrão é de 300 m', () => {
  assert.equal(DISTANCIA_MAXIMA_ENCAIXE_M, 300);
});

test('hash: mesmos pontos geram o mesmo hash, e o rótulo não conta', () => {
  const a = hashDosPontos([{latitude: -23.1, longitude: -45.9, rotulo: 'X'}]);
  const b = hashDosPontos([{latitude: -23.1, longitude: -45.9, rotulo: 'Y'}]);
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('hash: a ordem das paradas muda o hash', () => {
  assert.notEqual(hashDosPontos(DOIS_PONTOS), hashDosPontos([...DOIS_PONTOS].reverse()));
});

test('hash: diferença abaixo de 1e-6 grau é ignorada e acima dela conta', () => {
  const base = [{latitude: -23.179, longitude: -45.886}];
  const quaseIgual = [{latitude: -23.1790004, longitude: -45.886}];
  const diferente = [{latitude: -23.17901, longitude: -45.886}];
  assert.equal(hashDosPontos(base), hashDosPontos(quaseIgual));
  assert.notEqual(hashDosPontos(base), hashDosPontos(diferente));
});

test('URL: aceita a base com ou sem barras finais', async () => {
  const urls = [];
  for (const base of ['http://osrm.local:5000', 'http://osrm.local:5000/', 'http://osrm.local:5000///']) {
    await criarServicoRoteamento({
      urlOsrm: base,
      buscar: async url => {
        urls.push(url);
        return respostaOk([1, 1]);
      },
    }).calcularTrajeto(DOIS_PONTOS);
  }
  assert.equal(new Set(urls).size, 1);
  assert.match(urls[0], /^http:\/\/osrm\.local:5000\/route\/v1\/driving\/-45\.9,-23\.1;-45\.8,-23\.2\?overview=full&geometries=geojson&steps=true$/);
});

test('encaixe: o limite pode ser configurado e a mensagem cita o valor usado', async () => {
  const servico = servicoCom(async () => respostaOk([10, 51]), {distanciaMaximaEncaixeM: 50});
  await assert.rejects(
    servico.calcularTrajeto(DOIS_PONTOS),
    erro => erro.status === 422 && erro.message.includes('50 m') && erro.message.includes('"B"'),
  );
});

test('encaixe: várias paradas distantes aparecem todas na mensagem', async () => {
  const servico = servicoCom(async () => respostaOk([500, 10, 900]));
  await assert.rejects(
    servico.calcularTrajeto([
      {latitude: 1, longitude: 1, rotulo: 'Primeira'},
      {latitude: 2, longitude: 2, rotulo: 'Meio'},
      {latitude: 3, longitude: 3, rotulo: 'Ultima'},
    ]),
    erro => erro.message.includes('"Primeira"') && erro.message.includes('"Ultima"') && !erro.message.includes('"Meio"'),
  );
});

test('encaixe: sem rótulo a mensagem usa a posição da parada (a partir de 1)', async () => {
  const servico = servicoCom(async () => respostaOk([0, 999]));
  await assert.rejects(
    servico.calcularTrajeto([
      {latitude: 1, longitude: 1},
      {latitude: 2, longitude: 2},
    ]),
    erro => erro.status === 422 && erro.message.includes('"2"'),
  );
});

test('timeout: um OSRM que não responde vira 503 dentro do tempo limite', async () => {
  const servico = servicoCom(
    (url, {signal}) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('abortado')));
      }),
    {tempoLimiteMs: 30},
  );
  const inicio = Date.now();
  await assert.rejects(servico.calcularTrajeto(DOIS_PONTOS), erro => erro.status === 503);
  assert.ok(Date.now() - inicio < 1000);
});

test('o pedido ao OSRM leva um sinal de cancelamento', async () => {
  let sinal;
  await servicoCom(async (url, opcoes) => {
    sinal = opcoes.signal;
    return respostaOk([1, 1]);
  }).calcularTrajeto(DOIS_PONTOS);
  assert.ok(sinal instanceof AbortSignal);
});

test('resposta que não é JSON (página de erro) vira 502, sem vazar o texto', async () => {
  const servico = servicoCom(async () => ({
    ok: false,
    json: async () => {
      throw new SyntaxError('Unexpected token <');
    },
  }));
  await assert.rejects(
    servico.calcularTrajeto(DOIS_PONTOS),
    erro => erro.status === 502 && !erro.message.includes('Unexpected token'),
  );
});

test('códigos de erro do OSRM: TooBig e InvalidQuery viram 502 genérico', async () => {
  for (const code of ['TooBig', 'InvalidQuery', 'InvalidValue']) {
    const servico = servicoCom(async () => ({ok: false, json: async () => ({code, message: 'detalhe interno'})}));
    await assert.rejects(
      servico.calcularTrajeto(DOIS_PONTOS),
      erro => erro.status === 502 && !erro.message.includes('detalhe interno'),
      code,
    );
  }
});

test('resposta Ok sem nenhuma rota vira 502', async () => {
  const servico = servicoCom(async () => ({ok: true, json: async () => ({code: 'Ok', routes: [], waypoints: []})}));
  await assert.rejects(servico.calcularTrajeto(DOIS_PONTOS), erro => erro.status === 502);
});

test('arredonda distância e duração para inteiros', async () => {
  const servico = servicoCom(async () => ({
    ok: true,
    json: async () => ({
      code: 'Ok',
      routes: [{geometry: GEOMETRIA, distance: 0.4, duration: 0.5}],
      waypoints: [{distance: 0}, {distance: 0}],
    }),
  }));
  const trajeto = await servico.calcularTrajeto(DOIS_PONTOS);
  assert.equal(trajeto.distanciaM, 0);
  assert.equal(trajeto.duracaoS, 1);
  assert.deepEqual(Object.keys(trajeto).sort(), ['distanciaM', 'duracaoS', 'geometria', 'manobras']);
});

test('resposta Ok sem a lista de waypoints vira 502, não um erro sem status (500)', async () => {
  const servico = servicoCom(async () => ({
    ok: true,
    json: async () => ({code: 'Ok', routes: [{geometry: GEOMETRIA, distance: 1, duration: 1}]}),
  }));
  await assert.rejects(servico.calcularTrajeto(DOIS_PONTOS), erro => erro.status === 502);
});

test('resposta com waypoints a menos ou a mais que as paradas vira 502', async () => {
  for (const distancias of [[1], [1, 1, 1]]) {
    await assert.rejects(
      servicoCom(async () => respostaOk(distancias)).calcularTrajeto(DOIS_PONTOS),
      erro => erro.status === 502,
      `${distancias.length} waypoints`,
    );
  }
});

test('waypoints que não é uma lista vira 502', async () => {
  const servico = servicoCom(async () => respostaOk([], {waypoints: 'texto'}));
  await assert.rejects(servico.calcularTrajeto(DOIS_PONTOS), erro => erro.status === 502);
});
