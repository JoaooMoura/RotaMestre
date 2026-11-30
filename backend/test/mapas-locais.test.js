// Verifica o ambiente local de mapas (dev/mapas). Os testes que dependem de dados gerados ou do
// OSRM em execução são pulados quando eles não existem, para não quebrar quem não preparou os mapas.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServicoRoteamento} = require('../src/roteamento');

const raiz = path.join(__dirname, '..', '..', 'dev', 'mapas');
const dados = path.join(raiz, 'dados');
const URL_OSRM = 'http://127.0.0.1:5000';
const existe = (...partes) => fs.existsSync(path.join(dados, ...partes));
const lerJson = (...partes) => JSON.parse(fs.readFileSync(path.join(dados, ...partes), 'utf8'));

async function osrmDisponivel() {
  try {
    const resposta = await fetch(`${URL_OSRM}/route/v1/driving/-45.879214,-23.18231;-45.883748,-23.223555?overview=false`, {
      signal: AbortSignal.timeout(1500),
    });
    return (await resposta.json()).code === 'Ok';
  } catch {
    return false;
  }
}

function metadadosDosTiles() {
  const banco = new DatabaseSync(path.join(dados, 'tileserver', 'regiao.mbtiles'), {readOnly: true});
  try {
    return Object.fromEntries(banco.prepare('SELECT name, value FROM metadata').all().map(l => [l.name, l.value]));
  } finally {
    banco.close();
  }
}

test('o script recusa recorte inválido antes de tocar em Docker ou na rede', () => {
  for (const recorte of ['1,2,3', 'abc,1,2,3', '1,2,3,4,5']) {
    const resultado = spawnSync(
      process.execPath,
      ['--no-warnings=ExperimentalWarning', path.join(raiz, 'preparar-mapas.js'), '--recorte', recorte],
      {encoding: 'utf8', timeout: 15000},
    );
    assert.equal(resultado.status, 1, recorte);
    assert.match(resultado.stderr, /Recorte inválido/, recorte);
  }
});

test('o docker-compose publica OSRM e TileServer só em 127.0.0.1', () => {
  const texto = fs.readFileSync(path.join(raiz, 'docker-compose.yml'), 'utf8');
  const portas = [...texto.matchAll(/^\s*-\s*"([^"]*\d+:\d+)"\s*$/gm)].map(m => m[1]);

  assert.ok(portas.length >= 2, 'esperava pelo menos duas portas publicadas');
  for (const porta of portas) {
    assert.ok(porta.startsWith('127.0.0.1:'), `porta exposta na rede: ${porta}`);
  }
});

test('metadados dos tiles: bounds do recorte, atribuição como link HTML e zooms', {skip: !existe('tileserver', 'regiao.mbtiles')}, () => {
  const metadados = metadadosDosTiles();

  assert.notEqual(metadados.bounds, '0.000000,0.000000,0.000000,0.000000');
  const [oeste, sul, leste, norte] = metadados.bounds.split(',').map(Number);
  assert.ok(oeste < leste && sul < norte);
  if (existe('regiao', 'recorte.txt')) {
    assert.equal(metadados.bounds, fs.readFileSync(path.join(dados, 'regiao', 'recorte.txt'), 'utf8').trim());
  }
  assert.match(metadados.attribution, /^<a href="https:\/\/www\.openstreetmap\.org\/copyright">.*OpenStreetMap contributors<\/a>$/);
  assert.equal(Number(metadados.minzoom), 0);
  assert.equal(Number(metadados.maxzoom), 14);
});

test('os tiles cobrem São José dos Campos até o zoom máximo', {skip: !existe('tileserver', 'regiao.mbtiles')}, () => {
  const banco = new DatabaseSync(path.join(dados, 'tileserver', 'regiao.mbtiles'), {readOnly: true});
  try {
    const tile = (z, x, y) =>
      banco
        .prepare('SELECT length(tile_data) AS tamanho FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?')
        .get(z, x, 2 ** z - 1 - y);
    assert.ok(tile(10, 381, 579)?.tamanho > 1000, 'tile z10 de São José dos Campos ausente ou vazio');
    assert.ok(tile(14, 6107, 9258) !== undefined || tile(13, 3053, 4629) !== undefined);
  } finally {
    banco.close();
  }
});

