import React from 'react';
import {act, fireEvent, render, renderHook, screen} from '@testing-library/react-native';
import {
  descreverCoordenadas,
  formatarHoraDaMensagem,
  linkDoMapa,
  POLITICA_CHAT,
  resumirMensagem,
  validarTextoDaMensagem,
} from '../src/chat';
import {NavegacaoInferior} from '../src/componentes';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {TelaChat} from '../src/telas/TelaChat';
import {MensagemDoChat} from '../src/tipos';
import {
  DependenciasChat,
  ServicoChat,
  useChatViewModel,
  useNaoLidasViewModel,
} from '../src/viewmodels/ChatViewModel';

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

function criarServico(inicial: MensagemDoChat[] = []) {
  const mensagens = [...inicial];
  const servico = {
    buscarConversa: jest.fn(async (_id?: string, resumo?: boolean) => ({
      motoristaId: 'M1',
      ...(resumo ? {} : {mensagens: [...mensagens]}),
      naoLidas: mensagens.filter(m => m.autorPapel === 'gestor' && m.lidaEm === null).length,
    })),
    buscarConversas: jest.fn(async () => ({
      conversas: [{motoristaId: 'M1', nome: 'Carlos', naoLidas: 2, ultimaMensagem: null}],
      totalNaoLidas: 2,
    })),
    enviar: jest.fn(async (nova: any, _id?: string) => {
      const criada = mensagem({id: mensagens.length + 1, autorPapel: 'gestor', autorId: 'G', ...nova, lidaEm: null});
      mensagens.push(criada);
      return criada;
    }),
    marcarLidas: jest.fn(async () => ({marcadas: 1})),
  } satisfies ServicoChat;
  return {servico, mensagens};
}

function dependencias(servico: ServicoChat, emPrimeiroPlano = {chamadas: [] as ((v: boolean) => void)[]}): DependenciasChat {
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
  };
}

describe('regras do chat', () => {
  test('texto: de 1 a 500 caracteres depois do trim', () => {
    expect(validarTextoDaMensagem('')).toMatch(/Escreva/);
    expect(validarTextoDaMensagem('   ')).toMatch(/Escreva/);
    expect(validarTextoDaMensagem('oi')).toBeNull();
    expect(validarTextoDaMensagem(`  ${'a'.repeat(500)}  `)).toBeNull();
    expect(validarTextoDaMensagem('a'.repeat(501))).toMatch(/no máximo 500/);
    expect(POLITICA_CHAT.conversaMs).toBe(5000);
    expect(POLITICA_CHAT.contadorMs).toBe(30_000);
  });

  test('hora: só a hora no mesmo dia, com a data nos outros', () => {
    expect(formatarHoraDaMensagem(new Date(2026, 10, 29, 9, 5).getTime(), AGORA)).toBe('09:05');
    expect(formatarHoraDaMensagem(new Date(2026, 10, 28, 22, 40).getTime(), AGORA)).toBe('28/11 22:40');
  });

  test('textos auxiliares', () => {
    expect(descreverCoordenadas(-23.18, -45.886123)).toBe('-23.18000, -45.88612');
    expect(linkDoMapa(-23.18, -45.88)).toBe('geo:-23.18,-45.88?q=-23.18,-45.88');
    expect(resumirMensagem(null)).toBe('Nenhuma mensagem ainda.');
    expect(resumirMensagem(mensagem({tipo: 'localizacao', texto: undefined, latitude: 1, longitude: 2}))).toBe(
      'Localização compartilhada',
    );
    expect(resumirMensagem(mensagem())).toBe('Cheguei');
  });
});

