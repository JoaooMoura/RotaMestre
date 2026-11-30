const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-frota-'));
const caminhoBanco = path.join(pasta, 'frota.sqlite');
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
let relogio = 1_700_000_000_000;

const aplicacao = criarServidor({caminhoBanco, segredoJwt: SEGREDO, seedDemo: true, agora: () => relogio});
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
const enviar = (corpo, token = tokenMotorista) =>
  fetch(`${endereco}/api/localizacao`, {method: 'PUT', headers: cab(token), body: JSON.stringify(corpo)});
const parar = (token = tokenMotorista) => fetch(`${endereco}/api/localizacao`, {method: 'DELETE', headers: cab(token)});
const frota = async (token = tokenGestor) => fetch(`${endereco}/api/frota`, {headers: cab(token)});
const POSICAO = {latitude: -23.18, longitude: -45.88, precisaoM: 12};

async function definirStatus(status, statusParadas = {}) {
  const rota = await (await fetch(`${endereco}/api/rotas/atual`, {headers: cab(tokenMotorista)})).json();
  rota.status = status;
  rota.paradas = rota.paradas.map((p, i) => ({...p, status: statusParadas[i] ?? p.status}));
  const r = await fetch(`${endereco}/api/rotas/${rota.id}`, {method: 'PUT', headers: cab(tokenMotorista), body: JSON.stringify(rota)});
  assert.equal(r.status, 200);
  return rota;
}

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

test('sem rota em andamento a posição não é aceita nem aparece na frota', async () => {
  await definirStatus('Programada');
  assert.equal((await enviar(POSICAO)).status, 409);
  const corpo = await (await frota()).json();
  assert.deepEqual(corpo.motoristas, []);
});

test('com rota em andamento: guarda só a última posição e o gestor vê o andamento das paradas', async () => {
  const rota = await definirStatus('Em andamento', {0: 'Concluída'});
  assert.equal((await enviar(POSICAO)).status, 204);
  relogio += 5000;
  assert.equal((await enviar({...POSICAO, latitude: -23.17, registradaEm: relogio - 1000})).status, 204);
  relogio += 20_000;

  const corpo = await (await frota()).json();
  assert.equal(corpo.geradoEm, relogio);
  assert.equal(corpo.motoristas.length, 1);
  const m = corpo.motoristas[0];
  assert.equal(m.rota.id, rota.id);
  assert.equal(m.rota.status, 'Em andamento');
  assert.equal(m.paradas.total, rota.paradas.length);
  assert.equal(m.paradas.encerradas, 1);
  assert.equal(m.paradas.proxima.id, rota.paradas[1].id);
  assert.equal(m.posicao.latitude, -23.17, 'vale a última leitura');
  assert.equal(m.posicao.idadeMs, 20_000);
  assert.equal(m.posicao.precisaoM, 12);

  const banco = new DatabaseSync(caminhoBanco, {readOnly: true});
  assert.equal(banco.prepare('SELECT COUNT(*) AS n FROM posicoes_motoristas').get().n, 1, 'sem histórico: uma linha por motorista');
  banco.close();
});

test('o servidor guarda só o necessário: nada de velocidade, rumo ou trajeto', async () => {
  await enviar({...POSICAO, velocidadeKmh: 80, rumoGraus: 90, trajeto: [[1, 2]]});
  const banco = new DatabaseSync(caminhoBanco, {readOnly: true});
  const colunas = banco.prepare('PRAGMA table_info(posicoes_motoristas)').all().map(c => c.name);
  assert.deepEqual(colunas, ['motorista_id', 'rota_id', 'latitude', 'longitude', 'precisao_m', 'registrada_em', 'recebida_em']);
  const linha = banco.prepare('SELECT * FROM posicoes_motoristas').get();
  assert.ok(!JSON.stringify(linha).includes('80'));
  banco.close();
  const corpo = await (await frota()).json();
  assert.deepEqual(Object.keys(corpo.motoristas[0].posicao).sort(), ['idadeMs', 'latitude', 'longitude', 'precisaoM', 'registradaEm']);
});

