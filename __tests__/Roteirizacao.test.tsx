import React from 'react';
import {Alert} from 'react-native';
import {fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {TelaGestorSprint} from '../src/telas/TelaGestorSprint';
import {aplicarOrdem, enderecoDoCandidato, paraOtimizar, textoDaEconomia, textoDosTotais} from '../src/roteirizacao';
import {CandidatoDeEndereco, Motorista, Parada, ResultadoDaOtimizacao, Rota, Usuario} from '../src/tipos';
import {ServicoRoteirizacao} from '../src/viewmodels/RoteirizacaoViewModel';

jest.setTimeout(20000);

const usuario: Usuario = {id: 'G-1', nome: 'Ana Gestora', email: 'ana@rotamestre.com', papel: 'gestor'};
const motoristas: Motorista[] = [
  {id: '1', nome: 'Carlos Mendes', email: 'carlos@rotamestre.com', veiculo: 'Sprinter • ABC-1234', disponivel: true},
];
const rotaBase: Rota = {
  id: 'RT-001',
  nome: 'Entregas Vale',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: '1',
  status: 'Programada',
  paradas: [
    {id: 'p1', tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua A, 10', janela: '08:30 - 09:30', observacao: '', status: 'Pendente', latitude: -23.18, longitude: -45.88},
    {id: 'p2', tipo: 'Coleta', destinatario: 'Distribuidora Vale', endereco: 'Rua B, 20', janela: '10:00 - 11:00', observacao: '', status: 'Pendente', latitude: -23.19, longitude: -45.89},
  ],
};

const PRACA: CandidatoDeEndereco = {rotulo: 'Praça Afonso Pena, Centro, São José dos Campos', latitude: -23.185, longitude: -45.887};
const PARQUE: CandidatoDeEndereco = {rotulo: 'Parque Vicentina Aranha, São José dos Campos', latitude: -23.188, longitude: -45.902};

let alerta: jest.SpyInstance;
beforeEach(() => {
  alerta = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => alerta.mockRestore());

function servicoFalso(): jest.Mocked<ServicoRoteirizacao> {
  return {geocodificar: jest.fn(), otimizar: jest.fn()};
}

async function renderizar(servico: ServicoRoteirizacao, rota: Rota = rotaBase, onAtualizarRota = jest.fn().mockResolvedValue(true)) {
  await render(
    <TelaGestorSprint
      usuario={usuario}
      rota={rota}
      motoristas={motoristas}
      onAtualizarRota={onAtualizarRota}
      onSair={jest.fn()}
      servicoRoteirizacao={servico}
    />,
  );
  return {onAtualizarRota};
}

const botao = (nome: string) => screen.getByRole('button', {name: nome});
const preencher = (rotulo: string, valor: string) => fireEvent.changeText(screen.getByLabelText(rotulo), valor);

async function abrirCriacao(servico: ServicoRoteirizacao) {
  const resultado = await renderizar(servico);
  await fireEvent.press(botao('Criar rota'));
  await preencher('Nome da rota', 'Entregas Centro');
  return resultado;
}

async function adicionarParada(destinatario: string, endereco: string) {
  await preencher('Destinatário', destinatario);
  await preencher('Endereço', endereco);
  await fireEvent.press(botao('Adicionar parada'));
}

function otimizacao(extra: Partial<ResultadoDaOtimizacao> = {}): ResultadoDaOtimizacao {
  return {
    ordem: ['p'],
    semCoordenadas: [],
    mudou: true,
    distanciaM: 8200,
    duracaoS: 1500,
    distanciaOriginalM: 12300,
    duracaoOriginalS: 2100,
    economiaM: 4100,
    metodo: 'osrm',
    aviso: null,
    ...extra,
  };
}

describe('busca de endereço com sugestões', () => {
  test('mostra as sugestões, o toque escolhe, preenche o campo e mostra a prévia no mapa', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA, PARQUE]);
    await abrirCriacao(servico);
    await preencher('Endereço', 'Praça Afonso Pena, São José dos Campos');

    await fireEvent.press(botao('Buscar endereço no mapa'));

    expect(servico.geocodificar).toHaveBeenCalledWith('Praça Afonso Pena, São José dos Campos');
    expect(await screen.findByText('Toque no endereço correto')).toBeOnTheScreen();
    expect(screen.queryByLabelText(/Pré-visualização no mapa/)).toBeNull();

    await fireEvent.press(botao(`Escolher endereço: ${PARQUE.rotulo}`));

    expect(screen.getByLabelText('Endereço').props.value).toBe(PARQUE.rotulo);
    expect(screen.getByLabelText(`Pré-visualização no mapa: ${PARQUE.rotulo}`)).toBeOnTheScreen();
    expect(botao(`Escolher endereço: ${PARQUE.rotulo}`).props.accessibilityState.selected).toBe(true);
  });

  test('as sugestões têm papel de botão, rótulo e alvo de pelo menos 48 dp', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA]);
    await abrirCriacao(servico);
    await preencher('Endereço', 'Praça Afonso Pena, São José');
    await fireEvent.press(botao('Buscar endereço no mapa'));

    const sugestao = await screen.findByRole('button', {name: `Escolher endereço: ${PRACA.rotulo}`});
    const estilo = Object.assign({}, ...[sugestao.props.style].flat(2).filter(Boolean));
    expect(estilo.minHeight).toBeGreaterThanOrEqual(48);
    expect(botao('Buscar endereço no mapa')).toBeOnTheScreen();
  });

  test('estado carregando enquanto procura, e o botão não aceita um segundo toque', async () => {
    const servico = servicoFalso();
    let concluir: (c: CandidatoDeEndereco[]) => void = () => {};
    servico.geocodificar.mockReturnValue(new Promise(resolve => (concluir = resolve)));
    await abrirCriacao(servico);
    await preencher('Endereço', 'Praça Afonso Pena, São José');
    // O manipulador fica pendente de propósito: não se aguarda o toque, só o que aparece na tela.
    fireEvent.press(botao('Buscar endereço no mapa'));

    expect(await screen.findByText('Procurando o endereço…')).toBeOnTheScreen();
    expect(botao('Buscar endereço no mapa').props.accessibilityState.disabled).toBe(true);

    concluir([PRACA]);
    expect(await screen.findByText('Toque no endereço correto')).toBeOnTheScreen();
    expect(screen.queryByText('Procurando o endereço…')).toBeNull();
  });

  test('estado vazio: nenhum endereço encontrado', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([]);
    await abrirCriacao(servico);
    await preencher('Endereço', 'Rua Que Nao Existe, 999');
    await fireEvent.press(botao('Buscar endereço no mapa'));

    expect(await screen.findByText(/Nenhum endereço encontrado/)).toBeOnTheScreen();
  });

  test('estado de erro mostra a mensagem do servidor e permite tentar de novo', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockRejectedValueOnce(new Error('Não foi possível localizar o endereço agora: os serviços de mapas estão indisponíveis.'));
    servico.geocodificar.mockResolvedValueOnce([PRACA]);
    await abrirCriacao(servico);
    await preencher('Endereço', 'Praça Afonso Pena, São José');
    await fireEvent.press(botao('Buscar endereço no mapa'));

    expect(await screen.findByText(/serviços de mapas estão indisponíveis/)).toBeOnTheScreen();

    await fireEvent.press(botao('Buscar endereço no mapa'));
    expect(await screen.findByText('Toque no endereço correto')).toBeOnTheScreen();
    expect(screen.queryByText(/serviços de mapas estão indisponíveis/)).toBeNull();
  });

  test('endereço curto demais não chama o servidor', async () => {
    const servico = servicoFalso();
    await abrirCriacao(servico);
    await preencher('Endereço', 'Rua');
    await fireEvent.press(botao('Buscar endereço no mapa'));

    expect(servico.geocodificar).not.toHaveBeenCalled();
    expect(screen.getByText(/Digite pelo menos 5 caracteres/)).toBeOnTheScreen();
  });

  test('mudar o texto depois de escolher descarta a prévia e as coordenadas', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA]);
    const {onAtualizarRota} = await abrirCriacao(servico);
    await preencher('Endereço', 'Praça Afonso Pena, São José');
    await fireEvent.press(botao('Buscar endereço no mapa'));
    await fireEvent.press(await screen.findByRole('button', {name: `Escolher endereço: ${PRACA.rotulo}`}));
    expect(screen.getByLabelText(/Pré-visualização no mapa/)).toBeOnTheScreen();

    await preencher('Endereço', `${PRACA.rotulo} 99`);
    expect(screen.queryByLabelText(/Pré-visualização no mapa/)).toBeNull();

    await preencher('Destinatário', 'Cliente 1');
    await fireEvent.press(botao('Adicionar parada'));
    await adicionarParada('Cliente 2', 'Rua B, 2');
    await fireEvent.press(botao('Organizar paradas'));
    await fireEvent.press(botao('Escolher motorista'));
    await fireEvent.press(screen.getByRole('radio', {name: 'Carlos Mendes'}));
    await fireEvent.press(botao('Confirmar atribuição'));

    const enviada: Rota = onAtualizarRota.mock.calls[0][0];
    expect(enviada.paradas.every((p: Parada) => p.latitude === undefined)).toBe(true);
  });

  test('a parada adicionada leva as coordenadas da sugestão escolhida', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA]);
    const {onAtualizarRota} = await abrirCriacao(servico);
    await preencher('Destinatário', 'Cliente 1');
    await preencher('Endereço', 'Praça Afonso Pena, São José');
    await fireEvent.press(botao('Buscar endereço no mapa'));
    await fireEvent.press(await screen.findByRole('button', {name: `Escolher endereço: ${PRACA.rotulo}`}));
    await fireEvent.press(botao('Adicionar parada'));
    expect(screen.queryByLabelText(/Pré-visualização no mapa/)).toBeNull();
    await adicionarParada('Cliente 2', 'Rua B, 2');
    await fireEvent.press(botao('Organizar paradas'));
    await fireEvent.press(botao('Escolher motorista'));
    await fireEvent.press(screen.getByRole('radio', {name: 'Carlos Mendes'}));
    await fireEvent.press(botao('Confirmar atribuição'));

    const enviada: Rota = onAtualizarRota.mock.calls[0][0];
    expect(enviada.paradas[0]).toMatchObject({endereco: PRACA.rotulo, latitude: PRACA.latitude, longitude: PRACA.longitude});
    expect(enviada.paradas[1].latitude).toBeUndefined();
  });
});