describe('useChatViewModel', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  test('carrega ao abrir e atualiza a cada 5 s', async () => {
    const {servico} = criarServico([mensagem({autorPapel: 'gestor', autorId: 'G'})]);
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico)}));
    await passar(0);
    expect(result.current.estado.tipo).toBe('pronto');
    expect(servico.buscarConversa).toHaveBeenCalledTimes(1);
    await passar(5000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(2);
    await passar(10_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(4);
  });

  test('só consulta em primeiro plano: para no fundo e consulta de imediato ao voltar', async () => {
    const {servico} = criarServico();
    const apps = {chamadas: [] as ((v: boolean) => void)[]};
    await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico, apps)}));
    await passar(0);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(1);

    await act(async () => apps.chamadas.forEach(chamar => chamar(false)));
    await passar(20_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(1);

    await act(async () => apps.chamadas.forEach(chamar => chamar(true)));
    expect(servico.buscarConversa).toHaveBeenCalledTimes(2);
    await passar(5000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(3);
  });

  test('para de consultar ao sair da tela', async () => {
    const {servico} = criarServico();
    const {unmount} = await renderHook(() =>
      useChatViewModel({papel: 'motorista', dependencias: dependencias(servico)}),
    );
    await passar(0);
    await unmount();
    await passar(20_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(1);
  });

  test('marca como lidas só as recebidas e avisa quem acompanha o contador', async () => {
    const {servico} = criarServico([
      mensagem({id: 1, autorPapel: 'motorista'}),
      mensagem({id: 2, autorPapel: 'gestor', autorId: 'G', texto: 'Ok'}),
    ]);
    const aoMarcarLidas = jest.fn();
    const {result} = await renderHook(() =>
      useChatViewModel({papel: 'motorista', aoMarcarLidas, dependencias: dependencias(servico)}),
    );
    await passar(0);
    expect(servico.marcarLidas).toHaveBeenCalledTimes(1);
    expect(aoMarcarLidas).toHaveBeenCalledTimes(1);
    const mensagens = (result.current.estado as any).mensagens as MensagemDoChat[];
    expect(mensagens[0].lidaEm).toBeNull();
    expect(mensagens[1].lidaEm).toBe(AGORA);
  });

  test('conversa sem mensagens novas não chama marcar como lidas', async () => {
    const {servico} = criarServico([mensagem({lidaEm: 1})]);
    await renderHook(() => useChatViewModel({papel: 'gestor', motoristaId: 'M1', dependencias: dependencias(servico)}));
    await passar(0);
    expect(servico.marcarLidas).not.toHaveBeenCalled();
  });

  test('o gestor informa o motorista da conversa', async () => {
    const {servico} = criarServico();
    await renderHook(() => useChatViewModel({papel: 'gestor', motoristaId: 'M1', dependencias: dependencias(servico)}));
    await passar(0);
    expect(servico.buscarConversa).toHaveBeenCalledWith('M1');
  });

  test('enviar texto manda sem espaços nas pontas e acrescenta a mensagem; valida antes de chamar a API', async () => {
    const {servico} = criarServico();
    const {result} = await renderHook(() => useChatViewModel({papel: 'gestor', motoristaId: 'M1', dependencias: dependencias(servico)}));
    await passar(0);

    let ok = true;
    await act(async () => {
      ok = await result.current.enviarTexto('   ');
    });
    expect(ok).toBe(false);
    expect(servico.enviar).not.toHaveBeenCalled();
    expect(result.current.erroDeEnvio).toMatch(/Escreva/);

    await act(async () => {
      ok = await result.current.enviarTexto('  Pode descarregar  ');
    });
    expect(ok).toBe(true);
    expect(servico.enviar).toHaveBeenCalledWith({tipo: 'texto', texto: 'Pode descarregar'}, 'M1');
    expect((result.current.estado as any).mensagens).toHaveLength(1);
    expect(result.current.erroDeEnvio).toBeNull();
  });

  test('enviar a localização', async () => {
    const {servico} = criarServico();
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico)}));
    await passar(0);
    await act(async () => {
      await result.current.enviarLocalizacao({latitude: -23.18, longitude: -45.88});
    });
    expect(servico.enviar).toHaveBeenCalledWith({tipo: 'localizacao', latitude: -23.18, longitude: -45.88}, undefined);
  });

  test('sem internet ao carregar: erro claro e tenta de novo; ao enviar: avisa e mantém o histórico', async () => {
    const {servico} = criarServico([mensagem()]);
    servico.buscarConversa.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico)}));
    await passar(0);
    expect(result.current.estado).toEqual({tipo: 'erro', mensagem: 'Sem conexão. Verifique a internet e tente de novo.'});
    await act(async () => {
      await result.current.recarregar();
    });
    expect(result.current.estado.tipo).toBe('pronto');

    servico.enviar.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    let ok = true;
    await act(async () => {
      ok = await result.current.enviarTexto('oi');
    });
    expect(ok).toBe(false);
    expect(result.current.erroDeEnvio).toMatch(/Sem conexão/);
    expect(result.current.estado.tipo).toBe('pronto');

    // Uma consulta que falha depois de ter dados mantém o histórico e só avisa.
    servico.buscarConversa.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    await passar(5000);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', falhaRecente: expect.stringMatching(/Sem conexão/)});
  });

  test('401 não vira mensagem de erro (a sessão trata)', async () => {
    const {servico} = criarServico();
    servico.buscarConversa.mockRejectedValue(new ErroApi('Sessão expirada', 401));
    const {result} = await renderHook(() => useChatViewModel({papel: 'motorista', dependencias: dependencias(servico)}));
    await passar(0);
    expect(result.current.estado.tipo).toBe('carregando');
  });
});

