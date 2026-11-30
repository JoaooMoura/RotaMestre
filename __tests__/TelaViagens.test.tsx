import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import {criarArmazenamentoDeViagensFalso, resumoDeTeste} from '../__mocks__/viagensFalso';
import {AvisoDeRegistro} from '../src/componentesLocalizacao';
import {TelaViagens} from '../src/telas/TelaViagens';
import {PontoRegistrado} from '../src/viagens';
import {useReproducaoViewModel, useViagensViewModel, VELOCIDADES_DA_REPRODUCAO} from '../src/viewmodels/ViagensViewModel';

const pontos: PontoRegistrado[] = [
  {la: -23.18, lo: -45.88, t: 1_700_000_000_000, p: 5},
  {la: -23.179, lo: -45.879, t: 1_700_000_002_000, p: 5},
  {la: -23.178, lo: -45.878, t: 1_700_000_004_000, p: 5},
  // lacuna de 10 min: o ponto seguinte abre um novo trecho
  {la: -23.17, lo: -45.87, t: 1_700_000_604_000, p: 6, g: 1},
];

async function armazenamentoComViagem(extra: Parameters<typeof resumoDeTeste>[0] = {}) {
  const armazenamento = criarArmazenamentoDeViagensFalso();
  const resumo = resumoDeTeste({pontos: pontos.length, lacunas: 1, segmentos: 1, ...extra});
  await armazenamento.salvarResumo(resumo);
  await armazenamento.salvarSegmento(resumo.id, 0, pontos);
  return {armazenamento, resumo};
}

describe('ViagensViewModel', () => {
  test('lista as viagens do motorista e apaga uma (com seus pontos)', async () => {
    const {armazenamento, resumo} = await armazenamentoComViagem();
    const {result} = await renderHook(() => useViagensViewModel('M-1', armazenamento));
    await waitFor(() => expect(result.current.estado.tipo).toBe('pronto'));
    expect(result.current.estado).toMatchObject({viagens: [{id: 'V-1'}]});

    await act(async () => {
      expect(await result.current.apagar(resumo)).toBe(true);
    });
    expect(result.current.estado).toEqual({tipo: 'pronto', viagens: []});
    expect(armazenamento.segmentos.size).toBe(0);
  });

  test('erro de leitura aparece como erro, não como lista vazia', async () => {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    armazenamento.listar = async () => {
      throw new Error('x');
    };
    const {result} = await renderHook(() => useViagensViewModel('M-1', armazenamento));
    await waitFor(() => expect(result.current.estado.tipo).toBe('erro'));
  });
});

describe('ReproducaoViewModel', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  test('toca na ordem do registro, pausa, salta a lacuna e recomeça ao tocar de novo', async () => {
    const {armazenamento, resumo} = await armazenamentoComViagem();
    const {result} = await renderHook(() => useReproducaoViewModel(resumo, armazenamento));
    await passar(0);
    expect(result.current.estado.tipo).toBe('pronto');
    expect(result.current.indice).toBe(0);

    await act(async () => result.current.definirVelocidade(4));
    await act(async () => result.current.alternar());
    const visitados = [result.current.indice];
    for (let i = 0; i < 6; i++) {
      await passar(300);
      visitados.push(result.current.indice);
    }
    // Sempre avança de um em um, na ordem; a lacuna não gera pontos no meio.
    expect(visitados.every((v, k) => k === 0 || v - visitados[k - 1] <= 1)).toBe(true);
    expect(result.current.indice).toBe(pontos.length - 1);
    expect(result.current.tocando).toBe(false);

    await act(async () => result.current.alternar()); // terminou: tocar de novo recomeça
    expect(result.current.indice).toBe(0);
    expect(result.current.tocando).toBe(true);
    await act(async () => result.current.alternar());
    expect(result.current.tocando).toBe(false);
    await act(async () => result.current.reiniciar());
    expect(result.current.indice).toBe(0);
  });

  test('viagem sem pontos (ou com 1) é "curta demais": sem erro e sem tocar', async () => {
    const armazenamento = criarArmazenamentoDeViagensFalso();
    const {result} = await renderHook(() => useReproducaoViewModel(resumoDeTeste({segmentos: 0}), armazenamento));
    await passar(0);
    expect(result.current.estado).toEqual({tipo: 'pronto', pontos: []});
    expect(result.current.curto).toBe(true);
    await act(async () => result.current.alternar());
    expect(result.current.tocando).toBe(false);
  });

  test('a barra de tempo leva a qualquer ponto, pausa e respeita os limites', async () => {
    const {armazenamento, resumo} = await armazenamentoComViagem();
    const {result} = await renderHook(() => useReproducaoViewModel(resumo, armazenamento));
    await passar(0);
    await act(async () => result.current.alternar());
    expect(result.current.tocando).toBe(true);
    await act(async () => result.current.irPara(2));
    expect(result.current.indice).toBe(2);
    expect(result.current.tocando).toBe(false);
    await act(async () => result.current.irPara(99));
    expect(result.current.indice).toBe(pontos.length - 1);
    await act(async () => result.current.irPara(-5));
    expect(result.current.indice).toBe(0);
  });

  test('velocidades 1x, 2x e 4x (começa em 1x) deixam o replay mais rápido', async () => {
    const {armazenamento, resumo} = await armazenamentoComViagem();
    const {result} = await renderHook(() => useReproducaoViewModel(resumo, armazenamento));
    await passar(0);
    expect(result.current.velocidade).toBe(1);
    expect([...VELOCIDADES_DA_REPRODUCAO]).toEqual([1, 2, 4]);
    // Pontos a 2 s: em 1x o passo espera 1,5 s (teto); em 4x, 375 ms (2 s / 4 = 500 ms, limitado a 1,5 s / 4).
    await act(async () => result.current.definirVelocidade(4));
    await act(async () => result.current.alternar());
    await passar(374);
    expect(result.current.indice).toBe(0);
    await passar(1);
    expect(result.current.indice).toBe(1);
  });
});