describe('otimizar ordem', () => {
  async function ateOrganizar(servico: ServicoRoteirizacao) {
    await abrirCriacao(servico);
    await adicionarParada('Padaria Sol', 'Rua C, 30');
    await adicionarParada('Depósito Norte', 'Rua D, 40');
    await adicionarParada('Mercado Central', 'Rua E, 50');
    await fireEvent.press(botao('Organizar paradas'));
  }

  const ordemNaTela = () => screen.getAllByText(/^(Padaria Sol|Depósito Norte|Mercado Central)$/).map(no => no.props.children);

  test('localiza as paradas sem coordenadas, otimiza e mostra nova ordem, totais e economia', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockImplementation(async endereco => [
      {rotulo: endereco, latitude: -23.1 - endereco.length / 100, longitude: -45.9},
    ]);
    servico.otimizar.mockImplementation(async paradas => {
      const ids = paradas.map(p => p.id);
      return otimizacao({ordem: [ids[0], ids[2], ids[1]]});
    });
    await ateOrganizar(servico);
    expect(ordemNaTela()).toEqual(['Padaria Sol', 'Depósito Norte', 'Mercado Central']);

    await fireEvent.press(botao('Otimizar ordem'));

    expect(await screen.findByText('Ordem sugerida')).toBeOnTheScreen();
    expect(servico.geocodificar).toHaveBeenCalledTimes(3);
    const enviadas = servico.otimizar.mock.calls[0][0];
    expect(enviadas).toHaveLength(3);
    expect(enviadas.every(p => typeof p.latitude === 'number' && typeof p.longitude === 'number')).toBe(true);
    expect(screen.getByText('Distância e tempo estimados: 8,2 km · 25 min')).toBeOnTheScreen();
    expect(screen.getByText('4,1 km a menos que a ordem atual.')).toBeOnTheScreen();
    // Nada muda até o gestor aceitar.
    expect(ordemNaTela().slice(0, 3)).toEqual(['Padaria Sol', 'Depósito Norte', 'Mercado Central']);

    await fireEvent.press(botao('Aceitar nova ordem'));

    expect(screen.queryByText('Ordem sugerida')).toBeNull();
    expect(ordemNaTela()).toEqual(['Padaria Sol', 'Mercado Central', 'Depósito Norte']);
  });

  test('descartar mantém a ordem atual', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA]);
    servico.otimizar.mockImplementation(async paradas => otimizacao({ordem: [...paradas.map(p => p.id)].reverse()}));
    await ateOrganizar(servico);

    await fireEvent.press(botao('Otimizar ordem'));
    await screen.findByText('Ordem sugerida');
    await fireEvent.press(botao('Descartar'));

    expect(screen.queryByText('Ordem sugerida')).toBeNull();
    expect(ordemNaTela()).toEqual(['Padaria Sol', 'Depósito Norte', 'Mercado Central']);
  });

  test('mostra "carregando" nas duas etapas', async () => {
    const servico = servicoFalso();
    let localizar: (c: CandidatoDeEndereco[]) => void = () => {};
    let otimizar: (r: ResultadoDaOtimizacao) => void = () => {};
    servico.geocodificar.mockReturnValue(new Promise(resolve => (localizar = resolve)));
    servico.otimizar.mockReturnValue(new Promise(resolve => (otimizar = resolve)));
    await ateOrganizar(servico);

    fireEvent.press(botao('Otimizar ordem'));
    expect(await screen.findByText('Localizando os endereços no mapa…')).toBeOnTheScreen();
    expect(botao('Otimizar ordem').props.accessibilityState.disabled).toBe(true);

    localizar([PRACA]);
    await waitFor(() => expect(screen.getByText('Localizando os endereços no mapa…')).toBeOnTheScreen());
    await waitFor(() => expect(servico.geocodificar).toHaveBeenCalledTimes(3));
    expect(await screen.findByText('Calculando a melhor ordem…')).toBeOnTheScreen();

    otimizar(otimizacao({mudou: false, economiaM: 0, ordem: []}));
    expect(await screen.findByText('A ordem atual já é a mais curta.')).toBeOnTheScreen();
  });

  test('erro do servidor aparece e o gestor pode tentar de novo', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA]);
    servico.otimizar.mockRejectedValueOnce(new Error('Sem conexão com o servidor. Verifique a internet e tente novamente.'));
    servico.otimizar.mockImplementationOnce(async paradas => otimizacao({ordem: paradas.map(p => p.id)}));
    await ateOrganizar(servico);

    await fireEvent.press(botao('Otimizar ordem'));
    expect(await screen.findByText(/Sem conexão com o servidor/)).toBeOnTheScreen();
    expect(botao('Otimizar ordem').props.accessibilityState.disabled).toBe(false);

    await fireEvent.press(botao('Otimizar ordem'));
    expect(await screen.findByText('Ordem sugerida')).toBeOnTheScreen();
    expect(screen.queryByText(/Sem conexão com o servidor/)).toBeNull();
  });

  test('estimativa (OSRM fora do ar) é identificada e o aviso do servidor é exibido', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA]);
    servico.otimizar.mockImplementation(async paradas =>
      otimizacao({ordem: paradas.map(p => p.id), metodo: 'estimativa', aviso: 'O serviço de rotas não respondeu: valores estimados.'}),
    );
    await ateOrganizar(servico);
    await fireEvent.press(botao('Otimizar ordem'));

    expect(await screen.findByText(/\(estimativa\)/)).toBeOnTheScreen();
    expect(screen.getByText('O serviço de rotas não respondeu: valores estimados.')).toBeOnTheScreen();
  });

  test('endereço não localizado: fica fora, mostra o aviso e "Corrigir endereço" volta ao formulário', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockImplementation(async endereco => (endereco === 'Rua D, 40' ? [] : [PRACA]));
    servico.otimizar.mockImplementation(async paradas =>
      otimizacao({ordem: paradas.filter(p => p.latitude !== undefined).map(p => p.id), semCoordenadas: ['x']}),
    );
    await ateOrganizar(servico);
    await fireEvent.press(botao('Otimizar ordem'));
    await screen.findByText('Ordem sugerida');
    await fireEvent.press(botao('Aceitar nova ordem'));

    expect(screen.getByText('Endereço não localizado: Depósito Norte. Fica fora da otimização.')).toBeOnTheScreen();
    const enviadas = servico.otimizar.mock.calls[0][0];
    expect(enviadas.find(p => p.latitude === undefined)).toBeDefined();

    await fireEvent.press(botao('Corrigir endereço'));

    expect(screen.getByLabelText('Destinatário').props.value).toBe('Depósito Norte');
    expect(screen.getByLabelText('Endereço').props.value).toBe('Rua D, 40');
    expect(screen.getByText('Paradas adicionadas (2)')).toBeOnTheScreen();
  });

  test('serviço de mapas fora do ar na localização: segue sem derrubar a tela', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockRejectedValue(new Error('indisponível'));
    servico.otimizar.mockRejectedValue(new Error('Para otimizar, ao menos duas paradas precisam ter o endereço localizado no mapa.'));
    await ateOrganizar(servico);
    await fireEvent.press(botao('Otimizar ordem'));

    expect(await screen.findByText(/ao menos duas paradas precisam ter o endereço localizado/)).toBeOnTheScreen();
    // O serviço fora do ar é tentado uma vez só.
    expect(servico.geocodificar).toHaveBeenCalledTimes(1);
  });
});

