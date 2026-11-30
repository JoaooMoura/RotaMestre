import React from 'react';
import {act, fireEvent, render, renderHook, screen} from '@testing-library/react-native';
import {resolverUrlSocket} from '../src/configuracao';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {bytesDoBase64, interpretarFotoEscolhida, ResultadoDaFoto} from '../src/servicos/fotoDoChat';
import {
  criarServicoTempoReal,
  esperaDaTentativa,
  EstadoDoSocket,
  EventoDoChat,
  ServicoTempoReal,
  SocketMinimo,
} from '../src/servicos/socketChat';
import {TelaChat} from '../src/telas/TelaChat';
import {MensagemDoChat} from '../src/tipos';
import {DependenciasChat, ServicoChat, useChatViewModel} from '../src/viewmodels/ChatViewModel';

const AGORA = new Date(2026, 10, 29, 14, 30, 0).getTime();

const mensagem = (parcial: Partial<MensagemDoChat> = {}): MensagemDoChat => ({
  id: 1,
  motoristaId: 'M1',
  autorId: 'M1',
  autorPapel: 'motorista',
  tipo: 'texto',
  texto: 'Cheguei',
  criadoEm: AGORA - 60_000,
  lidaEm: null,
  ...parcial,
});

describe('URL do socket', () => {
  test('https vira wss e http vira ws (só em desenvolvimento)', () => {
    expect(resolverUrlSocket('https://api.exemplo.com/api', false)).toBe('wss://api.exemplo.com/api/chat/ws');
    expect(resolverUrlSocket('https://api.exemplo.com/api/', false)).toBe('wss://api.exemplo.com/api/chat/ws');
    expect(resolverUrlSocket('http://127.0.0.1:3000/api', true)).toBe('ws://127.0.0.1:3000/api/chat/ws');
  });

  test('release só aceita wss://: http em produção lança erro', () => {
    expect(() => resolverUrlSocket('http://api.exemplo.com/api', false)).toThrow(/wss/);
    expect(() => resolverUrlSocket('ftp://api.exemplo.com/api', true)).toThrow(/wss/);
  });
});

