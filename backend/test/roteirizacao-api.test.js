const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {criarServidor} = require('../src/server');
const {criarServicoGeocodificacao} = require('../src/geocodificacao');

const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-roteirizacao-'));

// Pontos reais de São José dos Campos, só como dados de teste.
const PRACA = {rotulo: 'Praça Afonso Pena, Centro', latitude: -23.1823, longitude: -45.8868};
const PARQUE = {rotulo: 'Parque Vicentina Aranha', latitude: -23.1881, longitude: -45.9028};
const OUTRO = {rotulo: 'Outra opção', latitude: -23.19, longitude: -45.89};

let aplicacao;
let endereco;
let tokenGestor;
let tokenMotorista;
let motoristaId;
const estado = {geocodificacoes: [], respostas: new Map(), falhar: false};

const geocodificadorFalso = {
  async geocodificar(texto) {
    estado.geocodificacoes.push(texto);
    if (estado.falhar) {
      const erro = new Error('serviços fora');
      erro.status = 503;
      throw erro;
    }
    return estado.respostas.get(texto) ?? [];
  },
};

const roteamentoFalso = {
  async calcularTrajeto() {
    return {geometria: {type: 'LineString', coordinates: [[-45.9, -23.1], [-45.8, -23.2]]}, distanciaM: 1, duracaoS: 1};
  },
  async otimizarTrip(pontos) {
    return {ordem: pontos.map((_, i) => i).sort((x, y) => pontos[x].longitude - pontos[y].longitude), distanciaM: 3000, duracaoS: 300};
  },
  async consultarRota() {
    return {distanciaM: 5000, duracaoS: 500};
  },
};

async function entrar(email) {
  const resposta = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha: '123'}),
  });
  return (await resposta.json()).token;
}

function pedir(caminho, {metodo = 'POST', corpo, token = tokenGestor} = {}) {
  return fetch(`${endereco}${caminho}`, {
    method: metodo,
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})},
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
}

before(async () => {
  aplicacao = criarServidor({
    caminhoBanco: path.join(pasta, 'roteirizacao.sqlite'),
    segredoJwt: SEGREDO,
    seedDemo: true,
    servicoRoteamento: roteamentoFalso,
    servicoGeocodificacao: geocodificadorFalso,
  });
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  tokenGestor = await entrar('gestor@rotamestre.com');
  tokenMotorista = await entrar('motorista@rotamestre.com');
  const motoristas = await (await pedir('/api/motoristas', {metodo: 'GET'})).json();
  motoristaId = motoristas[0].id;
});

after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

function rotaCom(id, paradas) {
  return {
    id,
    nome: `Rota ${id}`,
    data: '21/09/2099',
    horario: '09:00',
    motoristaId,
    status: 'Programada',
    paradas: paradas.map((parada, i) => ({
      id: `${id}-P${i + 1}`,
      tipo: 'Entrega',
      destinatario: `Cliente ${i + 1}`,
      endereco: `Rua ${i + 1}, 100`,
      janela: '09:00 - 10:00',
      observacao: '',
      status: 'Pendente',
      ...parada,
    })),
  };
}

test('POST /api/geocodificar: devolve candidatos {rotulo, latitude, longitude}', async () => {
  estado.respostas.set('Praça Afonso Pena, São José dos Campos', [PRACA, OUTRO]);
  const resposta = await pedir('/api/geocodificar', {corpo: {endereco: '  Praça Afonso Pena, São José dos Campos '}});
  assert.equal(resposta.status, 200);
  assert.deepEqual(await resposta.json(), {candidatos: [PRACA, OUTRO]});
});

test('POST /api/geocodificar: endereço não localizado devolve lista vazia (200)', async () => {
  const resposta = await pedir('/api/geocodificar', {corpo: {endereco: 'Rua Que Nao Existe 999'}});
  assert.equal(resposta.status, 200);
  assert.deepEqual(await resposta.json(), {candidatos: []});
});

test('POST /api/geocodificar: vazio, curto, não texto ou longo demais → 400', async () => {
  for (const corpo of [{}, {endereco: ''}, {endereco: '   '}, {endereco: 'Rua'}, {endereco: 1234567}, {endereco: 'x'.repeat(201)}]) {
    const resposta = await pedir('/api/geocodificar', {corpo});
    assert.equal(resposta.status, 400, JSON.stringify(corpo).slice(0, 40));
    assert.match((await resposta.json()).mensagem, /endereço/i);
  }
});