describe('rota salva com endereço não localizado', () => {
  const rotaSemCoordenadas: Rota = {
    ...rotaBase,
    paradas: [rotaBase.paradas[0], {...rotaBase.paradas[1], latitude: undefined, longitude: undefined}],
  };

  async function abrirDetalhe(servico: ServicoRoteirizacao, onAtualizarRota = jest.fn().mockResolvedValue(true)) {
    await renderizar(servico, rotaSemCoordenadas, onAtualizarRota);
    await fireEvent.press(screen.getByRole('tab', {name: 'Rotas'}));
    await fireEvent.press(screen.getByText('Entregas Vale'));
  }

  test('o gestor vê o aviso e escolhe outro candidato; a rota é salva com as coordenadas', async () => {
    const servico = servicoFalso();
    servico.geocodificar.mockResolvedValue([PRACA, PARQUE]);
    const onAtualizarRota = jest.fn().mockResolvedValue(true);
    await abrirDetalhe(servico, onAtualizarRota);

    expect(screen.getByText('Endereço não localizado: Distribuidora Vale. A parada não aparece no mapa.')).toBeOnTheScreen();
    await fireEvent.press(botao('Escolher endereço'));
    await fireEvent.press(botao('Buscar endereço no mapa'));
    await fireEvent.press(await screen.findByRole('button', {name: `Escolher endereço: ${PARQUE.rotulo}`}));

    expect(servico.geocodificar).toHaveBeenCalledWith('Rua B, 20');
    await waitFor(() => expect(onAtualizarRota).toHaveBeenCalledTimes(1));
    const enviada: Rota = onAtualizarRota.mock.calls[0][0];
    expect(enviada.paradas[1]).toMatchObject({endereco: PARQUE.rotulo, latitude: PARQUE.latitude, longitude: PARQUE.longitude});
    expect(enviada.paradas[0].latitude).toBe(-23.18);
  });

  test('rota com todas as paradas localizadas não mostra aviso', async () => {
    const servico = servicoFalso();
    await renderizar(servico);
    await fireEvent.press(screen.getByRole('tab', {name: 'Rotas'}));
    await fireEvent.press(screen.getByText('Entregas Vale'));
    expect(screen.queryByText(/Endereço não localizado/)).toBeNull();
  });
});

