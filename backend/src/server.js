const http = require('node:http');
const crypto = require('node:crypto');
const path = require('node:path');
const {Buffer} = require('node:buffer');
const {URL} = require('node:url');
const bcrypt = require('bcryptjs');
const {
  criarServicoAutenticacao,
  validarSegredoJwt,
  validarValidadeToken,
} = require('./autenticacao');
const {criarRepositorio} = require('./database');
const V = require('./validacao');
const {criarServicoRoteamento, hashDosPontos} = require('./roteamento');
const {criarServicoGeocodificacao} = require('./geocodificacao');
const {criarServicoOtimizacao} = require('./otimizacao');
const {carregarLimites, criarIndiceDeLimites} = require('./limites');
const {criarChatTempoReal} = require('./chatTempoReal');

const TIPOS_PARADA = new Set(['Coleta', 'Entrega']);
const STATUS_PARADA = new Set([
  'Pendente',
  'Em andamento',
  'Concluída',
  'Não realizada',
]);
const STATUS_ROTA = new Set([
  'Programada',
  'Em andamento',
  'Pausada',
  'Concluída',
]);

function textoValido(valor) {
  return typeof valor === 'string' && valor.trim().length > 0;
}

const CATEGORIAS_CNH = new Set(['A', 'B', 'C', 'D', 'E', 'AB', 'AC', 'AD', 'AE']);

function somenteDigitos(valor) {
  return typeof valor === 'string' ? valor.replace(/\D/g, '') : '';
}

function dataIsoValida(valor) {
  const partes = typeof valor === 'string' && valor.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!partes) {
    return null;
  }
  const [, dia, mes, ano] = partes;
  const data = new Date(Date.UTC(Number(ano), Number(mes) - 1, Number(dia)));
  const existe =
    data.getUTCFullYear() === Number(ano) &&
    data.getUTCMonth() === Number(mes) - 1 &&
    data.getUTCDate() === Number(dia);
  return existe ? `${ano}-${mes}-${dia}` : null;
}

const ID_MAX_CARACTERES = 64;

function validarCadastroMotorista(dados) {
  if (!dados || ![dados.nome, dados.email, dados.senha, dados.veiculo].every(textoValido)) {
    return {erro: 'Dados obrigatórios faltando.'};
  }
  // O identificador é opcional: sem ele, o servidor gera um. Se vier, precisa ser um texto curto.
  let id;
  if (dados.id === undefined || dados.id === null) {
    id = `M-${crypto.randomUUID()}`;
  } else if (typeof dados.id !== 'string' || dados.id.trim() === '' || dados.id.trim().length > ID_MAX_CARACTERES) {
    return {erro: `Identificador inválido: use um texto de 1 a ${ID_MAX_CARACTERES} caracteres.`};
  } else {
    id = dados.id.trim();
  }
  const erroCampo =
    V.validarEmail(dados.email) ||
    V.validarSenhaDeCadastro(dados.senha) ||
    V.validarNomeCompleto(dados.nome) ||
    V.validarVeiculo(dados.veiculo);
  if (erroCampo) {
    return {erro: erroCampo};
  }
  const telefone = somenteDigitos(dados.telefone);
  if (telefone.length < 10 || telefone.length > 11) {
    return {erro: 'Telefone inválido.'};
  }
  const cnhNumero = somenteDigitos(dados.cnhNumero);
  if (cnhNumero.length !== 11) {
    return {erro: 'Número da CNH deve ter 11 dígitos.'};
  }
  const cnhCategoria = typeof dados.cnhCategoria === 'string' ? dados.cnhCategoria.trim().toUpperCase() : '';
  if (!CATEGORIAS_CNH.has(cnhCategoria)) {
    return {erro: 'Categoria da CNH inválida.'};
  }
  const cnhValidade = dataIsoValida(dados.cnhValidade);
  if (!cnhValidade) {
    return {erro: 'Data de validade da CNH inválida.'};
  }
  const erroValidade = V.validarValidadeCnh(dados.cnhValidade);
  if (erroValidade) {
    return {erro: erroValidade};
  }
  const email = dados.email.trim().toLowerCase();
  const nome = dados.nome.trim().replace(/\s+/g, ' ');
  const veiculo = dados.veiculo.trim();
  return {motorista: {...dados, id, nome, email, veiculo, telefone, cnhNumero, cnhCategoria, cnhValidade}};
}

const ASSINATURA_MAX_BYTES = 512 * 1024;
const FOTO_MAX_BYTES = 512 * 1024;
const CORPO_MAX_BYTES = 2 * 1024 * 1024;

function fotoValida(foto) {
  return (
    typeof foto === 'string' &&
    /^data:image\/(jpeg|png);base64,/.test(foto) &&
    foto.length <= FOTO_MAX_BYTES
  );
}

function comprovanteValido(comprovante, status) {
  if (!comprovante || !textoValido(comprovante.recebedor)) {
    return false;
  }
  if (comprovante.assinatura === undefined) {
    return comprovante.foto === undefined;
  }
  // Comprovante novo (com assinatura): o nome do recebedor segue a regra de tamanho.
  if (V.validarTamanho(comprovante.recebedor, V.LIMITES.recebedor, 'o nome do recebedor')) {
    return false;
  }
  comprovante.recebedor = comprovante.recebedor.trim();
  return (
    status === 'Concluída' &&
    typeof comprovante.assinatura === 'string' &&
    comprovante.assinatura.startsWith('data:image/png;base64,') &&
    comprovante.assinatura.length <= ASSINATURA_MAX_BYTES &&
    (comprovante.foto === undefined || fotoValida(comprovante.foto))
  );
}

const ID_DE_ENVIO = /^[A-Za-z0-9_-]{8,80}$/;

/** Corpo do envio de um comprovante coletado sem rede (POST .../paradas/:id/comprovante). */
function validarEnvioDeComprovante(corpo) {
  if (!corpo || typeof corpo !== 'object') {
    return 'Envio inválido.';
  }
  if (typeof corpo.idEnvio !== 'string' || !ID_DE_ENVIO.test(corpo.idEnvio)) {
    return 'Identificador de envio inválido.';
  }
  if (typeof corpo.coletadoPor !== 'string' || corpo.coletadoPor.length === 0 || corpo.coletadoPor.length > 80) {
    return 'Informe a conta que coletou a assinatura.';
  }
  const erroRecebedor = V.validarTamanho(corpo.recebedor, V.LIMITES.recebedor, 'o nome do recebedor');
  if (erroRecebedor) {
    return erroRecebedor;
  }
  corpo.recebedor = corpo.recebedor.trim();
  if (
    typeof corpo.assinatura !== 'string' ||
    !corpo.assinatura.startsWith('data:image/png;base64,') ||
    corpo.assinatura.length > ASSINATURA_MAX_BYTES
  ) {
    return 'Assinatura inválida: use PNG de até 512 KB.';
  }
  if (corpo.foto !== undefined && !fotoValida(corpo.foto)) {
    return 'Foto inválida: use JPEG ou PNG de até 512 KB.';
  }
  if (corpo.coletadoEm !== undefined && !Number.isFinite(corpo.coletadoEm)) {
    return 'Hora da coleta inválida.';
  }
  return null;
}

