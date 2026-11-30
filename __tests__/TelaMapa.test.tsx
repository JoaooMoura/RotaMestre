import React from 'react';
import {act, fireEvent, render, screen, waitFor, within} from '@testing-library/react-native';
import * as api from '../src/servicos/api';
import {TelaMapa} from '../src/telas/TelaMapa';
import {Rota, Trajeto} from '../src/tipos';

jest.setTimeout(20000);

const mockPropsDoMapa: Record<string, any[]> = {Map: [], Camera: [], GeoJSONSource: [], Layer: [], Marker: []};

jest.mock('@maplibre/maplibre-react-native', () => {
  const mockReact = require('react');
  const {Pressable, View} = require('react-native');
  const registrar = (nome: string, props: any) => mockPropsDoMapa[nome].push(props);
  return {
    Map: (props: any) => {
      registrar('Map', props);
      return mockReact.createElement(View, {testID: 'mapa'}, props.children);
    },
    Camera: (props: any) => {
      registrar('Camera', props);
      return null;
    },
    GeoJSONSource: (props: any) => {
      registrar('GeoJSONSource', props);
      return mockReact.createElement(View, null, props.children);
    },
    Layer: (props: any) => {
      registrar('Layer', props);
      return null;
    },
    Marker: (props: any) => {
      registrar('Marker', props);
      return mockReact.createElement(Pressable, {testID: props.id, onPress: props.onPress}, props.children);
    },
  };
});

jest.mock('@react-native-vector-icons/material-design-icons', () => {
  const mockReact = require('react');
  const {Text} = require('react-native');
  return {
    MaterialDesignIcons: (props: any) => mockReact.createElement(Text, {testID: `icone-${props.name}`}),
  };
});

jest.mock('../src/servicos/api', () => ({
  ...jest.requireActual('../src/servicos/api'),
  obterTrajeto: jest.fn(),
}));

const obterTrajeto = api.obterTrajeto as jest.Mock;

const ROTA: Rota = {
  id: 'RT-001',
  nome: 'Entregas Vale',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: '1',
  status: 'Em andamento',
  paradas: [],
};

const TRAJETO: Trajeto = {
  rotaId: 'RT-001',
  geometria: {
    type: 'LineString',
    coordinates: [
      [-45.9, -23.2],
      [-45.7, -23.0],
      [-45.8, -23.4],
    ],
  },
  distanciaM: 7231,
  duracaoS: 532,
  calculadoEm: 1,
  manobras: [],
  paradas: [
    {id: 'p1', tipo: 'Entrega', destinatario: 'Aaaa', endereco: 'Rua A, 10', status: 'Concluída', latitude: -23.2, longitude: -45.9},
    {id: 'p2', tipo: 'Coleta', destinatario: 'Bbbb', endereco: 'Rua B, 20', status: 'Pendente', latitude: -23.4, longitude: -45.8},
  ],
};

function ultimo(nome: string) {
  const lista = mockPropsDoMapa[nome];
  return lista[lista.length - 1];
}

async function renderizar(onVoltar = jest.fn()) {
  await render(<TelaMapa rota={ROTA} onVoltar={onVoltar} />);
  return {onVoltar};
}

beforeEach(() => {
  obterTrajeto.mockReset();
  Object.values(mockPropsDoMapa).forEach(lista => (lista.length = 0));
});

test('enquanto o trajeto carrega, mostra o aviso de progresso e nenhum mapa', async () => {
  obterTrajeto.mockReturnValue(new Promise(() => {}));
  await renderizar();

  expect(screen.getByText('Traçando o trajeto...')).toBeTruthy();
  expect(screen.queryByTestId('mapa')).toBeNull();
});

test('pede o trajeto da rota que a tela recebeu', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();

  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());
  expect(obterTrajeto).toHaveBeenCalledWith('RT-001');
});

test('erro de conexão mostra a mensagem e "Tentar novamente" busca de novo', async () => {
  obterTrajeto.mockRejectedValueOnce(new api.ErroApi('Sem conexão com o servidor. Verifique a internet e tente novamente.', api.SEM_CONEXAO));
  obterTrajeto.mockResolvedValueOnce(TRAJETO);
  await renderizar();

  await waitFor(() => expect(screen.getByText('Não foi possível abrir o mapa')).toBeTruthy());
  expect(screen.getByText('Sem conexão com o servidor. Verifique a internet e tente novamente.')).toBeTruthy();

  await fireEvent.press(screen.getByRole('button', {name: 'Tentar novamente'}));

  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());
  expect(obterTrajeto).toHaveBeenCalledTimes(2);
});

test('paradas sem localização mostram "Trajeto indisponível" com a mensagem do servidor', async () => {
  obterTrajeto.mockRejectedValue(new api.ErroApi('Paradas sem localização no mapa: "Aaaa", "Sjajzj".', 422));
  await renderizar();

  await waitFor(() => expect(screen.getByText('Trajeto indisponível')).toBeTruthy());
  expect(screen.getByText('Paradas sem localização no mapa: "Aaaa", "Sjajzj".')).toBeTruthy();
  expect(screen.queryByTestId('mapa')).toBeNull();
});

test('com o trajeto pronto, o painel resume paradas, distância e tempo sem trânsito', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();

  await waitFor(() => expect(screen.getByText('2 paradas • 7,2 km • 9 min')).toBeTruthy());
  expect(screen.getByText(/sem trânsito/)).toBeTruthy();
});

