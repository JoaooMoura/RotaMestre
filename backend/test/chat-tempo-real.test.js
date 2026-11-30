const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const WebSocket = require('ws');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-chat-ws-'));
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';

// Prazo curto de autenticação para o teste de timeout não demorar 5 s.
const aplicacao = criarServidor({
  caminhoBanco: path.join(pasta, 'ws.sqlite'),
  segredoJwt: SEGREDO,
  seedDemo: true,
  tempoParaAutenticarSocketMs: 300,
});
let endereco;
let enderecoWs;
let tokenGestor;
let tokenMotorista;
let tokenMotoristaB;
let idMotorista;
let idMotoristaB;

const cab = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
async function entrar(email, senha = '123') {
  const r = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha}),
  });
  return (await r.json()).token;
}
const enviar = (corpo, token, caminho = '') =>
  fetch(`${endereco}/api/chat${caminho}`, {method: 'POST', headers: cab(token), body: JSON.stringify(corpo)});

/** Abre o socket e guarda tudo o que chega; `fechou` resolve com o código de fechamento. */
function abrir() {
  const socket = new WebSocket(enderecoWs);
  const recebidos = [];
  const esperas = [];
  socket.on('message', dados => {
    recebidos.push(JSON.parse(dados.toString()));
    esperas.splice(0).forEach(f => f());
  });
  const fechou = new Promise(resolve => socket.on('close', codigo => resolve(codigo)));
  const aberto = new Promise((resolve, reject) => {
    socket.on('open', resolve);
    socket.on('error', reject);
  });
  /** Espera até aparecer um evento que satisfaça o filtro (máx. 2 s). */
  async function esperar(filtro, ms = 2000) {
    const limite = Date.now() + ms;
    for (;;) {
      const achado = recebidos.find(filtro);
      if (achado) {
        return achado;
      }
      if (Date.now() > limite) {
        throw new Error(`Evento não chegou. Recebidos: ${JSON.stringify(recebidos)}`);
      }
      await new Promise(resolve => {
        esperas.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  }
  return {socket, recebidos, fechou, aberto, esperar};
}

async function conectar(token) {
  const cliente = abrir();
  await cliente.aberto;
  cliente.socket.send(JSON.stringify({tipo: 'auth', token}));
  await cliente.esperar(e => e.tipo === 'autenticado');
  return cliente;
}

/** JPEG mínimo válido para os testes (cabeçalho FF D8 FF + enchimento). */
const jpeg = bytes => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(bytes, 1)]).toString('base64')}`;

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  const porta = aplicacao.servidor.address().port;
  endereco = `http://127.0.0.1:${porta}`;
  enderecoWs = `ws://127.0.0.1:${porta}/api/chat/ws`;
  tokenGestor = await entrar('gestor@rotamestre.com');
  tokenMotorista = await entrar('motorista@rotamestre.com');
  const gestorId = tokenGestor; // só para evitar variável sem uso
  assert.ok(gestorId);
  // Segundo motorista (cadastro público) para os testes de isolamento.
  const cadastro = await fetch(`${endereco}/api/motoristas`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      nome: 'Motorista Bravo',
      email: 'b@rotamestre.com',
      senha: 'senha-do-b-123',
      veiculo: 'Van • BBB-1234',
      telefone: '(12) 99876-5432',
      cnhNumero: '12345678901',
      cnhCategoria: 'b',
      cnhValidade: '31/12/2030',
    }),
  });
  const cadastrado = await cadastro.json();
  assert.ok([200, 201].includes(cadastro.status), JSON.stringify(cadastrado));
  tokenMotoristaB = await entrar('b@rotamestre.com', 'senha-do-b-123');
  const motoristas = await (await fetch(`${endereco}/api/motoristas`, {headers: cab(tokenGestor)})).json();
  idMotorista = motoristas.find(m => m.email === 'motorista@rotamestre.com').id;
  idMotoristaB = motoristas.find(m => m.email === 'b@rotamestre.com').id;
});

