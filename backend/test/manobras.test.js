const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');
const {criarServicoRoteamento, extrairManobras} = require('../src/roteamento');

const passo = (tipo, localizacao, extra = {}) => ({
  maneuver: {type: tipo, location: localizacao, ...(extra.modificador ? {modifier: extra.modificador} : {}), ...(extra.saida ? {exit: extra.saida} : {})},
  name: extra.via ?? '',
  ref: extra.ref,
  distance: extra.distancia ?? 100,
  duration: extra.duracao ?? 10,
});

// Geometria de uma rota com 2 pernas (3 paradas): A → B → C, que passa duas vezes pelo mesmo ponto.
const COORDENADAS = [
  [-45.9, -23.1], // 0 A
  [-45.89, -23.1], // 1 curva
  [-45.89, -23.09], // 2 B
  [-45.89, -23.1], // 3 volta ao ponto 1 (rota que se cruza)
  [-45.9, -23.1], // 4 volta ao ponto 0
  [-45.91, -23.1], // 5 C
];

const CORPO = {
  code: 'Ok',
  routes: [
    {
      geometry: {type: 'LineString', coordinates: COORDENADAS},
      distance: 5000,
      duration: 500,
      legs: [
        {
          steps: [
            passo('depart', COORDENADAS[0], {via: 'Rua A', distancia: 900}),
            passo('turn', COORDENADAS[1], {modificador: 'left', via: 'Avenida B', distancia: 1100}),
            passo('arrive', COORDENADAS[2], {modificador: 'right'}),
          ],
        },
        {
          steps: [
            passo('depart', COORDENADAS[2], {via: 'Avenida B'}),
            passo('turn', COORDENADAS[3], {modificador: 'right', via: '', ref: 'SP-099'}),
            passo('roundabout', COORDENADAS[4], {saida: 2, via: 'Rua C'}),
            passo('arrive', COORDENADAS[5], {modificador: 'straight'}),
          ],
        },
      ],
    },
  ],
  waypoints: [{distance: 1}, {distance: 1}, {distance: 1}],
};

const PONTOS = COORDENADAS.filter((_, i) => [0, 2, 5].includes(i)).map(([longitude, latitude], i) => ({latitude, longitude, rotulo: `P${i}`}));

test('manobras: tipo, modificador, via, distância e perna de cada passo, na ordem', () => {
  const manobras = extrairManobras(CORPO, COORDENADAS);

  assert.deepEqual(manobras.map(m => m.tipo), ['depart', 'turn', 'arrive', 'turn', 'roundabout', 'arrive']);
  assert.deepEqual(manobras.map(m => m.perna), [0, 0, 0, 1, 1, 1]);
  assert.equal(manobras[1].modificador, 'left');
  assert.equal(manobras[1].via, 'Avenida B');
  assert.equal(manobras[1].distanciaM, 1100);
  assert.equal(manobras[4].saida, 2);
  assert.equal(manobras[3].via, 'SP-099', 'sem nome, usa a referência da rodovia');
  assert.equal(manobras[0].modificador, null);
});

test('manobras: a saída de uma parada intermediária não vira manobra (é a chegada anterior)', () => {
  const manobras = extrairManobras(CORPO, COORDENADAS);
  assert.equal(manobras.filter(m => m.tipo === 'depart').length, 1);
});

test('manobras: os índices só andam para a frente, mesmo em rota que passa duas vezes no mesmo ponto', () => {
  const indices = extrairManobras(CORPO, COORDENADAS).map(m => m.indice);

  assert.deepEqual(indices, [0, 1, 2, 3, 4, 5]);
  for (let i = 1; i < indices.length; i++) {
    assert.ok(indices[i] >= indices[i - 1]);
  }
});

test('manobras: localização fora da geometria usa o ponto mais próximo à frente, sem voltar atrás', () => {
  const corpo = JSON.parse(JSON.stringify(CORPO));
  corpo.routes[0].legs[0].steps[1].maneuver.location = [-45.8899999, -23.1000004];
  corpo.routes[0].legs[0].steps[2].maneuver.location = [-45.89, -23.0905];

  const indices = extrairManobras(corpo, COORDENADAS).map(m => m.indice);
  assert.equal(indices[1], 1);
  assert.equal(indices[2], 2);
});

test('manobras: resposta sem "legs" (OSRM sem passos) devolve lista vazia', () => {
  const corpo = {routes: [{geometry: {coordinates: COORDENADAS}}]};
  assert.deepEqual(extrairManobras(corpo, COORDENADAS), []);
});

test('manobras: passos malformados viram 502, sem vazar detalhe', () => {
  for (const legs of [{}, [{}], [{steps: [{maneuver: {}}]}], [{steps: [{maneuver: {type: 'turn'}}]}]]) {
    assert.throws(
      () => extrairManobras({routes: [{geometry: {coordinates: COORDENADAS}, legs}]}, COORDENADAS),
      erro => erro.status === 502,
    );
  }
});

test('o serviço devolve as manobras junto com a geometria e a distância', async () => {
  const servico = criarServicoRoteamento({
    urlOsrm: 'http://osrm.local',
    buscar: async () => ({ok: true, json: async () => CORPO}),
  });
  const trajeto = await servico.calcularTrajeto(PONTOS);

  assert.equal(trajeto.manobras.length, 6);
  assert.equal(trajeto.distanciaM, 5000);
});

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-manobras-'));
const caminhoBanco = path.join(pasta, 'm.sqlite');
const aberturas = [];
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';

