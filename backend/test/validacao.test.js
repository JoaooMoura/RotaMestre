const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, describe, test} = require('node:test');
const {criarServidor} = require('../src/server');
const V = require('../src/validacao');

describe('regras de formato (unidade)', () => {
  test('e-mail', () => {
    for (const bom of ['a@b.com', 'gestor@rotamestre.com', 'nome.sobrenome+x@empresa.com.br']) {
      assert.equal(V.validarEmail(bom), null, bom);
    }
    for (const ruim of ['', 'sem-arroba', 'a@b', 'a@@b.com', 'a b@c.com', '@c.com', 'a@.com']) {
      assert.ok(V.validarEmail(ruim), ruim);
    }
  });

  test('senha de cadastro: 8 a 72 caracteres', () => {
    assert.ok(V.validarSenhaDeCadastro('1234567'));
    assert.equal(V.validarSenhaDeCadastro('12345678'), null);
    assert.ok(V.validarSenhaDeCadastro('a'.repeat(73)));
  });

  test('nome completo: pelo menos duas palavras', () => {
    assert.ok(V.validarNomeCompleto('Joao'));
    assert.ok(V.validarNomeCompleto('   Joao   '));
    assert.equal(V.validarNomeCompleto('João Silva'), null);
    assert.ok(V.validarNomeCompleto(`Ana ${'x'.repeat(100)}`));
  });

  test('nome completo: cada palavra com pelo menos 2 letras', () => {
    for (const ruim of ['A B', 'João D Silva', 'Ana B.', 'A Silva', '1 2', 'Maria']) {
      assert.ok(V.validarNomeCompleto(ruim), ruim);
    }
    for (const bom of ['Jo Li', 'Maria da Silva', 'José Álvaro', 'Ana-Maria Souza']) {
      assert.equal(V.validarNomeCompleto(bom), null, bom);
    }
    assert.match(V.validarNomeCompleto('A B'), /cada palavra deve ter pelo menos 2 letras/);
  });

  test('horário HH:MM', () => {
    for (const bom of ['00:00', '08:30', '23:59']) {
      assert.equal(V.validarHorario(bom), null, bom);
    }
    for (const ruim of ['24:00', '12:60', '8:30', '08:3', 'abc', '', '08-30']) {
      assert.ok(V.validarHorario(ruim), ruim);
    }
  });

  test('janela: formato, início menor que o fim, vazio permitido', () => {
    assert.equal(V.validarJanela('09:00 - 10:30'), null);
    assert.equal(V.validarJanela(''), null);
    assert.equal(V.validarJanela('Parada imprevista'), null);
    assert.equal(V.validarJanela('Sem janela definida'), null);
    for (const ruim of ['Ndjdjens', '10:00 - 09:00', '10:00 - 10:00', '09:00-10:00', '25:00 - 26:00', '09:00 - 10:60']) {
      assert.ok(V.validarJanela(ruim), ruim);
    }
    // Fora dos valores antigos exatos, texto livre não passa.
    assert.ok(V.validarJanela('parada imprevista!'));
  });

  test('data da rota: real, e não anterior a hoje na criação', () => {
    const agora = new Date(2026, 10, 8);
    assert.equal(V.validarDataDaRota('08/11/2026', {criacao: true, agora}), null);
    assert.equal(V.validarDataDaRota('Hoje', {criacao: true, agora}), null);
    assert.ok(V.validarDataDaRota('07/11/2026', {criacao: true, agora}));
    assert.equal(V.validarDataDaRota('07/11/2026', {criacao: false, agora}), null);
    assert.ok(V.validarDataDaRota('31/02/2027', {criacao: true, agora}));
    assert.ok(V.validarDataDaRota('2027-01-01', {criacao: true, agora}));
  });

  test('validade da CNH: real e não vencida', () => {
    const agora = new Date(2026, 10, 8);
    assert.equal(V.validarValidadeCnh('08/11/2026', agora), null);
    assert.ok(V.validarValidadeCnh('07/11/2026', agora));
    assert.ok(V.validarValidadeCnh('31/02/2030', agora));
  });

  test('categoria da CNH', () => {
    for (const bom of ['A', 'b', 'AB', 'ae']) {
      assert.equal(V.validarCategoriaCnh(bom), null, bom);
    }
    for (const ruim of ['', 'F', 'BA', 'ABC']) {
      assert.ok(V.validarCategoriaCnh(ruim), ruim);
    }
  });

  test('placa antiga e Mercosul; ano do veículo', () => {
    for (const bom of ['ABC-1234', 'abc-1a23', 'ABC1D23']) {
      assert.equal(V.placaValida(bom), true, bom);
    }
    for (const ruim of ['AB-1234', 'ABC-12', 'ABC-A123', '1234-ABC', '']) {
      assert.equal(V.placaValida(ruim), false, ruim);
    }
    const agora = new Date(2026, 10, 8);
    assert.equal(V.anoDoVeiculoValido('1980', agora), true);
    assert.equal(V.anoDoVeiculoValido('2027', agora), true);
    assert.equal(V.anoDoVeiculoValido('1979', agora), false);
    assert.equal(V.anoDoVeiculoValido('2028', agora), false);
    assert.equal(V.anoDoVeiculoValido('20', agora), false);
  });

  test('veículo "Modelo • Placa"', () => {
    assert.equal(V.validarVeiculo('Sprinter • ABC-1234'), null);
    assert.ok(V.validarVeiculo('Van'));
    assert.ok(V.validarVeiculo('X • ABC-1234'));
    assert.ok(V.validarVeiculo('Sprinter • 123'));
  });

  test('tamanhos de texto ignoram espaços nas pontas', () => {
    assert.ok(V.validarTamanho('    ', V.LIMITES.nomeRota, 'o nome da rota'));
    assert.ok(V.validarTamanho('ab ', V.LIMITES.nomeRota, 'o nome da rota'));
    assert.equal(V.validarTamanho(' abc ', V.LIMITES.nomeRota, 'o nome da rota'), null);
    assert.ok(V.validarTamanho('x'.repeat(61), V.LIMITES.nomeRota, 'o nome da rota'));
  });
});