describe('useNaoLidasViewModel', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  test('motorista: consulta leve (só a contagem) a cada 30 s', async () => {
    const {servico} = criarServico([mensagem({autorPapel: 'gestor', autorId: 'G'})]);
    const {result} = await renderHook(() => useNaoLidasViewModel('motorista', true, dependencias(servico)));
    await passar(0);
    expect(servico.buscarConversa).toHaveBeenCalledWith(undefined, true);
    expect(result.current.total).toBe(1);
    await passar(29_000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(1);
    await passar(1000);
    expect(servico.buscarConversa).toHaveBeenCalledTimes(2);
  });

  test('gestor: total e não lidas por motorista', async () => {
    const {servico} = criarServico();
    const {result} = await renderHook(() => useNaoLidasViewModel('gestor', true, dependencias(servico)));
    await passar(0);
    expect(result.current.total).toBe(2);
    expect(result.current.porMotorista).toEqual({M1: 2});
  });

  test('inativo (conversa aberta) não consulta; falha mantém o último valor', async () => {
    const {servico} = criarServico([mensagem({autorPapel: 'gestor', autorId: 'G'})]);
    const {result, rerender} = await renderHook(
      ({ativo}: {ativo: boolean}) => useNaoLidasViewModel('motorista', ativo, dependencias(servico)),
      {initialProps: {ativo: false}},
    );
    await passar(60_000);
    expect(servico.buscarConversa).not.toHaveBeenCalled();

    await rerender({ativo: true});
    await passar(0);
    expect(result.current.total).toBe(1);

    servico.buscarConversa.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    await passar(30_000);
    expect(result.current.total).toBe(1);
  });
});

describe('NavegacaoInferior com selo', () => {
  test('mostra o contador e o inclui no nome acessível; zero não mostra nada', async () => {
    const itens = [
      {nome: 'Hoje', icone: 'home-outline' as const, iconeAtivo: 'home' as const},
      {nome: 'Central', icone: 'message-text-outline' as const, iconeAtivo: 'message-text' as const, selo: 3},
    ];
    await render(<NavegacaoInferior itens={itens} ativa="Hoje" onPress={jest.fn()} />);
    expect(screen.getByText('3')).toBeOnTheScreen();
    expect(screen.getByRole('tab', {name: 'Central, 3 não lidas'})).toBeOnTheScreen();
    await screen.rerender(<NavegacaoInferior itens={[itens[0], {...itens[1], selo: 0}]} ativa="Hoje" onPress={jest.fn()} />);
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.getByRole('tab', {name: 'Central'})).toBeOnTheScreen();
  });
});

