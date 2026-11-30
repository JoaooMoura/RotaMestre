// Item 5: a última posição do motorista é apagada do banco quando a rota é reatribuída, concluída ou fica
// pausada por muito tempo, e quando o motorista deixa de ter rota em andamento. O que a frota mostra não muda.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-posicao-'));
const caminhoBanco = path.join(pasta, 'posicao.sqlite');
let relogio = 1_800_000_000_000;
const aplicacao = criarServidor({
  caminhoBanco,
  segredoJwt: 'segredo-de-teste-com-pelo-menos-32-caracteres',
  seedDemo: true,
  agora: () => relogio,
});
let url;
let tokenGestor;
let tokenA;
let tokenB;
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const cab = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
const chamar = (metodo, caminho, token, corpo) =>
  fetch(`${url}${caminho}`, {method: metodo, headers: cab(token), body: corpo === undefined ? undefined : JSON.stringify(corpo)});
const login = async (email, senha) =>
  (await (await fetch(`${url}/api/auth/login`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email, senha})})).json()).token;
const linhasDePosicao = motoristaId => {
  const banco = new DatabaseSync(caminhoBanco);
  try {
    return banco.prepare('SELECT motorista_id, rota_id FROM posicoes_motoristas WHERE motorista_id = ?').all(motoristaId).length;
  } finally {
    banco.close();
  }
};
const cadastro = (id, email) => ({
  id, nome: 'Motorista Posicao', email, senha: 'senha-segura-1', veiculo: 'Van • ABC-1234',
  telefone: '(12) 99876-5432', cnhNumero: '12345678901', cnhCategoria: 'B', cnhValidade: '31/12/2099',
});
const parada = id => ({id, tipo: 'Entrega', destinatario: `Cliente ${id}`, endereco: 'Rua das Flores, 10', janela: '09:00 - 10:00', observacao: '', status: 'Pendente'});
const rota = (id, motoristaId, status = 'Programada') => ({
  id, nome: `Rota ${id}`, data: 'Hoje', horario: '08:00', motoristaId, status, paradas: [parada(`${id}-1`), parada(`${id}-2`)],
});
const POSICAO = {latitude: -23.18, longitude: -45.88, precisaoM: 10};
const enviarPosicao = token => chamar('PUT', '/api/localizacao', token, POSICAO);
const frotaDe = async motoristaId => (await (await chamar('GET', '/api/frota', tokenGestor)).json()).motoristas.find(m => m.motoristaId === motoristaId);

/** Cria a rota, o motorista a inicia e envia a posição. Devolve a rota como ficou salva (Em andamento). */
async function iniciar(id, motoristaId, token) {
  const criada = await chamar('PUT', `/api/rotas/${id}`, tokenGestor, rota(id, motoristaId));
  assert.equal(criada.status, 200);
  const andamento = await chamar('PUT', `/api/rotas/${id}`, token, {...(await criada.json()), status: 'Em andamento'});
  assert.equal(andamento.status, 200);
  assert.equal((await enviarPosicao(token)).status, 204);
  assert.equal(linhasDePosicao(motoristaId), 1);
  return andamento.json();
}
const salvarComo = async (token, r, extra) => (await chamar('PUT', `/api/rotas/${r.id}`, token, {...r, ...extra})).json();

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  tokenGestor = await login('gestor@rotamestre.com', '123');
  for (const [id, email] of [['M-PA', 'pa@teste.com'], ['M-PB', 'pb@teste.com']]) {
    assert.equal((await fetch(`${url}/api/motoristas`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(cadastro(id, email))})).status, 201);
  }
  tokenA = await login('pa@teste.com', 'senha-segura-1');
  tokenB = await login('pb@teste.com', 'senha-segura-1');
});

after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

test('em andamento a posição fica, mesmo quando o gestor ou o motorista salvam a rota', async () => {
  const r = await iniciar('RT-PL1', 'M-PA', tokenA);

  await salvarComo(tokenGestor, r, {nome: 'Rota renomeada pelo gestor'});
  assert.equal(linhasDePosicao('M-PA'), 1);
  const depois = await salvarComo(tokenA, r, {nome: 'Rota renomeada pelo motorista'});
  assert.equal(linhasDePosicao('M-PA'), 1);
  assert.ok((await frotaDe('M-PA')).posicao);

  await salvarComo(tokenA, depois, {status: 'Concluída'});
});

