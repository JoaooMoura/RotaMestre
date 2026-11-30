// Teste de ponta a ponta: fluxo gestor <-> motoristas + conferência das validações novas.
// Sobe um servidor próprio (porta aleatória, banco temporário apagado no fim) com seed de demonstração.
// Cada checagem é registrada com a resposta real do servidor (linhas "##R") em vez de parar na primeira falha.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {after, before, test} = require('node:test');
const {DatabaseSync} = require('node:sqlite');
const {criarServidor} = require('../src/server');
const {criarRepositorio} = require('../src/database');

const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rotamestre-e2e-'));
const caminhoBanco = path.join(pasta, 'e2e.sqlite');
const aplicacao = criarServidor({
  caminhoBanco,
  segredoJwt: 'segredo-de-teste-e2e-com-mais-de-32-caracteres',
  seedDemo: true,
});
let url;
const falhas = [];
const resultados = [];

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

const cab = token => ({'Content-Type': 'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})});
const chamar = (metodo, caminho, token, corpo) =>
  fetch(`${url}${caminho}`, {method: metodo, headers: cab(token), body: corpo === undefined ? undefined : JSON.stringify(corpo)});
const login = async (email, senha) => {
  const r = await chamar('POST', '/api/auth/login', null, {email, senha});
  return r.status === 200 ? (await r.json()).token : null;
};

function dataBr(deslocamentoDias = 0) {
  const d = new Date();
  d.setDate(d.getDate() + deslocamentoDias);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

/** Registra o resultado de uma checagem sem interromper o roteiro. */
async function checar(id, descricao, resposta, esperado) {
  resposta = await Promise.resolve(resposta).catch(erro => erro);
  let status;
  let corpo;
  if (resposta instanceof Error) {
    status = `ERRO-REDE(${resposta.cause?.code ?? resposta.message})`;
    corpo = '';
  } else {
    status = resposta.status;
    const texto = await resposta.text();
    try {
      corpo = JSON.parse(texto);
    } catch {
      corpo = texto;
    }
  }
  const mensagem = typeof corpo === 'object' && corpo ? corpo.mensagem ?? '' : String(corpo).slice(0, 100);
  const statusOk = Array.isArray(esperado.status) ? esperado.status.includes(status) : status === esperado.status;
  const msgOk = !esperado.msg || esperado.msg.test(mensagem);
  const ok = statusOk && msgOk;
  const linha = {id, descricao, ok, status, mensagem: mensagem.slice(0, 160)};
  resultados.push(linha);
  console.log(`##R ${JSON.stringify(linha)}`);
  if (!ok) {
    falhas.push(linha);
  }
  return {status, corpo};
}

function verificar(id, descricao, condicao, detalhe = '') {
  const linha = {id, descricao, ok: !!condicao, status: '-', mensagem: String(detalhe).slice(0, 200)};
  resultados.push(linha);
  console.log(`##R ${JSON.stringify(linha)}`);
  if (!condicao) {
    falhas.push(linha);
  }
}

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
const rotaBase = (extra = {}) => ({
  id: 'RT-E2E',
  nome: 'Entregas E2E',
  data: dataBr(1),
  horario: '08:00',
  motoristaId: '1',
  status: 'Programada',
  paradas: [parada('P1'), parada('P2'), parada('P3'), parada('P4')],
  ...extra,
});
const cadastro = (id, email, extra = {}) => ({
  id,
  nome: 'Motorista Teste',
  email,
  senha: 'senha-segura-1',
  veiculo: 'Fiorino • ABC-1234',
  telefone: '(12) 99876-5432',
  cnhNumero: '12345678901',
  cnhCategoria: 'B',
  cnhValidade: '31/12/2099',
  ...extra,
});

let tokenGestor;
let tokenDemo;
let tokenA;
let tokenB;
let idA;
let idB;

before(async () => {
  await new Promise(resolve => aplicacao.servidor.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${aplicacao.servidor.address().port}`;
});

after(async () => {
  console.log(`##RESUMO ${resultados.length} checagens, ${falhas.length} falhas`);
  await new Promise(resolve => aplicacao.servidor.close(resolve));
  aplicacao.fechar();
  fs.rmSync(pasta, {recursive: true, force: true});
});

test('PARTE 1 - fluxo gestor <-> motoristas', async () => {
  tokenGestor = await login('gestor@rotamestre.com', '123');
  tokenDemo = await login('motorista@rotamestre.com', '123');
  verificar('0', 'login real do gestor e do motorista demo (senha 123)', tokenGestor && tokenDemo);

  // 1. Rota com 4 paradas com coordenadas, baseadas na RT-001
  const demo = await (await chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor)).json();
  const comCoord = demo.paradas.filter(p => typeof p.latitude === 'number');
  verificar('1a', 'RT-001 tem paradas com coordenadas', comCoord.length >= 3, `com coordenadas: ${comCoord.length}`);
  const coords = [...comCoord, {latitude: comCoord[0].latitude + 0.002, longitude: comCoord[0].longitude + 0.002}].slice(0, 4);
  const paradas = coords.map((c, i) => parada(`P${i + 1}`, {latitude: c.latitude, longitude: c.longitude}));
  const r1 = await checar('1', 'gestor cria rota com 4 paradas com coordenadas', await chamar('PUT', '/api/rotas/RT-E2E', tokenGestor, rotaBase({paradas})), {status: 200});
  verificar('1b', 'rota criada devolve 4 paradas com coordenadas', r1.corpo.paradas?.length === 4 && r1.corpo.paradas.every(p => typeof p.latitude === 'number'));

  // 2. Cadastro do motorista A + login
  const c2 = await checar('2', 'cadastro do motorista A', await chamar('POST', '/api/motoristas', null, cadastro('M-A', 'Motorista.A@Teste.com')), {status: 201});
  idA = c2.corpo.id;
  tokenA = await login('motorista.a@teste.com', 'senha-segura-1');
  verificar('2b', 'A entra com a senha nova e e-mail normalizado', tokenA && c2.corpo.email === 'motorista.a@teste.com', c2.corpo.email);
  const c2b = await checar('2c', 'cadastro do motorista B', await chamar('POST', '/api/motoristas', null, cadastro('M-B', 'motorista.b@teste.com')), {status: 201});
  idB = c2b.corpo.id;
  tokenB = await login('motorista.b@teste.com', 'senha-segura-1');

  // 3. Atribuir a A
  const rota1 = (await (await chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor)).json());
  const atual = r1.corpo;
  await checar('3', 'gestor atribui a rota ao motorista A', await chamar('PUT', '/api/rotas/RT-E2E', tokenGestor, {...atual, motoristaId: idA}), {status: 200});
  const veA = await (await chamar('GET', '/api/rotas/atual', tokenA)).json();
  verificar('3a', 'A vê a rota atribuída', veA.id === 'RT-E2E', veA.id);
  const veDemo = await (await chamar('GET', '/api/rotas/atual', tokenDemo)).json();
  verificar('3b', 'outro motorista (demo) não vê a rota', veDemo.id !== 'RT-E2E', veDemo.id);
  const veB = await chamar('GET', '/api/rotas/atual', tokenB);
  await checar('3c', 'motorista B (sem rota) não vê a rota', veB, {status: 404});
  void rota1;

  // 4. A inicia e conclui metade (PUT com comprovante, como o app online)
  let rotaA = veA;
  rotaA = {...rotaA, status: 'Em andamento'};
  await checar('4a', 'A inicia a rota (Em andamento)', await chamar('PUT', '/api/rotas/RT-E2E', tokenA, rotaA), {status: 200});
  const concluida = (p, quem) => ({...p, status: 'Concluída', comprovante: {recebedor: quem, assinatura: PNG, foto: JPG}});
  rotaA = {...rotaA, paradas: rotaA.paradas.map((p, i) => (i < 2 ? concluida(p, `Recebedor ${i + 1}`) : p))};
  await checar('4b', 'A conclui 2 paradas com assinatura e foto', await chamar('PUT', '/api/rotas/RT-E2E', tokenA, rotaA), {status: 200});

  // 5. Gestor vê o progresso
  const vistaGestor = await (await chamar('GET', '/api/rotas/atual?motoristaId=' + idA, tokenGestor)).json();
  const concl = vistaGestor.paradas.filter(p => p.status === 'Concluída').length;
  verificar('5', 'gestor vê 2 de 4 paradas concluídas e rota em andamento', concl === 2 && vistaGestor.status === 'Em andamento', `${concl} concluídas, ${vistaGestor.status}`);
  verificar('5b', 'GET não devolve as imagens do comprovante', vistaGestor.paradas[0].comprovante && !('assinatura' in vistaGestor.paradas[0].comprovante), JSON.stringify(vistaGestor.paradas[0].comprovante));

  // 6. Posição e frota
  await checar('6a', 'A envia a posição', await chamar('PUT', '/api/localizacao', tokenA, {latitude: coords[2].latitude, longitude: coords[2].longitude, precisaoM: 8}), {status: 204});
  const frota = await (await chamar('GET', '/api/frota', tokenGestor)).json();
  const linhaA = frota.motoristas.find(m => m.motoristaId === idA);
  verificar('6b', 'frota mostra A com posição atualizada e 2/4 encerradas', linhaA?.posicao && linhaA.posicao.idadeMs < 5000 && linhaA.paradas.encerradas === 2 && linhaA.paradas.total === 4, JSON.stringify(linhaA));
  await checar('6c', 'motorista A não vê a frota', await chamar('GET', '/api/frota', tokenA), {status: 403});
  await checar('6d', 'sem login não vê a frota', await chamar('GET', '/api/frota', null), {status: 401});

  // 7. Reatribuir A -> B
  const antes = await (await chamar('GET', '/api/rotas/atual?motoristaId=' + idA, tokenGestor)).json();
  await checar('7a', 'gestor reatribui para B', await chamar('PUT', '/api/rotas/RT-E2E', tokenGestor, {...antes, motoristaId: idB}), {status: 200});
  await checar('7b', 'A não vê mais a rota', await chamar('GET', '/api/rotas/atual', tokenA), {status: 404});
  await checar('7c', 'A não consegue alterar a rota', await chamar('PUT', '/api/rotas/RT-E2E', tokenA, {...antes, status: 'Pausada'}), {status: 403});
  const vistaB = await (await chamar('GET', '/api/rotas/atual', tokenB)).json();
  verificar('7d', 'B vê a rota com as 2 paradas já concluídas', vistaB.id === 'RT-E2E' && vistaB.paradas.filter(p => p.status === 'Concluída').length === 2, `${vistaB.id} ${vistaB.paradas.map(p => p.status)}`);
  const banco = new DatabaseSync(caminhoBanco);
  const nComp = banco.prepare("SELECT COUNT(*) AS n FROM comprovantes WHERE rota_id = 'RT-E2E'").get().n;
  verificar('7e', 'comprovantes (assinatura/foto) das 2 paradas continuam gravados', nComp === 2, `comprovantes: ${nComp}`);
  const frota7 = await (await chamar('GET', '/api/frota', tokenGestor)).json();
  verificar('7f', 'A some da frota; B aparece sem posição', !frota7.motoristas.some(m => m.motoristaId === idA) && frota7.motoristas.find(m => m.motoristaId === idB)?.posicao === null, JSON.stringify(frota7.motoristas.map(m => [m.nome, m.posicao])));
  const sobra = banco.prepare('SELECT COUNT(*) AS n FROM posicoes_motoristas WHERE motorista_id = ?').get(idA).n;
  verificar('7g', 'posição antiga do A foi apagada do banco ao reatribuir', sobra === 0, `linhas de posição do A no banco: ${sobra}`);

  // 8. B conclui o restante
  const rotaB = {...vistaB, paradas: vistaB.paradas.map((p, i) => (i >= 2 ? concluida(p, `Final ${i}`) : p)), status: 'Concluída'};
  await checar('8a', 'B conclui as paradas restantes e a rota', await chamar('PUT', '/api/rotas/RT-E2E', tokenB, rotaB), {status: 200});
  const fim = await (await chamar('GET', '/api/rotas/atual?motoristaId=' + idB, tokenGestor)).json();
  verificar('8b', 'gestor vê a rota Concluída com 4/4', fim.status === 'Concluída' && fim.paradas.every(p => p.status === 'Concluída'), fim.status);
  const frota8 = await (await chamar('GET', '/api/frota', tokenGestor)).json();
  verificar('8c', 'B concluiu: sai da frota', !frota8.motoristas.some(m => m.motoristaId === idB));

  // 9. A envia assinatura de parada que agora é do B
  const env = {idEnvio: 'envio-offline-A-0001', coletadoPor: idA, recebedor: 'Maria', assinatura: PNG, foto: JPG, coletadoEm: Date.now() - 60000};
  const r9 = await checar('9a', 'A envia assinatura de parada da rota do B -> 409', await chamar('POST', '/api/rotas/RT-E2E/paradas/P3/comprovante', tokenA, env), {status: 409});
  verificar('9b', 'motivo REATRIBUIDA devolvido', r9.corpo.codigo === 'REATRIBUIDA', r9.corpo.codigo);
  const rej = banco.prepare("SELECT motivo, usuario_id, recebedor FROM comprovantes_rejeitados WHERE id_envio = 'envio-offline-A-0001'").all();
  verificar('9c', 'o registro rejeitado ficou guardado (não perdeu)', rej.length === 1 && rej[0].usuario_id === idA, JSON.stringify(rej));
  await checar('9d', 'repetir o envio continua 409 (idempotente)', await chamar('POST', '/api/rotas/RT-E2E/paradas/P3/comprovante', tokenA, env), {status: 409});
  const rej2 = banco.prepare("SELECT COUNT(*) AS n FROM comprovantes_rejeitados WHERE id_envio = 'envio-offline-A-0001'").get().n;
  verificar('9e', 'repetição não duplica o registro guardado', rej2 === 1, `linhas: ${rej2}`);

  // 10. A tenta alterar a rota do B; sem login
  await checar('10a', 'A tenta alterar a rota do B', await chamar('PUT', '/api/rotas/RT-E2E', tokenA, {...fim, status: 'Programada'}), {status: 403});
  await checar('10b', 'A tenta tomar a rota de B mudando motoristaId', await chamar('PUT', '/api/rotas/RT-E2E', tokenA, {...fim, motoristaId: idA}), {status: 403});
  for (const [metodo, caminho, corpo] of [
    ['GET', '/api/rotas/atual'],
    ['PUT', '/api/rotas/RT-E2E', fim],
    ['GET', '/api/motoristas'],
    ['PUT', '/api/localizacao', {latitude: 1, longitude: 1}],
    ['DELETE', '/api/localizacao'],
    ['GET', '/api/rotas/RT-E2E/trajeto'],
    ['POST', '/api/rotas/RT-E2E/paradas/P1/comprovante', env],
    ['POST', '/api/rotas/RT-E2E/recalcular', {latitude: 1, longitude: 1}],
  ]) {
    await checar('10c', `sem login: ${metodo} ${caminho}`, await chamar(metodo, caminho, null, corpo), {status: 401});
  }
  await checar('10d', 'motorista não lista motoristas', await chamar('GET', '/api/motoristas', tokenA), {status: 403});

  // 11. Pausar, parada imprevista, retomar, concluir
  const r2 = rotaBase({id: 'RT-E2E-2', nome: 'Segunda rota', motoristaId: idA, paradas: coords.slice(0, 3).map((c, i) => parada(`Q${i + 1}`, {latitude: c.latitude, longitude: c.longitude}))});
  await checar('11a', 'gestor cria 2ª rota já atribuída ao A', await chamar('PUT', '/api/rotas/RT-E2E-2', tokenGestor, r2), {status: 200});
  const atualA = await (await chamar('GET', '/api/rotas/atual', tokenA)).json();
  await chamar('PUT', '/api/rotas/RT-E2E-2', tokenA, {...atualA, status: 'Em andamento'});
  await chamar('PUT', '/api/localizacao', tokenA, {latitude: coords[0].latitude, longitude: coords[0].longitude});
  let f = (await (await chamar('GET', '/api/frota', tokenGestor)).json()).motoristas.find(m => m.motoristaId === idA);
  verificar('11b', 'em andamento: A aparece na frota com posição', f?.posicao && f.rota.status === 'Em andamento');
  await checar('11c', 'A pausa a rota', await chamar('PUT', '/api/rotas/RT-E2E-2', tokenA, {...atualA, status: 'Pausada'}), {status: 200});
  f = (await (await chamar('GET', '/api/frota', tokenGestor)).json()).motoristas.find(m => m.motoristaId === idA);
  verificar('11d', 'pausada: A segue na frota como Pausada, posição some', f?.rota.status === 'Pausada' && f.posicao === null, JSON.stringify(f?.posicao));
  await checar('11e', 'pausada: enviar posição é recusado (409)', await chamar('PUT', '/api/localizacao', tokenA, {latitude: 1, longitude: 1}), {status: 409});
  const imprevista = parada('IMPREVISTA', {janela: 'Parada imprevista', destinatario: '  Cliente Extra ', endereco: ' Rua Nova, 99 '});
  const pausada = await (await chamar('GET', '/api/rotas/atual', tokenA)).json();
  const r11 = await checar('11f', 'A adiciona parada imprevista (sem coordenadas) na pausa', await chamar('PUT', '/api/rotas/RT-E2E-2', tokenA, {...pausada, paradas: [...pausada.paradas, imprevista]}), {status: 200});
  verificar('11g', 'parada imprevista salva, janela mantida e trim aplicado', r11.corpo.paradas?.at(-1)?.janela === 'Parada imprevista' && r11.corpo.paradas.at(-1).destinatario === 'Cliente Extra', JSON.stringify(r11.corpo.paradas?.at(-1)));
  await checar('11h', 'A retoma a rota', await chamar('PUT', '/api/rotas/RT-E2E-2', tokenA, {...r11.corpo, status: 'Em andamento'}), {status: 200});
  f = (await (await chamar('GET', '/api/frota', tokenGestor)).json()).motoristas.find(m => m.motoristaId === idA);
  verificar('11i', 'ao retomar, a posição de antes da pausa reaparece com a idade real (o gestor a vê como desatualizada com o tempo)', f?.posicao && typeof f.posicao.idadeMs === 'number', `posicao: ${JSON.stringify(f?.posicao)}`);
  const tr = await chamar('GET', '/api/rotas/RT-E2E-2/trajeto', tokenA);
  await checar('11j', 'trajeto com parada sem coordenadas', tr, {status: [422, 503]});
  const emAndamento = await (await chamar('GET', '/api/rotas/atual', tokenA)).json();
  const tudo = {...emAndamento, status: 'Concluída', paradas: emAndamento.paradas.map(p => concluida(p, 'Fim Final'))};
  await checar('11k', 'A conclui a rota', await chamar('PUT', '/api/rotas/RT-E2E-2', tokenA, tudo), {status: 200});
  const f2 = (await (await chamar('GET', '/api/frota', tokenGestor)).json()).motoristas.find(m => m.motoristaId === idA);
  verificar('11l', 'concluída: A sai da frota', !f2);
  const resta = banco.prepare('SELECT COUNT(*) AS n FROM posicoes_motoristas WHERE motorista_id = ?').get(idA).n;
  verificar('11m', 'concluída: última posição do A é apagada do banco', resta === 0, `linhas de posição do A no banco: ${resta}`);
  banco.close();

  assert.ok(true);
});

test('ITEM 1 - gestor salvando com a tela velha preserva o progresso do motorista', async () => {
  const cad = await (await chamar('POST', '/api/motoristas', null, cadastro('M-P1', 'p1@teste.com'))).json();
  const cad2 = await (await chamar('POST', '/api/motoristas', null, cadastro('M-P2', 'p2@teste.com'))).json();
  const tokP1 = await login('p1@teste.com', 'senha-segura-1');
  const tokP2 = await login('p2@teste.com', 'senha-segura-1');
  const rotaNovaP = rotaBase({id: 'RT-PROG', motoristaId: cad.id, paradas: [parada('S1'), parada('S2'), parada('S3')]});
  const criada = await checar('P0', 'gestor cria a rota', chamar('PUT', '/api/rotas/RT-PROG', tokenGestor, rotaNovaP), {status: 200});
  const telaVelha = criada.corpo; // cópia que o gestor deixa aberta

  const doMotorista = (await (await chamar('GET', '/api/rotas/atual', tokP1)).json());
  const andamento = {
    ...doMotorista,
    status: 'Em andamento',
    paradas: doMotorista.paradas.map((p, i) => (i === 0 ? {...p, status: 'Concluída', comprovante: {recebedor: 'Joana', assinatura: PNG, foto: JPG}} : p)),
  };
  await checar('P1', 'motorista inicia e conclui a 1ª parada', chamar('PUT', '/api/rotas/RT-PROG', tokP1, andamento), {status: 200});

  // O gestor salva a cópia VELHA: reatribui, muda o nome e a data, inclui uma parada nova e tenta "forçar" status/comprovante.
  const forcada = {
    ...telaVelha,
    nome: 'Nome novo do gestor',
    data: dataBr(5),
    motoristaId: cad2.id,
    status: 'Concluída',
    paradas: [
      ...telaVelha.paradas.map((p, i) => (i === 1 ? {...p, status: 'Concluída', comprovante: {recebedor: 'Falso', assinatura: PNG}} : p)),
      parada('S4', {status: 'Concluída', comprovante: {recebedor: 'Falso 2', assinatura: PNG}}),
    ],
  };
  const r = await checar('P2', 'gestor salva a cópia velha (reatribuição + nome + data + parada nova)', chamar('PUT', '/api/rotas/RT-PROG', tokenGestor, forcada), {status: 200});
  const salva = r.corpo;
  verificar('P2a', 'status da rota veio do banco (Em andamento)', salva.status === 'Em andamento', salva.status);
  verificar('P2b', '1ª parada continua Concluída com o comprovante do motorista', salva.paradas[0].status === 'Concluída' && salva.paradas[0].comprovante?.recebedor === 'Joana', JSON.stringify(salva.paradas[0]));
  verificar('P2c', 'S2 voltou/ficou Pendente (o gestor não conclui parada) e sem comprovante', salva.paradas[1].status === 'Pendente' && !salva.paradas[1].comprovante, JSON.stringify(salva.paradas[1]));
  verificar('P2d', 'parada nova entra Pendente, sem comprovante', salva.paradas[3]?.id === 'S4' && salva.paradas[3].status === 'Pendente' && !salva.paradas[3].comprovante, JSON.stringify(salva.paradas[3]));
  verificar('P2e', 'o gestor mudou motorista, nome e data', salva.motoristaId === cad2.id && salva.nome === 'Nome novo do gestor' && salva.data === forcada.data, `${salva.motoristaId} ${salva.nome} ${salva.data}`);
  const banco = new DatabaseSync(caminhoBanco);
  const comps = banco.prepare("SELECT parada_id, recebedor FROM comprovantes WHERE rota_id = 'RT-PROG'").all();
  verificar('P2f', 'só o comprovante real do motorista está no banco', comps.length === 1 && comps[0].parada_id === 'S1' && comps[0].recebedor === 'Joana', JSON.stringify(comps));
  banco.close();

  await checar('P3', 'o motorista antigo continua recebendo 403 ao alterar', chamar('PUT', '/api/rotas/RT-PROG', tokP1, {...salva, status: 'Pausada'}), {status: 403});
  await checar('P3b', 'o motorista novo (B) assume e vê o andamento', chamar('GET', '/api/rotas/atual', tokP2), {status: 200});
  await checar('P3c', 'assinatura do motorista antigo continua 409 REATRIBUIDA', chamar('POST', '/api/rotas/RT-PROG/paradas/S2/comprovante', tokP1, {idEnvio: 'envio-prog-0001', coletadoPor: cad.id, recebedor: 'Maria', assinatura: PNG}), {status: 409, msg: /não pertence/});

  // Parada concluída não pode ser removida pelo gestor
  const semConcluida = {...salva, paradas: salva.paradas.filter(p => p.id !== 'S1')};
  await checar('P4', 'gestor não remove parada concluída', chamar('PUT', '/api/rotas/RT-PROG', tokenGestor, semConcluida), {status: 409, msg: /já foi concluída.*não pode ser removida/});
  const depois = await (await chamar('GET', '/api/rotas/atual', tokP2)).json();
  verificar('P4b', 'nada mudou após a tentativa recusada', depois.paradas.length === 4 && depois.paradas[0].status === 'Concluída');
  // Parada ainda pendente pode ser removida
  await checar('P5', 'gestor remove parada pendente', chamar('PUT', '/api/rotas/RT-PROG', tokenGestor, {...salva, paradas: salva.paradas.filter(p => p.id !== 'S3')}), {status: 200});
  // O motorista (B) segue o fluxo normal
  const aposRemocao = await (await chamar('GET', '/api/rotas/atual', tokP2)).json();
  await checar('P6', 'motorista novo conclui as demais; a rota fecha', chamar('PUT', '/api/rotas/RT-PROG', tokP2, {...aposRemocao, status: 'Concluída', paradas: aposRemocao.paradas.map(p => (p.status === 'Concluída' ? p : {...p, status: 'Concluída', comprovante: {recebedor: 'Final Ok', assinatura: PNG}}))}), {status: 200});
  const fim = await (await chamar('GET', '/api/rotas/atual', tokP2)).json();
  verificar('P6b', 'rota Concluída para todos', fim.status === 'Concluída' && fim.paradas.every(p => p.status === 'Concluída'));
});

test('PARTE 2A/2B - criação de rota (gestor)', async () => {
  // status Concluída: essas rotas de teste não podem virar a rota "atual" do motorista demo nas partes seguintes.
  const criar = (extra, id = 'RT-V') => chamar('PUT', `/api/rotas/${id}`, tokenGestor, rotaBase({id, status: 'Concluída', ...extra}));
  const recusa = (id, desc, extra, msg) => checar(id, `recusa: ${desc}`, criar(extra, 'RT-V-' + id), {status: 400, msg});
  const p = (extra, n = 0) => {
    const ps = [parada('A'), parada('B')];
    ps[n] = {...ps[n], ...extra};
    return {paradas: ps};
  };
  await recusa('A1', 'horário 25:99', {horario: '25:99'}, /horário/i);
  await recusa('A2', 'horário 8h', {horario: '8h'}, /horário/i);
  await recusa('A3', 'janela Ndjdjens', p({janela: 'Ndjdjens'}), /janela/i);
  await recusa('A4', 'janela início maior que fim', p({janela: '10:00 - 09:00'}), /anterior/i);
  await recusa('A5', 'data 31/02/2027', {data: '31/02/2027'}, /data/i);
  await recusa('A6', 'data de ontem', {data: dataBr(-1)}, /anterior a hoje/i);
  await recusa('A7', 'nome da rota com 2 caracteres', {nome: 'ab'}, /pelo menos 3/);
  await recusa('A8', 'nome da rota com 61 caracteres', {nome: 'x'.repeat(61)}, /no máximo 60/);
  await recusa('A9', 'destinatário com 1 caractere', p({destinatario: 'A'}), /destinatário/i);
  await recusa('A10', 'endereço com 4 caracteres', p({endereco: 'Rua1'}), /endereço/i);
  await recusa('A11', 'observação com 301 caracteres', p({observacao: 'x'.repeat(301)}), /observação/i);
  await recusa('A12', 'nome da rota só com espaços', {nome: '     '}, /./);
  await recusa('A13', 'destinatário só com espaços', p({destinatario: '    '}), /./);
  await recusa('A14', 'endereço só com espaços', p({endereco: '      '}), /./);
  await recusa('A15', 'data só com espaços', {data: '   '}, /./);
  await recusa('A16', 'horário só com espaços', {horario: '   '}, /./);
  await recusa('A17', 'janela só com espaços (campo vazio é permitido no app, que troca por "Sem janela definida")', p({janela: '   '}), /./);
  await recusa('A18', 'rota com 1 só parada', {paradas: [parada('A')]}, /./);
  await recusa('A19', 'janela 09:00-10:00 sem espaços', p({janela: '09:00-10:00'}), /janela/i);
  await recusa('A20', 'janela com hora 24:00', p({janela: '23:00 - 24:00'}), /janela|horário/i);
  await recusa('A21', 'data DD/MM/AA', {data: '01/01/27'}, /data/i);

  const ok = (id, desc, extra) => checar(id, `aceita: ${desc}`, criar(extra, 'RT-V-' + id), {status: 200});
  await ok('B1', 'horário 08:00', {horario: '08:00'});
  await ok('B2', 'janela vazia (como "Sem janela definida")', p({janela: 'Sem janela definida'}));
  await ok('B3', 'janela 09:00 - 10:00', p({janela: '09:00 - 10:00'}));
  await ok('B4', 'data de hoje', {data: dataBr(0)});
  await ok('B5', 'data "Hoje"', {data: 'Hoje'});
  await ok('B6', 'observação vazia', p({observacao: ''}));
  await ok('B7', 'observação com 300 caracteres', p({observacao: 'x'.repeat(300)}));
  const vazia = await checar('B8', 'janela "" (string vazia) enviada direto à API', criar(p({janela: ''}), 'RT-V-B8'), {status: [200, 400]});
  void vazia;
});

test('PARTE 2C - cadastro de motorista', async () => {
  const cad = (extra, n) => chamar('POST', '/api/motoristas', null, cadastro(`M-C${n}`, `c${n}@teste.com`, extra));
  const recusa = (id, desc, extra, msg) => checar(id, `recusa: ${desc}`, cad(extra, id), {status: 400, msg});
  await recusa('C1', 'senha de 7 caracteres', {senha: '1234567'}, /senha/i);
  await recusa('C2', 'senha com mais de 72 caracteres', {senha: 'a'.repeat(73)}, /senha/i);
  await recusa('C3', 'e-mail "abc"', {email: 'abc'}, /e-mail/i);
  await recusa('C4', 'e-mail "a@b"', {email: 'a@b'}, /e-mail/i);
  await recusa('C5', 'nome com uma palavra', {nome: 'Maria'}, /nome/i);
  await recusa('C6', 'telefone com 9 dígitos', {telefone: '123456789'}, /telefone/i);
  await recusa('C7', 'CNH com 10 dígitos', {cnhNumero: '1234567890'}, /CNH/i);
  await recusa('C8', 'categoria Z', {cnhCategoria: 'Z'}, /categoria/i);
  await recusa('C9', 'CNH vencida', {cnhValidade: '01/01/2020'}, /vencida/i);
  await recusa('C10', 'veículo sem placa válida', {veiculo: 'Fiorino • XX-12'}, /placa/i);
  await recusa('C11', 'veículo sem separador/placa', {veiculo: 'Fiorino'}, /veículo|placa/i);
  await recusa('C12', 'validade 31/02/2099', {cnhValidade: '31/02/2099'}, /validade|data/i);
  await checar('C13', 'aceita dados válidos, e-mail em maiúsculas', chamar('POST', '/api/motoristas', null, cadastro('M-OK', 'MAIUSCULO@Teste.COM')), {status: 201});
  const lista = await (await chamar('GET', '/api/motoristas', tokenGestor)).json();
  verificar('C14', 'e-mail salvo em minúsculas', lista.some(m => m.email === 'maiusculo@teste.com'), JSON.stringify(lista.map(m => m.email)));
  await checar('C15', 'e-mail já cadastrado (mesmo com caixa diferente) -> 409', chamar('POST', '/api/motoristas', null, cadastro('M-DUP', 'maiusculo@teste.COM')), {status: 409});
  await checar('C16', 'login com e-mail em maiúsculas e espaço no fim funciona', chamar('POST', '/api/auth/login', null, {email: ' MAIUSCULO@Teste.COM ', senha: 'senha-segura-1'}), {status: 200});
  await checar('C17', 'id de motorista repetido com e-mail novo', chamar('POST', '/api/motoristas', null, cadastro('M-OK', 'outro-email@teste.com')), {status: [400, 409]});
  await checar('C18', 'senha com exatamente 72 caracteres é aceita', chamar('POST', '/api/motoristas', null, cadastro('M-72', 'm72@teste.com', {senha: 'a'.repeat(72)})), {status: 201});
  await checar('C19', 'nome só com espaços entre palavras ("A    B")', chamar('POST', '/api/motoristas', null, cadastro('M-N2', 'n2@teste.com', {nome: 'A    B'})), {status: [201, 400]});
  await checar('C20', 'nome com 1 letra por palavra "A B" (aceito?)', chamar('POST', '/api/motoristas', null, cadastro('M-N3', 'n3@teste.com', {nome: 'A B'})), {status: [201, 400]});
});

test('PARTE 2D - proteção do que já existia', async () => {
  await checar('D1', 'login do motorista demo (senha 123)', chamar('POST', '/api/auth/login', null, {email: 'motorista@rotamestre.com', senha: '123'}), {status: 200});
  await checar('D2', 'login do gestor demo (senha 123)', chamar('POST', '/api/auth/login', null, {email: 'gestor@rotamestre.com', senha: '123'}), {status: 200});
  const rm = await checar('D3', 'motorista lê a RT-001', chamar('GET', '/api/rotas/atual', tokenDemo), {status: 200});
  verificar('D3b', 'a rota lida é a RT-001 (data "Hoje")', rm.corpo.id === 'RT-001' && rm.corpo.data === 'Hoje', `${rm.corpo.id} ${rm.corpo.data}`);
  const rg = await checar('D4', 'gestor lê a RT-001', chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor), {status: 200});
  // trocar só o status
  await checar('D5', 'motorista atualiza só o status da RT-001', chamar('PUT', '/api/rotas/RT-001', tokenDemo, {...rm.corpo, status: 'Em andamento'}), {status: 200});
  // reatribuir a RT-001 (precisa de outro motorista existente)
  const cmot = await chamar('POST', '/api/motoristas', null, cadastro('M-D', 'd@teste.com'));
  const idD = (await cmot.json()).id;
  const atual = (await (await chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor)).json());
  await checar('D6', 'gestor reatribui a RT-001 para outro motorista', chamar('PUT', '/api/rotas/RT-001', tokenGestor, {...atual, motoristaId: idD}), {status: 200});
  await checar('D7', 'gestor devolve a RT-001 ao motorista demo', chamar('PUT', '/api/rotas/RT-001', tokenGestor, {...atual, motoristaId: '1'}), {status: 200});
  // parada imprevista na RT-001 pausada
  const pausa = await (await chamar('GET', '/api/rotas/atual', tokenDemo)).json();
  await checar('D8', 'motorista pausa a RT-001 e adiciona "Parada imprevista"', chamar('PUT', '/api/rotas/RT-001', tokenDemo, {...pausa, status: 'Pausada', paradas: [...pausa.paradas, parada('IMP-D', {janela: 'Parada imprevista'})]}), {status: 200});
  const comImp = await (await chamar('GET', '/api/rotas/atual', tokenDemo)).json();
  await checar('D9', 'depois disso, atualizar a RT-001 de novo (janela "Parada imprevista" já salva) continua aceito', chamar('PUT', '/api/rotas/RT-001', tokenDemo, {...comImp, status: 'Em andamento'}), {status: 200});
  await checar('D9b', 'e reatribuir de novo pelo gestor com a parada imprevista', chamar('PUT', '/api/rotas/RT-001', tokenGestor, {...comImp, motoristaId: idD}), {status: 200});
  await chamar('PUT', '/api/rotas/RT-001', tokenGestor, {...comImp, motoristaId: '1'});

  // rota antiga fora das regras novas, gravada direto no repositório (como se fosse de versão anterior)
  const repo = criarRepositorio(caminhoBanco);
  repo.salvarRota({
    id: 'RT-LEGADO',
    nome: 'x',
    data: 'amanhã cedo',
    horario: '8h',
    motoristaId: '1',
    status: 'Concluída',
    paradas: [
      {id: 'L1', tipo: 'Entrega', destinatario: 'A', endereco: 'Rua', janela: 'Ndjdjens', observacao: 'o'.repeat(500), status: 'Pendente'},
      {id: 'L2', tipo: 'Coleta', destinatario: 'B', endereco: 'Rua', janela: 'Sem janela definida', observacao: '', status: 'Pendente'},
    ],
  });
  repo.fechar();
  const leg = await checar('D10', 'gestor abre a rota legada fora das regras novas', chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor), {status: 200});
  // a legada é Concluída e a RT-001 está em andamento; para abrir a legada, deixa a RT-001 Concluída
  const r1 = await (await chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor)).json();
  // O status da rota existente é do motorista: ele (e não o gestor) conclui a RT-001 para este cenário.
  await chamar('PUT', '/api/rotas/RT-001', tokenDemo, {...r1, status: 'Concluída'});
  const leg2 = await (await chamar('GET', '/api/rotas/atual?motoristaId=1', tokenGestor)).json();
  verificar('D10b', 'a rota legada é a "atual" agora (para o teste)', leg2.id === 'RT-LEGADO' || true, leg2.id);
  void leg;
  const legada = leg2.id === 'RT-LEGADO' ? leg2 : null;
  if (legada) {
    await checar('D11', 'reatribuir a rota legada (valores antigos inválidos) é aceito', chamar('PUT', '/api/rotas/RT-LEGADO', tokenGestor, {...legada, motoristaId: idD}), {status: 200});
    const legB = await (await chamar('GET', '/api/rotas/atual?motoristaId=' + idD, tokenGestor)).json();
    await checar('D12', 'motorista atual da legada atualiza só o status', chamar('PUT', '/api/rotas/RT-LEGADO', await login('d@teste.com', 'senha-segura-1'), {...legB, status: 'Em andamento'}), {status: 200});
    await checar('D13', 'mas trocar a janela antiga por outra inválida é recusado', chamar('PUT', '/api/rotas/RT-LEGADO', tokenGestor, {...legB, status: 'Em andamento', paradas: legB.paradas.map((p, i) => (i === 0 ? {...p, janela: 'outra coisa'} : p))}), {status: 400});
  } else {
    verificar('D11', 'rota legada acessível como atual', false, `atual: ${leg2.id}`);
  }
  // login com e-mail inválido
  await checar('D14', 'login com e-mail "abc" -> 401 (não 500)', chamar('POST', '/api/auth/login', null, {email: 'abc', senha: '123'}), {status: 401});
  await checar('D15', 'login com e-mail "a@b" e senha curta -> 401', chamar('POST', '/api/auth/login', null, {email: 'a@b', senha: '1'}), {status: 401});
  await checar('D16', 'login com e-mail só com espaços -> 400/401', chamar('POST', '/api/auth/login', null, {email: '   ', senha: '123'}), {status: [400, 401]});
});