function coordenadasValidas({latitude, longitude}) {
  if (latitude === undefined && longitude === undefined) {
    return true;
  }
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

function posicaoValida(corpo) {
  return (
    corpo !== null &&
    typeof corpo === 'object' &&
    Number.isFinite(corpo.latitude) &&
    Number.isFinite(corpo.longitude) &&
    Math.abs(corpo.latitude) <= 90 &&
    Math.abs(corpo.longitude) <= 180
  );
}

// Paradas que ainda faltam: o recálculo nunca passa por uma parada concluída ou não realizada.
const STATUS_PARADA_ENCERRADA = new Set(['Concluída', 'Não realizada']);

// Posição do motorista (US03.04): só a última é guardada. Leituras de mais de 10 min atrás não valem.
const IDADE_MAXIMA_DA_LEITURA_MS = 10 * 60 * 1000;
const TOLERANCIA_DE_RELOGIO_MS = 2 * 60 * 1000;
// Posição que ninguém atualiza some depois de 12 h.
const RETENCAO_DA_POSICAO_MS = 12 * 60 * 60 * 1000;

function validarPosicaoCompartilhada(corpo, agora) {
  if (!posicaoValida(corpo)) {
    return {erro: 'Informe a posição atual (latitude e longitude válidas).'};
  }
  const {precisaoM} = corpo;
  if (precisaoM !== undefined && precisaoM !== null && !(Number.isFinite(precisaoM) && precisaoM >= 0 && precisaoM <= 100000)) {
    return {erro: 'Precisão inválida.'};
  }
  let registradaEm = agora;
  if (corpo.registradaEm !== undefined) {
    if (!Number.isFinite(corpo.registradaEm)) {
      return {erro: 'Hora da leitura inválida.'};
    }
    if (corpo.registradaEm < agora - IDADE_MAXIMA_DA_LEITURA_MS) {
      return {erro: 'Leitura antiga demais para ser mostrada como posição atual.'};
    }
    registradaEm = Math.min(corpo.registradaEm, agora + TOLERANCIA_DE_RELOGIO_MS);
  }
  return {
    posicao: {latitude: corpo.latitude, longitude: corpo.longitude, precisaoM: precisaoM ?? null, registradaEm},
  };
}

const TAMANHO_MAXIMO_DO_NOME_DO_CONTATO = 60;
const TAMANHO_MAXIMO_DA_RELACAO = 30;

/** Valida o corpo de POST /api/contatos-emergencia. O telefone vira só dígitos (10 ou 11). */
function validarContatoDeEmergencia(corpo) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) {
    return {erro: 'Informe o contato.'};
  }
  const nome = typeof corpo.nome === 'string' ? corpo.nome.trim() : '';
  if (nome.length < 1 || nome.length > TAMANHO_MAXIMO_DO_NOME_DO_CONTATO) {
    return {erro: `Informe o nome do contato (1 a ${TAMANHO_MAXIMO_DO_NOME_DO_CONTATO} caracteres).`};
  }
  const telefone = typeof corpo.telefone === 'string' ? corpo.telefone.replace(/\D/g, '') : '';
  if (telefone.length !== 10 && telefone.length !== 11) {
    return {erro: 'Informe o telefone com DDD (10 ou 11 dígitos).'};
  }
  let relacao = null;
  if (corpo.relacao !== undefined && corpo.relacao !== null) {
    if (typeof corpo.relacao !== 'string') {
      return {erro: 'A relação deve ser um texto.'};
    }
    relacao = corpo.relacao.trim() === '' ? null : corpo.relacao.trim();
    if (relacao !== null && relacao.length > TAMANHO_MAXIMO_DA_RELACAO) {
      return {erro: `A relação deve ter no máximo ${TAMANHO_MAXIMO_DA_RELACAO} caracteres.`};
    }
  }
  return {contato: {nome, telefone, relacao}};
}

/** Valida o corpo de POST /api/panico. Sem coordenadas o servidor usa a última posição conhecida do motorista. */
function validarAlertaDePanico(corpo, agora) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) {
    return {erro: 'Informe o alerta.'};
  }
  const idEnvio = typeof corpo.idEnvio === 'string' ? corpo.idEnvio.trim() : '';
  if (idEnvio.length < 1 || idEnvio.length > 100) {
    return {erro: 'Informe o identificador do envio (idEnvio).'};
  }
  const temLatitude = corpo.latitude !== undefined && corpo.latitude !== null;
  const temLongitude = corpo.longitude !== undefined && corpo.longitude !== null;
  if (temLatitude !== temLongitude || (temLatitude && !posicaoValida(corpo))) {
    return {erro: 'Informe a posição com latitude e longitude válidas.'};
  }
  // A hora do disparo vem do aparelho (o envio pode acontecer bem depois, sem rede); fora de um intervalo
  // razoável vale a hora do servidor.
  const noIntervalo =
    Number.isFinite(corpo.criadoEm) && corpo.criadoEm >= agora - 24 * 60 * 60 * 1000 && corpo.criadoEm <= agora + 5 * 60 * 1000;
  return {
    alerta: {
      idEnvio,
      latitude: temLatitude ? corpo.latitude : null,
      longitude: temLongitude ? corpo.longitude : null,
      criadoEm: noIntervalo ? corpo.criadoEm : agora,
    },
  };
}

const TAMANHO_MAXIMO_DA_MENSAGEM = 500;
/** Foto do chat: o app comprime (JPEG, até 1024 px) antes de enviar; o servidor só confere tipo e tamanho. */
const FOTO_DO_CHAT_MAX_BYTES = 400 * 1024;
const FOTO_DO_CHAT_DATA_URI = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;