test('reatribuir a rota apaga a posição de quem a perdeu (e a frota deixa de mostrá-lo)', async () => {
  const r = await iniciar('RT-PL2', 'M-PA', tokenA);

  const reatribuida = await salvarComo(tokenGestor, r, {motoristaId: 'M-PB'});

  assert.equal(linhasDePosicao('M-PA'), 0);
  assert.equal(await frotaDe('M-PA'), undefined);
  assert.equal((await frotaDe('M-PB')).posicao, null);
  await salvarComo(tokenB, reatribuida, {status: 'Concluída'});
});

test('reatribuir apaga a posição daquela rota mesmo se o motorista antigo tiver outra rota ativa', async () => {
  const r = await iniciar('RT-PL3', 'M-PA', tokenA);
  const pausada = await (await chamar('PUT', '/api/rotas/RT-PL3b', tokenGestor, rota('RT-PL3b', 'M-PA', 'Pausada'))).json();

  const reatribuida = await salvarComo(tokenGestor, r, {motoristaId: 'M-PB'});

  assert.equal(linhasDePosicao('M-PA'), 0);
  await salvarComo(tokenB, reatribuida, {status: 'Concluída'});
  await salvarComo(tokenA, pausada, {status: 'Concluída'});
});

test('concluir a rota pelo PUT apaga a posição', async () => {
  const r = await iniciar('RT-PL4', 'M-PA', tokenA);
  await salvarComo(tokenA, r, {status: 'Concluída'});
  assert.equal(linhasDePosicao('M-PA'), 0);
  assert.equal(await frotaDe('M-PA'), undefined);
});

test('concluir pela última assinatura enviada (comprovante) também apaga a posição', async () => {
  await iniciar('RT-PL5', 'M-PA', tokenA);
  for (const [i, paradaId] of ['RT-PL5-1', 'RT-PL5-2'].entries()) {
    const r = await chamar('POST', `/api/rotas/RT-PL5/paradas/${paradaId}/comprovante`, tokenA, {
      idEnvio: `envio-pl5-000${i}`, coletadoPor: 'M-PA', recebedor: 'Maria', assinatura: PNG,
    });
    assert.equal(r.status, 200);
  }
  assert.equal((await (await chamar('GET', '/api/rotas/atual', tokenA)).json()).status, 'Concluída');
  assert.equal(linhasDePosicao('M-PA'), 0);
});

test('voltar a "Programada" também apaga a posição', async () => {
  const r = await iniciar('RT-PL6', 'M-PA', tokenA);
  const programada = await salvarComo(tokenA, r, {status: 'Programada'});
  assert.equal(linhasDePosicao('M-PA'), 0);
  await salvarComo(tokenA, programada, {status: 'Concluída'});
});

test('pausa curta mantém a posição; pausa longa (30 min) a apaga, na frota e no próximo envio de qualquer motorista', async () => {
  const r = await iniciar('RT-PL7', 'M-PA', tokenA);
  const pausada = await salvarComo(tokenA, r, {status: 'Pausada'});

  // A frota não mostra a posição durante a pausa, mas ela ainda está guardada.
  assert.equal((await frotaDe('M-PA')).posicao, null);
  assert.equal(linhasDePosicao('M-PA'), 1);
  relogio += 29 * 60 * 1000;
  assert.equal((await frotaDe('M-PA')).posicao, null);
  assert.equal(linhasDePosicao('M-PA'), 1);

  relogio += 2 * 60 * 1000;
  await frotaDe('M-PA');
  assert.equal(linhasDePosicao('M-PA'), 0);
  assert.equal((await frotaDe('M-PA')).rota.status, 'Pausada');

  // Retomar não traz de volta a posição antiga.
  const retomada = await salvarComo(tokenA, pausada, {status: 'Em andamento'});
  assert.equal((await frotaDe('M-PA')).posicao, null);
  await salvarComo(tokenA, retomada, {status: 'Concluída'});
});

test('a limpeza de pausa longa também roda quando outro motorista envia a posição', async () => {
  const r = await iniciar('RT-PL8', 'M-PA', tokenA);
  const pausada = await salvarComo(tokenA, r, {status: 'Pausada'});
  const rb = await iniciar('RT-PL9', 'M-PB', tokenB);
  assert.equal(linhasDePosicao('M-PA'), 1);

  relogio += 31 * 60 * 1000;
  assert.equal((await enviarPosicao(tokenB)).status, 204);
  assert.equal(linhasDePosicao('M-PA'), 0);
  assert.equal(linhasDePosicao('M-PB'), 1);

  await salvarComo(tokenA, pausada, {status: 'Concluída'});
  await salvarComo(tokenB, rb, {status: 'Concluída'});
});