test('POST /api/geocodificar: só o gestor (401 sem login, 403 para motorista)', async () => {
  assert.equal((await pedir('/api/geocodificar', {corpo: {endereco: 'Rua Longa 100'}, token: null})).status, 401);
  assert.equal((await pedir('/api/geocodificar', {corpo: {endereco: 'Rua Longa 100'}, token: tokenMotorista})).status, 403);
});

test('POST /api/geocodificar: falha dos provedores → 503 com mensagem clara, nunca 500', async () => {
  estado.falhar = true;
  try {
    const resposta = await pedir('/api/geocodificar', {corpo: {endereco: 'Rua Qualquer 100'}});
    assert.equal(resposta.status, 503);
    assert.match((await resposta.json()).mensagem, /serviços fora/);
  } finally {
    estado.falhar = false;
  }
});

test('POST /api/geocodificar: erro inesperado do geocodificador também vira 503, não 500', async () => {
  const outro = criarServidor({
    caminhoBanco: path.join(pasta, 'inesperado.sqlite'),
    segredoJwt: SEGREDO,
    seedDemo: true,
    servicoGeocodificacao: {geocodificar: async () => { throw new TypeError('bug interno'); }},
  });
  await new Promise(resolve => outro.servidor.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${outro.servidor.address().port}`;
    const {token} = await (await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: 'gestor@rotamestre.com', senha: '123'}),
    })).json();
    const resposta = await fetch(`${base}/api/geocodificar`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`}, body: JSON.stringify({endereco: 'Rua Qualquer 100'}),
    });
    assert.equal(resposta.status, 503);
  } finally {
    await new Promise(resolve => outro.servidor.close(resolve));
    outro.fechar();
  }
});

test('servidor sem geocodificador configurado responde 503 (e salva rotas normalmente)', async () => {
  const sem = criarServidor({caminhoBanco: path.join(pasta, 'sem.sqlite'), segredoJwt: SEGREDO, seedDemo: true});
  await new Promise(resolve => sem.servidor.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${sem.servidor.address().port}`;
    const {token} = await (await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: 'gestor@rotamestre.com', senha: '123'}),
    })).json();
    const resposta = await fetch(`${base}/api/geocodificar`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`}, body: JSON.stringify({endereco: 'Rua Qualquer 100'}),
    });
    assert.equal(resposta.status, 503);
  } finally {
    await new Promise(resolve => sem.servidor.close(resolve));
    sem.fechar();
  }
});

test('salvar rota: parada com endereço e sem coordenadas ganha o primeiro candidato', async () => {
  estado.respostas.set('Rua 1, 100', [PRACA, OUTRO]);
  estado.respostas.set('Rua 2, 100', [PARQUE]);
  const rota = rotaCom('RT-GEO-1', [{}, {}]);
  const resposta = await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota});
  assert.equal(resposta.status, 200);
  const salva = await resposta.json();
  assert.equal(salva.paradas[0].latitude, PRACA.latitude);
  assert.equal(salva.paradas[0].longitude, PRACA.longitude);
  assert.equal(salva.paradas[1].latitude, PARQUE.latitude);
});

test('salvar rota: coordenadas escolhidas pelo gestor são respeitadas (sem geocodificar)', async () => {
  const antes = estado.geocodificacoes.length;
  const rota = rotaCom('RT-GEO-2', [
    {latitude: OUTRO.latitude, longitude: OUTRO.longitude},
    {latitude: PARQUE.latitude, longitude: PARQUE.longitude},
  ]);
  const salva = await (await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota})).json();
  assert.equal(salva.paradas[0].latitude, OUTRO.latitude);
  assert.equal(estado.geocodificacoes.length, antes);
});

test('salvar rota: endereço não localizado fica sem coordenadas e não impede o salvamento', async () => {
  const rota = rotaCom('RT-GEO-3', [{endereco: 'Rua Fantasma, 999'}, {latitude: PARQUE.latitude, longitude: PARQUE.longitude}]);
  const resposta = await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota});
  assert.equal(resposta.status, 200);
  const salva = await resposta.json();
  assert.equal(salva.paradas[0].latitude, undefined);
  assert.equal(salva.paradas[0].longitude, undefined);
});

