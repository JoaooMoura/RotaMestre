const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, test} = require('node:test');
const {criarRepositorio} = require('../src/database');
const {criarServicoGeocodificacao, normalizarEndereco, USER_AGENT} = require('../src/geocodificacao');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-geo-'));
const repositorios = [];
after(() => {
  repositorios.forEach(r => r.fechar());
  fs.rmSync(pasta, {recursive: true, force: true});
});

let contador = 0;
function novoRepositorio() {
  const repositorio = criarRepositorio(path.join(pasta, `geo-${contador++}.sqlite`), {seedDemo: false});
  repositorios.push(repositorio);
  return repositorio;
}

const NOMINATIM = [
  {display_name: 'Avenida Doutor Nelson D\'Ávila, 100, Centro, São José dos Campos', lat: '-23.1896', lon: '-45.8841'},
  {display_name: 'Avenida Doutor Nelson D\'Ávila, Jardim Esplanada', lat: '-23.2', lon: '-45.9'},
];
const PHOTON = {
  features: [
    {
      geometry: {coordinates: [-45.8841, -23.1896]},
      properties: {name: 'Praça Afonso Pena', street: 'Rua Sete', housenumber: '7', city: 'São José dos Campos', state: 'São Paulo', country: 'Brasil', countrycode: 'BR'},
    },
    {geometry: {coordinates: [2.35, 48.85]}, properties: {name: 'Paris', country: 'França', countrycode: 'FR'}},
  ],
};

function resposta(corpo, {ok = true, status = 200} = {}) {
  return {ok, status, json: async () => corpo};
}

/** Servidor de mapas falso: cada provedor responde conforme o roteiro; guarda as chamadas. */
function redeFalsa({nominatim = () => resposta(NOMINATIM), photon = () => resposta(PHOTON)} = {}) {
  const chamadas = [];
  const buscar = async (url, opcoes) => {
    chamadas.push({url: String(url), opcoes});
    const resultado = String(url).includes('photon') ? photon() : nominatim();
    if (resultado instanceof Error) {
      throw resultado;
    }
    return resultado;
  };
  return {chamadas, buscar};
}

function servico(rede, extra = {}) {
  return criarServicoGeocodificacao({
    repositorio: novoRepositorio(),
    buscar: rede.buscar,
    urlNominatim: 'http://nominatim.local/search',
    urlPhoton: 'http://photon.local/api/',
    intervaloMinimoMs: 0,
    ...extra,
  });
}

test('sucesso: devolve o candidato do Nominatim com a consulta e o User-Agent exigidos', async () => {
  const rede = redeFalsa({nominatim: () => resposta([NOMINATIM[0]])});
  const [unico, ...resto] = await servico(rede).geocodificar('Av. Nelson D\'Ávila, 100');
  assert.deepEqual(resto, []);
  assert.equal(unico.latitude, -23.1896);
  assert.equal(unico.longitude, -45.8841);
  assert.match(unico.rotulo, /Nelson/);

  const {url, opcoes} = rede.chamadas[0];
  const consulta = new URL(url).searchParams;
  assert.equal(consulta.get('format'), 'jsonv2');
  assert.equal(consulta.get('countrycodes'), 'br');
  assert.equal(consulta.get('limit'), '5');
  assert.equal(consulta.get('q'), 'Av. Nelson D\'Ávila, 100');
  assert.equal(opcoes.headers['User-Agent'], 'RotaMestre-Fatec/1.0 (projeto academico)');
  assert.equal(USER_AGENT, opcoes.headers['User-Agent']);
});

test('vários candidatos: devolve até 5, na ordem do provedor', async () => {
  const muitos = Array.from({length: 8}, (_, i) => ({display_name: `Rua ${i}`, lat: String(-23 - i / 100), lon: '-45.9'}));
  const candidatos = await servico(redeFalsa({nominatim: () => resposta(muitos)})).geocodificar('Rua Qualquer, São José');
  assert.equal(candidatos.length, 5);
  assert.deepEqual(candidatos.map(c => c.rotulo), ['Rua 0', 'Rua 1', 'Rua 2', 'Rua 3', 'Rua 4']);
});

test('não encontrado: lista vazia, sem recorrer ao Photon', async () => {
  const rede = redeFalsa({nominatim: () => resposta([])});
  assert.deepEqual(await servico(rede).geocodificar('Rua que não existe 99999'), []);
  assert.equal(rede.chamadas.length, 1);
});

test('descarta itens do provedor sem coordenadas válidas', async () => {
  const sujo = [{display_name: 'Sem coordenada', lat: 'abc', lon: '1'}, {display_name: 'Fora', lat: '200', lon: '1'}, NOMINATIM[0]];
  const candidatos = await servico(redeFalsa({nominatim: () => resposta(sujo)})).geocodificar('Av. Nelson D\'Ávila');
  assert.equal(candidatos.length, 1);
});