describe('espera entre tentativas', () => {
  test('1 s, 2 s, 4 s… com teto de 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 10].map(esperaDaTentativa)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  });
});

/** Socket falso: guarda o que foi enviado e deixa o teste abrir, mandar eventos e derrubar. */
class SocketFalso implements SocketMinimo {
  onopen: (() => void) | null = null;
  onmessage: ((evento: {data: unknown}) => void) | null = null;
  onclose: ((evento: {code?: number}) => void) | null = null;
  onerror: (() => void) | null = null;
  enviados: string[] = [];
  fechado = false;
  constructor(readonly url: string) {}
  send(dados: string) {
    this.enviados.push(dados);
  }
  close() {
    this.fechado = true;
  }
  abrir() {
    this.onopen?.();
  }
  receber(dados: unknown) {
    this.onmessage?.({data: typeof dados === 'string' ? dados : JSON.stringify(dados)});
  }
  cair(code = 1006) {
    this.onclose?.({code});
  }
}

describe('serviço do WebSocket', () => {
  function montar(token: string | null = 'TOKEN-SECRETO') {
    const sockets: SocketFalso[] = [];
    const agendados: {acao: () => void; ms: number; id: number}[] = [];
    let proximoId = 1;
    const servico = criarServicoTempoReal({
      url: 'ws://127.0.0.1:3000/api/chat/ws',
      obterToken: () => token,
      criarSocket: url => {
        const socket = new SocketFalso(url);
        sockets.push(socket);
        return socket;
      },
      agendar: (acao, ms) => {
        const id = proximoId++;
        agendados.push({acao, ms, id});
        return id;
      },
      cancelar: id => {
        const indice = agendados.findIndex(item => item.id === id);
        if (indice >= 0) {
          agendados.splice(indice, 1);
        }
      },
    });
    const eventos: EventoDoChat[] = [];
    const estados: EstadoDoSocket[] = [];
    const desconectar = servico.conectar({aoEvento: e => eventos.push(e), aoMudarEstado: s => estados.push(s)});
    const disparar = () => agendados.shift()?.acao();
    return {sockets, agendados, eventos, estados, desconectar, disparar};
  }

  test('a primeira mensagem é {tipo:"auth", token} e o token nunca vai na URL', () => {
    const {sockets, estados} = montar();
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).not.toContain('TOKEN');
    sockets[0].abrir();
    expect(JSON.parse(sockets[0].enviados[0])).toEqual({tipo: 'auth', token: 'TOKEN-SECRETO'});
    // Só "conectado" depois que o servidor confirma a autenticação.
    expect(estados).toEqual(['reconectando']);
    sockets[0].receber({tipo: 'autenticado', papel: 'motorista'});
    expect(estados).toEqual(['reconectando', 'conectado']);
  });

  test('entrega mensagens e leituras; lixo e eventos desconhecidos são ignorados', () => {
    const {sockets, eventos} = montar();
    sockets[0].abrir();
    sockets[0].receber({tipo: 'autenticado'});
    sockets[0].receber('isto não é json');
    sockets[0].receber('[1,2]');
    sockets[0].receber('null');
    sockets[0].receber({tipo: 'estranho'});
    sockets[0].receber({tipo: 'mensagem'});
    sockets[0].onmessage?.({data: 42});
    sockets[0].receber({tipo: 'mensagem', mensagem: mensagem({id: 7})});
    sockets[0].receber({tipo: 'lidas', motoristaId: 'M1', leitorPapel: 'gestor', lidaEm: 5, marcadas: 1});
    expect(eventos.map(e => e.tipo)).toEqual(['mensagem', 'lidas']);
  });

  test('ao cair, tenta de novo com espera crescente (1, 2, 4 s…) e zera depois de autenticar', () => {
    const {sockets, agendados, estados, disparar} = montar();
    sockets[0].cair();
    expect(estados).toEqual(['reconectando']);
    expect(agendados.map(a => a.ms)).toEqual([1000]);
    disparar();
    sockets[1].cair();
    expect(agendados.map(a => a.ms)).toEqual([2000]);
    disparar();
    sockets[2].cair();
    expect(agendados.map(a => a.ms)).toEqual([4000]);
    disparar();
    sockets[3].abrir();
    sockets[3].receber({tipo: 'autenticado'});
    expect(estados).toEqual(['reconectando', 'conectado']);
    sockets[3].cair();
    expect(estados).toEqual(['reconectando', 'conectado', 'reconectando']);
    expect(agendados.map(a => a.ms)).toEqual([1000]);
  });

  test('o teto da espera é de 30 s', () => {
    const {sockets, agendados, disparar} = montar();
    for (let i = 0; i < 8; i++) {
      sockets[i].cair();
      if (i < 7) {
        disparar();
      }
    }
    expect(agendados[0].ms).toBe(30000);
  });

  test('autenticação recusada (4401) não fica tentando de novo', () => {
    const {sockets, agendados, estados} = montar();
    sockets[0].abrir();
    sockets[0].cair(4401);
    expect(agendados).toHaveLength(0);
    expect(estados).toEqual(['reconectando']);
  });

  test('sem sessão (sem token) não abre socket e continua esperando', () => {
    const {sockets, agendados} = montar(null);
    expect(sockets).toHaveLength(0);
    expect(agendados).toHaveLength(1);
  });

  test('encerrar fecha o socket, cancela a nova tentativa e silencia os eventos', () => {
    const {sockets, agendados, estados, desconectar, disparar} = montar();
    sockets[0].cair();
    expect(agendados).toHaveLength(1);
    desconectar();
    expect(agendados).toHaveLength(0);
    disparar();
    expect(sockets).toHaveLength(1);

    const segundo = montar();
    segundo.sockets[0].abrir();
    segundo.sockets[0].receber({tipo: 'autenticado'});
    segundo.desconectar();
    expect(segundo.sockets[0].fechado).toBe(true);
    segundo.sockets[0].cair();
    expect(segundo.agendados).toHaveLength(0);
    expect(estados).toEqual(['reconectando']);
  });

  test('falha ao criar o socket vira nova tentativa, sem lançar', () => {
    const agendados: number[] = [];
    const servico = criarServicoTempoReal({
      url: 'ws://x/api/chat/ws',
      obterToken: () => 'T',
      criarSocket: () => {
        throw new Error('sem WebSocket');
      },
      agendar: (_acao, ms) => agendados.push(ms),
    });
    expect(() => servico.conectar({aoEvento: jest.fn(), aoMudarEstado: jest.fn()})).not.toThrow();
    expect(agendados).toEqual([1000]);
  });
});