describe('funções de apoio', () => {
  const paradas: Parada[] = [
    {id: 'a', tipo: 'Entrega', destinatario: 'A', endereco: 'A', janela: '', observacao: '', status: 'Pendente', latitude: 1, longitude: 1},
    {id: 'b', tipo: 'Entrega', destinatario: 'B', endereco: 'B', janela: '', observacao: '', status: 'Pendente'},
    {id: 'c', tipo: 'Entrega', destinatario: 'C', endereco: 'C', janela: '09:00 - 10:00', observacao: '', status: 'Pendente', latitude: 2, longitude: 2},
    {id: 'd', tipo: 'Entrega', destinatario: 'D', endereco: 'D', janela: '', observacao: '', status: 'Pendente', latitude: 3, longitude: 3},
  ];

  test('aplicarOrdem põe as localizadas na nova ordem e as de fora no fim, na ordem relativa original', () => {
    const resultado = otimizacao({ordem: ['a', 'd', 'c'], semCoordenadas: ['b']});
    expect(aplicarOrdem(paradas, resultado).map(p => p.id)).toEqual(['a', 'd', 'c', 'b']);
  });

  test('paraOtimizar envia só id, janela e coordenadas quando existem', () => {
    expect(paraOtimizar(paradas)).toEqual([
      {id: 'a', janela: '', latitude: 1, longitude: 1},
      {id: 'b', janela: ''},
      {id: 'c', janela: '09:00 - 10:00', latitude: 2, longitude: 2},
      {id: 'd', janela: '', latitude: 3, longitude: 3},
    ]);
  });

  test('textos de economia e totais', () => {
    expect(textoDaEconomia(otimizacao())).toBe('4,1 km a menos que a ordem atual.');
    expect(textoDaEconomia(otimizacao({mudou: false, economiaM: 0}))).toBe('A ordem atual já é a mais curta.');
    expect(textoDaEconomia(otimizacao({economiaM: 40}))).toBe('Sem economia relevante em relação à ordem atual.');
    expect(textoDosTotais(otimizacao({metodo: 'estimativa'}))).toBe('8,2 km · 25 min (estimativa)');
  });

  test('enderecoDoCandidato respeita o limite de 200 caracteres do servidor', () => {
    expect(enderecoDoCandidato({rotulo: 'x'.repeat(250), latitude: 0, longitude: 0})).toHaveLength(200);
    expect(enderecoDoCandidato(PRACA)).toBe(PRACA.rotulo);
  });
});