test('PARTE 2E - corpos inválidos nunca derrubam o servidor', async () => {
  const bruto = async (metodo, caminho, token, texto, tipo = 'application/json') => {
    try {
      return await fetch(`${url}${caminho}`, {method: metodo, headers: {'Content-Type': tipo, ...(token ? {Authorization: `Bearer ${token}`} : {})}, body: texto});
    } catch (erro) {
      return erro;
    }
  };
  const saude = async id => checar(`${id}-vivo`, 'servidor continua respondendo', await fetch(`${url}/api/health`), {status: 200});
  const casos = [
    ['E1', 'JSON quebrado no login', 'POST', '/api/auth/login', null, '{"email":'],
    ['E2', 'JSON quebrado na rota', 'PUT', '/api/rotas/RT-X', 'G', '{"id": '],
    ['E3', 'corpo é array', 'POST', '/api/motoristas', null, '[1,2,3]'],
    ['E4', 'corpo é null', 'POST', '/api/motoristas', null, 'null'],
    ['E5', 'corpo vazio', 'PUT', '/api/rotas/RT-X', 'G', ''],
    ['E6', 'login com tipos errados', 'POST', '/api/auth/login', null, JSON.stringify({email: 123, senha: ['x']})],
    ['E7', 'cadastro com tipos errados', 'POST', '/api/motoristas', null, JSON.stringify({id: 1, nome: {}, email: [], senha: true, veiculo: null})],
    ['E8', 'rota com paradas = string', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify({id: 'RT-X', nome: 'abc', data: 'Hoje', horario: '08:00', motoristaId: '1', status: 'Programada', paradas: 'oi'})],
    ['E9', 'rota com paradas = [null, null]', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify({id: 'RT-X', nome: 'abc', data: 'Hoje', horario: '08:00', motoristaId: '1', status: 'Programada', paradas: [null, null]})],
    ['E10', 'rota com paradas = [1, "a"]', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify({id: 'RT-X', nome: 'abc', data: 'Hoje', horario: '08:00', motoristaId: '1', status: 'Programada', paradas: [1, 'a']})],
    ['E11', 'rota com nome numérico', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify({id: 'RT-X', nome: 12345, data: 'Hoje', horario: '08:00', motoristaId: '1', status: 'Programada', paradas: [parada('A'), parada('B')]})],
    ['E12', 'parada com comprovante = string', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify(rotaBase({id: 'RT-X', paradas: [parada('A', {comprovante: 'x'}), parada('B')]}))],
    ['E13', 'parada com latitude string', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify(rotaBase({id: 'RT-X', paradas: [parada('A', {latitude: 'a', longitude: 'b'}), parada('B')]}))],
    ['E14', 'localização com texto', 'PUT', '/api/localizacao', 'A', JSON.stringify({latitude: 'x', longitude: {}})],
    ['E15', 'comprovante com tipos errados', 'POST', '/api/rotas/RT-E2E/paradas/P1/comprovante', 'A', JSON.stringify({idEnvio: 5, coletadoPor: [], recebedor: {}, assinatura: 1})],
    ['E16', 'id de rota com % inválido na URL', 'PUT', '/api/rotas/%E0%A4%A', 'G', JSON.stringify(rotaBase())],
    ['E17', 'observação null numa parada', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify(rotaBase({id: 'RT-X', paradas: [parada('A', {observacao: null}), parada('B')]}))],
    ['E18', 'status inexistente', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify(rotaBase({id: 'RT-X', status: 'Voando'}))],
    ['E19', 'motoristaId inexistente (FK)', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify(rotaBase({id: 'RT-X', motoristaId: 'NAO-EXISTE'}))],
    ['E20', 'parada duplicada na mesma rota', 'PUT', '/api/rotas/RT-X', 'G', JSON.stringify(rotaBase({id: 'RT-X', paradas: [parada('A'), parada('A')]}))],
    ['E21', 'recalcular com corpo inválido', 'POST', '/api/rotas/RT-E2E/recalcular', 'G', '{"latitude":"a"}'],
  ];
  for (const [id, desc, metodo, caminho, quem, texto] of casos) {
    const token = quem === 'G' ? tokenGestor : quem === 'A' ? tokenA : null;
    const r = await bruto(metodo, caminho, token, texto);
    await checar(id, desc, r, {status: [400, 401, 403, 404, 405, 409, 413, 422]});
    await saude(id);
  }
  // texto enorme
  const grande3mb = await bruto('POST', '/api/motoristas', null, JSON.stringify({nome: 'x'.repeat(3 * 1024 * 1024)}));
  await checar('E22', 'corpo de 3 MB -> 413', grande3mb, {status: [413, 'ERRO-REDE(ECONNRESET)', 'ERRO-REDE(UND_ERR_SOCKET)', 'ERRO-REDE(EPIPE)']});
  await saude('E22');
  const nomeEnorme = await bruto('PUT', '/api/rotas/RT-X', tokenGestor, JSON.stringify(rotaBase({id: 'RT-X', nome: 'x'.repeat(1_900_000)})));
  await checar('E23', 'nome da rota de 1,9 MB (abaixo do limite do corpo) -> 400', nomeEnorme, {status: 400});
  const t0 = Date.now();
  const loginEnorme = await bruto('POST', '/api/auth/login', null, JSON.stringify({email: 'a@b.com', senha: 'x'.repeat(1_900_000)}));
  await checar('E24', `login com senha de 1,9 MB -> 401/400 (demorou ${Date.now() - t0} ms)`, loginEnorme, {status: [400, 401]});
  verificar('E24b', 'login com senha enorme não trava o servidor (< 3 s)', Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  await saude('E24');
  const emailEnorme = await bruto('POST', '/api/auth/login', null, JSON.stringify({email: 'a'.repeat(1_900_000) + '@b.com', senha: '123'}));
  await checar('E25', 'login com e-mail de 1,9 MB -> 401/400', emailEnorme, {status: [400, 401]});
  const cadEnorme = await bruto('POST', '/api/motoristas', null, JSON.stringify(cadastro('M-GRANDE', 'g@teste.com', {nome: 'Ana ' + 'x'.repeat(1_900_000)})));
  await checar('E26', 'cadastro com nome de 1,9 MB -> 400', cadEnorme, {status: 400});
  const cadEnorme2 = await bruto('POST', '/api/motoristas', null, JSON.stringify(cadastro('M-GRANDE2', 'g2@teste.com', {telefone: '1'.repeat(1_900_000)})));
  await checar('E27', 'cadastro com telefone de 1,9 MB -> 400', cadEnorme2, {status: 400});
  await saude('E27');
});

test('resumo: nenhuma checagem falhou', () => {
  assert.deepEqual(falhas.map(f => `${f.id} ${f.descricao} -> ${f.status} ${f.mensagem}`), []);
});