function criarServicoChat(inicial: MensagemDoChat[] = []) {
  const mensagens = [...inicial];
  const servico = {
    buscarConversa: jest.fn(async (_id?: string, resumo?: boolean) => ({
      motoristaId: 'M1',
      ...(resumo ? {} : {mensagens: [...mensagens]}),
      naoLidas: 0,
    })),
    buscarConversas: jest.fn(async () => ({conversas: [], totalNaoLidas: 0})),
    enviar: jest.fn(async (nova: any, _id?: string) => {
      const criada = mensagem({id: 100 + mensagens.length, autorPapel: 'motorista', ...nova, lidaEm: null});
      mensagens.push(criada);
      return criada;
    }),
    marcarLidas: jest.fn(async () => ({marcadas: 1})),
  } satisfies ServicoChat;
  return {servico, mensagens};
}

/** Tempo real falso: o teste controla quando conecta, cai e entrega eventos. */
function criarTempoRealFalso() {
  const conexoes: {aoEvento: (e: EventoDoChat) => void; aoMudarEstado: (s: EstadoDoSocket) => void; encerrada: boolean}[] = [];
  const tempoReal: ServicoTempoReal = {
    conectar: ({aoEvento, aoMudarEstado}) => {
      const conexao = {aoEvento, aoMudarEstado, encerrada: false};
      conexoes.push(conexao);
      return () => {
        conexao.encerrada = true;
      };
    },
  };
  const ativa = () => conexoes[conexoes.length - 1];
  return {tempoReal, conexoes, ativa};
}

function dependencias(
  servico: ServicoChat,
  extras: Partial<DependenciasChat> = {},
  emPrimeiroPlano = {chamadas: [] as ((v: boolean) => void)[]},
): DependenciasChat {
  return {
    servico,
    agora: () => AGORA,
    observarAppState: aoMudar => {
      emPrimeiroPlano.chamadas.push(aoMudar);
      return () => {
        emPrimeiroPlano.chamadas.splice(emPrimeiroPlano.chamadas.indexOf(aoMudar), 1);
      };
    },
    conversaMs: 5000,
    contadorMs: 30_000,
    ...extras,
  };
}