describe('api: geocodificar e otimizar', () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
  });

  test('geocodificarEndereco faz POST /geocodificar com o endereço', async () => {
    const {geocodificarEndereco} = require('../src/servicos/api');
    const fetchFalso = jest.fn().mockResolvedValue({ok: true, status: 200, json: async () => ({candidatos: [PRACA]})});
    globalThis.fetch = fetchFalso as unknown as typeof fetch;
    expect(await geocodificarEndereco('Praça Afonso Pena, 10')).toEqual({candidatos: [PRACA]});
    const [url, opcoes] = fetchFalso.mock.calls[0];
    expect(String(url)).toMatch(/\/api\/geocodificar$/);
    expect(opcoes.method).toBe('POST');
    expect(JSON.parse(opcoes.body)).toEqual({endereco: 'Praça Afonso Pena, 10'});
  });

  test('otimizarParadas faz POST /rotas/otimizar e repassa a mensagem de erro do servidor', async () => {
    const {otimizarParadas} = require('../src/servicos/api');
    globalThis.fetch = jest
      .fn()
      .mockResolvedValueOnce({ok: true, status: 200, json: async () => otimizacao()})
      .mockResolvedValueOnce({ok: false, status: 422, json: async () => ({mensagem: 'Para otimizar, ao menos duas paradas precisam ter o endereço localizado no mapa.'})}) as unknown as typeof fetch;
    const paradas = [{id: 'a', latitude: 1, longitude: 2}, {id: 'b'}];
    expect((await otimizarParadas(paradas)).distanciaM).toBe(8200);
    await expect(otimizarParadas(paradas)).rejects.toThrow(/ao menos duas paradas/);
  });
});