describe('TelaChat', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  async function montar(propriedades: Partial<React.ComponentProps<typeof TelaChat>> = {}, inicial: MensagemDoChat[] = []) {
    const fake = criarServico(inicial);
    await render(
      <TelaChat
        papel="motorista"
        titulo="Central"
        subtitulo="Conversa com o gestor"
        posicao={{latitude: -23.18, longitude: -45.88}}
        dependencias={dependencias(fake.servico)}
        {...propriedades}
      />,
    );
    await passar(0);
    return fake;
  }

  test('estado vazio explica o que fazer', async () => {
    await montar();
    expect(screen.getByText('Nenhuma mensagem ainda')).toBeOnTheScreen();
    expect(screen.getByText(/Escreva para o gestor ou envie a sua localização/)).toBeOnTheScreen();
  });

  test('mostra o histórico: texto, localização, hora e "Lida" nas minhas', async () => {
    await montar({}, [
      mensagem({id: 1, texto: 'Cheguei na doca', lidaEm: AGORA}),
      mensagem({id: 2, autorPapel: 'gestor', autorId: 'G', texto: 'Pode descarregar'}),
      mensagem({id: 3, tipo: 'localizacao', texto: undefined, latitude: -23.18, longitude: -45.88}),
    ]);
    expect(screen.getByText('Cheguei na doca')).toBeOnTheScreen();
    expect(screen.getByText('Pode descarregar')).toBeOnTheScreen();
    expect(screen.getByText('Localização compartilhada')).toBeOnTheScreen();
    expect(screen.getByText('-23.18000, -45.88000')).toBeOnTheScreen();
    expect(screen.getByText('14:29 · Lida')).toBeOnTheScreen();
  });

  test('enviar texto: limpa o campo só quando o servidor aceita; falha mantém o texto e avisa', async () => {
    const fake = await montar();
    const campo = screen.getByLabelText('Escreva sua mensagem');
    const enviar = screen.getByRole('button', {name: 'Enviar mensagem'});
    expect(enviar).toBeDisabled();

    await fireEvent.changeText(campo, 'Atrasei 10 min');
    expect(screen.getByRole('button', {name: 'Enviar mensagem'})).toBeEnabled();

    fake.servico.enviar.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}));
    await passar(0);
    expect(screen.getByDisplayValue('Atrasei 10 min')).toBeOnTheScreen();
    expect(screen.getByText(/Sem conexão/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Enviar mensagem'}));
    await passar(0);
    expect(screen.queryByDisplayValue('Atrasei 10 min')).toBeNull();
    expect(screen.getByText('Atrasei 10 min')).toBeOnTheScreen();
  });

  test('enviar minha localização manda a posição atual', async () => {
    const fake = await montar();
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar minha localização'}));
    await passar(0);
    expect(fake.servico.enviar).toHaveBeenCalledWith({tipo: 'localizacao', latitude: -23.18, longitude: -45.88}, undefined);
  });

  test('sem GPS atual o botão de localização fica desabilitado, com explicação', async () => {
    const fake = await montar({posicao: null});
    expect(screen.getByRole('button', {name: 'Enviar minha localização'})).toBeDisabled();
    expect(screen.getByText(/A localização é lida com a rota em andamento/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar minha localização'}));
    expect(fake.servico.enviar).not.toHaveBeenCalled();
  });

  test('o gestor não vê o botão de localização', async () => {
    await montar({papel: 'gestor', motoristaId: 'M1', posicao: undefined, titulo: 'Carlos'});
    expect(screen.queryByRole('button', {name: 'Enviar minha localização'})).toBeNull();
    expect(screen.getByPlaceholderText('Mensagem para o motorista')).toBeOnTheScreen();
  });

  test('em movimento (acima de 8 km/h): digitação bloqueada, aviso visível e a localização segue liberada', async () => {
    const fake = await montar({restrito: true});
    expect(screen.getByText(/Digitação bloqueada: veículo em movimento/)).toBeOnTheScreen();
    expect(screen.getByLabelText('Escreva sua mensagem').props.editable).toBe(false);
    expect(screen.getByRole('button', {name: 'Enviar minha localização'})).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', {name: 'Enviar minha localização'}));
    await passar(0);
    expect(fake.servico.enviar).toHaveBeenCalledTimes(1);
  });

  test('parado: o campo aceita digitação e não há aviso', async () => {
    await montar({restrito: false});
    expect(screen.queryByText(/Digitação bloqueada/)).toBeNull();
    expect(screen.getByLabelText('Escreva sua mensagem').props.editable).not.toBe(false);
  });

  test('erro ao carregar: mensagem clara e tentar novamente', async () => {
    const fake = criarServico();
    fake.servico.buscarConversa.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    await render(<TelaChat papel="motorista" titulo="Central" posicao={null} dependencias={dependencias(fake.servico)} />);
    await passar(0);
    expect(screen.getByText('Não foi possível carregar a conversa')).toBeOnTheScreen();
    expect(screen.getByText('Sem conexão. Verifique a internet e tente de novo.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Tentar novamente'}));
    await passar(0);
    expect(screen.getByText('Nenhuma mensagem ainda')).toBeOnTheScreen();
  });

  test('sem internet depois de carregar: o histórico fica e aparece o aviso', async () => {
    const fake = criarServico([mensagem({texto: 'Cheguei na doca'})]);
    await render(<TelaChat papel="motorista" titulo="Central" posicao={null} dependencias={dependencias(fake.servico)} />);
    await passar(0);
    fake.servico.buscarConversa.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    await passar(5000);
    expect(screen.getByText('Cheguei na doca')).toBeOnTheScreen();
    expect(screen.getByText('Sem conexão. Verifique a internet e tente de novo.')).toBeOnTheScreen();
  });

  test('"Abrir no mapa" abre o link geo: e avisa se não houver app de mapas', async () => {
    const abrir = jest.fn().mockResolvedValue(undefined);
    await montar({abrirLink: abrir}, [mensagem({tipo: 'localizacao', texto: undefined, latitude: -23.18, longitude: -45.88})]);
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir no mapa'}));
    expect(abrir).toHaveBeenCalledWith('geo:-23.18,-45.88?q=-23.18,-45.88');

    abrir.mockRejectedValueOnce(new Error('sem app'));
    await fireEvent.press(screen.getByRole('button', {name: 'Abrir no mapa'}));
    await passar(0);
    expect(screen.getByText('Não foi possível abrir o mapa neste aparelho.')).toBeOnTheScreen();
  });
});
