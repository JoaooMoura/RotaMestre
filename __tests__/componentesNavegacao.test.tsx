import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {AvisoDeVoz, FaixaDaManobra, PainelDeNavegacao, PrevisaoDeChegada} from '../src/componentesNavegacao';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {GuiaDeNavegacao} from '../src/navegacao';
import {EstadoDaVoz} from '../src/viewmodels/guiaDeNavegacao';

const {plano} = criarRotaDeReferencia();

const guia = (parcial: Partial<GuiaDeNavegacao> = {}): GuiaDeNavegacao => ({
  progressoM: 500,
  manobra: plano.manobras[1],
  seguinte: plano.manobras[2],
  distanciaAteManobraM: 287,
  restanteM: 1900,
  restanteS: 475,
  foraDaRota: false,
  distanciaDaRotaM: 3,
  chegou: false,
  velocidade: {kmh: null, limiteKmh: null, excesso: false},
  ...parcial,
});

const voz = (parcial: Partial<EstadoDaVoz> = {}): EstadoDaVoz => ({
  disponibilidade: 'disponivel',
  ligada: true,
  falhou: false,
  ultimaFala: null,
  ...parcial,
});

describe('FaixaDaManobra', () => {
  test('instrução normal: distância grande, texto da manobra e a seguinte', async () => {
    await render(<FaixaDaManobra guia={guia()} chegou={false} semLocalizacao={false} />);

    expect(screen.getByText('287 m')).toBeTruthy();
    expect(screen.getByText('Vire à esquerda na Avenida B')).toBeTruthy();
    expect(screen.getByText(/Depois: Você chegou à parada 2/)).toBeTruthy();
    expect(screen.getByLabelText('Em 287 m: Vire à esquerda na Avenida B')).toBeTruthy();
  });

  test('sem guia ainda: "Calculando sua posição na rota"', async () => {
    await render(<FaixaDaManobra guia={null} chegou={false} semLocalizacao={false} />);
    expect(screen.getByText('Calculando sua posição na rota...')).toBeTruthy();
  });

  test('fora da rota: texto claro e orientação de voltar ao trajeto', async () => {
    await render(<FaixaDaManobra guia={guia({foraDaRota: true})} chegou={false} semLocalizacao={false} />);

    expect(screen.getByText('Você saiu da rota')).toBeTruthy();
    expect(screen.getByText(/Volte ao trajeto azul/)).toBeTruthy();
    expect(screen.queryByText('287 m')).toBeNull();
  });

  test('sinal perdido tem prioridade e diz que a orientação está pausada', async () => {
    await render(<FaixaDaManobra guia={guia({foraDaRota: true})} chegou={false} semLocalizacao />);

    expect(screen.getByText('Sinal de GPS perdido')).toBeTruthy();
    expect(screen.getByText(/orientação está pausada/)).toBeTruthy();
    expect(screen.queryByText('Você saiu da rota')).toBeNull();
  });

  test('chegada mostra o texto da chegada', async () => {
    const chegada = plano.manobras[plano.manobras.length - 1];
    await render(<FaixaDaManobra guia={guia({manobra: chegada, seguinte: null})} chegou semLocalizacao={false} />);
    expect(screen.getByText('Você chegou ao seu destino. O local fica à esquerda')).toBeTruthy();
  });

  test('guia sem manobra: "Siga a rota"', async () => {
    await render(<FaixaDaManobra guia={guia({manobra: null, seguinte: null})} chegou={false} semLocalizacao={false} />);
    expect(screen.getByText('Siga a rota')).toBeTruthy();
  });

  test('a navegação não se descreve como baseada em trânsito (sem a palavra "trânsito" na faixa)', async () => {
    await render(<FaixaDaManobra guia={guia()} chegou={false} semLocalizacao={false} />);
    expect(screen.queryByText(/trânsito/i)).toBeNull();
  });
});