after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

test('socket: token válido na primeira mensagem autentica a conexão', async () => {
  const cliente = await conectar(tokenMotorista);
  assert.equal(cliente.recebidos[0].tipo, 'autenticado');
  assert.equal(cliente.recebidos[0].papel, 'motorista');
  cliente.socket.close();
  await cliente.fechou;
});

test('socket: token inválido fecha a conexão (4401)', async () => {
  const cliente = abrir();
  await cliente.aberto;
  cliente.socket.send(JSON.stringify({tipo: 'auth', token: 'token-falso'}));
  assert.equal(await cliente.fechou, 4401);
});

test('socket: sem autenticar a tempo a conexão é fechada (4408)', async () => {
  const cliente = abrir();
  await cliente.aberto;
  assert.equal(await cliente.fechou, 4408);
});

test('socket: o token não é aceito na URL', async () => {
  const cliente = new WebSocket(`${enderecoWs}?token=${tokenMotorista}`);
  const fechou = new Promise(resolve => cliente.on('close', codigo => resolve(codigo)));
  await new Promise(resolve => cliente.on('open', resolve));
  // Sem a mensagem de auth, a conexão não fica autenticada e acaba fechada pelo prazo.
  assert.equal(await fechou, 4408);
});

test('socket: primeira mensagem que não é auth fecha a conexão (4400)', async () => {
  const cliente = abrir();
  await cliente.aberto;
  cliente.socket.send(JSON.stringify({tipo: 'ola'}));
  assert.equal(await cliente.fechou, 4400);
});

test('socket: caminho diferente de /api/chat/ws responde 404', async () => {
  const cliente = new WebSocket(`${enderecoWs.replace('/api/chat/ws', '/api/outro')}`);
  const erro = await new Promise(resolve => cliente.on('error', resolve));
  assert.match(erro.message, /404/);
});

test('entrega: texto enviado pelo gestor chega na hora ao motorista da conversa e ao gestor', async () => {
  const motorista = await conectar(tokenMotorista);
  const gestor = await conectar(tokenGestor);
  const r = await enviar({tipo: 'texto', texto: 'Bom dia, motorista', motoristaId: idMotorista}, tokenGestor);
  assert.equal(r.status, 201);
  const criada = await r.json();
  const recebidaMotorista = await motorista.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  assert.equal(recebidaMotorista.mensagem.texto, 'Bom dia, motorista');
  assert.equal(recebidaMotorista.mensagem.autorPapel, 'gestor');
  await gestor.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  motorista.socket.close();
  gestor.socket.close();
});

test('entrega: localização do motorista chega ao gestor conectado', async () => {
  const gestor = await conectar(tokenGestor);
  const r = await enviar({tipo: 'localizacao', latitude: -23.2, longitude: -45.9}, tokenMotorista);
  const criada = await r.json();
  const evento = await gestor.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  assert.equal(evento.mensagem.tipo, 'localizacao');
  assert.equal(evento.mensagem.latitude, -23.2);
  gestor.socket.close();
});

test('isolamento: o motorista B não recebe as mensagens do motorista A (mas o gestor recebe)', async () => {
  const motoristaB = await conectar(tokenMotoristaB);
  const gestor = await conectar(tokenGestor);
  const r = await enviar({tipo: 'texto', texto: 'segredo do A'}, tokenMotorista);
  const criada = await r.json();
  await gestor.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  // Prova de ausência: manda uma mensagem do próprio B e espera por ela; tudo o que B recebeu foi só dele.
  const rB = await enviar({tipo: 'texto', texto: 'do B'}, tokenMotoristaB);
  const doB = await rB.json();
  await motoristaB.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === doB.id);
  assert.ok(motoristaB.recebidos.every(e => e.tipo !== 'mensagem' || e.mensagem.motoristaId === idMotoristaB));
  assert.ok(!JSON.stringify(motoristaB.recebidos).includes('segredo do A'));
  motoristaB.socket.close();
  gestor.socket.close();
});