describe('ChatViewModel com WebSocket', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  test('com o socket conectado a mensagem aparece na hora e não há consulta periódica', async () => {
    const {servico} = criarServicoChat([mensagem({id: 1})]);
    const falso = criarTempoRealFalso();
    const {result} = await renderHook(() =>
      useChatViewModel({papel: 'gestor', motoristaId: 'M1', dependencias: dependencias(servico, {tempoReal: falso.tempoReal})}),
    );
    await passar(0);
    // Ainda não conectou: a consulta de reserva está ligada.
    expect(result.current.conexao).toBe('reconectando');
    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    expect(result.current.conexao).toBe('conectado');
    const chamadasAoConectar = servico.buscarConversa.mock.calls.length;

    // Sem polling: 30 s depois nada foi consultado de novo.
    await passar(30_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(chamadasAoConectar);

    // Evento do servidor: aparece imediatamente, sem esperar consulta.
    await act(async () => falso.ativa().aoEvento({tipo: 'mensagem', mensagem: mensagem({id: 2, texto: 'Nova pelo socket'})}));
    expect(result.current.estado.tipo === 'pronto' && result.current.estado.mensagens.map(m => m.texto)).toEqual(['Cheguei', 'Nova pelo socket']);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(chamadasAoConectar);
    // Conversa aberta: a mensagem recebida já é marcada como lida.
    expect(servico.marcarLidas).toHaveBeenCalled();
  });

  test('mensagem repetida (a que eu mesmo enviei) não duplica', async () => {
    const {servico} = criarServicoChat();
    const falso = criarTempoRealFalso();
    const {result} = await renderHook(() =>
      useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, {tempoReal: falso.tempoReal})}),
    );
    await passar(0);
    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    await act(async () => {
      await result.current.enviarTexto('oi');
    });
    const enviada = (result.current.estado as any).mensagens[0] as MensagemDoChat;
    await act(async () => falso.ativa().aoEvento({tipo: 'mensagem', mensagem: enviada}));
    expect((result.current.estado as any).mensagens).toHaveLength(1);
  });

  test('o gestor ignora eventos de outras conversas', async () => {
    const {servico} = criarServicoChat([mensagem({id: 1})]);
    const falso = criarTempoRealFalso();
    const {result} = await renderHook(() =>
      useChatViewModel({papel: 'gestor', motoristaId: 'M1', dependencias: dependencias(servico, {tempoReal: falso.tempoReal})}),
    );
    await passar(0);
    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    await act(async () =>
      falso.ativa().aoEvento({tipo: 'mensagem', mensagem: mensagem({id: 9, motoristaId: 'M2', texto: 'de outro'})}),
    );
    expect((result.current.estado as any).mensagens.map((m: MensagemDoChat) => m.id)).toEqual([1]);
  });

  test('evento "lidas" do outro lado marca as minhas mensagens como lidas', async () => {
    const {servico} = criarServicoChat([mensagem({id: 1, autorPapel: 'gestor', autorId: 'G'})]);
    const falso = criarTempoRealFalso();
    const {result} = await renderHook(() =>
      useChatViewModel({papel: 'gestor', motoristaId: 'M1', dependencias: dependencias(servico, {tempoReal: falso.tempoReal})}),
    );
    await passar(0);
    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    await act(async () =>
      falso.ativa().aoEvento({tipo: 'lidas', motoristaId: 'M1', leitorPapel: 'motorista', lidaEm: AGORA, marcadas: 1}),
    );
    expect((result.current.estado as any).mensagens[0].lidaEm).toBe(AGORA);
  });

  test('socket caiu: volta ao polling de reserva (5 s) e, ao reconectar, para e recarrega', async () => {
    const {servico} = criarServicoChat([mensagem({id: 1})]);
    const falso = criarTempoRealFalso();
    const {result} = await renderHook(() =>
      useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, {tempoReal: falso.tempoReal})}),
    );
    await passar(0);
    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    await passar(20_000);
    const comSocket = servico.buscarConversa.mock.calls.length;

    await act(async () => falso.ativa().aoMudarEstado('reconectando'));
    expect(result.current.conexao).toBe('reconectando');
    const aoCair = servico.buscarConversa.mock.calls.length;
    expect(aoCair).toBeGreaterThan(comSocket);
    await passar(10_000);
    expect(servico.buscarConversa.mock.calls.length).toBe(aoCair + 2);

    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    const aoVoltar = servico.buscarConversa.mock.calls.length;
    expect(aoVoltar).toBeGreaterThan(aoCair + 2);
    await passar(20_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(aoVoltar);
  });

  test('em segundo plano o socket é fechado; ao voltar, abre outro. Sair da conversa também fecha', async () => {
    const {servico} = criarServicoChat();
    const falso = criarTempoRealFalso();
    const apps = {chamadas: [] as ((v: boolean) => void)[]};
    const {unmount} = await renderHook(() =>
      useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, {tempoReal: falso.tempoReal}, apps)}),
    );
    await passar(0);
    expect(falso.conexoes).toHaveLength(1);
    expect(falso.conexoes[0].encerrada).toBe(false);

    await act(async () => apps.chamadas.forEach(chamar => chamar(false)));
    expect(falso.conexoes[0].encerrada).toBe(true);
    expect(falso.conexoes).toHaveLength(1);

    await act(async () => apps.chamadas.forEach(chamar => chamar(true)));
    expect(falso.conexoes).toHaveLength(2);
    expect(falso.conexoes[1].encerrada).toBe(false);

    await unmount();
    expect(falso.conexoes[1].encerrada).toBe(true);
  });

  test('sem serviço de tempo real o comportamento é o de antes: só consulta a cada 5 s', async () => {
    const {servico} = criarServicoChat();
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico)}));
    await passar(0);
    expect(result.current.conexao).toBe('desligado');
    await passar(10_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(3);
  });
});

