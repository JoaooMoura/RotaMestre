const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');

// US06.04: envio, idempotência e rejeição de comprovantes coletados sem rede.

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-offline-'));
const caminhoBanco = path.join(pasta, 'teste.sqlite');
const aplicacao = criarServidor({
  caminhoBanco,
  segredoJwt: 'segredo-de-teste-com-pelo-menos-32-caracteres',
  seedDemo: true,
});
const ASSINATURA = 'data:image/png;base64,iVBORw0KGgo=';
const FOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
let endereco;
let tokenGestor;
let tokenMotorista;

const cabecalhos = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});

async function entrar(email) {
  const resposta = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha: '123'}),
  });
  return (await resposta.json()).token;
}

function consultar(sql, ...parametros) {
  const banco = new DatabaseSync(caminhoBanco);
  try {
    return banco.prepare(sql).all(...parametros);
  } finally {
    banco.close();
  }
}

function rota(id, motoristaId = '1') {
  return {
    id,
    nome: `Rota ${id}`,
    data: 'Hoje',
    horario: '08:00',
    motoristaId,
    status: 'Em andamento',
    paradas: [
      {id: 'P-1', tipo: 'Entrega', destinatario: 'Cliente A', endereco: 'Rua A', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
      {id: 'P-2', tipo: 'Entrega', destinatario: 'Cliente B', endereco: 'Rua B', janela: '09:00 - 10:00', observacao: '', status: 'Pendente'},
    ],
  };
}

async function criarRota(id, motoristaId) {
  const resposta = await fetch(`${endereco}/api/rotas/${id}`, {
    method: 'PUT',
    headers: cabecalhos(tokenGestor),
    body: JSON.stringify(rota(id, motoristaId)),
  });
  assert.equal(resposta.status, 200);
}

function enviar(rotaId, paradaId, corpo, token = tokenMotorista) {
  return fetch(`${endereco}/api/rotas/${rotaId}/paradas/${paradaId}/comprovante`, {
    method: 'POST',
    headers: cabecalhos(token),
    body: JSON.stringify(corpo),
  });
}

const envio = (idEnvio, extra = {}) => ({idEnvio, coletadoPor: '1', recebedor: 'Maria', assinatura: ASSINATURA, coletadoEm: Date.now() - 60000, ...extra});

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

test('aceita o envio: conclui a parada, guarda assinatura e foto e confirma o recebimento', async () => {
  await criarRota('RT-A', '1');
  const coletadoEm = Date.now() - 3600000;
  const resposta = await enviar('RT-A', 'P-1', envio('env-aceito-1', {coletadoEm, foto: FOTO}));

  assert.equal(resposta.status, 200);
  const corpo = await resposta.json();
  assert.equal(corpo.duplicado, false);
  assert.equal(corpo.comprovante.recebedor, 'Maria');
  assert.equal(corpo.comprovante.registradoEm, coletadoEm);
  assert.equal(corpo.statusDaRota, 'Em andamento');
  assert.ok(corpo.recebidoEm >= coletadoEm);

  const [parada] = consultar("SELECT status FROM paradas WHERE rota_id = 'RT-A' AND id = 'P-1'");
  assert.equal(parada.status, 'Concluída');
  const [salvo] = consultar("SELECT assinatura, foto FROM comprovantes WHERE rota_id = 'RT-A' AND parada_id = 'P-1'");
  assert.equal(salvo.assinatura, ASSINATURA);
  assert.equal(salvo.foto, FOTO);
});

test('repetir o mesmo envio não duplica nada e devolve o mesmo resultado (o aparelho pode reenviar após uma queda)', async () => {
  await criarRota('RT-B', '1');
  const primeira = await (await enviar('RT-B', 'P-1', envio('env-repetido-1'))).json();
  const segunda = await enviar('RT-B', 'P-1', envio('env-repetido-1'));

  assert.equal(segunda.status, 200);
  const repetida = await segunda.json();
  assert.equal(repetida.duplicado, true);
  assert.equal(repetida.recebidoEm, primeira.recebidoEm);
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-B'").length, 1);
  assert.equal(consultar("SELECT * FROM envios_comprovante WHERE rota_id = 'RT-B'").length, 1);
});

test('vários envios iguais ao mesmo tempo resultam em um único comprovante', async () => {
  await criarRota('RT-C', '1');
  const respostas = await Promise.all(Array.from({length: 6}, () => enviar('RT-C', 'P-1', envio('env-simultaneo-1'))));

  assert.ok(respostas.every(r => r.status === 200));
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-C'").length, 1);
});

test('a última parada concluída conclui a rota', async () => {
  await criarRota('RT-D', '1');
  await enviar('RT-D', 'P-1', envio('env-ultima-1'));
  const resposta = await enviar('RT-D', 'P-2', envio('env-ultima-2'));

  assert.equal((await resposta.json()).statusDaRota, 'Concluída');
  assert.equal(consultar("SELECT status FROM rotas WHERE id = 'RT-D'")[0].status, 'Concluída');
});

test('rota reatribuída: rejeita com código, guarda a assinatura à parte e não altera a rota', async () => {
  await criarRota('RT-E', '1');
  // O gestor reatribui a rota a outro motorista antes do envio chegar.
  await fetch(`${endereco}/api/motoristas`, {
    method: 'POST',
    headers: cabecalhos(tokenGestor),
    body: JSON.stringify({
      id: 'M-OUTRO',
      nome: 'Outro Motorista',
      email: 'outro@teste.com',
      senha: '12345678',
      veiculo: 'Van • ABC-1234',
      telefone: '(12) 99876-5432',
      cnhNumero: '12345678901',
      cnhCategoria: 'b',
      cnhValidade: '31/12/2030',
    }),
  });
  await fetch(`${endereco}/api/rotas/RT-E`, {
    method: 'PUT',
    headers: cabecalhos(tokenGestor),
    body: JSON.stringify(rota('RT-E', 'M-OUTRO')),
  });

  const resposta = await enviar('RT-E', 'P-1', envio('env-reatribuido-1', {foto: FOTO}));
  assert.equal(resposta.status, 409);
  const corpo = await resposta.json();
  assert.equal(corpo.codigo, 'REATRIBUIDA');
  assert.match(corpo.mensagem, /reatribuída/);

  assert.equal(consultar("SELECT status FROM paradas WHERE rota_id = 'RT-E' AND id = 'P-1'")[0].status, 'Pendente');
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-E'").length, 0);
  const [guardado] = consultar("SELECT * FROM comprovantes_rejeitados WHERE id_envio = 'env-reatribuido-1'");
  assert.equal(guardado.motivo, 'REATRIBUIDA');
  assert.equal(guardado.assinatura, ASSINATURA);
  assert.equal(guardado.foto, FOTO);
  assert.equal(guardado.usuario_id, '1');

  // Reenviar o mesmo envio devolve a mesma rejeição sem guardar de novo.
  const outra = await enviar('RT-E', 'P-1', envio('env-reatribuido-1'));
  assert.equal(outra.status, 409);
  assert.equal(consultar("SELECT * FROM comprovantes_rejeitados WHERE rota_id = 'RT-E'").length, 1);
});

test('parada já concluída por outro registro: rejeita sem sobrescrever o comprovante existente', async () => {
  await criarRota('RT-F', '1');
  await enviar('RT-F', 'P-1', envio('env-original-1', {recebedor: 'Original'}));

  const resposta = await enviar('RT-F', 'P-1', envio('env-conflito-1', {recebedor: 'Intruso'}));
  assert.equal(resposta.status, 409);
  assert.equal((await resposta.json()).codigo, 'JA_CONCLUIDA');
  assert.equal(consultar("SELECT recebedor FROM comprovantes WHERE rota_id = 'RT-F'")[0].recebedor, 'Original');
  assert.equal(consultar("SELECT recebedor FROM comprovantes_rejeitados WHERE id_envio = 'env-conflito-1'")[0].recebedor, 'Intruso');
});

test('parada ou rota inexistente: rejeita com código e guarda o conteúdo', async () => {
  await criarRota('RT-G', '1');
  const semParada = await enviar('RT-G', 'P-99', envio('env-sem-parada-1'));
  assert.equal(semParada.status, 409);
  assert.equal((await semParada.json()).codigo, 'PARADA_INEXISTENTE');

  const semRota = await enviar('RT-NAO-EXISTE', 'P-1', envio('env-sem-rota-1'));
  assert.equal(semRota.status, 409);
  assert.equal((await semRota.json()).codigo, 'ROTA_INEXISTENTE');
  assert.equal(consultar("SELECT * FROM comprovantes_rejeitados WHERE id_envio IN ('env-sem-parada-1', 'env-sem-rota-1')").length, 2);
});

test('um envio com o id de outro usuário nunca devolve o resultado dele', async () => {
  await criarRota('RT-H', '1');
  await enviar('RT-H', 'P-1', envio('env-do-carlos-1'));
  const tokenOutro = await (async () => {
    const resposta = await fetch(`${endereco}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: 'outro@teste.com', senha: '12345678'}),
    });
    return (await resposta.json()).token;
  })();

  // O outro usuário assina como ele mesmo (coletadoPor próprio), mas reutiliza o id de envio do primeiro.
  const resposta = await enviar('RT-H', 'P-1', envio('env-do-carlos-1', {coletadoPor: 'M-OUTRO'}), tokenOutro);
  assert.equal(resposta.status, 409);
  assert.equal((await resposta.json()).codigo, 'ENVIO_DE_OUTRO_USUARIO');
});

test('exige login e perfil de motorista', async () => {
  await criarRota('RT-I', '1');
  const semToken = await fetch(`${endereco}/api/rotas/RT-I/paradas/P-1/comprovante`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify(envio('env-sem-token-1')),
  });
  assert.equal(semToken.status, 401);

  const comoGestor = await enviar('RT-I', 'P-1', envio('env-gestor-1'), tokenGestor);
  assert.equal(comoGestor.status, 403);
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-I'").length, 0);
});

test('valida o conteúdo: id, nome, assinatura PNG de até 512 KB, foto e hora da coleta', async () => {
  await criarRota('RT-J', '1');
  const invalidos = [
    envio('curto'),
    envio('id com espaço e acento ç'),
    envio('env-sem-nome-1', {recebedor: '   '}),
    envio('env-assinatura-ruim-1', {assinatura: 'data:image/jpeg;base64,AAAA'}),
    envio('env-assinatura-grande-1', {assinatura: `data:image/png;base64,${'A'.repeat(512 * 1024)}`}),
    envio('env-foto-ruim-1', {foto: 'data:image/gif;base64,AAAA'}),
    envio('env-hora-ruim-1', {coletadoEm: 'ontem'}),
    envio('env-sem-coletor-1', {coletadoPor: undefined}),
    envio('env-coletor-vazio-1', {coletadoPor: ''}),
  ];
  for (const corpo of invalidos) {
    const resposta = await enviar('RT-J', 'P-1', corpo);
    assert.equal(resposta.status, 400, `esperava 400 para ${corpo.idEnvio}`);
  }
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-J'").length, 0);
  assert.equal(consultar('SELECT * FROM envios_comprovante WHERE id_envio LIKE ?', 'env-%-1').filter(e => e.rota_id === 'RT-J').length, 0);
});

test('hora de coleta no futuro não é aceita como registro: vale a hora do servidor', async () => {
  await criarRota('RT-K', '1');
  const antes = Date.now();
  const resposta = await enviar('RT-K', 'P-1', envio('env-futuro-1', {coletadoEm: Date.now() + 86400000}));
  const registradoEm = (await resposta.json()).comprovante.registradoEm;

  assert.ok(registradoEm >= antes && registradoEm <= Date.now());
});

test('o comprovante enviado aparece na rota para o motorista e a imagem não é devolvida', async () => {
  await criarRota('RT-L', '1');
  await enviar('RT-L', 'P-1', envio('env-leitura-1', {recebedor: 'Joana'}));

  const resposta = await fetch(`${endereco}/api/rotas/atual`, {headers: cabecalhos(tokenMotorista)});
  const atual = await resposta.json();
  if (atual.id === 'RT-L') {
    assert.equal(atual.paradas[0].comprovante.recebedor, 'Joana');
    assert.equal(atual.paradas[0].comprovante.assinatura, undefined);
  }
  const comoGestor = await (await fetch(`${endereco}/api/rotas/atual?motoristaId=1`, {headers: cabecalhos(tokenGestor)})).json();
  assert.ok(comoGestor.id);
  assert.equal(JSON.stringify(comoGestor).includes('iVBORw0KGgo'), false);
});

test('o mesmo id de envio para outra parada é conflito e não devolve o resultado do primeiro', async () => {
  await criarRota('RT-M', '1');
  await enviar('RT-M', 'P-1', envio('env-conflitante-1'));
  const resposta = await enviar('RT-M', 'P-2', envio('env-conflitante-1'));

  assert.equal(resposta.status, 409);
  assert.equal((await resposta.json()).codigo, 'ENVIO_CONFLITANTE');
  assert.equal(consultar("SELECT status FROM paradas WHERE rota_id = 'RT-M' AND id = 'P-2'")[0].status, 'Pendente');
});

// Item 2 da correção da auditoria: só o dono sincroniza, com motivo claro para quem não é.

async function tokenDe(email, senha = '123') {
  const resposta = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha}),
  });
  return (await resposta.json()).token;
}

test('outra conta no mesmo aparelho não envia a assinatura do motorista: rejeita com motivo claro, guarda o conteúdo e não "envenena" o envio do dono', async () => {
  await criarRota('RT-N', '1');
  const tokenOutro = await tokenDe('outro@teste.com', '12345678');
  const pendenciaDoCarlos = envio('env-do-dono-1', {coletadoPor: '1', recebedor: 'Joana'});

  // O motorista M-OUTRO entra no aparelho e o laço tenta enviar a pendência que o Carlos coletou.
  const intruso = await enviar('RT-N', 'P-1', pendenciaDoCarlos, tokenOutro);
  assert.equal(intruso.status, 409);
  const corpo = await intruso.json();
  assert.equal(corpo.codigo, 'COLETADO_POR_OUTRO_USUARIO');
  assert.match(corpo.mensagem, /coletada em outra conta/);
  assert.match(corpo.mensagem, /Entre com a conta que a coletou/);

  // Nada foi aplicado à rota; o conteúdo ficou guardado, com quem tentou e quem coletou.
  assert.equal(consultar("SELECT status FROM paradas WHERE rota_id = 'RT-N' AND id = 'P-1'")[0].status, 'Pendente');
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-N'").length, 0);
  const [guardado] = consultar("SELECT usuario_id, coletado_por, motivo, assinatura FROM comprovantes_rejeitados WHERE id_envio = 'env-do-dono-1'");
  assert.deepEqual({...guardado}, {usuario_id: 'M-OUTRO', coletado_por: '1', motivo: 'COLETADO_POR_OUTRO_USUARIO', assinatura: ASSINATURA});
  assert.equal(consultar("SELECT * FROM envios_comprovante WHERE id_envio = 'env-do-dono-1'").length, 0);

  // Repetir a tentativa errada não acumula cópias.
  await enviar('RT-N', 'P-1', pendenciaDoCarlos, tokenOutro);
  assert.equal(consultar("SELECT * FROM comprovantes_rejeitados WHERE id_envio = 'env-do-dono-1'").length, 1);

  // O dono, ao entrar, ainda consegue enviar a MESMA pendência.
  const dono = await enviar('RT-N', 'P-1', pendenciaDoCarlos, tokenMotorista);
  assert.equal(dono.status, 200);
  assert.equal((await dono.json()).comprovante.recebedor, 'Joana');
});

test('o login que sincroniza só aceita a assinatura se for o dono da rota: dono errado recebe REATRIBUIDA com a explicação', async () => {
  await criarRota('RT-O', 'M-OUTRO');
  // O Carlos (token do motorista 1) assina por ele mesmo, mas a rota é de M-OUTRO.
  const resposta = await enviar('RT-O', 'P-1', envio('env-nao-dono-1', {coletadoPor: '1'}));
  assert.equal(resposta.status, 409);
  const corpo = await resposta.json();
  assert.equal(corpo.codigo, 'REATRIBUIDA');
  assert.match(corpo.mensagem, /não pertence a esta conta/);
  assert.equal(consultar("SELECT * FROM comprovantes WHERE rota_id = 'RT-O'").length, 0);
  assert.equal(consultar("SELECT motivo FROM comprovantes_rejeitados WHERE id_envio = 'env-nao-dono-1'")[0].motivo, 'REATRIBUIDA');
});