test('429 no Nominatim: usa o Photon como reserva e só aceita candidatos do Brasil', async () => {
  const rede = redeFalsa({nominatim: () => resposta({}, {ok: false, status: 429})});
  const candidatos = await servico(rede).geocodificar('Praça Afonso Pena, 7, São José dos Campos');
  assert.equal(candidatos.length, 1);
  assert.equal(candidatos[0].rotulo, 'Praça Afonso Pena - Rua Sete, 7 - São José dos Campos - São Paulo - Brasil');
  assert.equal(candidatos[0].latitude, -23.1896);
  assert.equal(rede.chamadas.length, 2);
  assert.match(rede.chamadas[1].url, /photon\.local/);
  assert.equal(rede.chamadas[1].opcoes.headers['User-Agent'], USER_AGENT);
});

test('timeout/erro de rede no Nominatim também cai no Photon', async () => {
  const rede = redeFalsa({nominatim: () => new Error('timeout')});
  assert.equal((await servico(rede).geocodificar('Praça Afonso Pena, 7')).length, 1);
});

test('resposta quebrada do Nominatim cai no Photon', async () => {
  const rede = redeFalsa({nominatim: () => resposta({erro: 'html'})});
  assert.equal((await servico(rede).geocodificar('Praça Afonso Pena, 7')).length, 1);
});

test('falha total: erro 503 com mensagem clara e nada vai para o cache', async () => {
  const rede = redeFalsa({nominatim: () => new Error('fora'), photon: () => resposta({}, {ok: false, status: 500})});
  const geocodificador = servico(rede);
  await assert.rejects(geocodificador.geocodificar('Rua Das Flores 10'), erro => {
    assert.equal(erro.status, 503);
    assert.match(erro.message, /indisponíveis/);
    return true;
  });
  // Falha não é cacheada: a próxima tentativa volta à rede.
  const antes = rede.chamadas.length;
  await assert.rejects(geocodificador.geocodificar('Rua Das Flores 10'));
  assert.equal(rede.chamadas.length, antes + 2);
});

test('cache: o mesmo endereço (mesmo com acento, caixa e pontuação diferentes) não repete o pedido', async () => {
  const rede = redeFalsa();
  const geocodificador = servico(rede);
  const primeiro = await geocodificador.geocodificar('Av. Nelson D\'Ávila, 100');
  const segundo = await geocodificador.geocodificar('av nelson d avila 100');
  assert.deepEqual(segundo, primeiro);
  assert.equal(rede.chamadas.length, 1);
  assert.equal(normalizarEndereco('  Av. São João,  12 '), 'av sao joao 12');
});

test('cache: "não encontrado" também é guardado, mas expira em 1 dia (achados duram mais)', async () => {
  let momento = 1_000_000;
  const rede = redeFalsa({nominatim: () => resposta([])});
  const geocodificador = servico(rede, {agora: () => momento});
  await geocodificador.geocodificar('Rua Fantasma 123');
  await geocodificador.geocodificar('Rua Fantasma 123');
  assert.equal(rede.chamadas.length, 1);
  momento += 25 * 60 * 60 * 1000;
  await geocodificador.geocodificar('Rua Fantasma 123');
  assert.equal(rede.chamadas.length, 2);

  const redeAchado = redeFalsa();
  const g2 = servico(redeAchado, {agora: () => momento});
  await g2.geocodificar('Rua Real 1');
  momento += 25 * 60 * 60 * 1000;
  await g2.geocodificar('Rua Real 1');
  assert.equal(redeAchado.chamadas.length, 1);
});

test('fila: os pedidos à rede respeitam o espaçamento mínimo', async () => {
  const instantes = [];
  const rede = redeFalsa();
  const buscar = async (url, opcoes) => {
    instantes.push(Date.now());
    return rede.buscar(url, opcoes);
  };
  const geocodificador = criarServicoGeocodificacao({
    repositorio: novoRepositorio(),
    buscar,
    urlNominatim: 'http://nominatim.local/search',
    intervaloMinimoMs: 120,
  });
  await Promise.all(['Rua Um 1', 'Rua Dois 2', 'Rua Três 3'].map(e => geocodificador.geocodificar(e)));
  assert.equal(instantes.length, 3);
  assert.ok(instantes[1] - instantes[0] >= 100, `intervalo 1: ${instantes[1] - instantes[0]}`);
  assert.ok(instantes[2] - instantes[1] >= 100, `intervalo 2: ${instantes[2] - instantes[1]}`);
});
