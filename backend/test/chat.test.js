const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-chat-'));
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
let relogio = 1_700_000_000_000;

const aplicacao = criarServidor({
  caminhoBanco: path.join(pasta, 'chat.sqlite'),
  segredoJwt: SEGREDO,
  seedDemo: true,
  agora: () => (relogio += 1000),
});
let endereco;
let tokenGestor;
let tokenMotorista;
let idMotorista;

async function entrar(email) {
  const r = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha: '123'}),
  });
  return (await r.json()).token;
}
const cab = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
const obter = (caminho, token) => fetch(`${endereco}/api/chat${caminho}`, {headers: cab(token)});
const enviar = (corpo, token, caminho = '') =>
  fetch(`${endereco}/api/chat${caminho}`, {method: 'POST', headers: cab(token), body: JSON.stringify(corpo)});

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  tokenGestor = await entrar('gestor@rotamestre.com');
  tokenMotorista = await entrar('motorista@rotamestre.com');
  const motoristas = await (await fetch(`${endereco}/api/motoristas`, {headers: cab(tokenGestor)})).json();
  idMotorista = motoristas[0].id;
});
after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

test('?resumo=1 devolve só a contagem, sem o histórico', async () => {
  const corpo = await (await obter('?resumo=1', tokenMotorista)).json();
  assert.equal(corpo.mensagens, undefined);
  assert.equal(corpo.naoLidas, 0);
});

test('exige login (401) em todas as rotas do chat', async () => {
  assert.equal((await fetch(`${endereco}/api/chat`)).status, 401);
  assert.equal((await fetch(`${endereco}/api/chat`, {method: 'POST'})).status, 401);
  assert.equal((await fetch(`${endereco}/api/chat/lidas`, {method: 'POST'})).status, 401);
});

test('conversa vazia: motorista recebe lista vazia e zero não lidas', async () => {
  const r = await obter('', tokenMotorista);
  assert.equal(r.status, 200);
  const corpo = await r.json();
  assert.deepEqual(corpo.mensagens, []);
  assert.equal(corpo.naoLidas, 0);
  assert.equal(corpo.motoristaId, idMotorista);
});

test('motorista envia texto (com trim) e localização; o gestor vê e conta as não lidas', async () => {
  const texto = await enviar({texto: '  Cheguei na doca  '}, tokenMotorista);
  assert.equal(texto.status, 201);
  const criada = await texto.json();
  assert.equal(criada.tipo, 'texto');
  assert.equal(criada.texto, 'Cheguei na doca');
  assert.equal(criada.autorPapel, 'motorista');
  assert.equal(criada.lidaEm, null);

  const local = await enviar({tipo: 'localizacao', latitude: -23.18, longitude: -45.88}, tokenMotorista);
  assert.equal(local.status, 201);
  const localCriada = await local.json();
  assert.equal(localCriada.tipo, 'localizacao');
  assert.equal(localCriada.latitude, -23.18);
  assert.equal(localCriada.texto, undefined);

  const lista = await (await obter('', tokenGestor)).json();
  assert.equal(lista.totalNaoLidas, 2);
  const conversa = lista.conversas.find(c => c.motoristaId === idMotorista);
  assert.equal(conversa.naoLidas, 2);
  assert.equal(conversa.ultimaMensagem.tipo, 'localizacao');

  const mensagens = await (await obter(`?motorista=${encodeURIComponent(idMotorista)}`, tokenGestor)).json();
  assert.deepEqual(
    mensagens.mensagens.map(m => m.tipo),
    ['texto', 'localizacao'],
  );
  // Para o gestor, o que ele mesmo enviou nunca conta como não lido; as do motorista contam.
  assert.equal(mensagens.naoLidas, 2);
});