test('leitura: /api/chat/lidas gera o evento "lidas" para a conversa', async () => {
  const motorista = await conectar(tokenMotorista);
  const r = await enviar({tipo: 'texto', texto: 'leia isto', motoristaId: idMotorista}, tokenGestor);
  await r.json();
  const lidas = await enviar({}, tokenMotorista, '/lidas');
  assert.equal(lidas.status, 200);
  const evento = await motorista.esperar(e => e.tipo === 'lidas');
  assert.equal(evento.motoristaId, idMotorista);
  assert.equal(evento.leitorPapel, 'motorista');
  assert.ok(evento.marcadas >= 1);
  motorista.socket.close();
});

test('mensagem malformada não derruba o servidor nem a conexão autenticada', async () => {
  const cliente = await conectar(tokenMotorista);
  cliente.socket.send('isto não é json');
  cliente.socket.send('[1,2,3]');
  cliente.socket.send(JSON.stringify({semTipo: true}));
  await cliente.esperar(e => e.tipo === 'erro');
  // Antes de autenticar, lixo fecha só aquela conexão.
  const anonimo = abrir();
  await anonimo.aberto;
  anonimo.socket.send('{{{{');
  assert.equal(await anonimo.fechou, 4400);
  // O servidor segue de pé: REST e socket continuam funcionando.
  assert.equal((await fetch(`${endereco}/api/health`)).status, 200);
  const r = await enviar({tipo: 'texto', texto: 'ainda funciona'}, tokenMotorista);
  const criada = await r.json();
  await cliente.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  cliente.socket.close();
});

test('quadro grande demais fecha só aquela conexão', async () => {
  const cliente = abrir();
  await cliente.aberto;
  cliente.socket.send('x'.repeat(100 * 1024));
  // 1009 (mensagem grande demais); o cliente pode ver 1006 se o servidor derrubar o TCP logo após o código.
  assert.ok([1006, 1009].includes(await cliente.fechou));
  assert.equal((await fetch(`${endereco}/api/health`)).status, 200);
});

test('foto válida: 201, evento em tempo real sem bytes e imagem servida só a quem pode', async () => {
  const gestor = await conectar(tokenGestor);
  const r = await enviar({tipo: 'foto', imagem: jpeg(2000)}, tokenMotorista);
  assert.equal(r.status, 201);
  const criada = await r.json();
  assert.equal(criada.tipo, 'foto');
  assert.equal(JSON.stringify(criada).includes('base64'), false);
  const evento = await gestor.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  assert.equal(evento.mensagem.tipo, 'foto');
  assert.equal(JSON.stringify(evento).includes('base64'), false);

  // A listagem não carrega os bytes.
  const lista = await (await fetch(`${endereco}/api/chat`, {headers: cab(tokenMotorista)})).text();
  assert.equal(lista.includes('base64'), false);
  assert.ok(lista.length < 20_000);

  // Dono e gestor veem a imagem.
  for (const token of [tokenMotorista, tokenGestor]) {
    const imagem = await fetch(`${endereco}/api/chat/imagem/${criada.id}`, {headers: cab(token)});
    assert.equal(imagem.status, 200);
    assert.equal(imagem.headers.get('content-type'), 'image/jpeg');
    const bytes = Buffer.from(await imagem.arrayBuffer());
    assert.equal(bytes.length, 4 + 2000);
    assert.equal(bytes[0], 0xff);
  }
  gestor.socket.close();
});