test('o estilo e a configuração do TileServer são coerentes entre si', {skip: !existe('tileserver', 'config.json')}, () => {
  const config = lerJson('tileserver', 'config.json');
  const estilo = lerJson('tileserver', 'styles', 'rotamestre', 'style.json');

  const idDosDados = estilo.sources.openmaptiles.url.match(/^mbtiles:\/\/\{(.+)\}$/)?.[1];
  assert.ok(idDosDados, 'a fonte do estilo deve apontar para mbtiles://{id}');
  assert.ok(config.data[idDosDados], `config.json não declara os dados "${idDosDados}"`);
  assert.ok(existe('tileserver', config.data[idDosDados].mbtiles));
  assert.ok(existe('tileserver', 'styles', config.styles.rotamestre.style));
  assert.match(estilo.sources.openmaptiles.attribution, /<a href="https:\/\/www\.openstreetmap\.org\/copyright">/);
  assert.ok(estilo.glyphs.includes('{fontstack}') && estilo.glyphs.includes('{range}'));
  assert.ok(estilo.layers.length > 10);
});

test('a configuração do Tilemaker não depende de shapefiles externos', {skip: !existe('tilemaker', 'config-regiao.json')}, () => {
  const config = lerJson('tilemaker', 'config-regiao.json');
  const comFonteExterna = Object.entries(config.layers).filter(([, camada]) => camada.source);

  assert.deepEqual(comFonteExterna, []);
  assert.ok(config.layers.transportation && config.layers.water && config.layers.building);
});

test('os arquivos preparados do OSRM (algoritmo MLD) existem', {skip: !existe('osrm', 'regiao.osrm.mldgr')}, () => {
  for (const arquivo of ['regiao.osrm.partition', 'regiao.osrm.cells', 'regiao.osrm.cell_metrics', 'regiao.osrm.mldgr']) {
    assert.ok(existe('osrm', arquivo), arquivo);
  }
});

test('OSRM real: trajeto de teste (duas ruas de São José dos Campos) tem distância e geometria plausíveis', async t => {
  if (!(await osrmDisponivel())) {
    return t.skip('OSRM local fora do ar');
  }
  const trajeto = await criarServicoRoteamento({urlOsrm: URL_OSRM}).calcularTrajeto([
    {latitude: -23.18231, longitude: -45.879214, rotulo: 'Rua Conselheiro Rodrigues Alves'},
    {latitude: -23.223555, longitude: -45.883748, rotulo: 'Rua Ipanema'},
  ]);

  assert.ok(trajeto.distanciaM > 5000 && trajeto.distanciaM < 12000, `distância ${trajeto.distanciaM}`);
  assert.ok(trajeto.duracaoS > 200 && trajeto.duracaoS < 1800, `duração ${trajeto.duracaoS}`);
  assert.equal(trajeto.geometria.type, 'LineString');
  assert.ok(trajeto.geometria.coordinates.length > 50);
});

test('OSRM real: a rota demo RT-001 (3 paradas entre São José, Taubaté e Caçapava) cabe no recorte', async t => {
  if (!(await osrmDisponivel())) {
    return t.skip('OSRM local fora do ar');
  }
  const trajeto = await criarServicoRoteamento({urlOsrm: URL_OSRM}).calcularTrajeto([
    {latitude: -23.179, longitude: -45.886, rotulo: 'Mercado Bom Preço'},
    {latitude: -23.0265, longitude: -45.5558, rotulo: 'Distribuidora Vale'},
    {latitude: -23.1005, longitude: -45.7068, rotulo: 'Farmácia São Lucas'},
  ]);

  assert.ok(trajeto.distanciaM > 40000 && trajeto.distanciaM < 90000, `distância ${trajeto.distanciaM}`);
});

test('OSRM real: parada fora da região preparada (São Paulo) é recusada com 422', async t => {
  if (!(await osrmDisponivel())) {
    return t.skip('OSRM local fora do ar');
  }
  await assert.rejects(
    criarServicoRoteamento({urlOsrm: URL_OSRM}).calcularTrajeto([
      {latitude: -23.18231, longitude: -45.879214, rotulo: 'Dentro'},
      {latitude: -23.5505, longitude: -46.6333, rotulo: 'Praça da Sé'},
    ]),
    erro => erro.status === 422,
  );
});

test('OSRM real: duas paradas no mesmo ponto não quebram o cálculo', async t => {
  if (!(await osrmDisponivel())) {
    return t.skip('OSRM local fora do ar');
  }
  const trajeto = await criarServicoRoteamento({urlOsrm: URL_OSRM}).calcularTrajeto([
    {latitude: -23.18231, longitude: -45.879214},
    {latitude: -23.18231, longitude: -45.879214},
  ]);
  assert.equal(trajeto.distanciaM, 0);
});

test('OSRM inalcançável (porta fechada) vira 503 sem esperar o tempo limite', async () => {
  const servico = criarServicoRoteamento({urlOsrm: 'http://127.0.0.1:1', tempoLimiteMs: 500});
  await assert.rejects(
    servico.calcularTrajeto([
      {latitude: -23.1, longitude: -45.9},
      {latitude: -23.2, longitude: -45.8},
    ]),
    erro => erro.status === 503,
  );
});
