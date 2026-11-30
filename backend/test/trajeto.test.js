const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');
const {criarRepositorio} = require('../src/database');
const {criarServicoRoteamento} = require('../src/roteamento');

const pastaTemporaria = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-trajeto-'));
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
const GEOMETRIA = {type: 'LineString', coordinates: [[-45.886, -23.179], [-45.5558, -23.0265]]};

let chamadasRoteamento = [];
let falhaRoteamento = null;
const roteamentoFalso = {
  async calcularTrajeto(pontos) {
    chamadasRoteamento.push(pontos);
    if (falhaRoteamento) {
      throw falhaRoteamento;
    }
    return {geometria: GEOMETRIA, distanciaM: 54321, duracaoS: 3600};
  },
};

const aplicacao = criarServidor({
  caminhoBanco: path.join(pastaTemporaria, 'trajeto.sqlite'),
  segredoJwt: SEGREDO,
  seedDemo: true,
  servicoRoteamento: roteamentoFalso,
});
let endereco;
let tokenGestor;
let tokenMotorista;

async function entrar(email) {
  const resposta = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email, senha: '123'}),
  });
  return (await resposta.json()).token;
}

const cabecalhos = (token = tokenGestor) => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
const pedirTrajeto = (id, token = tokenGestor) =>
  fetch(`${endereco}/api/rotas/${id}/trajeto`, {headers: cabecalhos(token)});

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  tokenGestor = await entrar('gestor@rotamestre.com');
  tokenMotorista = await entrar('motorista@rotamestre.com');
});

after(async () => {
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pastaTemporaria, {recursive: true, force: true});
});

test('a rota demo traz coordenadas nas três paradas', async () => {
  const rota = await (
    await fetch(`${endereco}/api/rotas/atual?motoristaId=1`, {headers: cabecalhos()})
  ).json();
  assert.equal(rota.id, 'RT-001');
  assert.ok(rota.paradas.every(p => typeof p.latitude === 'number' && typeof p.longitude === 'number'));
});

test('trajeto devolve geometria, distância, duração e as paradas na ordem', async () => {
  chamadasRoteamento = [];
  const resposta = await pedirTrajeto('RT-001');
  assert.equal(resposta.status, 200);

  const trajeto = await resposta.json();
  assert.deepEqual(trajeto.geometria, GEOMETRIA);
  assert.equal(trajeto.distanciaM, 54321);
  assert.equal(trajeto.duracaoS, 3600);
  assert.deepEqual(trajeto.paradas.map(p => p.id), ['1', '2', '3']);
  assert.equal(chamadasRoteamento.length, 1);
  assert.equal(chamadasRoteamento[0][0].rotulo, 'Mercado Bom Preço');
});

test('segunda consulta usa o cache e não chama o serviço de rotas', async () => {
  chamadasRoteamento = [];
  assert.equal((await pedirTrajeto('RT-001')).status, 200);
  assert.equal(chamadasRoteamento.length, 0);
});

test('salvar a rota só com mudança de status não recalcula o trajeto', async () => {
  const rota = await (await fetch(`${endereco}/api/rotas/atual?motoristaId=1`, {headers: cabecalhos()})).json();
  rota.paradas[0].status = 'Em andamento';
  const salvo = await fetch(`${endereco}/api/rotas/RT-001`, {
    method: 'PUT',
    headers: cabecalhos(tokenMotorista),
    body: JSON.stringify(rota),
  });
  assert.equal(salvo.status, 200);

  chamadasRoteamento = [];
  const trajeto = await (await pedirTrajeto('RT-001')).json();
  assert.equal(chamadasRoteamento.length, 0);
  assert.equal(trajeto.paradas[0].status, 'Em andamento');
});

test('mudar a coordenada de uma parada recalcula o trajeto', async () => {
  const rota = await (await fetch(`${endereco}/api/rotas/atual?motoristaId=1`, {headers: cabecalhos()})).json();
  rota.paradas[2].latitude = -23.11;
  assert.equal(
    (
      await fetch(`${endereco}/api/rotas/RT-001`, {
        method: 'PUT',
        headers: cabecalhos(),
        body: JSON.stringify(rota),
      })
    ).status,
    200,
  );

  chamadasRoteamento = [];
  assert.equal((await pedirTrajeto('RT-001')).status, 200);
  assert.equal(chamadasRoteamento.length, 1);
});