test('foto: acesso negado (401 sem login, 403 a outro motorista), 404 inexistente, 400 id inválido', async () => {
  const r = await enviar({tipo: 'foto', imagem: jpeg(500)}, tokenMotorista);
  const criada = await r.json();
  assert.equal((await fetch(`${endereco}/api/chat/imagem/${criada.id}`)).status, 401);
  assert.equal((await fetch(`${endereco}/api/chat/imagem/${criada.id}`, {headers: cab(tokenMotoristaB)})).status, 403);
  assert.equal((await fetch(`${endereco}/api/chat/imagem/999999`, {headers: cab(tokenGestor)})).status, 404);
  assert.equal((await fetch(`${endereco}/api/chat/imagem/abc`, {headers: cab(tokenGestor)})).status, 400);
  assert.equal((await fetch(`${endereco}/api/chat/imagem/%E0%A4%A`, {headers: cab(tokenGestor)})).status, 400);
  // Mensagem de texto não é imagem.
  const texto = await (await enviar({tipo: 'texto', texto: 'oi'}, tokenMotorista)).json();
  assert.equal((await fetch(`${endereco}/api/chat/imagem/${texto.id}`, {headers: cab(tokenGestor)})).status, 404);
});

test('foto grande demais: 413; tipo errado ou corrompido: 400; nada vira 500', async () => {
  const grande = await enviar({tipo: 'foto', imagem: jpeg(401 * 1024)}, tokenMotorista);
  assert.equal(grande.status, 413);
  const noLimite = await enviar({tipo: 'foto', imagem: jpeg(400 * 1024 - 4)}, tokenMotorista);
  assert.equal(noLimite.status, 201);
  const png = await enviar({tipo: 'foto', imagem: `data:image/png;base64,${Buffer.alloc(100).toString('base64')}`}, tokenMotorista);
  assert.equal(png.status, 400);
  const semJpeg = await enviar({tipo: 'foto', imagem: `data:image/jpeg;base64,${Buffer.from('não sou imagem').toString('base64')}`}, tokenMotorista);
  assert.equal(semJpeg.status, 400);
  for (const imagem of [undefined, null, 42, 'texto solto', {}, 'data:image/jpeg;base64,@@@@', 'data:image/jpeg;base64,abc']) {
    const resposta = await enviar({tipo: 'foto', imagem}, tokenMotorista);
    assert.equal(resposta.status, 400, `imagem=${JSON.stringify(imagem)}`);
  }
  // Corpo acima de 2 MB: 413 do próprio limite da requisição.
  const enorme = await enviar({tipo: 'foto', imagem: jpeg(3 * 1024 * 1024)}, tokenMotorista);
  assert.equal(enorme.status, 413);
});

test('foto: gestor envia ao motorista pelo id e o motorista recebe em tempo real', async () => {
  const motorista = await conectar(tokenMotorista);
  const r = await enviar({tipo: 'foto', imagem: jpeg(300), motoristaId: idMotorista}, tokenGestor);
  assert.equal(r.status, 201);
  const criada = await r.json();
  const evento = await motorista.esperar(e => e.tipo === 'mensagem' && e.mensagem.id === criada.id);
  assert.equal(evento.mensagem.autorPapel, 'gestor');
  // Motorista não escolhe a conversa de outro; foto sem motorista pelo gestor é 400.
  assert.equal((await enviar({tipo: 'foto', imagem: jpeg(300), motoristaId: idMotoristaB}, tokenMotorista)).status, 403);
  assert.equal((await enviar({tipo: 'foto', imagem: jpeg(300)}, tokenGestor)).status, 400);
  motorista.socket.close();
});

test('pânico: a mensagem automática também chega em tempo real ao gestor', async () => {
  const gestor = await conectar(tokenGestor);
  const r = await fetch(`${endereco}/api/panico`, {
    method: 'POST',
    headers: cab(tokenMotorista),
    body: JSON.stringify({idEnvio: 'panico-ws-0001', latitude: -23.2, longitude: -45.9}),
  });
  assert.equal(r.status, 201);
  const evento = await gestor.esperar(e => e.tipo === 'mensagem' && /PÂNICO/.test(e.mensagem.texto ?? ''));
  assert.equal(evento.mensagem.motoristaId, idMotorista);
  gestor.socket.close();
});

