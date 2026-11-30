const {WebSocketServer} = require('ws');

const CAMINHO_DO_SOCKET = '/api/chat/ws';
/** O cliente manda só o {tipo:'auth', token}; nada maior que isso é legítimo. */
const TAMANHO_MAXIMO_DO_QUADRO = 8 * 1024;
/** setTimeout aceita no máximo 2^31-1 ms. */
const ATRASO_MAXIMO_MS = 2 ** 31 - 1;

/**
 * Entrega de eventos do chat em tempo real (WebSocket em /api/chat/ws). O socket só ENTREGA: enviar mensagens e
 * carregar o histórico continuam sendo as rotas REST. Protocolo:
 *   cliente → {tipo:'auth', token}   (primeira mensagem; sem ela em `tempoParaAutenticarMs` a conexão é fechada)
 *   servidor → {tipo:'autenticado'} | {tipo:'mensagem', mensagem} | {tipo:'lidas', ...} | {tipo:'erro', mensagem}
 * O token nunca vai na URL. Cada conexão guarda o usuário e o papel; o motorista só recebe a própria conversa e o
 * gestor recebe todas.
 */
function criarChatTempoReal({servidor, verificarToken, tempoParaAutenticarMs = 5000, intervaloPingMs = 25000}) {
  const wss = new WebSocketServer({noServer: true, maxPayload: TAMANHO_MAXIMO_DO_QUADRO});
  const conexoes = new Set();

  function enviar(conexao, evento) {
    if (conexao.socket.readyState !== 1) {
      return;
    }
    try {
      conexao.socket.send(JSON.stringify(evento));
    } catch {
      // Socket em estado ruim: o ping/pong derruba a conexão; o REST não é afetado.
    }
  }

  function aoReceber(conexao, dados) {
    let quadro;
    try {
      quadro = JSON.parse(dados.toString('utf8'));
    } catch {
      quadro = null;
    }
    const valido = quadro !== null && typeof quadro === 'object' && !Array.isArray(quadro) && typeof quadro.tipo === 'string';

    if (conexao.usuario) {
      // Já autenticado: o cliente não tem mais nada a dizer; mensagem inesperada é respondida e ignorada.
      if (!valido) {
        enviar(conexao, {tipo: 'erro', mensagem: 'Mensagem inválida.'});
      }
      return;
    }

    if (!valido || quadro.tipo !== 'auth' || typeof quadro.token !== 'string' || quadro.token === '') {
      conexao.socket.close(4400, 'Envie {tipo:"auth", token} primeiro.');
      return;
    }
    const {usuario, erro, expiraEm} = verificarToken(quadro.token);
    if (erro || !usuario) {
      conexao.socket.close(4401, 'Autenticação inválida.');
      return;
    }
    clearTimeout(conexao.prazoDeAuth);
    conexao.usuario = usuario;
    if (expiraEm) {
      // O token vale por tempo limitado: ao vencer, a conexão cai e o app autentica de novo (ou pede login).
      conexao.prazoDoToken = setTimeout(
        () => conexao.socket.close(4401, 'Sessão expirada.'),
        Math.min(Math.max(expiraEm - Date.now(), 0), ATRASO_MAXIMO_MS),
      );
      conexao.prazoDoToken.unref?.();
    }
    enviar(conexao, {tipo: 'autenticado', papel: usuario.papel});
  }

  wss.on('connection', socket => {
    const conexao = {socket, usuario: null, viva: true, prazoDeAuth: null, prazoDoToken: null};
    conexoes.add(conexao);
    conexao.prazoDeAuth = setTimeout(() => {
      if (!conexao.usuario) {
        socket.close(4408, 'Autenticação não recebida a tempo.');
      }
    }, tempoParaAutenticarMs);
    conexao.prazoDeAuth.unref?.();

    socket.on('pong', () => {
      conexao.viva = true;
    });
    socket.on('message', dados => {
      try {
        aoReceber(conexao, dados);
      } catch {
        socket.close(1011, 'Erro ao processar a mensagem.');
      }
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearTimeout(conexao.prazoDeAuth);
      clearTimeout(conexao.prazoDoToken);
      conexoes.delete(conexao);
    });
  });

  servidor.on('upgrade', (requisicao, socket, cabecalho) => {
    let caminho = '';
    try {
      caminho = new URL(requisicao.url, 'http://localhost').pathname;
    } catch {
      // caminho inválido: cai no 404 abaixo
    }
    if (caminho !== CAMINHO_DO_SOCKET) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(requisicao, socket, cabecalho, cliente => wss.emit('connection', cliente, requisicao));
  });

  // Ping a cada intervalo; quem não respondeu ao ping anterior está morto (rede caiu sem fechar) e é derrubado.
  const relogioDoPing = setInterval(() => {
    for (const conexao of conexoes) {
      if (!conexao.viva) {
        conexao.socket.terminate();
        continue;
      }
      conexao.viva = false;
      try {
        conexao.socket.ping();
      } catch {
        conexao.socket.terminate();
      }
    }
  }, intervaloPingMs);
  relogioDoPing.unref?.();

  /** Envia o evento aos gestores conectados e ao motorista dono da conversa. Nunca lança. */
  function publicar(motoristaId, evento) {
    for (const conexao of conexoes) {
      const {usuario} = conexao;
      if (!usuario) {
        continue;
      }
      if (usuario.papel === 'gestor' || (usuario.papel === 'motorista' && usuario.id === motoristaId)) {
        enviar(conexao, evento);
      }
    }
  }

  function encerrar() {
    clearInterval(relogioDoPing);
    for (const conexao of conexoes) {
      conexao.socket.terminate();
    }
    wss.close();
  }

  return {publicar, encerrar, totalDeConexoes: () => conexoes.size};
}

module.exports = {criarChatTempoReal, CAMINHO_DO_SOCKET};