describe('AvisoDeVoz', () => {
  test('voz normal não mostra aviso', async () => {
    await render(<AvisoDeVoz voz={voz()} aoInstalarVoz={() => {}} />);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('sem voz em português: avisa e oferece instalar', async () => {
    const aoInstalarVoz = jest.fn();
    await render(<AvisoDeVoz voz={voz({disponibilidade: 'semPortugues'})} aoInstalarVoz={aoInstalarVoz} />);

    expect(screen.getByText(/Sem voz em português/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', {name: 'Instalar voz'}));
    expect(aoInstalarVoz).toHaveBeenCalledTimes(1);
  });

  test('voz indisponível: avisa, sem botão de instalar', async () => {
    await render(<AvisoDeVoz voz={voz({disponibilidade: 'indisponivel'})} aoInstalarVoz={() => {}} />);
    expect(screen.getByText(/Voz indisponível/)).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Instalar voz'})).toBeNull();
  });

  test('falha ao falar: pede para acompanhar pela tela; desligada por escolha não incomoda', async () => {
    const {rerender} = await render(<AvisoDeVoz voz={voz({falhou: true})} aoInstalarVoz={() => {}} />);
    expect(screen.getByText(/Não foi possível falar/)).toBeTruthy();

    await rerender(<AvisoDeVoz voz={voz({falhou: true, ligada: false})} aoInstalarVoz={() => {}} />);
    expect(screen.queryByText(/Não foi possível falar/)).toBeNull();
  });
});

describe('PainelDeNavegacao', () => {
  const propriedades = () => ({aoAlternarVoz: jest.fn(), aoEncerrar: jest.fn(), aoInstalarVoz: jest.fn()});

  test('mostra o que resta (distância e tempo) com a ressalva de que não considera trânsito', async () => {
    await render(<PainelDeNavegacao guia={guia()} voz={voz()} {...propriedades()} />);

    expect(screen.getByText('Restam 1,9 km • 8 min')).toBeTruthy();
    expect(screen.getByText(/sem trânsito/)).toBeTruthy();
  });

  test('perto do destino (menos de 50 m) mostra só a distância, sem "1 min" enganoso', async () => {
    await render(<PainelDeNavegacao guia={guia({restanteM: 0, restanteS: 0})} voz={voz()} {...propriedades()} />);
    expect(screen.getByText('Restam 0 m')).toBeTruthy();
  });

  test('alternar a voz e encerrar chamam os callbacks', async () => {
    const p = propriedades();
    await render(<PainelDeNavegacao guia={guia()} voz={voz()} {...p} />);

    await fireEvent.press(screen.getByRole('switch', {name: 'Voz da navegação'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Encerrar navegação'}));

    expect(p.aoAlternarVoz).toHaveBeenCalledTimes(1);
    expect(p.aoEncerrar).toHaveBeenCalledTimes(1);
  });

  test('o botão de voz diz o estado e fica desabilitado sem voz disponível', async () => {
    const p = propriedades();
    await render(<PainelDeNavegacao guia={guia()} voz={voz({disponibilidade: 'indisponivel', ligada: true})} {...p} />);

    expect(screen.getByText('Voz: ligada')).toBeTruthy();
    expect(screen.getByRole('switch', {name: 'Voz da navegação'}).props.accessibilityState.disabled).toBe(true);
  });

  test('sem guia ainda, o painel mostra só os controles', async () => {
    await render(<PainelDeNavegacao guia={null} voz={voz({ligada: false})} {...propriedades()} />);

    expect(screen.queryByText(/Restam/)).toBeNull();
    expect(screen.getByText('Voz: desligada')).toBeTruthy();
  });
});

describe('PrevisaoDeChegada', () => {
  const previsao = (numero: number, chegadaEm: number | null) => ({
    paradaId: `P${numero}`,
    numero,
    destinatario: `Cliente ${numero}`,
    chegadaEm,
    distanciaM: 500 * numero,
  });
  const hora = (h: number, m: number) => new Date(2026, 10, 7, h, m).getTime();

  test('mostra a próxima e a final como estimativa, sem prometer trânsito em tempo real', async () => {
    await render(<PrevisaoDeChegada previsoes={[previsao(2, hora(14, 10)), previsao(3, hora(14, 45))]} suposicaoDePartida={false} />);

    expect(screen.getByText('Próxima parada 2: 14:10 • Final: 14:45')).toBeTruthy();
    expect(screen.getByText(/Previsão estimada\. Não considera o trânsito em tempo real\./)).toBeTruthy();
  });

  test('antes de iniciar avisa que supõe sair agora', async () => {
    await render(<PrevisaoDeChegada previsoes={[previsao(1, hora(9, 0))]} suposicaoDePartida />);
    expect(screen.getByText(/saindo agora/)).toBeTruthy();
    expect(screen.queryByText('Ver previsões por parada')).toBeNull();
  });

  test('lista por parada abre e fecha, e parada sem estimativa é identificada', async () => {
    await render(<PrevisaoDeChegada previsoes={[previsao(1, hora(9, 0)), previsao(2, null)]} suposicaoDePartida={false} />);

    await fireEvent.press(screen.getByRole('button', {name: 'Ver previsões por parada'}));
    expect(screen.getByLabelText('Parada 1, Cliente 1, previsão 09:00, a 500 m')).toBeTruthy();
    expect(screen.getByLabelText('Parada 2, Cliente 2, previsão sem estimativa')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', {name: 'Esconder previsões por parada'}));
    expect(screen.queryByLabelText('Parada 1, Cliente 1, previsão 09:00, a 500 m')).toBeNull();
  });

  test('sem paradas restantes, informa que tudo foi concluído', async () => {
    await render(<PrevisaoDeChegada previsoes={[]} suposicaoDePartida={false} />);
    expect(screen.getByText('Todas as paradas foram concluídas.')).toBeTruthy();
  });
});