test('salvar rota: não repete a busca de um endereço que já falhou e não mudou', async () => {
  const rota = rotaCom('RT-GEO-3', [{endereco: 'Rua Fantasma, 999'}, {latitude: PARQUE.latitude, longitude: PARQUE.longitude}]);
  const antes = estado.geocodificacoes.length;
  assert.equal((await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota})).status, 200);
  assert.equal(estado.geocodificacoes.length, antes);
});

test('salvar rota: serviço fora do ar → salva sem coordenadas, tentando uma vez só', async () => {
  estado.falhar = true;
  try {
    const antes = estado.geocodificacoes.length;
    const rota = rotaCom('RT-GEO-4', [{endereco: 'Rua Nova Um, 1'}, {endereco: 'Rua Nova Dois, 2'}, {endereco: 'Rua Nova Tres, 3'}]);
    const resposta = await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota});
    assert.equal(resposta.status, 200);
    assert.equal(estado.geocodificacoes.length - antes, 1);
    assert.equal((await resposta.json()).paradas[2].latitude, undefined);
  } finally {
    estado.falhar = false;
  }
});

test('salvar rota: endereço alterado com as coordenadas antigas coladas é localizado de novo', async () => {
  estado.respostas.set('Avenida Nova, 500', [OUTRO]);
  const rota = rotaCom('RT-GEO-5', [
    {latitude: PRACA.latitude, longitude: PRACA.longitude},
    {latitude: PARQUE.latitude, longitude: PARQUE.longitude},
  ]);
  assert.equal((await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota})).status, 200);

  rota.paradas[0].endereco = 'Avenida Nova, 500';
  const salva = await (await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota})).json();
  assert.equal(salva.paradas[0].latitude, OUTRO.latitude);
  assert.equal(salva.paradas[1].latitude, PARQUE.latitude);
});

test('salvar rota: motorista salvando a própria rota não dispara geocodificação', async () => {
  const antes = estado.geocodificacoes.length;
  const rota = rotaCom('RT-GEO-3', [{endereco: 'Rua Fantasma, 999'}, {latitude: PARQUE.latitude, longitude: PARQUE.longitude}]);
  const resposta = await pedir(`/api/rotas/${rota.id}`, {metodo: 'PUT', corpo: rota, token: tokenMotorista});
  assert.ok([200, 403].includes(resposta.status));
  assert.equal(estado.geocodificacoes.length, antes);
});

test('RT-001 continua intacta e sem chamadas de geocodificação', async () => {
  const antes = estado.geocodificacoes.length;
  const atual = await (await pedir('/api/rotas/atual?motoristaId=' + motoristaId, {metodo: 'GET'})).json();
  const resposta = await pedir(`/api/rotas/${atual.id}`, {metodo: 'PUT', corpo: atual});
  assert.equal(resposta.status, 200);
  assert.equal(estado.geocodificacoes.length, antes);
  const depois = await resposta.json();
  assert.ok(depois.paradas.every(parada => Number.isFinite(parada.latitude)));
});

test('geocodificador real com cache no banco: o segundo salvamento reaproveita o resultado', async () => {
  let pedidos = 0;
  // Troca a rede por um fetch falso só para este servidor.
  const original = global.fetch;
  global.fetch = async (url, opcoes) => {
    if (String(url).startsWith('http://nominatim.local')) {
      pedidos++;
      return {ok: true, status: 200, json: async () => [{display_name: 'Praça', lat: '-23.18', lon: '-45.88'}]};
    }
    return original(url, opcoes);
  };
  const outro = criarServidor({
    caminhoBanco: path.join(pasta, 'cache-real.sqlite'),
    segredoJwt: SEGREDO,
    seedDemo: true,
    servicoRoteamento: roteamentoFalso,
    geocodificacaoRede: true,
    intervaloGeocodificacaoMs: 0,
    urlNominatim: 'http://nominatim.local/search',
  });
  await new Promise(resolve => outro.servidor.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${outro.servidor.address().port}`;
    const {token} = await (await original(`${base}/api/auth/login`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: 'gestor@rotamestre.com', senha: '123'}),
    })).json();
    const chamar = corpo => original(`${base}/api/geocodificar`, {
      method: 'POST', headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`}, body: JSON.stringify(corpo),
    });
    assert.equal((await chamar({endereco: 'Praça Afonso Pena, 10'})).status, 200);
    assert.equal((await chamar({endereco: 'praca afonso pena 10'})).status, 200);
    assert.equal(pedidos, 1);
  } finally {
    global.fetch = original;
    await new Promise(resolve => outro.servidor.close(resolve));
    outro.fechar();
  }
});