test('gestor responde, o motorista vê 1 não lida e marcar como lidas zera só o lado de quem leu', async () => {
  const r = await enviar({motoristaId: idMotorista, texto: 'Ok, pode descarregar'}, tokenGestor);
  assert.equal(r.status, 201);
  assert.equal((await r.json()).autorPapel, 'gestor');

  const doMotorista = await (await obter('', tokenMotorista)).json();
  assert.equal(doMotorista.naoLidas, 1);
  assert.equal(doMotorista.mensagens.length, 3);

  const lidas = await enviar({}, tokenMotorista, '/lidas');
  assert.equal(lidas.status, 200);
  assert.equal((await lidas.json()).marcadas, 1);
  assert.equal((await (await obter('', tokenMotorista)).json()).naoLidas, 0);

  // As mensagens do motorista continuam não lidas para o gestor até ele abrir a conversa.
  assert.equal((await (await obter('', tokenGestor)).json()).totalNaoLidas, 2);
  const gestorLe = await enviar({motoristaId: idMotorista}, tokenGestor, '/lidas');
  assert.equal((await gestorLe.json()).marcadas, 2);
  assert.equal((await (await obter('', tokenGestor)).json()).totalNaoLidas, 0);
  // Repetir não marca de novo.
  assert.equal((await (await enviar({motoristaId: idMotorista}, tokenGestor, '/lidas')).json()).marcadas, 0);
});

test('entrada inválida devolve 400, nunca 500', async () => {
  const invalidos = [
    {texto: ''},
    {texto: '   '},
    {texto: 123},
    {},
    {texto: 'a'.repeat(501)},
    {tipo: 'foto', texto: 'oi'},
    {tipo: 'localizacao'},
    {tipo: 'localizacao', latitude: 'x', longitude: 1},
    {tipo: 'localizacao', latitude: 91, longitude: 0},
    {tipo: 'localizacao', latitude: 0, longitude: 181},
  ];
  for (const corpo of invalidos) {
    const r = await enviar(corpo, tokenMotorista);
    assert.equal(r.status, 400, JSON.stringify(corpo).slice(0, 60));
    assert.equal(typeof (await r.json()).mensagem, 'string');
  }
  const json = await fetch(`${endereco}/api/chat`, {method: 'POST', headers: cab(tokenMotorista), body: '{quebrado'});
  assert.equal(json.status, 400);
  const lista = await fetch(`${endereco}/api/chat`, {method: 'POST', headers: cab(tokenMotorista), body: '[]'});
  assert.equal(lista.status, 400);
  // 500 caracteres exatos é aceito.
  assert.equal((await enviar({texto: 'a'.repeat(500)}, tokenMotorista)).status, 201);
});

test('gestor precisa informar o motorista (400) e ele precisa existir (404)', async () => {
  assert.equal((await enviar({texto: 'oi'}, tokenGestor)).status, 400);
  assert.equal((await enviar({}, tokenGestor, '/lidas')).status, 400);
  assert.equal((await enviar({motoristaId: 'inexistente', texto: 'oi'}, tokenGestor)).status, 404);
  assert.equal((await obter('?motorista=inexistente', tokenGestor)).status, 404);
  assert.equal((await enviar({motoristaId: 'inexistente'}, tokenGestor, '/lidas')).status, 404);
});

test('motorista não acessa a conversa de outro (403) e o próprio id é aceito', async () => {
  assert.equal((await obter('?motorista=outro-motorista', tokenMotorista)).status, 403);
  assert.equal((await enviar({motoristaId: 'outro-motorista', texto: 'oi'}, tokenMotorista)).status, 403);
  assert.equal((await enviar({motoristaId: 'outro-motorista'}, tokenMotorista, '/lidas')).status, 403);
  assert.equal((await obter(`?motorista=${encodeURIComponent(idMotorista)}`, tokenMotorista)).status, 200);
});

test('cada motorista só vê a própria conversa', async () => {
  const r = await fetch(`${endereco}/api/motoristas`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      nome: 'Maria Souza',
      email: 'maria@teste.com',
      senha: 'senha-segura-123',
      veiculo: 'Fiorino • XYZ-9876',
      telefone: '(12) 99999-8888',
      cnhNumero: '12345678900',
      cnhCategoria: 'B',
      cnhValidade: '31/12/2030',
    }),
  });
  assert.equal(r.status, 201, JSON.stringify(await r.clone().json()));
  const resposta = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: 'maria@teste.com', senha: 'senha-segura-123'}),
  });
  const tokenMaria = (await resposta.json()).token;
  const dela = await (await obter('', tokenMaria)).json();
  assert.deepEqual(dela.mensagens, []);
});
