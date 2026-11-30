const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {criarIndiceDeLimites, carregarLimites} = require('../src/limites');
const {limiteNumerico, converter} = require('../../dev/mapas/extrair-limites');

// Via leste-oeste de 60 km/h e via norte-sul de 40 km/h, cruzando em (-45.88, -23.18).
const VIAS = [
  {k: 60, p: [[-45.89, -23.18], [-45.88, -23.18], [-45.87, -23.18]]},
  {k: 40, p: [[-45.88, -23.19], [-45.88, -23.18], [-45.88, -23.17]]},
];

test('o limite acompanha a via em que a rota anda', () => {
  const indice = criarIndiceDeLimites(VIAS);
  const rota = [[-45.8895, -23.18], [-45.885, -23.18], [-45.875, -23.18]];
  assert.deepEqual(indice.anotar(rota), [{indice: 0, kmh: 60}]);
});

test('rota que vira para outra via troca o limite no ponto da mudança', () => {
  const indice = criarIndiceDeLimites(VIAS);
  const rota = [[-45.8895, -23.18], [-45.885, -23.18], [-45.88, -23.1801], [-45.8801, -23.175], [-45.8801, -23.172]];
  const limites = indice.anotar(rota);
  assert.equal(limites[0].kmh, 60);
  assert.equal(limites[limites.length - 1].kmh, 40);
});

test('trecho sem via com limite conhecido fica nulo, nunca estimado', () => {
  const indice = criarIndiceDeLimites(VIAS);
  const longe = [[-45.8, -23.1], [-45.79, -23.1]];
  assert.deepEqual(indice.anotar(longe), [{indice: 0, kmh: null}]);
});

test('via paralela de ângulo diferente não é confundida (rota na transversal ignora a via principal)', () => {
  const indice = criarIndiceDeLimites([{k: 80, p: [[-45.89, -23.18], [-45.87, -23.18]]}]);
  const transversal = [[-45.88, -23.1805], [-45.88, -23.1795]];
  assert.deepEqual(indice.anotar(transversal), [{indice: 0, kmh: null}]);
});

test('sem arquivo ou com arquivo inválido, nenhum limite é conhecido', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-limites-'));
  try {
    const invalido = path.join(pasta, 'x.json');
    fs.writeFileSync(invalido, '{não é json');
    for (const caminho of [undefined, path.join(pasta, 'nao-existe.json'), invalido]) {
      assert.deepEqual(carregarLimites(caminho).anotar([[-45.88, -23.18], [-45.87, -23.18]]), [{indice: 0, kmh: null}]);
    }
  } finally {
    fs.rmSync(pasta, {recursive: true, force: true});
  }
});

test('o extrator só aceita limite numérico explícito', () => {
  assert.equal(limiteNumerico('60'), 60);
  assert.equal(limiteNumerico(' 80 km/h '), 80);
  for (const invalido of ['signals', 'none', 'BR:urban', '30 mph', '0', '300', '60;80', '']) {
    assert.equal(limiteNumerico(invalido), null, invalido);
  }
  const linha = JSON.stringify({
    type: 'Feature',
    geometry: {type: 'LineString', coordinates: [[-45.88, -23.18], [-45.87, -23.18]]},
    properties: {highway: 'residential', maxspeed: '40'},
  });
  const ponto = JSON.stringify({type: 'Feature', geometry: {type: 'Point', coordinates: [0, 0]}, properties: {highway: 'milestone'}});
  assert.deepEqual(converter([linha, ponto, '']), [{k: 40, p: [[-45.88, -23.18], [-45.87, -23.18]]}]);
});
