// Testes do simulador de motorista (dev/simular-motorista.js): partes puras e o laço com cliente falso.
// Nada aqui abre banco nem rede.
const assert = require('node:assert/strict');
const {describe, test} = require('node:test');
const S = require('../../dev/simular-motorista');

const aproximado = (atual, esperado, tolerancia, mensagem) =>
  assert.ok(Math.abs(atual - esperado) <= tolerancia, `${mensagem ?? ''} esperado ${esperado} ± ${tolerancia}, veio ${atual}`);

describe('cálculos sobre a linha', () => {
  test('distância: 1 grau de latitude ≈ 111,2 km; ponto igual dá 0', () => {
    aproximado(S.distanciaMetros({latitude: 0, longitude: 0}, {latitude: 1, longitude: 0}), 111_195, 50);
    assert.equal(S.distanciaMetros({latitude: -23.18, longitude: -45.88}, {latitude: -23.18, longitude: -45.88}), 0);
  });

  test('rumo: norte 0, leste 90, sul 180, oeste 270', () => {
    const o = {latitude: -23.18, longitude: -45.88};
    aproximado(S.rumoGraus(o, {latitude: -23.17, longitude: -45.88}), 0, 0.01);
    aproximado(S.rumoGraus(o, {latitude: -23.18, longitude: -45.87}), 90, 0.1);
    aproximado(S.rumoGraus(o, {latitude: -23.19, longitude: -45.88}), 180, 0.01);
    aproximado(S.rumoGraus(o, {latitude: -23.18, longitude: -45.89}), 270, 0.1);
  });

  // Linha reta de 1 km para o leste, com um ponto repetido no meio.
  const lng1km = 1000 / (111_195 * Math.cos((23.18 * Math.PI) / 180));
  const reta = S.prepararPercurso([
    [-45.88, -23.18],
    [-45.88 + lng1km / 2, -23.18],
    [-45.88 + lng1km / 2, -23.18],
    [-45.88 + lng1km, -23.18],
  ]);

  test('prepara o percurso: tira pontos repetidos e soma o comprimento', () => {
    assert.equal(reta.pontos.length, 3);
    aproximado(reta.totalM, 1000, 3);
    assert.equal(reta.acumulada[0], 0);
  });

  test('posição ao longo da linha: início, meio, fim, e limites', () => {
    const inicio = S.posicaoEm(reta, 0);
    assert.equal(inicio.latitude, -23.18);
    aproximado(inicio.longitude, -45.88, 1e-9);
    aproximado(inicio.rumoGraus, 90, 0.1);

    const meio = S.posicaoEm(reta, 500);
    aproximado(meio.longitude, -45.88 + lng1km / 2, 1e-5);
    const quarto = S.posicaoEm(reta, 250);
    aproximado(quarto.longitude, -45.88 + lng1km / 4, 1e-5);

    const fim = S.posicaoEm(reta, 1000);
    aproximado(fim.longitude, -45.88 + lng1km, 1e-5);
    // Passou do fim ou antes do início: fica nas pontas.
    aproximado(S.posicaoEm(reta, 99_999).longitude, fim.longitude, 1e-9);
    aproximado(S.posicaoEm(reta, -50).longitude, inicio.longitude, 1e-9);
  });

  test('o rumo acompanha as curvas', () => {
    const curva = S.prepararPercurso([
      [-45.88, -23.18],
      [-45.87, -23.18], // leste
      [-45.87, -23.17], // norte
    ]);
    aproximado(S.posicaoEm(curva, 100).rumoGraus, 90, 0.5);
    aproximado(S.posicaoEm(curva, curva.totalM - 50).rumoGraus, 0, 0.5);
  });

  test('a distância percorrida por passo é a velocidade × intervalo (40 km/h, 3 s = 33,3 m)', () => {
    const passo = (40 * 1000) / 3600 * 3;
    aproximado(passo, 33.33, 0.01);
    const a = S.posicaoEm(reta, 0);
    const b = S.posicaoEm(reta, passo);
    aproximado(S.distanciaMetros(a, b), passo, 0.5);
  });

  test('total de posições cobre o início e o fim', () => {
    assert.equal(S.totalDePosicoes({totalM: 1000}, 100), 11);
    assert.equal(S.totalDePosicoes({totalM: 1001}, 100), 12);
    assert.equal(S.totalDePosicoes({totalM: 0}, 100), 1);
  });

  test('percurso vazio é erro e de um ponto só não anda', () => {
    assert.throws(() => S.posicaoEm({pontos: [], acumulada: [], totalM: 0}, 0), /sem pontos|não tem pontos/);
    const so = S.prepararPercurso([[-45.88, -23.18]]);
    assert.equal(S.posicaoEm(so, 50).latitude, -23.18);
  });
});