test('quem não é gestor não vê a frota; exige login; motorista não envia pelo gestor', async () => {
  assert.equal((await frota(tokenMotorista)).status, 403);
  assert.equal((await fetch(`${endereco}/api/frota`)).status, 401);
  assert.equal((await enviar(POSICAO, tokenGestor)).status, 403);
  assert.equal((await fetch(`${endereco}/api/localizacao`, {method: 'PUT', body: '{}'})).status, 401);
});

test('posição antiga continua identificável pela idade (não vira atualização atual)', async () => {
  await enviar(POSICAO);
  relogio += 9 * 60_000;
  const m = (await (await frota()).json()).motoristas[0];
  assert.equal(m.posicao.idadeMs, 9 * 60_000);
  assert.equal(m.posicao.registradaEm < relogio - 8 * 60_000, true);
});

test('dados inválidos são recusados', async () => {
  for (const invalido of [
    {},
    {latitude: 'x', longitude: 1},
    {latitude: 95, longitude: 0},
    {...POSICAO, precisaoM: -1},
    {...POSICAO, precisaoM: 'alta'},
    {...POSICAO, registradaEm: 'ontem'},
    {...POSICAO, registradaEm: relogio - 11 * 60_000},
  ]) {
    assert.equal((await enviar(invalido)).status, 400, JSON.stringify(invalido));
  }
});

test('rota pausada ou encerrada: a posição some da frota; parar de compartilhar apaga a linha', async () => {
  await enviar(POSICAO);
  await definirStatus('Pausada');
  let corpo = await (await frota()).json();
  assert.equal(corpo.motoristas[0].rota.status, 'Pausada');
  assert.equal(corpo.motoristas[0].posicao, null);

  await definirStatus('Em andamento');
  await enviar(POSICAO);
  assert.equal((await parar()).status, 204);
  corpo = await (await frota()).json();
  assert.equal(corpo.motoristas[0].posicao, null);
  const banco = new DatabaseSync(caminhoBanco, {readOnly: true});
  assert.equal(banco.prepare('SELECT COUNT(*) AS n FROM posicoes_motoristas').get().n, 0);
  banco.close();

  await definirStatus('Concluída');
  corpo = await (await frota()).json();
  assert.deepEqual(corpo.motoristas, []);
});

test('posição que ninguém atualiza é apagada depois de 12 h', async () => {
  await definirStatus('Em andamento');
  await enviar(POSICAO);
  relogio += 13 * 60 * 60_000;
  const corpo = await (await frota()).json();
  assert.equal(corpo.motoristas[0].posicao, null);
  const banco = new DatabaseSync(caminhoBanco, {readOnly: true});
  assert.equal(banco.prepare('SELECT COUNT(*) AS n FROM posicoes_motoristas').get().n, 0);
  banco.close();
});

test('enviar a posição também apaga posições velhas de outros (sem depender de o gestor consultar)', async () => {
  const banco = new DatabaseSync(caminhoBanco);
  banco.exec('PRAGMA foreign_keys = ON');
  banco.prepare("INSERT OR IGNORE INTO usuarios (id, nome, email, senha, papel) VALUES ('velho', 'Velho', 'velho@x.com', 'x', 'motorista')").run();
  banco.prepare("INSERT OR IGNORE INTO motoristas (id, veiculo) VALUES ('velho', 'Carro')").run();
  banco.prepare("INSERT OR REPLACE INTO posicoes_motoristas VALUES ('velho', 'RT-X', 1, 1, NULL, 1, ?)").run(relogio - 13 * 60 * 60_000);
  banco.close();
  await definirStatus('Em andamento');
  assert.equal((await enviar(POSICAO)).status, 204);
  const leitura = new DatabaseSync(caminhoBanco, {readOnly: true});
  assert.equal(leitura.prepare("SELECT COUNT(*) AS n FROM posicoes_motoristas WHERE motorista_id = 'velho'").get().n, 0);
  leitura.close();
});
