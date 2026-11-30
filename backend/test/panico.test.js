const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-panico-'));
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
let relogio = 1_700_000_000_000;

const aplicacao = criarServidor({
  caminhoBanco: path.join(pasta, 'panico.sqlite'),
  segredoJwt: SEGREDO,
  seedDemo: true,
  agora: () => (relogio += 1000),
});
let endereco;
let tokenGestor;
let tokenMotorista;
let idMotorista;

async function entrar(email, senha = '123') {
  const r = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha}),
  });
  return (await r.json()).token;
}
const cab = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
const chamar = (metodo, caminho, token, corpo) =>
  fetch(`${endereco}${caminho}`, {method: metodo, headers: cab(token), ...(corpo === undefined ? {} : {body: JSON.stringify(corpo)})});

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  tokenGestor = await entrar('gestor@rotamestre.com');
  tokenMotorista = await entrar('motorista@rotamestre.com');
  const motoristas = await (await chamar('GET', '/api/motoristas', tokenGestor)).json();
  idMotorista = motoristas[0].id;
});
after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

async function novoMotorista(email) {
  const r = await fetch(`${endereco}/api/motoristas`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      nome: 'Maria Souza',
      email,
      senha: 'senha-segura-123',
      veiculo: 'Fiorino • XYZ-9876',
      telefone: '(12) 99999-8888',
      cnhNumero: '12345678900',
      cnhCategoria: 'B',
      cnhValidade: '31/12/2030',
    }),
  });
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  return entrar(email, 'senha-segura-123');
}

test('contatos e pânico exigem login (401)', async () => {
  for (const [metodo, caminho] of [
    ['GET', '/api/contatos-emergencia'],
    ['POST', '/api/contatos-emergencia'],
    ['DELETE', '/api/contatos-emergencia/1'],
    ['POST', '/api/panico'],
    ['GET', '/api/panico'],
    ['POST', '/api/panico/1/atender'],
  ]) {
    assert.equal((await fetch(`${endereco}${caminho}`, {method: metodo})).status, 401, `${metodo} ${caminho}`);
  }
});

test('contatos: lista vazia, adiciona (telefone só com dígitos), lista e remove', async () => {
  assert.deepEqual((await (await chamar('GET', '/api/contatos-emergencia', tokenMotorista)).json()).contatos, []);

  const r = await chamar('POST', '/api/contatos-emergencia', tokenMotorista, {
    nome: '  Ana Souza ',
    telefone: '(12) 99876-5432',
    relacao: ' Esposa ',
  });
  assert.equal(r.status, 201);
  const criado = await r.json();
  assert.equal(criado.nome, 'Ana Souza');
  assert.equal(criado.telefone, '12998765432');
  assert.equal(criado.relacao, 'Esposa');

  const fixo = await chamar('POST', '/api/contatos-emergencia', tokenMotorista, {nome: 'Casa', telefone: '1239221234'});
  assert.equal(fixo.status, 201);
  const fixoCriado = await fixo.json();
  assert.equal(fixoCriado.relacao, null);

  const lista = (await (await chamar('GET', '/api/contatos-emergencia', tokenMotorista)).json()).contatos;
  assert.deepEqual(lista.map(c => c.nome), ['Ana Souza', 'Casa']);

  assert.equal((await chamar('DELETE', `/api/contatos-emergencia/${criado.id}`, tokenMotorista)).status, 204);
  assert.equal((await chamar('DELETE', `/api/contatos-emergencia/${criado.id}`, tokenMotorista)).status, 404);
  assert.equal((await chamar('DELETE', `/api/contatos-emergencia/${fixoCriado.id}`, tokenMotorista)).status, 204);
});

test('contatos: entrada inválida devolve 400, nunca 500', async () => {
  const invalidos = [
    {},
    {nome: '', telefone: '12998765432'},
    {nome: '   ', telefone: '12998765432'},
    {nome: 'a'.repeat(61), telefone: '12998765432'},
    {nome: 123, telefone: '12998765432'},
    {nome: 'Ana'},
    {nome: 'Ana', telefone: '123'},
    {nome: 'Ana', telefone: '123456789012'},
    {nome: 'Ana', telefone: 12998765432},
    {nome: 'Ana', telefone: 'abcdefghijk'},
    {nome: 'Ana', telefone: '12998765432', relacao: 5},
    {nome: 'Ana', telefone: '12998765432', relacao: 'a'.repeat(31)},
  ];
  for (const corpo of invalidos) {
    const r = await chamar('POST', '/api/contatos-emergencia', tokenMotorista, corpo);
    assert.equal(r.status, 400, JSON.stringify(corpo).slice(0, 60));
    assert.equal(typeof (await r.json()).mensagem, 'string');
  }
  const quebrado = await fetch(`${endereco}/api/contatos-emergencia`, {method: 'POST', headers: cab(tokenMotorista), body: '{x'});
  assert.equal(quebrado.status, 400);
  // Limites exatos são aceitos: nome de 60 caracteres e telefone de 11 dígitos.
  const limite = await chamar('POST', '/api/contatos-emergencia', tokenMotorista, {nome: 'a'.repeat(60), telefone: '12998765432'});
  assert.equal(limite.status, 201);
  await chamar('DELETE', `/api/contatos-emergencia/${(await limite.json()).id}`, tokenMotorista);
});