describe('opções de linha de comando', () => {
  test('padrões: motorista demo, 40 km/h, 3 s, 10 m', () => {
    const o = S.lerOpcoes([], {});
    assert.deepEqual(
      {api: o.api, email: o.email, senha: o.senha, rota: o.rota, v: o.velocidadeKmh, i: o.intervaloMs, p: o.precisaoM, parar: o.parar},
      {api: 'http://localhost:3000', email: 'motorista@rotamestre.com', senha: '123', rota: null, v: 40, i: 3000, p: 10, parar: false},
    );
  });

  test('argumentos e variáveis de ambiente; o argumento vence', () => {
    const o = S.lerOpcoes(['--api', 'http://x:1/', '--rota', 'RT-9', '--parar', '--velocidade', '60'], {SIM_EMAIL: 'a@b.com', API_URL: 'http://y'});
    assert.equal(o.api, 'http://x:1');
    assert.equal(o.email, 'a@b.com');
    assert.equal(o.rota, 'RT-9');
    assert.equal(o.parar, true);
    assert.equal(o.velocidadeKmh, 60);
  });

  test('valores inválidos viram erro claro', () => {
    assert.throws(() => S.lerOpcoes(['--velocidade', 'rapido'], {}), /--velocidade/);
    assert.throws(() => S.lerOpcoes(['--intervalo', '-1'], {}), /--intervalo/);
    assert.throws(() => S.lerOpcoes(['--rota'], {}), /Falta o valor/);
    assert.throws(() => S.lerOpcoes(['--xpto'], {}), /desconhecida/);
  });
});

