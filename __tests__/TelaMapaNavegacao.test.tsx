import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {
  criarObservadorDeAppStateFalso,
  criarPrimeiroPlanoFalso,
  criarServicoFalso,
  criarVozFalsa,
  leitura,
} from '../__mocks__/localizacaoFalsa';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';
import * as api from '../src/servicos/api';
import {TelaMapa} from '../src/telas/TelaMapa';
import {Rota, Trajeto} from '../src/tipos';
import {DependenciasLocalizacao, LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {NavegacaoProvider} from '../src/viewmodels/NavegacaoViewModel';

jest.mock('../src/servicos/api', () => ({
  ...jest.requireActual('../src/servicos/api'),
  obterTrajeto: jest.fn(),
}));

const obterTrajeto = api.obterTrajeto as jest.Mock;
const referencia = criarRotaDeReferencia();

const TRAJETO: Trajeto = {
  ...referencia.trajeto,
  paradas: [
    {id: 'p1', tipo: 'Entrega', destinatario: 'Aaaa', endereco: 'Rua A', status: 'Concluída', latitude: referencia.pontoEm(0).latitude, longitude: referencia.pontoEm(0).longitude},
    {id: 'p2', tipo: 'Coleta', destinatario: 'Bbbb', endereco: 'Rua B', status: 'Pendente', latitude: referencia.pontoEm(1800).latitude, longitude: referencia.pontoEm(1800).longitude},
  ],
};

const ROTA: Rota = {id: 'RT-001', nome: 'Entregas', data: 'Hoje', horario: '08:00', motoristaId: '1', status: 'Em andamento', paradas: []};

beforeEach(() => {
  jest.useFakeTimers({now: 4_000_000});
  obterTrajeto.mockReset();
  obterTrajeto.mockResolvedValue(TRAJETO);
});

afterEach(() => {
  jest.useRealTimers();
});

async function passar(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

async function abrir() {
  const fake = criarServicoFalso();
  const {voz, falas} = criarVozFalsa();
  const dependencias: DependenciasLocalizacao = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
  };
  await render(
    <LocalizacaoProvider ativo dependencias={dependencias}>
      <NavegacaoProvider voz={voz}>
        <TelaMapa rota={ROTA} onVoltar={() => {}} />
      </NavegacaoProvider>
    </LocalizacaoProvider>,
  );
  await passar(0);
  const andarAte = async (progressoM: number) => {
    const ponto = referencia.pontoEm(progressoM);
    await act(async () => {
      fake.ultimaColeta().aoLeitura(leitura({...ponto, velocidadeMs: 10, registradaEm: Date.now()}));
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  return {...fake, voz, falas, andarAte};
}

const botaoIniciar = () => screen.getByRole('button', {name: 'Iniciar navegação'});

describe('navegação na tela do mapa', () => {
  test('sem posição atual o botão fica desabilitado e explica o porquê', async () => {
    await abrir();

    expect(botaoIniciar().props.accessibilityState?.disabled ?? botaoIniciar().props['aria-disabled']).toBeTruthy();
    expect(screen.getByText('Aguarde o sinal de GPS para iniciar a navegação.')).toBeTruthy();
  });

  test('com a posição atual o botão habilita; ao iniciar aparece a faixa da manobra e o painel de navegação', async () => {
    const t = await abrir();
    await t.andarAte(0);
    expect(screen.queryByText('Aguarde o sinal de GPS para iniciar a navegação.')).toBeNull();

    await fireEvent.press(botaoIniciar());
    await passar(0);
    await t.andarAte(100);

    // Durante a navegação o painel começa fechado: só a faixa da manobra fica sobre o mapa.
    expect(screen.getByText('900 m')).toBeTruthy();
    expect(screen.getByText('Vire à esquerda na Avenida B')).toBeTruthy();
    expect(screen.queryByText(/Restam/)).toBeNull();

    await fireEvent.press(screen.getByRole('button', {name: 'Abrir painel da rota'}));
    expect(screen.getByText(/Restam/)).toBeTruthy();
    expect(screen.queryByRole('button', {name: 'Iniciar navegação'})).toBeNull();
    expect(screen.queryByText(/Toque em uma parada/)).toBeNull();
  });

  test('encerrar a navegação devolve o resumo da rota e o botão de iniciar', async () => {
    const t = await abrir();
    await t.andarAte(0);
    await fireEvent.press(botaoIniciar());
    await passar(0);
    await t.andarAte(100);

    await fireEvent.press(screen.getByRole('button', {name: 'Abrir painel da rota'}));
    await fireEvent.press(screen.getByRole('button', {name: 'Encerrar navegação'}));

    // Ao encerrar, o painel volta a abrir sozinho.
    expect(screen.queryByText('Vire à esquerda na Avenida B')).toBeNull();
    expect(screen.getByText(/Toque em uma parada/)).toBeTruthy();
    expect(botaoIniciar()).toBeTruthy();
  });

  describe('painel recolhível', () => {
    const fab = (nome: 'Abrir painel da rota' | 'Fechar painel da rota') => screen.getByRole('button', {name: nome});

    test('fora da navegação o painel começa aberto e o botão flutuante o fecha e abre', async () => {
      await abrir();
      expect(botaoIniciar()).toBeTruthy();
      expect(screen.getByText('Painel da rota')).toBeTruthy();

      await fireEvent.press(fab('Fechar painel da rota'));
      expect(screen.queryByRole('button', {name: 'Iniciar navegação'})).toBeNull();
      expect(screen.queryByText('Painel da rota')).toBeNull();

      await fireEvent.press(fab('Abrir painel da rota'));
      expect(botaoIniciar()).toBeTruthy();
    });

    test('o X do painel também fecha', async () => {
      await abrir();
      await fireEvent.press(screen.getByRole('button', {name: 'Fechar painel'}));
      expect(screen.queryByText('Painel da rota')).toBeNull();
      expect(fab('Abrir painel da rota').props.accessibilityState.expanded).toBe(false);
    });

    test('ao iniciar a navegação o painel fecha sozinho, mesmo se estava aberto', async () => {
      const t = await abrir();
      await t.andarAte(0);
      expect(screen.getByText('Painel da rota')).toBeTruthy();

      await fireEvent.press(botaoIniciar());
      await passar(0);
      await t.andarAte(100);

      expect(screen.queryByText('Painel da rota')).toBeNull();
      expect(fab('Abrir painel da rota')).toBeTruthy();
    });

    test('com o painel fechado a faixa da manobra e o chip de velocidade continuam sobre o mapa', async () => {
      const t = await abrir();
      await t.andarAte(0);
      await fireEvent.press(botaoIniciar());
      await passar(0);
      await t.andarAte(100);

      expect(screen.queryByText('Painel da rota')).toBeNull();
      expect(screen.getByText('Vire à esquerda na Avenida B')).toBeTruthy();
      expect(screen.getByText(/\d+ km\/h • /)).toBeTruthy();
    });

    test('com o painel fechado o alerta de sinal perdido continua visível', async () => {
      const t = await abrir();
      await t.andarAte(0);
      await fireEvent.press(botaoIniciar());
      await passar(0);
      await t.andarAte(100);

      await passar(20_000);

      expect(screen.queryByText('Painel da rota')).toBeNull();
      expect(screen.getByText('Sinal de GPS perdido')).toBeTruthy();
    });

    test('Voz e Encerrar navegação ficam acessíveis no painel aberto durante a navegação', async () => {
      const t = await abrir();
      await t.andarAte(0);
      await fireEvent.press(botaoIniciar());
      await passar(0);
      await t.andarAte(100);

      await fireEvent.press(fab('Abrir painel da rota'));

      expect(screen.getByRole('switch', {name: 'Voz da navegação'})).toBeTruthy();
      expect(screen.getByRole('button', {name: 'Encerrar navegação'})).toBeTruthy();
    });
  });

  test('perder o sinal durante a navegação troca a faixa por "Sinal de GPS perdido"', async () => {
    const t = await abrir();
    await t.andarAte(0);
    await fireEvent.press(botaoIniciar());
    await passar(0);
    await t.andarAte(100);

    await passar(20_000);

    expect(screen.getByText('Sinal de GPS perdido')).toBeTruthy();
    expect(screen.queryByText('Vire à esquerda na Avenida B')).toBeNull();
    expect(t.falas.some(f => f.texto.startsWith('Sinal de GPS perdido'))).toBe(true);
  });

  test('sair da rota mostra o aviso com o texto "Você saiu da rota"', async () => {
    const t = await abrir();
    await t.andarAte(0);
    await fireEvent.press(botaoIniciar());
    await passar(0);
    await t.andarAte(300);

    const longe = referencia.pontoEm(300);
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        t.ultimaColeta().aoLeitura(leitura({latitude: longe.latitude + 0.001, longitude: longe.longitude, velocidadeMs: 10, registradaEm: Date.now()}));
        await Promise.resolve();
        await Promise.resolve();
      });
    }

    expect(screen.getByText('Você saiu da rota')).toBeTruthy();
  });
});