test('contatos: no máximo 3 por motorista (409) e cada um só vê os seus', async () => {
  const atuais = (await (await chamar('GET', '/api/contatos-emergencia', tokenMotorista)).json()).contatos;
  for (let i = atuais.length; i < 3; i++) {
    assert.equal((await chamar('POST', '/api/contatos-emergencia', tokenMotorista, {nome: `C${i}`, telefone: '12998765432'})).status, 201);
  }
  const quarto = await chamar('POST', '/api/contatos-emergencia', tokenMotorista, {nome: 'Quarto', telefone: '12998765432'});
  assert.equal(quarto.status, 409);
  assert.match((await quarto.json()).mensagem, /3 contatos/);

  const tokenMaria = await novoMotorista('maria-contatos@teste.com');
  assert.deepEqual((await (await chamar('GET', '/api/contatos-emergencia', tokenMaria)).json()).contatos, []);
  const alheio = (await (await chamar('GET', '/api/contatos-emergencia', tokenMotorista)).json()).contatos[0];
  assert.equal((await chamar('DELETE', `/api/contatos-emergencia/${alheio.id}`, tokenMaria)).status, 404);
  assert.equal((await chamar('POST', '/api/contatos-emergencia', tokenMaria, {nome: 'Dela', telefone: '12998765432'})).status, 201);
});

test('contatos: o gestor não tem acesso (403); id inválido é 404', async () => {
  assert.equal((await chamar('GET', '/api/contatos-emergencia', tokenGestor)).status, 403);
  assert.equal((await chamar('POST', '/api/contatos-emergencia', tokenGestor, {nome: 'X', telefone: '12998765432'})).status, 403);
  assert.equal((await chamar('DELETE', '/api/contatos-emergencia/1', tokenGestor)).status, 403);
  assert.equal((await chamar('DELETE', '/api/contatos-emergencia/abc', tokenMotorista)).status, 404);
  assert.equal((await chamar('DELETE', '/api/contatos-emergencia/0', tokenMotorista)).status, 404);
  assert.equal((await chamar('DELETE', '/api/contatos-emergencia/999999', tokenMotorista)).status, 404);
});

test('pânico: cria o alerta com a posição e uma mensagem "ALERTA DE PÂNICO" na conversa', async () => {
  const r = await chamar('POST', '/api/panico', tokenMotorista, {idEnvio: 'env-1', latitude: -23.18, longitude: -45.88});
  assert.equal(r.status, 201);
  const alerta = await r.json();
  assert.equal(alerta.status, 'aberto');
  assert.equal(alerta.motoristaId, idMotorista);
  assert.equal(alerta.latitude, -23.18);
  assert.equal(alerta.atendidoEm, null);
  assert.equal(typeof alerta.nome, 'string');

  const conversa = await (await chamar('GET', `/api/chat?motorista=${encodeURIComponent(idMotorista)}`, tokenGestor)).json();
  const mensagem = conversa.mensagens.at(-1);
  assert.equal(mensagem.tipo, 'localizacao');
  assert.equal(mensagem.texto, 'ALERTA DE PÂNICO');
  assert.equal(mensagem.latitude, -23.18);
  assert.equal(mensagem.autorPapel, 'motorista');
});

test('pânico é idempotente por idEnvio: o reenvio não duplica alerta nem mensagem', async () => {
  const corpo = {idEnvio: 'env-2', latitude: -23.1, longitude: -45.7, criadoEm: relogio - 60_000};
  const primeiro = await chamar('POST', '/api/panico', tokenMotorista, corpo);
  assert.equal(primeiro.status, 201);
  const segundo = await chamar('POST', '/api/panico', tokenMotorista, corpo);
  assert.equal(segundo.status, 200);
  assert.equal((await segundo.json()).id, (await primeiro.json()).id);

  const {alertas} = await (await chamar('GET', '/api/panico', tokenGestor)).json();
  assert.equal(alertas.filter(a => a.latitude === -23.1).length, 1);
  const conversa = await (await chamar('GET', `/api/chat?motorista=${encodeURIComponent(idMotorista)}`, tokenGestor)).json();
  assert.equal(conversa.mensagens.filter(m => m.latitude === -23.1).length, 1);
});

