const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-cache-'));
const caminhoBanco = path.join(pasta, 'cache.sqlite');
const SEGREDO = 'segredo-de-teste-com-pelo-menos-32-caracteres';
const GEOMETRIA = {type: 'LineString', coordinates: [[-45.886, -23.179], [-45.5558, -23.0265]]};

const aberturas = [];

function roteamentoFalso({atraso = 0} = {}) {
  const estado = {chamadas: 0, falha: null};
  return {
    estado,
    async calcularTrajeto() {
      estado.chamadas++;
      if (atraso) {
        await new Promise(resolve => setTimeout(resolve, atraso));
      }
      if (estado.falha) {
        throw estado.falha;
      }
      return {geometria: GEOMETRIA, distanciaM: 1000, duracaoS: 100};
    },
  };
}

function limparCache() {
  const banco = new DatabaseSync(caminhoBanco);
  banco.exec('DELETE FROM trajetos');
  banco.close();
}

async function abrirServidor(servicoRoteamento) {
  const aplicacao = criarServidor({caminhoBanco, segredoJwt: SEGREDO, seedDemo: true, servicoRoteamento});
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  const endereco = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
  const login = await fetch(`${endereco}/api/auth/login`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: 'motorista@rotamestre.com', senha: '123'}),
  });
  const {token} = await login.json();
  const aberto = {
    endereco,
    token,
    trajeto: () => fetch(`${endereco}/api/rotas/RT-001/trajeto`, {headers: {Authorization: `Bearer ${token}`}}),
    async fechar() {
      await new Promise(resolve => aplicacao.servidor.close(resolve));
      aplicacao.fechar();
    },
  };
  aberturas.push(aberto);
  return aberto;
}

after(async () => {
  for (const aberto of aberturas) {
    await aberto.fechar().catch(() => {});
  }
  fs.rmSync(pasta, {recursive: true, force: true});
});

test('o cache sobrevive a reiniciar o servidor: o OSRM nem é chamado de novo', async () => {
  const primeiro = roteamentoFalso();
  const servidor1 = await abrirServidor(primeiro);
  const antes = await (await servidor1.trajeto()).json();
  assert.equal(primeiro.estado.chamadas, 1);
  await servidor1.fechar();

  const segundo = roteamentoFalso();
  segundo.estado.falha = new Error('não deveria ser chamado');
  const servidor2 = await abrirServidor(segundo);
  const resposta = await servidor2.trajeto();

  assert.equal(resposta.status, 200);
  assert.equal(segundo.estado.chamadas, 0);
  const depois = await resposta.json();
  assert.equal(depois.calculadoEm, antes.calculadoEm);
  await servidor2.fechar();
});

test('com trajeto em cache, um OSRM fora do ar não impede a consulta', async () => {
  limparCache();
  const roteamento = roteamentoFalso();
  const servidor = await abrirServidor(roteamento);
  assert.equal((await servidor.trajeto()).status, 200);

  roteamento.estado.falha = Object.assign(new Error('Serviço de rotas indisponível. Tente novamente em instantes.'), {
    status: 503,
  });
  const resposta = await servidor.trajeto();

  assert.equal(resposta.status, 200);
  assert.equal(roteamento.estado.chamadas, 1);
  await servidor.fechar();
});

test('a resposta não expõe o hash interno do cache', async () => {
  limparCache();
  const servidor = await abrirServidor(roteamentoFalso());
  const corpo = await (await servidor.trajeto()).json();

  assert.deepEqual(Object.keys(corpo).sort(), ['calculadoEm', 'distanciaM', 'duracaoS', 'geometria', 'limites', 'manobras', 'paradas', 'rotaId']);
  await servidor.fechar();
});

test('inverter a ordem das paradas recalcula o trajeto', async () => {
  limparCache();
  const roteamento = roteamentoFalso();
  const servidor = await abrirServidor(roteamento);
  await servidor.trajeto();
  assert.equal(roteamento.estado.chamadas, 1);

  const rota = await (
    await fetch(`${servidor.endereco}/api/rotas/atual`, {headers: {Authorization: `Bearer ${servidor.token}`}})
  ).json();
  assert.equal(rota.id, 'RT-001');
  rota.paradas.reverse();
  const salvo = await fetch(`${servidor.endereco}/api/rotas/RT-001`, {
    method: 'PUT',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${servidor.token}`},
    body: JSON.stringify(rota),
  });
  assert.equal(salvo.status, 200);

  const corpo = await (await servidor.trajeto()).json();
  assert.equal(roteamento.estado.chamadas, 2);
  assert.deepEqual(corpo.paradas.map(p => p.id), ['3', '2', '1']);
  await servidor.fechar();
});

test('duas consultas simultâneas sem cache terminam bem e deixam uma única linha guardada', async () => {
  limparCache();
  const roteamento = roteamentoFalso({atraso: 40});
  const servidor = await abrirServidor(roteamento);
  const [a, b] = await Promise.all([servidor.trajeto(), servidor.trajeto()]);

  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.ok(roteamento.estado.chamadas <= 2);

  const consulta = new DatabaseSync(caminhoBanco, {readOnly: true});
  const linhas = consulta.prepare("SELECT count(*) AS n FROM trajetos WHERE rota_id = 'RT-001'").get().n;
  consulta.close();
  assert.equal(linhas, 1);
  await servidor.fechar();
});

test('falha do OSRM sem cache não grava nada: a próxima tentativa recalcula', async () => {
  limparCache();
  const roteamento = roteamentoFalso();
  roteamento.estado.falha = Object.assign(new Error('Serviço de rotas indisponível. Tente novamente em instantes.'), {
    status: 503,
  });
  const servidor = await abrirServidor(roteamento);
  assert.equal((await servidor.trajeto()).status, 503);

  roteamento.estado.falha = null;
  assert.equal((await servidor.trajeto()).status, 200);
  assert.equal(roteamento.estado.chamadas, 2);
  await servidor.fechar();
});