test('cada parada vira um marcador numerado e acessível com o status', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();

  await waitFor(() => expect(screen.getByLabelText('Parada 1: Aaaa, Concluída')).toBeTruthy());
  expect(screen.getByLabelText('Parada 2: Bbbb, Pendente')).toBeTruthy();
  expect(screen.getByText('1')).toBeTruthy();
  expect(screen.getByText('2')).toBeTruthy();
});

test('só a parada concluída ganha o ícone de check (o status não depende só da cor)', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();

  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());
  expect(screen.getAllByTestId('icone-check-bold')).toHaveLength(1);
  expect(within(screen.getByTestId('parada-p1')).getByTestId('icone-check-bold')).toBeTruthy();
  expect(within(screen.getByTestId('parada-p2')).queryByTestId('icone-check-bold')).toBeNull();
});

test('tocar numa parada mostra os detalhes dela, e tocar em outra troca o painel', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('parada-p1')).toBeTruthy());

  await fireEvent.press(screen.getByTestId('parada-p1'));
  expect(screen.getByText('Aaaa', {exact: true})).toBeTruthy();
  expect(screen.getByText('Rua A, 10')).toBeTruthy();
  expect(screen.getByText('Entrega • Concluída')).toBeTruthy();
  expect(screen.queryByText('2 paradas • 7,2 km • 9 min')).toBeNull();

  await fireEvent.press(screen.getByTestId('parada-p2'));
  expect(screen.getByText('Rua B, 20')).toBeTruthy();
  expect(screen.getByText('Coleta • Pendente')).toBeTruthy();
  expect(screen.queryByText('Rua A, 10')).toBeNull();
});

test('tocar numa parada não reenvia a geometria nem refaz a camada (mesmas referências)', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('parada-p1')).toBeTruthy());

  const antes = {
    dados: ultimo('GeoJSONSource').data,
    paint: ultimo('Layer').paint,
    layout: ultimo('Layer').layout,
    visao: ultimo('Camera').initialViewState,
    posicao: mockPropsDoMapa.Marker.find(p => p.id === 'parada-p1').lngLat,
  };
  const rendersAntes = mockPropsDoMapa.GeoJSONSource.length;

  await fireEvent.press(screen.getByTestId('parada-p1'));

  expect(mockPropsDoMapa.GeoJSONSource.length).toBeGreaterThan(rendersAntes);
  expect(ultimo('GeoJSONSource').data).toBe(antes.dados);
  expect(ultimo('Layer').paint).toBe(antes.paint);
  expect(ultimo('Layer').layout).toBe(antes.layout);
  expect(ultimo('Camera').initialViewState).toBe(antes.visao);
  const marcadoresDepois = mockPropsDoMapa.Marker.filter(p => p.id === 'parada-p1');
  expect(marcadoresDepois[marcadoresDepois.length - 1].lngLat).toBe(antes.posicao);
});

test('a linha do trajeto leva a geometria recebida e usa a cor primária', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());

  expect(ultimo('GeoJSONSource').data).toEqual({type: 'Feature', properties: {}, geometry: TRAJETO.geometria});
  expect(ultimo('Layer').type).toBe('line');
  expect(ultimo('Layer').paint['line-color']).toBe('#1D4ED8');
});

test('a câmera enquadra todo o trajeto (oeste, sul, leste, norte) com folga para o painel', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());

  const visao = ultimo('Camera').initialViewState;
  expect(visao.bounds).toEqual([-45.9, -23.4, -45.7, -23.0]);
  expect(visao.padding.bottom).toBeGreaterThanOrEqual(120);
});

test('sem pontos na geometria, a câmera centra na primeira parada', async () => {
  obterTrajeto.mockResolvedValue({...TRAJETO, geometria: {type: 'LineString', coordinates: []}});
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());

  expect(ultimo('Camera').initialViewState).toEqual({center: [-45.9, -23.2], zoom: 12});
});

test('logo e atribuição ficam no topo, longe do painel inferior (atribuição visível)', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());

  expect(ultimo('Map').attributionPosition).toHaveProperty('top');
  expect(ultimo('Map').logoPosition).toHaveProperty('top');
  expect(ultimo('Map').mapStyle).toBe('http://127.0.0.1:8080/styles/rotamestre/style.json');
});

test('falha ao carregar o mapa de fundo avisa, mas mantém trajeto e paradas; ao recuperar, o aviso some', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  await renderizar();
  await waitFor(() => expect(screen.getByTestId('mapa')).toBeTruthy());
  expect(screen.queryByText(/mapa de fundo/)).toBeNull();

  await act(async () => {
    ultimo('Map').onDidFailLoadingMap();
  });
  expect(screen.getByText(/Não foi possível carregar o mapa de fundo/)).toBeTruthy();
  expect(screen.getByTestId('parada-p1')).toBeTruthy();
  expect(screen.getByText('2 paradas • 7,2 km • 9 min')).toBeTruthy();

  await act(async () => {
    ultimo('Map').onDidFinishLoadingMap();
  });
  expect(screen.queryByText(/mapa de fundo/)).toBeNull();
});

test('"Voltar" chama onVoltar', async () => {
  obterTrajeto.mockResolvedValue(TRAJETO);
  const {onVoltar} = await renderizar();

  await fireEvent.press(screen.getByText('Voltar'));

  expect(onVoltar).toHaveBeenCalledTimes(1);
});

test('o cabeçalho identifica a rota', async () => {
  obterTrajeto.mockReturnValue(new Promise(() => {}));
  await renderizar();

  expect(screen.getByText('Mapa da rota')).toBeTruthy();
  expect(screen.getByText('RT-001 - Entregas Vale')).toBeTruthy();
});