test('a hora do disparo vem do aparelho quando é razoável; fora disso vale a do servidor', async () => {
  const antes = relogio;
  const antigo = await (await chamar('POST', '/api/panico', tokenMotorista, {idEnvio: 'env-3', latitude: 1, longitude: 1, criadoEm: antes - 3600_000})).json();
  assert.equal(antigo.criadoEm, antes - 3600_000);
  const absurdo = await (await chamar('POST', '/api/panico', tokenMotorista, {idEnvio: 'env-4', latitude: 1, longitude: 1, criadoEm: 5})).json();
  assert.ok(absurdo.criadoEm > antes);
});

test('sem posição no corpo usa a última conhecida; sem nenhuma, cria o alerta sem posição', async () => {
  const tokenMaria = await novoMotorista('maria-panico@teste.com');
  const semPosicao = await chamar('POST', '/api/panico', tokenMaria, {idEnvio: 'env-5'});
  assert.equal(semPosicao.status, 201);
  const alerta = await semPosicao.json();
  assert.equal(alerta.latitude, null);
  assert.equal(alerta.longitude, null);
  const maria = (await (await chamar('GET', '/api/panico', tokenGestor)).json()).alertas.find(a => a.id === alerta.id);
  const conversa = await (await chamar('GET', `/api/chat?motorista=${encodeURIComponent(maria.motoristaId)}`, tokenGestor)).json();
  assert.equal(conversa.mensagens.at(-1).tipo, 'texto');
  assert.match(conversa.mensagens.at(-1).texto, /ALERTA DE PÂNICO/);
});

test('pânico: entrada inválida devolve 400, nunca 500', async () => {
  const invalidos = [
    {},
    {idEnvio: ''},
    {idEnvio: '   '},
    {idEnvio: 5},
    {idEnvio: 'a'.repeat(101)},
    {idEnvio: 'x', latitude: -23.18},
    {idEnvio: 'x', longitude: -45.88},
    {idEnvio: 'x', latitude: 'a', longitude: 1},
    {idEnvio: 'x', latitude: 91, longitude: 0},
    {idEnvio: 'x', latitude: 0, longitude: 181},
  ];
  for (const corpo of invalidos) {
    const r = await chamar('POST', '/api/panico', tokenMotorista, corpo);
    assert.equal(r.status, 400, JSON.stringify(corpo).slice(0, 60));
  }
  assert.equal((await fetch(`${endereco}/api/panico`, {method: 'POST', headers: cab(tokenMotorista), body: 'nao-json'})).status, 400);
});

test('permissões: só o motorista dispara (403 ao gestor); só o gestor lista e atende (403 ao motorista)', async () => {
  assert.equal((await chamar('POST', '/api/panico', tokenGestor, {idEnvio: 'g'})).status, 403);
  assert.equal((await chamar('GET', '/api/panico', tokenMotorista)).status, 403);
  assert.equal((await chamar('POST', '/api/panico/1/atender', tokenMotorista)).status, 403);
});

test('gestor: abertos primeiro, atender move para os atendidos; repetir não muda; inexistente é 404', async () => {
  const {alertas, abertos} = await (await chamar('GET', '/api/panico', tokenGestor)).json();
  assert.ok(abertos >= 3);
  assert.equal(abertos, alertas.filter(a => a.status === 'aberto').length);
  assert.deepEqual(alertas.map(a => a.status), [...alertas.map(a => a.status)].sort((a, b) => (a === b ? 0 : a === 'aberto' ? -1 : 1)));

  const alvo = alertas[0];
  const atendido = await chamar('POST', `/api/panico/${alvo.id}/atender`, tokenGestor);
  assert.equal(atendido.status, 200);
  const corpo = await atendido.json();
  assert.equal(corpo.status, 'atendido');
  assert.equal(typeof corpo.atendidoEm, 'number');

  const repetido = await (await chamar('POST', `/api/panico/${alvo.id}/atender`, tokenGestor)).json();
  assert.equal(repetido.atendidoEm, corpo.atendidoEm);

  const depois = await (await chamar('GET', '/api/panico', tokenGestor)).json();
  assert.equal(depois.abertos, abertos - 1);
  assert.equal(depois.alertas.find(a => a.id === alvo.id).status, 'atendido');

  for (const id of ['999999', 'abc', '0', '-1']) {
    assert.equal((await chamar('POST', `/api/panico/${id}/atender`, tokenGestor)).status, 404, id);
  }
});