async function abrir(servicoRoteamento) {
  const aplicacao = criarServidor({caminhoBanco, segredoJwt: SEGREDO, seedDemo: true, servicoRoteamento});
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  const endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  const {token} = await (
    await fetch(`${endereco}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: 'motorista@rotamestre.com', senha: '123'}),
    })
  ).json();
  const aberto = {
    trajeto: () => fetch(`${endereco}/api/rotas/RT-001/trajeto`, {headers: {Authorization: `Bearer ${token}`}}),
    fechar: async () => {
      await new Promise(resolve => aplicacao.servidor.close(resolve));
      aplicacao.fechar();
    },
  };
  aberturas.push(aberto);
  return aberto;
}

after(async () => {
  for (const aberto of aberturas) {
    await aberto.fechar().catch(() => {});
  }
  fs.rmSync(pasta, {recursive: true, force: true});
});

const MANOBRAS = [{tipo: 'depart', modificador: null, saida: null, via: 'Rua A', indice: 0, distanciaM: 10, duracaoS: 1, perna: 0}];

test('o endpoint devolve as manobras e o cache as preserva entre reinícios', async () => {
  let chamadas = 0;
  const roteamento = {
    async calcularTrajeto() {
      chamadas++;
      return {geometria: {type: 'LineString', coordinates: COORDENADAS}, distanciaM: 1, duracaoS: 1, manobras: MANOBRAS};
    },
  };
  const primeiro = await abrir(roteamento);
  const corpo = await (await primeiro.trajeto()).json();
  assert.deepEqual(corpo.manobras, MANOBRAS);
  await primeiro.fechar();

  const segundo = await abrir(roteamento);
  assert.deepEqual((await (await segundo.trajeto()).json()).manobras, MANOBRAS);
  assert.equal(chamadas, 1);
});

test('trajeto guardado antes de existirem manobras (coluna nula) é recalculado', async () => {
  const banco = new DatabaseSync(caminhoBanco);
  banco.exec('UPDATE trajetos SET manobras = NULL');
  banco.close();

  let chamadas = 0;
  const roteamento = {
    async calcularTrajeto() {
      chamadas++;
      return {geometria: {type: 'LineString', coordinates: COORDENADAS}, distanciaM: 1, duracaoS: 1, manobras: MANOBRAS};
    },
  };
  const servidor = await abrir(roteamento);
  const corpo = await (await servidor.trajeto()).json();

  assert.equal(chamadas, 1);
  assert.deepEqual(corpo.manobras, MANOBRAS);
});

test('banco antigo sem a coluna de manobras ganha a coluna na abertura', () => {
  const caminho = path.join(pasta, 'sem-coluna.sqlite');
  const antigo = new DatabaseSync(caminho);
  antigo.exec(`
    CREATE TABLE usuarios (id TEXT PRIMARY KEY, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE, senha TEXT, papel TEXT NOT NULL);
    CREATE TABLE motoristas (id TEXT PRIMARY KEY, veiculo TEXT NOT NULL, disponivel INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE rotas (id TEXT PRIMARY KEY, nome TEXT NOT NULL, data TEXT NOT NULL, horario TEXT NOT NULL, motorista_id TEXT NOT NULL, status TEXT NOT NULL, criado_em INTEGER NOT NULL);
    CREATE TABLE trajetos (rota_id TEXT PRIMARY KEY, hash TEXT NOT NULL, geometria TEXT NOT NULL, distancia_m INTEGER NOT NULL, duracao_s INTEGER NOT NULL, calculado_em INTEGER NOT NULL);
  `);
  antigo.close();

  const {criarRepositorio} = require('../src/database');
  criarRepositorio(caminho).fechar();

  const migrado = new DatabaseSync(caminho);
  const colunas = migrado.prepare('PRAGMA table_info(trajetos)').all().map(c => c.name);
  migrado.close();
  assert.ok(colunas.includes('manobras'));
});

test('OSRM real: a rota de teste tem saída, curvas e chegada em ordem, com índices crescentes', async t => {
  let osrmNoAr = false;
  try {
    const resposta = await fetch('http://127.0.0.1:5000/route/v1/driving/-45.879214,-23.18231;-45.883748,-23.223555?overview=false', {
      signal: AbortSignal.timeout(1500),
    });
    osrmNoAr = (await resposta.json()).code === 'Ok';
  } catch {
    osrmNoAr = false;
  }
  if (!osrmNoAr) {
    return t.skip('OSRM local fora do ar');
  }

  const trajeto = await criarServicoRoteamento({urlOsrm: 'http://127.0.0.1:5000'}).calcularTrajeto([
    {latitude: -23.18231, longitude: -45.879214, rotulo: 'A'},
    {latitude: -23.223555, longitude: -45.883748, rotulo: 'B'},
  ]);

  const {manobras} = trajeto;
  assert.ok(manobras.length >= 3, `só ${manobras.length} manobras`);
  assert.equal(manobras[0].tipo, 'depart');
  assert.equal(manobras[manobras.length - 1].tipo, 'arrive');
  assert.equal(manobras.filter(m => m.tipo === 'arrive').length, 1);
  for (let i = 1; i < manobras.length; i++) {
    assert.ok(manobras[i].indice >= manobras[i - 1].indice, `índice fora de ordem na manobra ${i}`);
  }
  assert.ok(manobras[manobras.length - 1].indice <= trajeto.geometria.coordinates.length - 1);
  const somaDasDistancias = manobras.reduce((soma, m) => soma + m.distanciaM, 0);
  assert.ok(Math.abs(somaDasDistancias - trajeto.distanciaM) < 50, `${somaDasDistancias} x ${trajeto.distanciaM}`);
});