describe('TelaViagens', () => {
  test('sem viagens: explica que o trajeto é gravado no aparelho enquanto a rota está em andamento', async () => {
    await render(<TelaViagens usuarioId="M-1" armazenamento={criarArmazenamentoDeViagensFalso()} onVoltar={() => {}} />);
    expect(await screen.findByText('Nenhuma viagem gravada')).toBeTruthy();
    expect(screen.getByText(/mesmo sem internet/)).toBeTruthy();
    expect(screen.getByText('Viagens gravadas neste aparelho')).toBeTruthy();
  });

  test('lista com rota, duração, distância e lacunas; abre a reprodução e volta', async () => {
    const {armazenamento} = await armazenamentoComViagem();
    await render(<TelaViagens usuarioId="M-1" armazenamento={armazenamento} onVoltar={() => {}} />);
    expect(await screen.findByText('Rota de teste')).toBeTruthy();
    expect(screen.getByText(/10 min • 1,5 km/)).toBeTruthy();
    expect(screen.getByText(/4 pontos • 1 lacuna sem localização/)).toBeTruthy();

    await fireEvent.press(screen.getByText('Rota de teste'));
    expect(await screen.findByText('Replay da viagem')).toBeTruthy();
    expect(await screen.findByText(/1 de 4/)).toBeTruthy();
    expect(screen.getByText('Reproduzir')).toBeTruthy();
    expect(screen.getByLabelText('Velocidade 1x').props.accessibilityState.selected).toBe(true);

    await fireEvent.press(screen.getByText('Voltar'));
    expect(await screen.findByText('Histórico')).toBeTruthy();
  });

  test('viagem não fechada normalmente é identificada', async () => {
    const {armazenamento} = await armazenamentoComViagem({encerradaEm: null});
    await render(<TelaViagens usuarioId="M-1" armazenamento={armazenamento} onVoltar={() => {}} />);
    expect(await screen.findByText(/não foi fechada normalmente/)).toBeTruthy();
  });

  test('apagar pede confirmação e só então remove', async () => {
    const {armazenamento} = await armazenamentoComViagem();
    const alerta = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<TelaViagens usuarioId="M-1" armazenamento={armazenamento} onVoltar={() => {}} />);
    await fireEvent.press(await screen.findByText('Apagar'));
    expect(alerta).toHaveBeenCalledTimes(1);
    expect(armazenamento.resumos.size).toBe(1);
    const botoes = alerta.mock.calls[0][2] as {text: string; onPress?: () => void}[];
    await act(async () => botoes.find(b => b.text === 'Apagar')!.onPress!());
    await waitFor(() => expect(armazenamento.resumos.size).toBe(0));
    alerta.mockRestore();
  });
});

describe('aviso de gravação no motorista', () => {
  test('gravando, cheio e falha têm texto próprio; inativo não mostra nada', async () => {
    const {rerender} = await render(<AvisoDeRegistro estado="gravando" />);
    expect(screen.getByText('Seu trajeto está sendo gravado neste aparelho.')).toBeTruthy();
    await rerender(<AvisoDeRegistro estado="cheio" />);
    expect(screen.getByText(/Limite de pontos da viagem atingido/)).toBeTruthy();
    await rerender(<AvisoDeRegistro estado="falhou" />);
    expect(screen.getByText(/Não foi possível gravar o trajeto/)).toBeTruthy();
    await rerender(<AvisoDeRegistro estado="inativo" />);
    expect(screen.queryByText(/trajeto/)).toBeNull();
  });
});