test('exige autenticação, rota existente e o dono da rota', async () => {
  assert.equal((await fetch(`${endereco}/api/rotas/RT-001/trajeto`)).status, 401);
  assert.equal((await pedirTrajeto('NAO-EXISTE')).status, 404);
  assert.equal((await pedirTrajeto('RT-001', tokenMotorista)).status, 200);

  const alheia = {
    id: 'RT-ALHEIA',
    nome: 'Alheia',
    data: 'Hoje',
    horario: '08:00',
    motoristaId: 'G-1',
    status: 'Programada',
    paradas: [],
  };
  await fetch(`${endereco}/api/motoristas`, {
    method: 'POST',
    headers: cabecalhos(),
    body: JSON.stringify({
      id: 'M-OUTRO-T',
      nome: 'Outro Motorista',
      email: 'outro-t@teste.com',
      senha: '12345678',
      veiculo: 'Van • ABC-1234',
      telefone: '(12) 99876-5432',
      cnhNumero: '12345678901',
      cnhCategoria: 'B',
      cnhValidade: '31/12/2030',
    }),
  });
  alheia.motoristaId = 'M-OUTRO-T';
  alheia.paradas = [1, 2].map(n => ({
    id: `P-${n}`,
    tipo: 'Entrega',
    destinatario: `Cliente ${n}`,
    endereco: `Rua ${n}`,
    janela: '08:00 - 09:00',
    observacao: '',
    status: 'Pendente',
    latitude: -23.1 - n / 100,
    longitude: -45.8,
  }));
  assert.equal(
    (await fetch(`${endereco}/api/rotas/RT-ALHEIA`, {method: 'PUT', headers: cabecalhos(), body: JSON.stringify(alheia)})).status,
    200,
  );
  const proibido = await pedirTrajeto('RT-ALHEIA', tokenMotorista);
  assert.equal(proibido.status, 403);
  assert.equal((await pedirTrajeto('RT-ALHEIA')).status, 200);
});

test('paradas sem coordenadas respondem 422 e dizem quais são', async () => {
  const rota = {
    id: 'RT-SEM-COORD',
    nome: 'Sem coordenadas',
    data: 'Hoje',
    horario: '08:00',
    motoristaId: 'M-OUTRO-T',
    status: 'Programada',
    paradas: [
      {id: 'A', tipo: 'Coleta', destinatario: 'Com', endereco: 'Rua A', janela: '08:00 - 09:00', observacao: '', status: 'Pendente', latitude: -23.1, longitude: -45.8},
      {id: 'B', tipo: 'Entrega', destinatario: 'Sem', endereco: 'Rua B', janela: '08:00 - 09:00', observacao: '', status: 'Pendente'},
    ],
  };
  await fetch(`${endereco}/api/rotas/RT-SEM-COORD`, {method: 'PUT', headers: cabecalhos(), body: JSON.stringify(rota)});

  chamadasRoteamento = [];
  const resposta = await pedirTrajeto('RT-SEM-COORD');
  assert.equal(resposta.status, 422);
  const corpo = await resposta.json();
  assert.deepEqual(corpo.paradasSemLocalizacao, ['B']);
  assert.match(corpo.mensagem, /"Sem"/);
  assert.equal(chamadasRoteamento.length, 0);
});

test('erro do serviço de rotas chega ao cliente com o status e a mensagem', async () => {
  const rota = await (await fetch(`${endereco}/api/rotas/atual?motoristaId=1`, {headers: cabecalhos()})).json();
  rota.paradas[0].longitude = -45.9;
  await fetch(`${endereco}/api/rotas/RT-001`, {method: 'PUT', headers: cabecalhos(), body: JSON.stringify(rota)});

  falhaRoteamento = Object.assign(new Error('Serviço de rotas indisponível. Tente novamente em instantes.'), {status: 503});
  const resposta = await pedirTrajeto('RT-001');
  falhaRoteamento = null;

  assert.equal(resposta.status, 503);
  assert.deepEqual(await resposta.json(), {mensagem: 'Serviço de rotas indisponível. Tente novamente em instantes.'});
});

test('coordenadas inválidas ou incompletas são recusadas ao salvar', async () => {
  const base = await (await fetch(`${endereco}/api/rotas/atual?motoristaId=1`, {headers: cabecalhos()})).json();

  for (const alteracao of [{latitude: 91, longitude: 0}, {latitude: 0, longitude: 181}, {latitude: '1', longitude: 2}, {latitude: -23.1}, {latitude: null, longitude: null}]) {
    const rota = {...base, paradas: base.paradas.map((p, i) => (i === 0 ? {...p, ...alteracao} : p))};
    if (alteracao.longitude === undefined) {
      delete rota.paradas[0].longitude;
    }
    const resposta = await fetch(`${endereco}/api/rotas/RT-001`, {method: 'PUT', headers: cabecalhos(), body: JSON.stringify(rota)});
    assert.equal(resposta.status, 400, JSON.stringify(alteracao));
    assert.deepEqual(await resposta.json(), {mensagem: 'Coordenadas da parada inválidas.'});
  }
});