describe('foto no chat', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));
  const JPEG = 'data:image/jpeg;base64,/9j/AAAA';

  test('escolher → pré-visualizar → confirmar envia a foto; cancelar descarta', async () => {
    const {servico} = criarServicoChat();
    const escolherFoto = jest.fn(async (): Promise<ResultadoDaFoto> => ({tipo: 'ok', dataUri: JPEG, bytes: 6}));
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, {escolherFoto})}));
    await passar(0);

    await act(async () => result.current.escolherFoto('camera'));
    expect(escolherFoto).toHaveBeenCalledWith('camera');
    expect(result.current.fotoPendente).toBe(JPEG);
    expect(servico.enviar).not.toHaveBeenCalled();

    await act(async () => result.current.cancelarFoto());
    expect(result.current.fotoPendente).toBeNull();
    expect(servico.enviar).not.toHaveBeenCalled();

    await act(async () => result.current.escolherFoto('galeria'));
    let enviou = false;
    await act(async () => {
      enviou = await result.current.confirmarFoto();
    });
    expect(enviou).toBe(true);
    expect(servico.enviar).toHaveBeenCalledWith({tipo: 'foto', imagem: JPEG}, undefined);
    expect(result.current.fotoPendente).toBeNull();
  });

  test('sem internet: avisa, mantém a pré-visualização e dá para tentar de novo', async () => {
    const {servico} = criarServicoChat();
    servico.enviar.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    const escolherFoto = jest.fn(async (): Promise<ResultadoDaFoto> => ({tipo: 'ok', dataUri: JPEG, bytes: 6}));
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, {escolherFoto})}));
    await passar(0);
    await act(async () => result.current.escolherFoto('camera'));
    await act(async () => {
      await result.current.confirmarFoto();
    });
    expect(result.current.erroDeEnvio).toBe('Sem conexão. Verifique a internet e tente de novo.');
    expect(result.current.fotoPendente).toBe(JPEG);
    await act(async () => {
      await result.current.confirmarFoto();
    });
    expect(result.current.fotoPendente).toBeNull();
    expect(result.current.erroDeEnvio).toBeNull();
  });

  test('erro ao obter a foto vira aviso e cancelamento não faz nada', async () => {
    const {servico} = criarServicoChat();
    const respostas: ResultadoDaFoto[] = [{tipo: 'erro', mensagem: 'A foto passa de 400 KB.'}, {tipo: 'cancelado'}];
    const escolherFoto = jest.fn(async () => respostas.shift()!);
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, {escolherFoto})}));
    await passar(0);
    await act(async () => result.current.escolherFoto('galeria'));
    expect(result.current.erroDeFoto).toBe('A foto passa de 400 KB.');
    expect(result.current.fotoPendente).toBeNull();
    await act(async () => result.current.escolherFoto('galeria'));
    expect(result.current.erroDeFoto).toBeNull();
    expect(result.current.fotoPendente).toBeNull();
  });
});