test('conexão que não responde ao ping é derrubada', async () => {
  const pasta2 = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-chat-ping-'));
  const outra = criarServidor({
    caminhoBanco: path.join(pasta2, 'p.sqlite'),
    segredoJwt: SEGREDO,
    seedDemo: true,
    intervaloPingSocketMs: 100,
  });
  await new Promise(resolve => outra.servidor.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${outra.servidor.address().port}`;
  const token = (
    await (
      await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({email: 'motorista@rotamestre.com', senha: '123'}),
      })
    ).json()
  ).token;
  // Cliente "morto": bibliotecas respondem ping sozinhas, então desligamos a resposta automática.
  const morto = new WebSocket(`${base.replace('http', 'ws')}/api/chat/ws`, {autoPong: false});
  const fechou = new Promise(resolve => morto.on('close', () => resolve(true)));
  await new Promise(resolve => morto.on('open', resolve));
  morto.send(JSON.stringify({tipo: 'auth', token}));
  assert.equal(await fechou, true);
  for (let i = 0; i < 20 && outra.tempoReal.totalDeConexoes() > 0; i++) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(outra.tempoReal.totalDeConexoes(), 0);
  await new Promise(resolve => outra.servidor.close(resolve));
  outra.fechar();
  fs.rmSync(pasta2, {recursive: true, force: true});
});

test('migração: banco antigo (CHECK sem foto) é refeito preservando as mensagens', async () => {
  const pasta3 = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-chat-mig-'));
  const caminho = path.join(pasta3, 'antigo.sqlite');
  // 1) cria um banco no formato atual e o "envelhece" para o esquema anterior (sem foto).
  const inicial = criarServidor({caminhoBanco: caminho, segredoJwt: SEGREDO, seedDemo: true});
  inicial.fechar();
  const bruto = new DatabaseSync(caminho);
  const motorista = bruto.prepare('SELECT id FROM motoristas LIMIT 1').get().id;
  bruto.exec(`
    DROP TABLE mensagens;
    CREATE TABLE mensagens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      motorista_id TEXT NOT NULL,
      autor_id TEXT NOT NULL,
      autor_papel TEXT NOT NULL CHECK (autor_papel IN ('motorista', 'gestor')),
      tipo TEXT NOT NULL CHECK (tipo IN ('texto', 'localizacao')),
      texto TEXT, latitude REAL, longitude REAL,
      criado_em INTEGER NOT NULL, lida_em INTEGER,
      FOREIGN KEY (motorista_id) REFERENCES motoristas(id) ON DELETE CASCADE
    );
  `);
  bruto
    .prepare("INSERT INTO mensagens (motorista_id, autor_id, autor_papel, tipo, texto, criado_em) VALUES (?, ?, 'motorista', 'texto', 'antiga', 1)")
    .run(motorista, motorista);
  bruto.close();
  // 2) abrir de novo migra.
  const migrada = criarServidor({caminhoBanco: caminho, segredoJwt: SEGREDO});
  await new Promise(resolve => migrada.servidor.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${migrada.servidor.address().port}`;
  const login = await (
    await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: 'motorista@rotamestre.com', senha: '123'}),
    })
  ).json();
  const conversa = await (await fetch(`${base}/api/chat`, {headers: cab(login.token)})).json();
  assert.equal(conversa.mensagens[0].texto, 'antiga');
  const foto = await fetch(`${base}/api/chat`, {method: 'POST', headers: cab(login.token), body: JSON.stringify({tipo: 'foto', imagem: jpeg(100)})});
  assert.equal(foto.status, 201);
  await new Promise(resolve => migrada.servidor.close(resolve));
  migrada.fechar();
  fs.rmSync(pasta3, {recursive: true, force: true});
});