test('banco antigo ganha as colunas de coordenadas e a rota demo é completada', () => {
  const caminho = path.join(pastaTemporaria, 'sem-coordenadas.sqlite');
  criarRepositorio(caminho, {seedDemo: true}).fechar();

  const antigo = new DatabaseSync(caminho);
  antigo.exec('UPDATE paradas SET latitude = NULL, longitude = NULL');
  antigo.close();

  const repositorio = criarRepositorio(caminho, {seedDemo: true});
  const rota = repositorio.buscarRota('RT-001');
  repositorio.fechar();
  assert.ok(rota.paradas.every(p => typeof p.latitude === 'number'));
});

test('roteamento: monta a URL em longitude,latitude e lê a geometria do OSRM', async () => {
  let urlChamada;
  const servico = criarServicoRoteamento({
    urlOsrm: 'http://osrm.local:5000/',
    buscar: async url => {
      urlChamada = url;
      return {
        ok: true,
        json: async () => ({
          code: 'Ok',
          routes: [{geometry: GEOMETRIA, distance: 1234.6, duration: 99.4}],
          waypoints: [{distance: 5}, {distance: 40}],
        }),
      };
    },
  });

  const trajeto = await servico.calcularTrajeto([
    {latitude: -23.1, longitude: -45.9, rotulo: 'A'},
    {latitude: -23.2, longitude: -45.8, rotulo: 'B'},
  ]);

  assert.match(urlChamada, /^http:\/\/osrm\.local:5000\/route\/v1\/driving\/-45\.9,-23\.1;-45\.8,-23\.2\?/);
  assert.deepEqual(trajeto, {geometria: GEOMETRIA, distanciaM: 1235, duracaoS: 99, manobras: []});
});

test('roteamento: parada a mais de 300 m de uma via é recusada, citando o nome', async () => {
  const servico = criarServicoRoteamento({
    urlOsrm: 'http://osrm.local',
    buscar: async () => ({
      ok: true,
      json: async () => ({
        code: 'Ok',
        routes: [{geometry: GEOMETRIA, distance: 1, duration: 1}],
        waypoints: [{distance: 10}, {distance: 301}],
      }),
    }),
  });

  await assert.rejects(
    servico.calcularTrajeto([
      {latitude: -23.1, longitude: -45.9, rotulo: 'Perto'},
      {latitude: -23.2, longitude: -45.8, rotulo: 'Longe'},
    ]),
    erro => erro.status === 422 && erro.message.includes('"Longe"') && !erro.message.includes('"Perto"'),
  );
});

test('roteamento: 300 m exatos são aceitos', async () => {
  const servico = criarServicoRoteamento({
    urlOsrm: 'http://osrm.local',
    buscar: async () => ({
      ok: true,
      json: async () => ({
        code: 'Ok',
        routes: [{geometry: GEOMETRIA, distance: 1, duration: 1}],
        waypoints: [{distance: 300}, {distance: 0}],
      }),
    }),
  });
  await servico.calcularTrajeto([
    {latitude: -23.1, longitude: -45.9},
    {latitude: -23.2, longitude: -45.8},
  ]);
});

test('roteamento: NoRoute vira 422, falha de rede vira 503 e resposta estranha vira 502', async () => {
  const pontos = [
    {latitude: -23.1, longitude: -45.9},
    {latitude: -23.2, longitude: -45.8},
  ];
  const comResposta = corpo =>
    criarServicoRoteamento({urlOsrm: 'http://osrm.local', buscar: async () => ({ok: true, json: async () => corpo})});

  await assert.rejects(comResposta({code: 'NoRoute'}).calcularTrajeto(pontos), erro => erro.status === 422);
  await assert.rejects(comResposta({code: 'NoSegment'}).calcularTrajeto(pontos), erro => erro.status === 422);
  await assert.rejects(comResposta({code: 'InvalidQuery'}).calcularTrajeto(pontos), erro => erro.status === 502);

  const semRede = criarServicoRoteamento({
    urlOsrm: 'http://osrm.local',
    buscar: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  await assert.rejects(semRede.calcularTrajeto(pontos), erro => erro.status === 503);
});

test('o trajeto traz os limites de velocidade; sem fonte validada o limite é nulo (nunca estimado)', async () => {
  const resposta = await pedirTrajeto('RT-001');
  assert.equal(resposta.status, 200);
  const corpo = await resposta.json();
  assert.deepEqual(corpo.limites, [{indice: 0, kmh: null}]);
});