describe('leitura da foto escolhida', () => {
  // Base64 válido de `bytes` bytes (cada "YWFh" são 3 bytes; o resto usa o preenchimento "=").
  const base64 = (bytes: number) => 'YWFh'.repeat(Math.floor(bytes / 3)) + ['', 'YQ==', 'YWE='][bytes % 3];

  test('JPEG dentro do limite vira data URI', () => {
    const r = interpretarFotoEscolhida({assets: [{base64: base64(1000), type: 'image/jpeg'}]});
    expect(r.tipo).toBe('ok');
    expect(r.tipo === 'ok' && r.dataUri.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(r.tipo === 'ok' && r.bytes).toBe(1000);
  });

  test('acima de 400 KB, formato que não é JPEG, cancelamento e erro do sistema', () => {
    expect(interpretarFotoEscolhida({assets: [{base64: base64(400 * 1024 + 1), type: 'image/jpeg'}]})).toMatchObject({
      tipo: 'erro',
      mensagem: expect.stringMatching(/400 KB/),
    });
    expect(interpretarFotoEscolhida({assets: [{base64: base64(1000), type: 'image/png'}]})).toMatchObject({tipo: 'erro'});
    expect(interpretarFotoEscolhida({assets: [{type: 'image/jpeg'}]})).toMatchObject({tipo: 'erro'});
    expect(interpretarFotoEscolhida({didCancel: true})).toEqual({tipo: 'cancelado'});
    expect(interpretarFotoEscolhida({errorCode: 'camera_unavailable', errorMessage: 'Sem câmera'})).toEqual({
      tipo: 'erro',
      mensagem: 'Sem câmera',
    });
    expect(bytesDoBase64(base64(400 * 1024))).toBe(400 * 1024);
  });
});

describe('TelaChat: tempo real e foto', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  test('indicador discreto, com texto: "Reconectando…" e "Conectado em tempo real"', async () => {
    const {servico} = criarServicoChat();
    const falso = criarTempoRealFalso();
    await render(<TelaChat papel="motorista" titulo="Central" posicao={null} dependencias={dependencias(servico, {tempoReal: falso.tempoReal})} />);
    await passar(0);
    expect(screen.getByText('Reconectando…')).toBeOnTheScreen();
    expect(screen.getByLabelText('Reconectando…')).toBeOnTheScreen();
    await act(async () => falso.ativa().aoMudarEstado('conectado'));
    expect(screen.getByText('Conectado em tempo real')).toBeOnTheScreen();
    expect(screen.queryByText('Reconectando…')).toBeNull();
  });

  test('sem serviço de tempo real não há indicador', async () => {
    const {servico} = criarServicoChat();
    await render(<TelaChat papel="motorista" titulo="Central" posicao={null} dependencias={dependencias(servico)} />);
    await passar(0);
    expect(screen.queryByText(/tempo real|Reconectando/)).toBeNull();
  });

  test('"Enviar foto" abre câmera/galeria, mostra a pré-visualização e só envia ao confirmar', async () => {
    const {servico} = criarServicoChat();
    const escolherFoto = jest.fn(async (): Promise<ResultadoDaFoto> => ({tipo: 'ok', dataUri: 'data:image/jpeg;base64,/9j/AAAA', bytes: 6}));
    await render(<TelaChat papel="motorista" titulo="Central" posicao={null} dependencias={dependencias(servico, {escolherFoto})} />);
    await passar(0);

    await fireEvent.press(screen.getByRole('button', {name: 'Enviar foto'}));
    expect(screen.getByRole('button', {name: 'Tirar foto com a câmera'})).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Escolher foto da galeria'})).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Tirar foto com a câmera'}));
    await passar(0);

    expect(screen.getByText('Enviar esta foto?')).toBeOnTheScreen();
    expect(screen.getByLabelText('Pré-visualização da foto escolhida')).toBeOnTheScreen();
    expect(servico.enviar).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', {name: 'Confirmar envio'}));
    await passar(0);
    expect(servico.enviar).toHaveBeenCalledWith({tipo: 'foto', imagem: 'data:image/jpeg;base64,/9j/AAAA'}, undefined);
  });

  test('cancelar a pré-visualização não envia nada', async () => {
    const {servico} = criarServicoChat();
    const escolherFoto = jest.fn(async (): Promise<ResultadoDaFoto> => ({tipo: 'ok', dataUri: 'data:image/jpeg;base64,/9j/AAAA', bytes: 6}));
    await render(<TelaChat papel="gestor" motoristaId="M1" titulo="Carlos" dependencias={dependencias(servico, {escolherFoto})} />);
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar foto'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Escolher foto da galeria'}));
    await passar(0);
    await fireEvent.press(screen.getByRole('button', {name: 'Cancelar'}));
    expect(screen.queryByText('Enviar esta foto?')).toBeNull();
    expect(servico.enviar).not.toHaveBeenCalled();
  });

  test('em movimento (acima de 8 km/h) o botão "Enviar foto" fica bloqueado', async () => {
    const {servico} = criarServicoChat();
    const escolherFoto = jest.fn();
    await render(<TelaChat papel="motorista" titulo="Central" restrito posicao={null} dependencias={dependencias(servico, {escolherFoto})} />);
    await passar(0);
    const botao = screen.getByRole('button', {name: 'Enviar foto'});
    expect(botao).toBeDisabled();
    await fireEvent.press(botao);
    expect(screen.queryByRole('button', {name: 'Tirar foto com a câmera'})).toBeNull();
    expect(escolherFoto).not.toHaveBeenCalled();
  });

  test('mensagem de foto mostra a imagem no balão e ampliar/fechar funciona', async () => {
    const {servico} = criarServicoChat([mensagem({id: 5, tipo: 'foto', texto: undefined, autorPapel: 'gestor', autorId: 'G'})]);
    await render(<TelaChat papel="motorista" titulo="Central" posicao={null} dependencias={dependencias(servico)} />);
    await passar(0);
    const foto = screen.getByRole('imagebutton', {name: 'Foto enviada pelo gestor. Toque para ampliar'});
    await fireEvent.press(foto);
    expect(screen.getByRole('button', {name: 'Fechar foto'})).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Fechar foto'}));
    expect(screen.queryByRole('button', {name: 'Fechar foto'})).toBeNull();
  });
});
