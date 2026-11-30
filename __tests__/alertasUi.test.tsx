import React from 'react';
import {render, screen} from '@testing-library/react-native';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import {AlertasDaNavegacao, ChipDeVelocidade, FaixaDeVelocidade} from '../src/componentesNavegacao';
import {GuiaDeNavegacao} from '../src/navegacao';

const {plano} = criarRotaDeReferencia();
const guia = (parcial: Partial<GuiaDeNavegacao> = {}): GuiaDeNavegacao => ({
  progressoM: 500,
  manobra: plano.manobras[1],
  seguinte: null,
  distanciaAteManobraM: 500,
  restanteM: 1900,
  restanteS: 475,
  foraDaRota: false,
  distanciaDaRotaM: 3,
  chegou: false,
  velocidade: {kmh: 54.4, limiteKmh: 60, excesso: false},
  ...parcial,
});

describe('alertas na tela de navegação (US05.05)', () => {
  test('dentro do limite: mostra velocidade e limite, sem aviso de excesso', async () => {
    await render(<FaixaDeVelocidade velocidade={{kmh: 54.4, limiteKmh: 60, excesso: false}} />);
    expect(screen.getByText('54 km/h • Limite 60 km/h')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('excesso: aviso em texto (não só cor), com a velocidade e o limite', async () => {
    await render(<FaixaDeVelocidade velocidade={{kmh: 80.2, limiteKmh: 60, excesso: true}} />);
    expect(screen.getByText('Acima do limite: 80 km/h (limite 60)')).toBeTruthy();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('o rótulo de acessibilidade do excesso não muda a cada leitura (não repete o aviso no leitor de tela)', async () => {
    const { rerender } = await render(<FaixaDeVelocidade velocidade={{kmh: 80.2, limiteKmh: 60, excesso: true}} />);
    const antes = screen.getByRole('alert').props.accessibilityLabel;
    await rerender(<FaixaDeVelocidade velocidade={{kmh: 83.9, limiteKmh: 60, excesso: true}} />);
    expect(screen.getByRole('alert').props.accessibilityLabel).toBe(antes);
    expect(antes).toBe('Atenção, velocidade acima do limite de 60 quilômetros por hora.');
  });

  test('sem limite validado: diz que está indisponível e não mostra número de limite', async () => {
    await render(<FaixaDeVelocidade velocidade={{kmh: 100, limiteKmh: null, excesso: false}} />);
    expect(screen.getByText('Limite de velocidade indisponível neste trecho')).toBeTruthy();
    expect(screen.queryByText(/Limite \d+/)).toBeNull();
  });

  test('perto da parada 2 mostra "Chegando à parada 2" com a distância', async () => {
    await render(<AlertasDaNavegacao guia={guia({manobra: plano.manobras[2], distanciaAteManobraM: 250})} semLocalizacao={false} />);
    expect(screen.getByText(/Chegando à parada 2/)).toBeTruthy();
    expect(screen.getByText(/250 m/)).toBeTruthy();
  });

  test('longe da parada, fora da rota, na chegada ou sem GPS não mostra aproximação', async () => {
    const { rerender } = await render(<AlertasDaNavegacao guia={guia({manobra: plano.manobras[2], distanciaAteManobraM: 900})} semLocalizacao={false} />);
    expect(screen.queryByText(/Chegando/)).toBeNull();
    await rerender(<AlertasDaNavegacao guia={guia({manobra: plano.manobras[2], distanciaAteManobraM: 100, foraDaRota: true})} semLocalizacao={false} />);
    expect(screen.queryByText(/Chegando/)).toBeNull();
    expect(screen.queryByText(/Limite/)).toBeNull();
    await rerender(<AlertasDaNavegacao guia={guia({manobra: plano.manobras[2], distanciaAteManobraM: 100})} semLocalizacao />);
    expect(screen.queryByText(/Chegando/)).toBeNull();
    await rerender(<AlertasDaNavegacao guia={null} semLocalizacao={false} />);
    expect(screen.queryByText(/Limite/)).toBeNull();
  });
});

describe('faixa de desvio conforme o recálculo (US05.04)', () => {
  const {apoioDoDesvio} = require('../src/componentesNavegacao');
  test('cada estado tem um texto claro', () => {
    expect(apoioDoDesvio({tipo: 'calculando'})).toMatch(/Recalculando/);
    expect(apoioDoDesvio({tipo: 'falhou', semConexao: true, mensagem: 'Sem conexão: x.'})).toBe('Sem conexão: x.');
    expect(apoioDoDesvio({tipo: 'falhou', semConexao: false, mensagem: 'Erro.'})).toMatch(/Erro\. Nova tentativa/);
    expect(apoioDoDesvio({tipo: 'indisponivel'})).toMatch(/Entre na conta/);
    expect(apoioDoDesvio({tipo: 'ocioso'})).toMatch(/Volte ao trajeto azul/);
  });

  test('o aviso de sucesso aparece como texto', async () => {
    await render(<AlertasDaNavegacao guia={guia()} semLocalizacao={false} recalculo={{tipo: 'recalculado'}} />);
    expect(screen.getByText('Trajeto recalculado a partir da sua posição')).toBeTruthy();
  });
});

describe('ChipDeVelocidade (sobre o mapa, com o painel fechado)', () => {
  test('mostra velocidade e limite numa linha só', async () => {
    await render(<ChipDeVelocidade velocidade={{kmh: 62.2, limiteKmh: 60, excesso: false}} />);
    expect(screen.getByText('62 km/h • Limite 60')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('em excesso vira alerta (ícone + texto), sem repetir a velocidade no rótulo do leitor de tela', async () => {
    await render(<ChipDeVelocidade velocidade={{kmh: 120.4, limiteKmh: 60, excesso: true}} />);
    expect(screen.getByText('120 km/h • Limite 60')).toBeTruthy();
    const alerta = screen.getByRole('alert');
    expect(alerta.props.accessibilityLabel).toBe('Atenção, velocidade acima do limite de 60 quilômetros por hora.');
  });

  test('sem limite validado diz "Sem limite" e nunca inventa um valor', async () => {
    await render(<ChipDeVelocidade velocidade={{kmh: 45, limiteKmh: null, excesso: false}} />);
    expect(screen.getByText('45 km/h • Sem limite')).toBeTruthy();
  });

  test('sem leitura de velocidade mostra "--"', async () => {
    await render(<ChipDeVelocidade velocidade={{kmh: null, limiteKmh: 60, excesso: false}} />);
    expect(screen.getByText('-- km/h • Limite 60')).toBeTruthy();
  });
});