describe('laço do simulador (cliente falso)', () => {
  // Percurso de 110 m: com 40 km/h e 3 s (33,3 m por passo) são 5 posições (0, 33, 67, 100 e o fim, aos 110 m).
  const lng100m = 110 / (111_195 * Math.cos((23.18 * Math.PI) / 180));
  const trajeto = {geometria: {coordinates: [[-45.88, -23.18], [-45.88 + lng100m, -23.18]]}};

  function montar({status = 'Programada', falhas = {}} = {}) {
    const chamadas = [];
    const enviadas = [];
    let relogio = 1_000_000;
    const cliente = {
      entrar: async () => {
        chamadas.push('entrar');
        return {nome: 'Carlos', email: 'motorista@rotamestre.com'};
      },
      rotaAtual: async () => {
        chamadas.push('rotaAtual');
        return {id: 'RT-X', nome: 'Rota X', status, paradas: []};
      },
      salvarRota: async rota => {
        chamadas.push(`salvarRota:${rota.status}`);
        return rota;
      },
      trajeto: async () => {
        chamadas.push('trajeto');
        return trajeto;
      },
      enviarPosicao: async posicao => {
        const n = enviadas.length + 1;
        if (falhas[n]) {
          enviadas.push({falhou: true});
          throw falhas[n];
        }
        enviadas.push(posicao);
      },
      apagarPosicao: async () => chamadas.push('apagarPosicao'),
    };
    const linhas = [];
    const dormidas = [];
    const dormir = async ms => {
      dormidas.push(ms);
      relogio += ms;
    };
    return {cliente, chamadas, enviadas, linhas, dormidas, log: l => linhas.push(l), dormir, agora: () => relogio};
  }
  const opcoes = (extra = {}) => ({...S.lerOpcoes([], {}), ...extra});

  test('rota Programada vai para Em andamento e o percurso é enviado até o fim com --parar', async () => {
    const m = montar();
    const resumo = await S.executar({cliente: m.cliente, opcoes: opcoes({parar: true}), log: m.log, dormir: m.dormir, agora: m.agora});

    assert.deepEqual(m.chamadas.slice(0, 4), ['entrar', 'rotaAtual', 'salvarRota:Em andamento', 'trajeto']);
    assert.equal(resumo.motivo, 'fim-do-percurso');
    assert.equal(resumo.enviadas, 5);
    assert.deepEqual(m.dormidas, [3000, 3000, 3000, 3000]);
    // Cada posição: precisão 10 m, hora atual, rumo para o leste, velocidade de 40 km/h.
    for (const p of m.enviadas) {
      assert.equal(p.precisaoM, 10);
      assert.ok(Number.isFinite(p.registradaEm));
      assert.equal(p.rumoGraus, 90);
      aproximado(p.velocidadeMs, 11.11, 0.01);
    }
    assert.deepEqual(
      m.enviadas.map(p => p.registradaEm),
      [1_000_000, 1_003_000, 1_006_000, 1_009_000, 1_012_000],
    );
    // A última posição é exatamente o fim do percurso.
    aproximado(m.enviadas.at(-1).longitude, -45.88 + lng100m, 1e-6);
    assert.match(m.linhas.find(l => l.includes('Enviando posição 3 de 5')), /Enviando posição 3 de 5:.*40 km\/h • rumo 90°/);
  });

  test('rota já em andamento não é salva de novo', async () => {
    const m = montar({status: 'Em andamento'});
    await S.executar({cliente: m.cliente, opcoes: opcoes({parar: true}), log: m.log, dormir: m.dormir, agora: m.agora});
    assert.ok(!m.chamadas.some(c => c.startsWith('salvarRota')));
  });

  test('sem --parar o percurso recomeça até o pedido de parada', async () => {
    const m = montar({status: 'Em andamento'});
    let passos = 0;
    const resumo = await S.executar({
      cliente: m.cliente,
      opcoes: opcoes(),
      log: m.log,
      dormir: m.dormir,
      agora: m.agora,
      deveParar: () => passos++ >= 12,
    });
    assert.equal(resumo.enviadas, 12);
    assert.equal(resumo.voltas, 3);
    assert.ok(m.linhas.some(l => l.includes('Recomeçando do início (volta 2)')));
    // Na volta seguinte volta a começar do primeiro ponto.
    assert.equal(m.enviadas[5].longitude, m.enviadas[0].longitude);
  });

  test('Ctrl+C (deveParar) interrompe antes de enviar mais nada', async () => {
    const m = montar({status: 'Em andamento'});
    const resumo = await S.executar({cliente: m.cliente, opcoes: opcoes(), log: m.log, dormir: m.dormir, agora: m.agora, deveParar: () => true});
    assert.equal(resumo.enviadas, 0);
    assert.equal(resumo.motivo, 'interrompido');
  });

  test('--parar-apos para depois do tempo dado', async () => {
    const m = montar({status: 'Em andamento'});
    const resumo = await S.executar({cliente: m.cliente, opcoes: opcoes({pararApos: 7}), log: m.log, dormir: m.dormir, agora: m.agora});
    // 0 s, 3 s, 6 s enviam; aos 9 s o limite de 7 s já passou.
    assert.equal(resumo.enviadas, 3);
  });

  test('409 do servidor (rota não está em andamento) para o envio com o motivo', async () => {
    const erro409 = Object.assign(new Error('Não há rota em andamento: a posição não é compartilhada.'), {status: 409});
    const m = montar({status: 'Em andamento', falhas: {2: erro409}});
    const resumo = await S.executar({cliente: m.cliente, opcoes: opcoes(), log: m.log, dormir: m.dormir, agora: m.agora});
    assert.equal(resumo.motivo, 'rota-nao-esta-em-andamento');
    assert.equal(resumo.enviadas, 1);
    assert.ok(m.linhas.some(l => l.includes('recusou a posição (409)')));
  });

  test('queda de rede não derruba: avisa e tenta no passo seguinte', async () => {
    const rede = Object.assign(new Error('Sem conexão.'), {status: 0});
    const m = montar({status: 'Em andamento', falhas: {2: rede}});
    const resumo = await S.executar({cliente: m.cliente, opcoes: opcoes({parar: true}), log: m.log, dormir: m.dormir, agora: m.agora});
    assert.equal(resumo.motivo, 'fim-do-percurso');
    assert.equal(resumo.enviadas, 4); // uma das 5 falhou
    assert.ok(m.linhas.some(l => l.includes('Tentando de novo')));
  });

  test('401/403 param com a mensagem do servidor', async () => {
    const m = montar({status: 'Em andamento', falhas: {1: Object.assign(new Error('Sessão expirada.'), {status: 401})}});
    const resumo = await S.executar({cliente: m.cliente, opcoes: opcoes(), log: m.log, dormir: m.dormir, agora: m.agora});
    assert.equal(resumo.motivo, 'sem-permissao');
  });

  test('rota concluída: erro claro, sem enviar nada', async () => {
    const m = montar({status: 'Concluída'});
    await assert.rejects(
      S.executar({cliente: m.cliente, opcoes: opcoes(), log: m.log, dormir: m.dormir, agora: m.agora}),
      /já está concluída/,
    );
    assert.equal(m.enviadas.length, 0);
  });

  test('--rota diferente da rota atual do motorista é recusada com explicação', async () => {
    const m = montar({status: 'Em andamento'});
    await assert.rejects(
      S.executar({cliente: m.cliente, opcoes: opcoes({rota: 'RT-OUTRA'}), log: m.log, dormir: m.dormir, agora: m.agora}),
      /não é a rota atual/,
    );
  });
});