/** Valida a foto (data URI JPEG). Devolve {erro, status} (400 tipo inválido, 413 grande demais) ou {imagem: Buffer}. */
function validarFotoDoChat(imagem) {
  const corresponde = typeof imagem === 'string' ? FOTO_DO_CHAT_DATA_URI.exec(imagem) : null;
  if (!corresponde) {
    return {erro: 'Envie a foto como imagem JPEG (data:image/jpeg;base64,...).', status: 400};
  }
  const base64 = corresponde[1];
  if (base64.length % 4 !== 0) {
    return {erro: 'A foto está corrompida.', status: 400};
  }
  const preenchimento = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  if ((base64.length / 4) * 3 - preenchimento > FOTO_DO_CHAT_MAX_BYTES) {
    return {erro: `A foto deve ter no máximo ${FOTO_DO_CHAT_MAX_BYTES / 1024} KB.`, status: 413};
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return {erro: 'O arquivo enviado não é uma imagem JPEG válida.', status: 400};
  }
  return {imagem: bytes};
}

/** Valida o corpo de POST /api/chat. Devolve {erro} ou {mensagem: {tipo, texto | latitude, longitude}}. */
function validarMensagemDoChat(corpo) {
  if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) {
    return {erro: 'Informe a mensagem.'};
  }
  const tipo = corpo.tipo ?? 'texto';
  if (tipo === 'foto') {
    const {erro, status, imagem} = validarFotoDoChat(corpo.imagem);
    return erro ? {erro, status} : {mensagem: {tipo, imagem, imagemTipo: 'image/jpeg'}};
  }
  if (tipo === 'localizacao') {
    if (!posicaoValida(corpo)) {
      return {erro: 'Informe a localização (latitude e longitude válidas).'};
    }
    return {mensagem: {tipo, latitude: corpo.latitude, longitude: corpo.longitude}};
  }
  if (tipo !== 'texto') {
    return {erro: 'Tipo de mensagem inválido. Use "texto", "localizacao" ou "foto".'};
  }
  if (typeof corpo.texto !== 'string' || corpo.texto.trim().length === 0) {
    return {erro: 'Escreva a mensagem.'};
  }
  const texto = corpo.texto.trim();
  if (texto.length > TAMANHO_MAXIMO_DA_MENSAGEM) {
    return {erro: `A mensagem deve ter no máximo ${TAMANHO_MAXIMO_DA_MENSAGEM} caracteres.`};
  }
  return {mensagem: {tipo, texto}};
}

function temLocalizacao(parada) {
  return parada.latitude !== undefined && parada.longitude !== undefined;
}

/**
 * Valida a rota recebida. `existente` é a rota já salva (ou null na criação). As regras de formato valem para o
 * que é novo ou mudou: valores antigos já gravados (ex.: data "Hoje", janela "Parada imprevista") continuam
 * podendo ser salvos sem alteração, porque o app reenvia a rota inteira a cada atualização.
 */
function validarRota(rota, existente = null) {
  if (!rota) {
    return 'Informe os dados da rota.';
  }
  if (!textoValido(rota.id)) {
    return 'Informe o código da rota.';
  }
  if (!textoValido(rota.nome)) {
    return 'Informe o nome da rota.';
  }
  if (!textoValido(rota.data)) {
    return 'Informe a data da rota.';
  }
  if (!textoValido(rota.horario)) {
    return 'Informe o horário previsto da rota.';
  }
  if (!textoValido(rota.motoristaId)) {
    return 'Informe o motorista da rota.';
  }
  if (!STATUS_ROTA.has(rota.status)) {
    return 'Status da rota inválido.';
  }
  if (!Array.isArray(rota.paradas) || rota.paradas.length < 2) {
    return 'A rota precisa de pelo menos duas paradas.';
  }

  const mudou = (campo, antigo) => !existente || antigo === undefined || rota[campo] !== antigo;
  if (mudou('nome', existente?.nome)) {
    const erro = V.validarTamanho(rota.nome, V.LIMITES.nomeRota, 'o nome da rota');
    if (erro) {
      return erro;
    }
    rota.nome = rota.nome.trim();
  }
  if (mudou('data', existente?.data)) {
    const erro = V.validarDataDaRota(rota.data, {criacao: !existente});
    if (erro) {
      return erro;
    }
  }
  if (mudou('horario', existente?.horario)) {
    const erro = V.validarHorario(rota.horario);
    if (erro) {
      return erro;
    }
  }

  const ids = new Set();
  const paradasSalvas = new Map((existente?.paradas ?? []).map(parada => [parada.id, parada]));

  for (const [indice, parada] of rota.paradas.entries()) {
    const quando = `Parada ${indice + 1}`;
    if (!parada || typeof parada !== 'object' || Array.isArray(parada)) {
      return `${quando}: dados inválidos.`;
    }
    if (!textoValido(parada.id)) {
      return `${quando}: informe o identificador.`;
    }
    if (ids.has(parada.id)) {
      return `${quando}: identificador repetido na rota.`;
    }
    if (!TIPOS_PARADA.has(parada.tipo)) {
      return `${quando}: o tipo deve ser Coleta ou Entrega.`;
    }
    if (!textoValido(parada.destinatario)) {
      return `${quando}: informe o destinatário.`;
    }
    if (!textoValido(parada.endereco)) {
      return `${quando}: informe o endereço.`;
    }
    if (!textoValido(parada.janela)) {
      return `${quando}: informe a janela de atendimento no formato HH:MM - HH:MM.`;
    }
    if (typeof parada.observacao !== 'string') {
      return `${quando}: a observação deve ser um texto (pode ficar vazia).`;
    }
    if (!STATUS_PARADA.has(parada.status)) {
      return `${quando}: status inválido.`;
    }

    const salva = paradasSalvas.get(parada.id);
    const campoNovo = (campo) => !salva || salva[campo] !== parada[campo];
    if (campoNovo('destinatario')) {
      const erro = V.validarTamanho(parada.destinatario, V.LIMITES.destinatario, 'o destinatário');
      if (erro) {
        return `${quando}: ${erro}`;
      }
      parada.destinatario = parada.destinatario.trim();
    }
    if (campoNovo('endereco')) {
      const erro = V.validarTamanho(parada.endereco, V.LIMITES.endereco, 'o endereço');
      if (erro) {
        return `${quando}: ${erro}`;
      }
      parada.endereco = parada.endereco.trim();
    }
    if (campoNovo('janela')) {
      const erro = V.validarJanela(parada.janela);
      if (erro) {
        return `${quando}: ${erro}`;
      }
      parada.janela = parada.janela.trim() || 'Sem janela definida';
    }
    if (campoNovo('observacao')) {
      if (parada.observacao.trim().length > V.LIMITES.observacao.max) {
        return `${quando}: a observação deve ter no máximo ${V.LIMITES.observacao.max} caracteres.`;
      }
      parada.observacao = parada.observacao.trim();
    }

    if (!coordenadasValidas(parada)) {
      return 'Coordenadas da parada inválidas.';
    }

    if (
      parada.comprovante !== undefined &&
      !comprovanteValido(parada.comprovante, parada.status)
    ) {
      return 'Comprovante de entrega inválido.';
    }

    ids.add(parada.id);
  }

  return null;
}