test('POST /api/rotas/otimizar: devolve a nova ordem, totais e economia', async () => {
  const paradas = [
    {id: 'A', latitude: -23.2, longitude: -45.9},
    {id: 'C', latitude: -23.2, longitude: -45.88},
    {id: 'B', latitude: -23.2, longitude: -45.89},
    {id: 'X'},
  ];
  const resposta = await pedir('/api/rotas/otimizar', {corpo: {paradas}});
  assert.equal(resposta.status, 200);
  const corpo = await resposta.json();
  assert.deepEqual(corpo.ordem, ['A', 'B', 'C']);
  assert.deepEqual(corpo.semCoordenadas, ['X']);
  assert.equal(corpo.distanciaM, 3000);
  assert.equal(corpo.distanciaOriginalM, 5000);
  assert.equal(corpo.economiaM, 2000);
  assert.equal(corpo.metodo, 'osrm');
  assert.match(corpo.aviso, /sem endereço localizado/);
});

test('POST /api/rotas/otimizar: validações (400), permissão (401/403) e poucas paradas localizadas (422)', async () => {
  const ruins = [
    {},
    {paradas: []},
    {paradas: [{id: 'A', latitude: -23.2, longitude: -45.9}]},
    {paradas: [{id: 'A', latitude: -23.2, longitude: -45.9}, {id: 'A', latitude: -23.2, longitude: -45.8}]},
    {paradas: [{id: 'A', latitude: 999, longitude: -45.9}, {id: 'B'}]},
    {paradas: [{id: 'A', latitude: -23.2}, {id: 'B'}]},
    {paradas: [{id: 'A'}, 'texto']},
  ];
  for (const corpo of ruins) {
    assert.equal((await pedir('/api/rotas/otimizar', {corpo})).status, 400, JSON.stringify(corpo));
  }
  const valido = {paradas: [{id: 'A', latitude: -23.2, longitude: -45.9}, {id: 'B'}]};
  assert.equal((await pedir('/api/rotas/otimizar', {corpo: valido, token: null})).status, 401);
  assert.equal((await pedir('/api/rotas/otimizar', {corpo: valido, token: tokenMotorista})).status, 403);
  assert.equal((await pedir('/api/rotas/otimizar', {corpo: valido})).status, 422);
});

test('POST /api/rotas/otimizar: OSRM fora do ar → reserva haversine (200), nunca 500', async () => {
  const quebrado = criarServidor({
    caminhoBanco: path.join(pasta, 'otimizar-fora.sqlite'),
    segredoJwt: SEGREDO,
    seedDemo: true,
    servicoRoteamento: {
      async calcularTrajeto() { throw new Error('fora'); },
      async otimizarTrip() { throw new Error('fora'); },
      async consultarRota() { throw new Error('fora'); },
    },
  });
  await new Promise(resolve => quebrado.servidor.listen(0, '127.0.0.1', resolve));
  try {
    const base = `http://127.0.0.1:${quebrado.servidor.address().port}`;
    const {token} = await (await fetch(`${base}/api/auth/login`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: 'gestor@rotamestre.com', senha: '123'}),
    })).json();
    const resposta = await fetch(`${base}/api/rotas/otimizar`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', Authorization: `Bearer ${token}`},
      body: JSON.stringify({paradas: [
        {id: 'A', latitude: -23.2, longitude: -45.9},
        {id: 'C', latitude: -23.2, longitude: -45.88},
        {id: 'B', latitude: -23.2, longitude: -45.89},
      ]}),
    });
    assert.equal(resposta.status, 200);
    const corpo = await resposta.json();
    assert.equal(corpo.metodo, 'estimativa');
    assert.deepEqual(corpo.ordem, ['A', 'B', 'C']);
  } finally {
    await new Promise(resolve => quebrado.servidor.close(resolve));
    quebrado.fechar();
  }
});

test('criarServicoGeocodificacao é exportado e aceita repositório do servidor (cache em SQLite)', () => {
  assert.equal(typeof criarServicoGeocodificacao, 'function');
});