describe('API com banco temporário', () => {
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-validacao-'));
  const aplicacao = criarServidor({
    caminhoBanco: path.join(pasta, 'teste.sqlite'),
    segredoJwt: 'segredo-de-teste-com-pelo-menos-32-caracteres',
    seedDemo: true,
  });
  let url;
  let tokenGestor;
  let tokenMotorista;

  const login = async (email, senha) =>
    (await (await fetch(`${url}/api/auth/login`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email, senha}),
    })).json()).token;
  const cab = token => ({'Content-Type': 'application/json', Authorization: `Bearer ${token}`});
  const salvar = (rota, token = tokenGestor) =>
    fetch(`${url}/api/rotas/${rota.id}`, {method: 'PUT', headers: cab(token), body: JSON.stringify(rota)});
  const cadastrar = corpo =>
    fetch(`${url}/api/motoristas`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(corpo)});

  const parada = (id, extra = {}) => ({
    id,
    tipo: 'Entrega',
    destinatario: `Cliente ${id}`,
    endereco: 'Rua das Flores, 10',
    janela: '09:00 - 10:00',
    observacao: '',
    status: 'Pendente',
    ...extra,
  });
  const rotaNova = (extra = {}) => ({
    id: 'RT-VAL',
    nome: 'Entregas Centro',
    data: '01/01/2099',
    horario: '08:00',
    motoristaId: '1',
    // Concluída: a rota demo RT-001 continua sendo a "atual" do motorista nos testes de valores antigos.
    status: 'Concluída',
    paradas: [parada('A'), parada('B')],
    ...extra,
  });
  const cadastroOk = (extra = {}) => ({
    id: 'M-VAL',
    nome: 'Maria da Silva',
    email: 'maria@teste.com',
    senha: 'senha-forte-1',
    veiculo: 'Fiorino • ABC-1A23',
    telefone: '(12) 99876-5432',
    cnhNumero: '12345678901',
    cnhCategoria: 'b',
    cnhValidade: '31/12/2099',
    ...extra,
  });
  async function mensagem(resposta) {
    return (await resposta.json()).mensagem;
  }

  before(async () => {
    await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
    tokenGestor = await login('gestor@rotamestre.com', '123');
    tokenMotorista = await login('motorista@rotamestre.com', '123');
  });

  after(async () => {
    await new Promise(resolve => aplicacao.servidor.close(resolve));
    aplicacao.fechar();
    fs.rmSync(pasta, {recursive: true, force: true});
  });

  test('contas de demonstração continuam entrando com a senha "123"', () => {
    assert.ok(tokenGestor);
    assert.ok(tokenMotorista);
  });

  describe('cadastro de motorista', () => {
    const casos = [
      [{email: 'sem-arroba'}, /e-mail válido/],
      [{senha: '1234567'}, /pelo menos 8/],
      [{nome: 'Maria'}, /nome completo/],
      [{nome: 'A B'}, /cada palavra deve ter pelo menos 2 letras/],
      [{nome: 'João D Silva'}, /cada palavra deve ter pelo menos 2 letras/],
      [{veiculo: 'Van'}, /veículo/],
      [{veiculo: 'Fiorino • ABC-12'}, /Placa inválida/],
      [{veiculo: 'F • ABC-1234'}, /pelo menos 2/],
      [{cnhCategoria: 'Z'}, /Categoria da CNH/],
      [{cnhValidade: '01/01/2020'}, /vencida/],
      [{cnhValidade: '31/02/2099'}, /validade da CNH/],
    ];
    for (const [alteracao, esperado] of casos) {
      test(`rejeita ${JSON.stringify(alteracao)}`, async () => {
        const resposta = await cadastrar(cadastroOk(alteracao));
        assert.equal(resposta.status, 400);
        assert.match(await mensagem(resposta), esperado);
      });
    }

    test('aceita dados válidos, normaliza nome e categoria e entra com a senha de 8+', async () => {
      const resposta = await cadastrar(cadastroOk({nome: '  Maria   da Silva ', cnhCategoria: ' b '}));
      assert.equal(resposta.status, 201);
      assert.equal((await resposta.json()).nome, 'Maria da Silva');
      assert.ok(await login('maria@teste.com', 'senha-forte-1'));
    });

    test('o login não exige as regras novas (senha curta de conta antiga)', async () => {
      assert.equal(await login('motorista@rotamestre.com', '123') !== undefined, true);
    });
  });

  describe('entradas que antes davam 500', () => {
    const chamar = (metodo, caminho, token, corpo) =>
      fetch(`${url}${caminho}`, {method: metodo, headers: cab(token), body: corpo === undefined ? undefined : JSON.stringify(corpo)});

    test('cadastro com id repetido -> 409, com o e-mail novo', async () => {
      assert.equal((await cadastrar(cadastroOk({id: 'M-REP', email: 'rep1@teste.com'}))).status, 201);
      const resposta = await cadastrar(cadastroOk({id: 'M-REP', email: 'rep2@teste.com'}));
      assert.equal(resposta.status, 409);
      assert.match(await mensagem(resposta), /identificador/i);
    });

    test('cadastro sem id: o servidor gera um e dois cadastros não colidem', async () => {
      const {id: _ignorado, ...semId} = cadastroOk({email: 'semid1@teste.com'});
      const primeiro = await cadastrar(semId);
      assert.equal(primeiro.status, 201);
      const gerado = (await primeiro.json()).id;
      assert.match(gerado, /^M-[0-9a-f-]{36}$/);
      const segundo = await cadastrar({...semId, email: 'semid2@teste.com'});
      assert.equal(segundo.status, 201);
      assert.notEqual((await segundo.json()).id, gerado);
    });

    test('id nulo também é gerado; id com espaços nas pontas é aparado', async () => {
      const nulo = await cadastrar(cadastroOk({id: null, email: 'idnulo@teste.com'}));
      assert.equal(nulo.status, 201);
      const aparado = await cadastrar(cadastroOk({id: '  M-APARADO  ', email: 'aparado@teste.com'}));
      assert.equal((await aparado.json()).id, 'M-APARADO');
    });

    for (const [descricao, id] of [['número', 123], ['objeto', {a: 1}], ['lista', ['x']], ['texto vazio', ''], ['só espaços', '   '], ['65 caracteres', 'x'.repeat(65)], ['booleano', true]]) {
      test(`cadastro com id inválido (${descricao}) -> 400`, async () => {
        const resposta = await cadastrar(cadastroOk({id, email: `idruim${descricao.length}@teste.com`}));
        assert.equal(resposta.status, 400);
        assert.match(await mensagem(resposta), /Identificador inválido/);
      });
    }

    test('cadastro com id de exatamente 64 caracteres é aceito', async () => {
      assert.equal((await cadastrar(cadastroOk({id: 'x'.repeat(64), email: 'id64@teste.com'}))).status, 201);
    });

    test('rota com paradas nulas, números ou listas -> 400', async () => {
      for (const paradas of [[null, null], [1, 'a'], [[], {}], [undefined, null]]) {
        const resposta = await chamar('PUT', '/api/rotas/RT-NULA', tokenGestor, rotaNova({id: 'RT-NULA', paradas}));
        assert.equal(resposta.status, 400, JSON.stringify(paradas));
        assert.match(await mensagem(resposta), /Parada \d: dados inválidos/);
      }
    });

    test('URL com % malformado -> 400 em todas as rotas com parâmetro', async () => {
      const urls = [
        ['PUT', '/api/rotas/%E0%A4%A'],
        ['GET', '/api/rotas/%E0%A4%A/trajeto'],
        ['POST', '/api/rotas/%E0%A4%A/recalcular'],
        ['POST', '/api/rotas/RT-1/paradas/%E0%A4%A/comprovante'],
        ['POST', '/api/rotas/%/paradas/P-1/comprovante'],
      ];
      for (const [metodo, caminho] of urls) {
        const resposta = await chamar(metodo, caminho, tokenGestor, metodo === 'GET' ? undefined : {});
        // Gestor não pode enviar comprovante nem recalcular (403); o importante é nunca ser 500.
        assert.ok([400, 403].includes(resposta.status), `${metodo} ${caminho} -> ${resposta.status}`);
      }
      const envio = {idEnvio: 'envio-malformado-1', coletadoPor: '1', recebedor: 'Maria', assinatura: 'data:image/png;base64,iVBORw0KGgo='};
      const motorista = await chamar('POST', '/api/rotas/RT-1/paradas/%E0%A4%A/comprovante', tokenMotorista, envio);
      assert.equal(motorista.status, 400);
      assert.match(await mensagem(motorista), /Endereço da requisição inválido/);
      const rota = await chamar('PUT', '/api/rotas/%E0%A4%A', tokenGestor, rotaNova());
      assert.equal(rota.status, 400);
      assert.match(await mensagem(rota), /Endereço da requisição inválido/);
    });
  });

  describe('mensagens por campo na rota', () => {
    const chamarRota = (corpo, id = 'RT-MSG') => fetch(`${url}/api/rotas/${id}`, {method: 'PUT', headers: cab(tokenGestor), body: JSON.stringify(corpo)});
    const casos = [
      ['nome vazio', {nome: '   '}, /^Informe o nome da rota\.$/],
      ['nome ausente', {nome: undefined}, /^Informe o nome da rota\.$/],
      ['data vazia', {data: ' '}, /^Informe a data da rota\.$/],
      ['horário vazio', {horario: ''}, /^Informe o horário previsto da rota\.$/],
      ['motorista vazio', {motoristaId: ''}, /^Informe o motorista da rota\.$/],
      ['status inválido', {status: 'Voando'}, /^Status da rota inválido\.$/],
      ['paradas ausentes', {paradas: undefined}, /pelo menos duas paradas/],
      ['uma parada só', {paradas: [parada('A')]}, /^A rota precisa de pelo menos duas paradas\.$/],
      ['paradas em texto', {paradas: 'oi'}, /pelo menos duas paradas/],
      ['parada nula', {paradas: [null, parada('B')]}, /^Parada 1: dados inválidos\.$/],
      ['destinatário vazio', {paradas: [parada('A'), parada('B', {destinatario: '  '})]}, /^Parada 2: informe o destinatário\.$/],
      ['endereço vazio', {paradas: [parada('A', {endereco: ''}), parada('B')]}, /^Parada 1: informe o endereço\.$/],
      ['janela vazia', {paradas: [parada('A'), parada('B', {janela: '  '})]}, /^Parada 2: informe a janela de atendimento/],
      ['janela inválida', {paradas: [parada('A', {janela: 'Ndjdjens'}), parada('B')]}, /^Parada 1: Informe a janela de atendimento no formato HH:MM - HH:MM/],
      ['tipo inválido', {paradas: [parada('A', {tipo: 'Troca'}), parada('B')]}, /^Parada 1: o tipo deve ser Coleta ou Entrega\.$/],
      ['observação não texto', {paradas: [parada('A', {observacao: 5}), parada('B')]}, /^Parada 1: a observação deve ser um texto/],
      ['status de parada inválido', {paradas: [parada('A'), parada('B', {status: 'Perdida'})]}, /^Parada 2: status inválido\.$/],
      ['id repetido', {paradas: [parada('A'), parada('A')]}, /^Parada 2: identificador repetido na rota\.$/],
      ['destinatário curto', {paradas: [parada('A', {destinatario: 'X'}), parada('B')]}, /^Parada 1: O destinatário deve ter pelo menos 2/],
      ['endereço curto', {paradas: [parada('A'), parada('B', {endereco: 'Rua'})]}, /^Parada 2: O endereço deve ter pelo menos 5/],
    ];
    for (const [descricao, alteracao, esperado] of casos) {
      test(`${descricao} -> 400 com a mensagem do campo`, async () => {
        const resposta = await chamarRota(rotaNova({id: 'RT-MSG', ...alteracao}));
        assert.equal(resposta.status, 400);
        assert.match(await mensagem(resposta), esperado);
      });
    }
  });

  describe('criação de rota', () => {
    const casos = [
      [{nome: '  '}, 400, /Informe o nome da rota\./],
      [{nome: 'ab'}, 400, /pelo menos 3/],
      [{nome: 'x'.repeat(61)}, 400, /no máximo 60/],
      [{data: '31/02/2099'}, 400, /data válida/],
      [{data: 'amanhã'}, 400, /data válida/],
      [{data: '01/01/2020'}, 400, /anterior a hoje/],
      [{horario: '25:00'}, 400, /horário válido/],
      [{horario: '8h'}, 400, /horário válido/],
    ];
    for (const [alteracao, status, esperado] of casos) {
      test(`rejeita ${JSON.stringify(alteracao)}`, async () => {
        const resposta = await salvar(rotaNova(alteracao));
        assert.equal(resposta.status, status);
        assert.match(await mensagem(resposta), esperado);
      });
    }

    const casosParada = [
      [{destinatario: ' '}, /Parada 1: informe o destinatário\./],
      [{destinatario: 'A'}, /destinatário deve ter pelo menos 2/],
      [{endereco: 'Rua'}, /endereço deve ter pelo menos 5/],
      [{endereco: 'x'.repeat(201)}, /no máximo 200/],
      [{janela: 'Ndjdjens'}, /HH:MM - HH:MM/],
      [{janela: '10:00 - 09:00'}, /anterior ao final/],
      [{janela: '09:00 - 24:00'}, /horários válidos/],
      [{observacao: 'x'.repeat(301)}, /observação deve ter no máximo 300/],
    ];
    for (const [alteracao, esperado] of casosParada) {
      test(`rejeita parada ${JSON.stringify(alteracao).slice(0, 40)}`, async () => {
        const resposta = await salvar(rotaNova({paradas: [parada('A', alteracao), parada('B')]}));
        assert.equal(resposta.status, 400);
        assert.match(await mensagem(resposta), esperado);
      });
    }

    test('aplica trim e aceita hoje', async () => {
      const hoje = new Date();
      const dd = String(hoje.getDate()).padStart(2, '0');
      const mm = String(hoje.getMonth() + 1).padStart(2, '0');
      const resposta = await salvar(
        rotaNova({
          id: 'RT-TRIM',
          nome: '  Rota com espaços  ',
          data: `${dd}/${mm}/${hoje.getFullYear()}`,
          paradas: [parada('A', {destinatario: '  Cliente X  ', observacao: ' ok '}), parada('B')],
        }),
      );
      assert.equal(resposta.status, 200);
      const salva = await resposta.json();
      assert.equal(salva.nome, 'Rota com espaços');
      assert.equal(salva.paradas[0].destinatario, 'Cliente X');
      assert.equal(salva.paradas[0].observacao, 'ok');
    });
  });

  describe('valores antigos continuam salvando', () => {
    async function rotaDemo() {
      return (await (await fetch(`${url}/api/rotas/atual`, {headers: cab(tokenMotorista)})).json());
    }

    test('o motorista salva a rota demo RT-001 (data "Hoje") ao mudar um status', async () => {
      const rota = await rotaDemo();
      assert.equal(rota.id, 'RT-001');
      assert.equal(rota.data, 'Hoje');
      rota.status = 'Em andamento';
      rota.paradas[0].status = 'Em andamento';
      const resposta = await salvar(rota, tokenMotorista);
      assert.equal(resposta.status, 200);
    });

    test('parada imprevista do motorista (rota pausada) é aceita', async () => {
      const rota = await rotaDemo();
      rota.status = 'Pausada';
      rota.paradas.push(parada('IMPREVISTA', {janela: 'Parada imprevista'}));
      const resposta = await salvar(rota, tokenMotorista);
      assert.equal(resposta.status, 200);
      assert.equal((await resposta.json()).paradas.at(-1).janela, 'Parada imprevista');
    });

    test('janela antiga "Sem janela definida" já salva continua passando em novos salvamentos', async () => {
      assert.equal((await salvar(rotaNova({id: 'RT-ANT', paradas: [parada('A', {janela: 'Sem janela definida'}), parada('B')]}))).status, 200);
      const rota = await (await fetch(`${url}/api/rotas/atual?motoristaId=1`, {headers: cab(tokenGestor)})).json();
      assert.ok(rota);
    });

    test('mas um valor antigo inválido não pode ser trocado por outro inválido', async () => {
      await salvar(rotaNova({id: 'RT-ANT2', paradas: [parada('A', {janela: 'Sem janela definida'}), parada('B')]}));
      const resposta = await salvar(
        rotaNova({id: 'RT-ANT2', paradas: [parada('A', {janela: 'Ndjdjens'}), parada('B')]}),
      );
      assert.equal(resposta.status, 400);
    });

    test('parada nova do motorista também passa pelas regras', async () => {
      const rota = await rotaDemo();
      rota.status = 'Pausada';
      rota.paradas.push(parada('RUIM', {destinatario: ' ', janela: 'Parada imprevista'}));
      assert.equal((await salvar(rota, tokenMotorista)).status, 400);
    });
  });

  describe('comprovante', () => {
    const PNG = 'data:image/png;base64,iVBORw0KGgo=';
    const comComprovante = recebedor =>
      rotaNova({
        id: 'RT-COMP',
        status: 'Em andamento',
        paradas: [parada('A', {status: 'Concluída', comprovante: {recebedor, assinatura: PNG}}), parada('B')],
      });

    test('nome do recebedor: 2 a 80 caracteres, com trim', async () => {
      assert.equal((await salvar(comComprovante('J'))).status, 400);
      assert.equal((await salvar(comComprovante('x'.repeat(81)))).status, 400);
      assert.equal((await salvar(comComprovante('  Joana  '))).status, 200);
    });
  });
});