/**
 * Quando o gestor salva uma rota que já existe, o andamento pertence ao motorista: o status da rota, o status e o
 * comprovante de cada parada existente vêm do banco, mesmo que a tela do gestor esteja desatualizada. O gestor muda
 * motorista, nome, data, horário e dados das paradas, e pode acrescentar paradas (entram Pendente).
 * Devolve uma mensagem de erro quando tenta remover uma parada já concluída.
 */
function preservarProgressoDoMotorista(rota, existente) {
  const noBanco = new Map(existente.paradas.map(parada => [parada.id, parada]));
  const enviadas = new Set(rota.paradas.map(parada => parada.id));
  const removida = existente.paradas.find(parada => parada.status === 'Concluída' && !enviadas.has(parada.id));
  if (removida) {
    return `A parada "${removida.destinatario}" já foi concluída pelo motorista e não pode ser removida da rota.`;
  }
  rota.status = existente.status;
  for (const parada of rota.paradas) {
    delete parada.comprovante;
    parada.status = noBanco.get(parada.id)?.status ?? 'Pendente';
  }
  return null;
}

/** Trecho de URL decodificado; um `%` malformado é erro do cliente (400), não do servidor. */
function decodificar(trecho) {
  try {
    return decodeURIComponent(trecho);
  } catch {
    throw erroHttp(400, 'Endereço da requisição inválido.');
  }
}

function responder(resposta, status, corpo) {
  resposta.writeHead(status, {
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Origin': '*',
    'Content-Type': 'application/json; charset=utf-8',
  });
  resposta.end(JSON.stringify(corpo));
}

function erroHttp(status, mensagem) {
  const erro = new Error(mensagem);
  erro.status = status;
  return erro;
}

function lerJson(requisicao) {
  return new Promise((resolve, reject) => {
    const partes = [];
    let tamanho = 0;
    let excedeu = false;

    requisicao.on('data', parte => {
      tamanho += parte.length;
      if (tamanho > CORPO_MAX_BYTES) {
        excedeu = true;
        partes.length = 0;
        return;
      }
      partes.push(parte);
    });

    requisicao.on('end', () => {
      if (excedeu) {
        reject(erroHttp(413, 'Corpo da requisição excede 2 MB.'));
        return;
      }
      let corpo;
      try {
        corpo = JSON.parse(Buffer.concat(partes).toString('utf8'));
      } catch {
        reject(erroHttp(400, 'JSON inválido.'));
        return;
      }
      if (corpo === null || typeof corpo !== 'object' || Array.isArray(corpo)) {
        reject(erroHttp(400, 'O corpo da requisição deve ser um objeto JSON.'));
        return;
      }
      resolve(corpo);
    });

    requisicao.on('error', reject);
  });
}

