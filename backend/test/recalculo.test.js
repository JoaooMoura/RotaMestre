const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-recalculo-'));
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
const GEOMETRIA = {type: 'LineString', coordinates: [[-45.88, -23.18], [-45.87, -23.18]]};

let chamadas = [];
let falha = null;
const roteamentoFalso = {
  async calcularTrajeto(pontos) {
    chamadas.push(pontos);
    if (falha) {
      throw falha;
    }
    return {geometria: GEOMETRIA, distanciaM: 1000, duracaoS: 120, manobras: []};
  },
};
const limitesFalsos = {anotar: () => [{indice: 0, kmh: 50}]};

const aplicacao = criarServidor({
  caminhoBanco: path.join(pasta, 'recalculo.sqlite'),
  segredoJwt: SEGREDO,
  seedDemo: true,
  servicoRoteamento: roteamentoFalso,
  servicoLimites: limitesFalsos,
});
let endereco;
let tokenGestor;
let tokenMotorista;

async function entrar(email) {
  const r = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha: '123'}),
  });
  return (await r.json()).token;
}
const cab = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
const recalcular = (corpo, token = tokenMotorista, id = 'RT-001') =>
  fetch(`${endereco}/api/rotas/${id}/recalcular`, {method: 'POST', headers: cab(token), body: JSON.stringify(corpo)});
const POSICAO = {latitude: -23.1, longitude: -45.7};

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  tokenGestor = await entrar('gestor@rotamestre.com');
  tokenMotorista = await entrar('motorista@rotamestre.com');
});
after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

async function rotaAtual() {
  return (await fetch(`${endereco}/api/rotas/atual`, {headers: cab(tokenMotorista)})).json();
}
async function marcarParadas(statusPorIndice) {
  const rota = await rotaAtual();
  rota.paradas = rota.paradas.map((p, i) => ({...p, status: statusPorIndice[i] ?? p.status}));
  const r = await fetch(`${endereco}/api/rotas/${rota.id}`, {method: 'PUT', headers: cab(tokenMotorista), body: JSON.stringify(rota)});
  assert.equal(r.status, 200);
}

test('parte da posição atual e passa por todas as paradas que faltam', async () => {
  chamadas = [];
  const r = await recalcular(POSICAO);
  assert.equal(r.status, 200);
  const corpo = await r.json();
  const rota = await rotaAtual();
  assert.equal(chamadas.length, 1);
  assert.deepEqual(chamadas[0][0], {...POSICAO, rotulo: 'Sua posição'});
  assert.equal(chamadas[0].length, 1 + rota.paradas.length);
  assert.equal(corpo.recalculado, true);
  assert.deepEqual(corpo.limites, [{indice: 0, kmh: 50}]);
  assert.equal(corpo.paradas[0].origem, true);
  assert.equal(corpo.paradas[0].status, 'Concluída');
  assert.deepEqual(corpo.paradas.slice(1).map(p => p.numero), rota.paradas.map((_, i) => i + 1));
});

test('parada concluída fica de fora do novo trajeto e as demais mantêm o número original', async () => {
  await marcarParadas({0: 'Concluída'});
  chamadas = [];
  const corpo = await (await recalcular(POSICAO)).json();
  const rota = await rotaAtual();
  assert.equal(rota.paradas[0].status, 'Concluída', 'o registro da parada realizada continua intacto');
  assert.equal(chamadas[0].length, rota.paradas.length); // origem + (n - 1) restantes
  assert.deepEqual(corpo.paradas.slice(1).map(p => p.numero), rota.paradas.slice(1).map((_, i) => i + 2));
  assert.ok(!corpo.paradas.some(p => p.id === rota.paradas[0].id));
});

test('a posição não é guardada: o trajeto normal da rota continua usando só as paradas', async () => {
  chamadas = [];
  const normal = await fetch(`${endereco}/api/rotas/RT-001/trajeto`, {headers: cab(tokenMotorista)});
  assert.equal(normal.status, 200);
  const corpo = await normal.json();
  assert.equal(corpo.recalculado, undefined);
  assert.ok(chamadas.every(pontos => pontos.every(p => p.rotulo !== 'Sua posição')));
});

test('só o motorista da rota recalcula; exige login e posição válida', async () => {
  assert.equal((await recalcular(POSICAO, tokenGestor)).status, 403);
  assert.equal((await fetch(`${endereco}/api/rotas/RT-001/recalcular`, {method: 'POST', body: '{}'})).status, 401);
  assert.equal((await recalcular(POSICAO, tokenMotorista, 'NAO-EXISTE')).status, 404);
  for (const invalido of [{}, {latitude: 'a', longitude: 1}, {latitude: 91, longitude: 0}, {latitude: 0, longitude: 181}, null]) {
    assert.equal((await recalcular(invalido)).status, 400, JSON.stringify(invalido));
  }
});

test('falha do serviço de rotas vira erro para o app (sem recálculo confirmado)', async () => {
  falha = Object.assign(new Error('Serviço de rotas indisponível.'), {status: 503});
  const r = await recalcular(POSICAO);
  assert.equal(r.status, 503);
  assert.match((await r.json()).mensagem, /indisponível/);
  falha = null;
});

test('sem paradas restantes não há o que recalcular (409)', async () => {
  const rota = await rotaAtual();
  await marcarParadas(Object.fromEntries(rota.paradas.map((_, i) => [i, 'Concluída'])));
  const r = await recalcular(POSICAO);
  assert.equal(r.status, 409);
});