function criarServidor({
  caminhoBanco,
  segredoJwt,
  validadeToken = '12h',
  seedDemo = false,
  urlOsrm = 'http://127.0.0.1:5000',
  intervaloOsrmMs = 0,
  servicoRoteamento = criarServicoRoteamento({urlOsrm, intervaloMinimoMs: intervaloOsrmMs}),
  servicoOtimizacao = criarServicoOtimizacao({servicoRoteamento}),
  // Geocodificação (Nominatim/Photon) usa a internet: só existe quando injetada ou pedida com `geocodificacaoRede`
  // (o `npm start` pede). Sem ela, /api/geocodificar responde 503 e o salvamento não tenta localizar endereços.
  servicoGeocodificacao = null,
  geocodificacaoRede = false,
  intervaloGeocodificacaoMs = 1100,
  urlNominatim,
  urlPhoton,
  servicoLimites = criarIndiceDeLimites([]),
  agora = Date.now,
  tempoParaAutenticarSocketMs = 5000,
  intervaloPingSocketMs = 25000,
}) {
  validarSegredoJwt(segredoJwt);
  validarValidadeToken(validadeToken);
  const repositorio = criarRepositorio(caminhoBanco, {seedDemo});
  const geocodificador =
    servicoGeocodificacao ??
    (geocodificacaoRede
      ? criarServicoGeocodificacao({
          repositorio,
          intervaloMinimoMs: intervaloGeocodificacaoMs,
          ...(urlNominatim ? {urlNominatim} : {}),
          ...(urlPhoton ? {urlPhoton} : {}),
        })
      : null);

  /** Qualquer falha do geocodificador vira 503 com mensagem clara: nunca 500. */
  async function geocodificarSeguro(endereco) {
    if (!geocodificador) {
      throw erroHttp(503, 'A localização de endereços não está disponível neste servidor.');
    }
    try {
      return await geocodificador.geocodificar(endereco);
    } catch (erro) {
      throw erroHttp(503, erro?.status === 503 ? erro.message : 'Não foi possível localizar o endereço agora. Tente novamente em instantes.');
    }
  }

  /**
   * Ao salvar (gestor), paradas com endereço novo e sem coordenadas ganham as do primeiro candidato. Endereço que
   * mudou com as coordenadas antigas ainda coladas perde-as (ficariam apontando para o lugar errado) e é localizado
   * de novo. Se não achar, a parada fica sem coordenadas ("endereço não localizado"); se o serviço cair, para de tentar.
   */
  async function localizarParadasDaRota(rota, existente) {
    if (!geocodificador) {
      return;
    }
    const salvas = new Map((existente?.paradas ?? []).map(parada => [parada.id, parada]));
    let servicoFora = false;
    for (const parada of rota.paradas) {
      const salva = salvas.get(parada.id);
      const enderecoMudou = salva !== undefined && salva.endereco !== parada.endereco;
      if (enderecoMudou && salva.latitude === parada.latitude && salva.longitude === parada.longitude) {
        delete parada.latitude;
        delete parada.longitude;
      }
      const precisa = !temLocalizacao(parada) && (salva === undefined || enderecoMudou);
      if (!precisa || servicoFora) {
        continue;
      }
      try {
        const [primeiro] = await geocodificarSeguro(parada.endereco);
        if (primeiro) {
          parada.latitude = primeiro.latitude;
          parada.longitude = primeiro.longitude;
        }
      } catch {
        servicoFora = true;
      }
    }
  }
  const autenticacao = criarServicoAutenticacao({
    repositorio,
    segredo: segredoJwt,
    validade: validadeToken,
  });

  function exigirUsuario(requisicao, papeisPermitidos) {
    const {usuario, erro} = autenticacao.verificar(requisicao.headers.authorization);
    if (erro) {
      throw erroHttp(401, erro);
    }
    if (papeisPermitidos && !papeisPermitidos.includes(usuario.papel)) {
      throw erroHttp(403, 'Acesso não permitido para este perfil.');
    }
    return usuario;
  }

  let tempoReal;
  /** Avisa em tempo real (WebSocket) quem participa da conversa; a falha daqui nunca afeta a resposta REST. */
  function publicar(motoristaId, evento) {
    try {
      tempoReal?.publicar(motoristaId, evento);
    } catch {
      // O histórico continua disponível por REST.
    }
  }

  const servidor = http.createServer(async (requisicao, resposta) => {
    if (requisicao.method === 'OPTIONS') {
      responder(resposta, 204, {});
      return;
    }

    const url = new URL(requisicao.url, 'http://localhost');

    try {
      if (requisicao.method === 'GET' && url.pathname === '/api/health') {
        responder(resposta, 200, {status: 'ok'});
        return;
      }

      if (requisicao.method === 'POST' && url.pathname === '/api/auth/login') {
        const {email, senha} = await lerJson(requisicao);
        if (!textoValido(email) || !textoValido(senha)) {
          responder(resposta, 400, {mensagem: 'Informe e-mail e senha.'});
          return;
        }
        const sessao = await autenticacao.entrar(email, senha);
        if (!sessao) {
          responder(resposta, 401, {mensagem: 'E-mail ou senha incorretos.'});
          return;
        }
        responder(resposta, 200, sessao);
        return;
      }

      if (requisicao.method === 'POST' && url.pathname === '/api/motoristas') {
        const {erro: erroCadastro, motorista} = validarCadastroMotorista(await lerJson(requisicao));
        if (erroCadastro) {
          responder(resposta, 400, {mensagem: erroCadastro});
          return;
        }
        motorista.senha = await bcrypt.hash(motorista.senha, 10);
        try {
          responder(resposta, 201, repositorio.salvarMotorista(motorista));
        } catch (erro) {
          if (erro.codigo === 'EMAIL_DUPLICADO' || erro.codigo === 'ID_DUPLICADO') {
            responder(resposta, 409, {mensagem: erro.message});
            return;
          }
          throw erro;
        }
        return;
      }

      if (requisicao.method === 'GET' && url.pathname === '/api/motoristas') {
        exigirUsuario(requisicao, ['gestor']);
        responder(resposta, 200, repositorio.listarMotoristas());
        return;
      }

      if (requisicao.method === 'GET' && url.pathname === '/api/rotas/atual') {
        const usuario = exigirUsuario(requisicao);
        const motoristaId =
          usuario.papel === 'motorista'
            ? usuario.id
            : url.searchParams.get('motoristaId') || undefined;
        const rota = repositorio.buscarRotaAtual(motoristaId);

        if (!rota) {
          responder(resposta, 404, {mensagem: 'Nenhuma rota encontrada.'});
          return;
        }

        responder(resposta, 200, rota);
        return;
      }

      const trajetoEncontrado = url.pathname.match(/^\/api\/rotas\/([^/]+)\/trajeto$/);

      if (requisicao.method === 'GET' && trajetoEncontrado) {
        const usuario = exigirUsuario(requisicao);
        const rota = repositorio.buscarRota(decodificar(trajetoEncontrado[1]));

        if (!rota) {
          throw erroHttp(404, 'Rota não encontrada.');
        }
        if (usuario.papel === 'motorista' && rota.motoristaId !== usuario.id) {
          throw erroHttp(403, 'Motorista só pode consultar a própria rota.');
        }

        const semLocalizacao = rota.paradas.filter(parada => !temLocalizacao(parada));
        if (semLocalizacao.length > 0) {
          const nomes = semLocalizacao.map(parada => `"${parada.destinatario}"`).join(', ');
          responder(resposta, 422, {
            mensagem: `Paradas sem localização no mapa: ${nomes}.`,
            paradasSemLocalizacao: semLocalizacao.map(parada => parada.id),
          });
          return;
        }

        const pontos = rota.paradas.map(parada => ({
          latitude: parada.latitude,
          longitude: parada.longitude,
          rotulo: parada.destinatario,
        }));
        const hash = hashDosPontos(pontos);

        let trajeto = repositorio.buscarTrajeto(rota.id);
        // Trajetos guardados antes das manobras existirem (manobras nulas) são recalculados.
        if (trajeto?.hash !== hash || trajeto.manobras === null) {
          trajeto = {
            ...(await servicoRoteamento.calcularTrajeto(pontos)),
            hash,
            calculadoEm: Date.now(),
          };
          repositorio.salvarTrajeto(rota.id, trajeto);
        }

        responder(resposta, 200, {
          rotaId: rota.id,
          geometria: trajeto.geometria,
          distanciaM: trajeto.distanciaM,
          duracaoS: trajeto.duracaoS,
          calculadoEm: trajeto.calculadoEm,
          manobras: trajeto.manobras ?? [],
          // Limites validados (maxspeed explícito); onde não há, kmh é nulo. Calculado na resposta, fora do cache.
          limites: servicoLimites.anotar(trajeto.geometria.coordinates),
          paradas: rota.paradas.map(({id, tipo, destinatario, endereco, status, latitude, longitude}) => ({
            id,
            tipo,
            destinatario,
            endereco,
            status,
            latitude,
            longitude,
          })),
        });
        return;
      }

      // US03.04 — o motorista compartilha a posição enquanto a rota está em andamento. Guarda só a última leitura.
      if (url.pathname === '/api/localizacao' && requisicao.method === 'PUT') {
        const usuario = exigirUsuario(requisicao, ['motorista']);
        const {erro: erroPosicao, posicao} = validarPosicaoCompartilhada(await lerJson(requisicao), agora());
        if (erroPosicao) {
          throw erroHttp(400, erroPosicao);
        }
        const rotaAtual = repositorio.buscarRotaAtual(usuario.id);
        if (!rotaAtual || rotaAtual.status !== 'Em andamento') {
          throw erroHttp(409, 'Não há rota em andamento: a posição não é compartilhada.');
        }
        repositorio.registrarPosicao(
          usuario.id,
          {...posicao, rotaId: rotaAtual.id, recebidaEm: agora()},
          RETENCAO_DA_POSICAO_MS,
        );
        responder(resposta, 204, {});
        return;
      }

      if (url.pathname === '/api/localizacao' && requisicao.method === 'DELETE') {
        const usuario = exigirUsuario(requisicao, ['motorista']);
        repositorio.removerPosicao(usuario.id);
        responder(resposta, 204, {});
        return;
      }

      // US08.04 — contatos de emergência do motorista (no máximo 3).
      const contatoEncontrado = url.pathname.match(/^\/api\/contatos-emergencia\/([^/]+)$/);
      if (url.pathname === '/api/contatos-emergencia' || contatoEncontrado) {
        const usuario = exigirUsuario(requisicao, ['motorista']);
        if (url.pathname === '/api/contatos-emergencia' && requisicao.method === 'GET') {
          responder(resposta, 200, {contatos: repositorio.listarContatos(usuario.id)});
          return;
        }
        if (url.pathname === '/api/contatos-emergencia' && requisicao.method === 'POST') {
          const {erro: erroContato, contato} = validarContatoDeEmergencia(await lerJson(requisicao));
          if (erroContato) {
            throw erroHttp(400, erroContato);
          }
          const criado = repositorio.adicionarContato(usuario.id, contato, agora());
          if (!criado) {
            throw erroHttp(409, 'Você já tem 3 contatos de emergência. Remova um para adicionar outro.');
          }
          responder(resposta, 201, criado);
          return;
        }
        if (contatoEncontrado && requisicao.method === 'DELETE') {
          const id = Number(decodificar(contatoEncontrado[1]));
          if (!Number.isInteger(id) || id < 1 || !repositorio.removerContato(usuario.id, id)) {
            throw erroHttp(404, 'Contato não encontrado.');
          }
          responder(resposta, 204, {});
          return;
        }
      }

      // US08.03 — botão de pânico: o motorista dispara, o gestor vê os alertas abertos e marca como atendido.
      const atenderEncontrado = url.pathname.match(/^\/api\/panico\/([^/]+)\/atender$/);
      if (url.pathname === '/api/panico' || atenderEncontrado) {
        if (url.pathname === '/api/panico' && requisicao.method === 'POST') {
          const usuario = exigirUsuario(requisicao, ['motorista']);
          const {erro: erroAlerta, alerta} = validarAlertaDePanico(await lerJson(requisicao), agora());
          if (erroAlerta) {
            throw erroHttp(400, erroAlerta);
          }
          if (alerta.latitude === null) {
            const ultima = repositorio.buscarUltimaPosicao(usuario.id);
            alerta.latitude = ultima?.latitude ?? null;
            alerta.longitude = ultima?.longitude ?? null;
          }
          const {alerta: registrado, criado, mensagem} = repositorio.registrarAlertaPanico({
            motoristaId: usuario.id,
            ...alerta,
          });
          if (criado && mensagem) {
            publicar(usuario.id, {tipo: 'mensagem', mensagem});
          }
          responder(resposta, criado ? 201 : 200, registrado);
          return;
        }
        if (url.pathname === '/api/panico' && requisicao.method === 'GET') {
          exigirUsuario(requisicao, ['gestor']);
          const alertas = repositorio.listarAlertas();
          responder(resposta, 200, {alertas, abertos: alertas.filter(item => item.status === 'aberto').length});
          return;
        }
        if (atenderEncontrado && requisicao.method === 'POST') {
          exigirUsuario(requisicao, ['gestor']);
          const id = Number(decodificar(atenderEncontrado[1]));
          const atendido = Number.isInteger(id) && id >= 1 ? repositorio.atenderAlerta(id, agora()) : null;
          if (!atendido) {
            throw erroHttp(404, 'Alerta não encontrado.');
          }
          responder(resposta, 200, atendido);
          return;
        }
      }

      // US08.01/US08.02 — chat entre o gestor e cada motorista (uma conversa por motorista).
      const imagemDoChat = url.pathname.match(/^\/api\/chat\/imagem\/([^/]+)$/);
      if (imagemDoChat && requisicao.method === 'GET') {
        const usuario = exigirUsuario(requisicao, ['motorista', 'gestor']);
        const idTexto = decodificar(imagemDoChat[1]);
        const id = /^\d{1,15}$/.test(idTexto) ? Number(idTexto) : null;
        if (id === null || id < 1) {
          throw erroHttp(400, 'Identificador da imagem inválido.');
        }
        const foto = repositorio.buscarImagemDaMensagem(id);
        if (!foto) {
          throw erroHttp(404, 'Imagem não encontrada.');
        }
        if (usuario.papel === 'motorista' && foto.motoristaId !== usuario.id) {
          throw erroHttp(403, 'Motorista só acessa as imagens da própria conversa.');
        }
        resposta.writeHead(200, {
          'Content-Type': foto.tipo,
          'Content-Length': foto.bytes.length,
          'Cache-Control': 'private, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        });
        resposta.end(foto.bytes);
        return;
      }

      if (url.pathname === '/api/chat' || url.pathname === '/api/chat/lidas') {
        const usuario = exigirUsuario(requisicao, ['motorista', 'gestor']);
        // O motorista só enxerga a própria conversa; o gestor escolhe o motorista.
        const resolverMotorista = idInformado => {
          if (usuario.papel === 'motorista') {
            if (idInformado !== undefined && idInformado !== null && idInformado !== usuario.id) {
              throw erroHttp(403, 'Motorista só acessa a própria conversa.');
            }
            return usuario.id;
          }
          if (typeof idInformado !== 'string' || idInformado.trim() === '') {
            throw erroHttp(400, 'Informe o motorista da conversa.');
          }
          if (!repositorio.listarMotoristas().some(m => m.id === idInformado)) {
            throw erroHttp(404, 'Motorista não encontrado.');
          }
          return idInformado;
        };

        if (url.pathname === '/api/chat' && requisicao.method === 'GET') {
          const idInformado = url.searchParams.get('motorista') ?? undefined;
          if (usuario.papel === 'gestor' && idInformado === undefined) {
            const conversas = repositorio.listarConversas();
            responder(resposta, 200, {
              conversas,
              totalNaoLidas: conversas.reduce((soma, conversa) => soma + conversa.naoLidas, 0),
            });
            return;
          }
          const motoristaId = resolverMotorista(idInformado);
          // ?resumo=1: só a contagem de não lidas (consulta leve do contador, sem o histórico).
          const soContagem = url.searchParams.get('resumo') === '1';
          responder(resposta, 200, {
            motoristaId,
            ...(soContagem ? {} : {mensagens: repositorio.listarMensagens(motoristaId)}),
            naoLidas: repositorio.contarNaoLidas(motoristaId, usuario.papel),
          });
          return;
        }

        if (url.pathname === '/api/chat' && requisicao.method === 'POST') {
          const corpo = await lerJson(requisicao);
          const {erro: erroMensagem, status: statusDoErro, mensagem} = validarMensagemDoChat(corpo);
          if (erroMensagem) {
            throw erroHttp(statusDoErro ?? 400, erroMensagem);
          }
          const motoristaId = resolverMotorista(corpo.motoristaId);
          const criada = repositorio.inserirMensagem({
            ...mensagem,
            motoristaId,
            autorId: usuario.id,
            autorPapel: usuario.papel,
            criadoEm: agora(),
          });
          publicar(motoristaId, {tipo: 'mensagem', mensagem: criada});
          responder(resposta, 201, criada);
          return;
        }

        if (url.pathname === '/api/chat/lidas' && requisicao.method === 'POST') {
          const corpo = await lerJson(requisicao);
          const idInformado = corpo !== null && typeof corpo === 'object' ? corpo.motoristaId : undefined;
          const motoristaId = resolverMotorista(idInformado);
          const lidaEm = agora();
          const marcadas = repositorio.marcarMensagensLidas(motoristaId, usuario.papel, lidaEm);
          if (marcadas > 0) {
            publicar(motoristaId, {tipo: 'lidas', motoristaId, leitorPapel: usuario.papel, lidaEm, marcadas});
          }
          responder(resposta, 200, {marcadas});
          return;
        }
      }

      // Só o gestor vê a frota (posição e andamento das tarefas dos motoristas).
      if (url.pathname === '/api/frota' && requisicao.method === 'GET') {
        exigirUsuario(requisicao, ['gestor']);
        const geradoEm = agora();
        responder(resposta, 200, {
          geradoEm,
          motoristas: repositorio.listarFrota(geradoEm, RETENCAO_DA_POSICAO_MS),
        });
        return;
      }

      const recalculoEncontrado = url.pathname.match(/^\/api\/rotas\/([^/]+)\/recalcular$/);

      // US05.04: novo trajeto a partir da posição atual do motorista até as paradas que faltam.
      // A posição vem só no corpo desta chamada, é usada apenas como ponto de partida do cálculo e
      // NÃO é guardada nem registrada. O resultado também não vai para o cache de trajetos (depende da posição).
      if (requisicao.method === 'POST' && recalculoEncontrado) {
        const usuario = exigirUsuario(requisicao, ['motorista']);
        const rota = repositorio.buscarRota(decodificar(recalculoEncontrado[1]));
        if (!rota) {
          throw erroHttp(404, 'Rota não encontrada.');
        }
        if (rota.motoristaId !== usuario.id) {
          throw erroHttp(403, 'Motorista só pode recalcular a própria rota.');
        }
        const corpo = await lerJson(requisicao);
        if (!posicaoValida(corpo)) {
          throw erroHttp(400, 'Informe a posição atual (latitude e longitude válidas).');
        }

        const restantes = rota.paradas.filter(parada => !STATUS_PARADA_ENCERRADA.has(parada.status));
        if (restantes.length === 0) {
          throw erroHttp(409, 'Não há paradas restantes para recalcular.');
        }
        const semLocalizacao = restantes.filter(parada => !temLocalizacao(parada));
        if (semLocalizacao.length > 0) {
          const nomes = semLocalizacao.map(parada => `"${parada.destinatario}"`).join(', ');
          throw erroHttp(422, `Paradas sem localização no mapa: ${nomes}.`);
        }

        const origem = {latitude: corpo.latitude, longitude: corpo.longitude, rotulo: 'Sua posição'};
        const pontos = [
          origem,
          ...restantes.map(parada => ({
            latitude: parada.latitude,
            longitude: parada.longitude,
            rotulo: parada.destinatario,
          })),
        ];
        const trajeto = await servicoRoteamento.calcularTrajeto(pontos);
        const numeroOriginal = new Map(rota.paradas.map((parada, indice) => [parada.id, indice + 1]));

        responder(resposta, 200, {
          rotaId: rota.id,
          recalculado: true,
          geometria: trajeto.geometria,
          distanciaM: trajeto.distanciaM,
          duracaoS: trajeto.duracaoS,
          calculadoEm: Date.now(),
          manobras: trajeto.manobras ?? [],
          limites: servicoLimites.anotar(trajeto.geometria.coordinates),
          // A primeira "parada" é a posição de partida (já concluída para a previsão); as demais mantêm o número da rota.
          paradas: [
            {
              id: 'origem-recalculo',
              tipo: 'Coleta',
              destinatario: 'Sua posição',
              endereco: '',
              status: 'Concluída',
              latitude: origem.latitude,
              longitude: origem.longitude,
              origem: true,
              numero: 0,
            },
            ...restantes.map(({id, tipo, destinatario, endereco, status, latitude, longitude}) => ({
              id,
              tipo,
              destinatario,
              endereco,
              status,
              latitude,
              longitude,
              numero: numeroOriginal.get(id),
            })),
          ],
        });
        return;
      }

      const comprovanteEncontrado = url.pathname.match(/^\/api\/rotas\/([^/]+)\/paradas\/([^/]+)\/comprovante$/);

      if (requisicao.method === 'POST' && comprovanteEncontrado) {
        const usuario = exigirUsuario(requisicao, ['motorista']);
        const corpo = await lerJson(requisicao);
        const erroEnvio = validarEnvioDeComprovante(corpo);
        if (erroEnvio) {
          responder(resposta, 400, {mensagem: erroEnvio});
          return;
        }
        const resultado = repositorio.registrarComprovanteEnviado({
          idEnvio: corpo.idEnvio,
          rotaId: decodificar(comprovanteEncontrado[1]),
          paradaId: decodificar(comprovanteEncontrado[2]),
          usuarioId: usuario.id,
          coletadoPor: corpo.coletadoPor,
          recebedor: corpo.recebedor.trim(),
          assinatura: corpo.assinatura,
          foto: corpo.foto,
          coletadoEm: corpo.coletadoEm,
        });
        if (resultado.resultado === 'rejeitado') {
          responder(resposta, 409, {codigo: resultado.motivo, mensagem: resultado.mensagem});
          return;
        }
        responder(resposta, 200, {
          duplicado: resultado.resultado === 'duplicado',
          recebidoEm: resultado.recebidoEm,
          comprovante: resultado.comprovante,
          statusDaRota: resultado.statusDaRota,
        });
        return;
      }

      // Geocodificação (gestor): até 5 candidatos para o endereço digitado.
      if (requisicao.method === 'POST' && url.pathname === '/api/geocodificar') {
        exigirUsuario(requisicao, ['gestor']);
        const corpo = await lerJson(requisicao);
        const endereco = typeof corpo.endereco === 'string' ? corpo.endereco.trim() : '';
        if (endereco.length < 5) {
          throw erroHttp(400, 'Informe o endereço com pelo menos 5 caracteres.');
        }
        if (endereco.length > V.LIMITES.endereco.max) {
          throw erroHttp(400, `O endereço deve ter no máximo ${V.LIMITES.endereco.max} caracteres.`);
        }
        responder(resposta, 200, {candidatos: await geocodificarSeguro(endereco)});
        return;
      }

      // Otimização da ordem das paradas (gestor): origem fixa na primeira parada localizada, sem retorno.
      if (requisicao.method === 'POST' && url.pathname === '/api/rotas/otimizar') {
        exigirUsuario(requisicao, ['gestor']);
        const corpo = await lerJson(requisicao);
        const paradas = corpo.paradas;
        const ids = new Set();
        const invalida =
          !Array.isArray(paradas) ||
          paradas.length < 2 ||
          paradas.some(parada => {
            const ok =
              parada &&
              typeof parada === 'object' &&
              textoValido(parada.id) &&
              !ids.has(parada.id) &&
              coordenadasValidas(parada) &&
              (parada.latitude === undefined) === (parada.longitude === undefined);
            ids.add(parada?.id);
            return !ok;
          });
        if (invalida) {
          throw erroHttp(400, 'Informe ao menos duas paradas, cada uma com identificador único e coordenadas válidas (ou sem coordenadas).');
        }
        try {
          responder(resposta, 200, await servicoOtimizacao.otimizar(paradas));
        } catch (erro) {
          throw erro.status ? erro : erroHttp(503, 'Não foi possível otimizar a rota agora. Tente novamente em instantes.');
        }
        return;
      }

      const rotaEncontrada = url.pathname.match(/^\/api\/rotas\/([^/]+)$/);

      if (requisicao.method === 'PUT' && rotaEncontrada) {
        const usuario = exigirUsuario(requisicao);
        const rota = await lerJson(requisicao);
        rota.id = decodificar(rotaEncontrada[1]);
        const erroValidacao = validarRota(rota, repositorio.buscarRota(rota.id) ?? null);

        if (erroValidacao) {
          responder(resposta, 400, {mensagem: erroValidacao});
          return;
        }

        if (usuario.papel === 'motorista') {
          const existente = repositorio.buscarRota(rota.id);
          if (
            existente?.motoristaId !== usuario.id ||
            rota.motoristaId !== usuario.id
          ) {
            throw erroHttp(403, 'Motorista só pode alterar a própria rota.');
          }
        } else {
          const existente = repositorio.buscarRota(rota.id);
          const erroProgresso = existente ? preservarProgressoDoMotorista(rota, existente) : null;
          if (erroProgresso) {
            responder(resposta, 409, {mensagem: erroProgresso});
            return;
          }
          await localizarParadasDaRota(rota, existente);
        }

        const salva = repositorio.salvarRota(rota);
        responder(resposta, 200, salva);
        return;
      }

      responder(resposta, 404, {mensagem: 'Endpoint não encontrado.'});
    } catch (erro) {
      const mensagem =
        erro instanceof Error ? erro.message : 'Erro interno do servidor.';
      // Rede de segurança: violação de unicidade que escapou das validações é conflito (409), não erro do servidor.
      if (erro.status === undefined && mensagem.includes('UNIQUE constraint')) {
        responder(resposta, 409, {mensagem: 'Já existe um registro com esses dados.'});
        return;
      }
      const status = erro.status ?? (mensagem.includes('FOREIGN KEY') ? 400 : 500);
      responder(resposta, status, {mensagem});
    }
  });

  tempoReal = criarChatTempoReal({
    servidor,
    verificarToken: token => autenticacao.verificar(`Bearer ${token}`),
    tempoParaAutenticarMs: tempoParaAutenticarSocketMs,
    intervaloPingMs: intervaloPingSocketMs,
  });
  // Conexões WebSocket abertas seguram o server.close(): fechá-las antes deixa o encerramento (e os testes) limpo.
  const fecharServidor = servidor.close.bind(servidor);
  servidor.close = chamarAoFechar => {
    tempoReal.encerrar();
    return fecharServidor(chamarAoFechar);
  };

  return {
    servidor,
    tempoReal,
    fechar: () => repositorio.fechar(),
  };
}

if (require.main === module) {
  const porta = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '0.0.0.0';
  const caminhoBanco =
    process.env.ROTAMESTRE_DB_PATH ||
    path.join(__dirname, '..', 'data', 'rotamestre.sqlite');

  if (!process.env.JWT_SECRET) {
    process.stderr.write(
      'JWT_SECRET não definido. Copie backend/.env.example para backend/.env e preencha.\n',
    );
    process.exit(1);
  }

  let aplicacao;
  try {
    aplicacao = criarServidor({
      caminhoBanco,
      segredoJwt: process.env.JWT_SECRET,
      validadeToken: process.env.JWT_VALIDADE || '12h',
      seedDemo: process.env.ROTAMESTRE_SEED_DEMO === '1',
      urlOsrm: process.env.OSRM_URL || 'http://127.0.0.1:5000',
      intervaloOsrmMs: Number(process.env.OSRM_INTERVALO_MS || 0),
      geocodificacaoRede: process.env.GEOCODIFICACAO_DESLIGADA !== '1',
      intervaloGeocodificacaoMs: Number(process.env.GEOCODIFICACAO_INTERVALO_MS || 1100),
      urlNominatim: process.env.NOMINATIM_URL,
      urlPhoton: process.env.PHOTON_URL,
      servicoLimites: carregarLimites(
        process.env.LIMITES_VIA ||
          path.join(__dirname, '..', '..', 'dev', 'mapas', 'dados', 'limites', 'limites.json'),
      ),
    });
  } catch (falha) {
    process.stderr.write(`Não foi possível iniciar a API: ${falha.message}\n`);
    process.exit(1);
  }

  aplicacao.servidor.listen(porta, host, () => {
    process.stdout.write(`API RotaMestre disponível em ${host}:${porta}\n`);
  });

  function encerrar() {
    aplicacao.servidor.close(() => {
      aplicacao.fechar();
      process.exit(0);
    });
  }

  process.on('SIGINT', encerrar);
  process.on('SIGTERM', encerrar);
}

module.exports = {
  criarServidor,
  validarRota,
  validarCadastroMotorista,
  validarMensagemDoChat,
  validarContatoDeEmergencia,
  validarAlertaDePanico,
};
