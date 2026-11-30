import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {TelaAutenticacao} from '../src/telas/TelaAutenticacao';
import {SessaoProvider} from '../src/viewmodels/SessaoViewModel';

beforeEach(() => {
  jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
});
afterEach(() => {
  jest.useRealTimers();
});

async function abrirLogin(props: React.ComponentProps<typeof TelaAutenticacao>) {
  await render(
    <SessaoProvider>
      <TelaAutenticacao {...props} />
    </SessaoProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
}

describe('entrada sem sessão com rota baixada (US06.02, PV05)', () => {
  test('sem rota baixada, não oferece a consulta', async () => {
    await abrirLogin({rotaBaixada: null, aoAbrirRotaBaixada: jest.fn()});
    expect(screen.getByRole('button', {name: 'Entrar'})).toBeOnTheScreen();
    expect(screen.queryByText('Consultar rota baixada')).toBeNull();
  });

  test('sem sessão guardada: a consulta é SOMENTE LEITURA e diz que coletar exige entrar na conta', async () => {
    const aoAbrir = jest.fn();
    await abrirLogin({
      rotaBaixada: {rotaNome: 'Rota Vale', baixadoEm: new Date(2026, 10, 7, 9, 5).getTime()},
      podeColetarSemEntrar: false,
      aoAbrirRotaBaixada: aoAbrir,
    });

    expect(screen.getByText(/somente leitura \(rota, mapa e navegação; baixada em 07\/11 09:05\)/)).toBeOnTheScreen();
    expect(screen.getByText(/Para coletar assinaturas, entre na conta/)).toBeOnTheScreen();
    expect(screen.queryByText(/coleta assinaturas/)).toBeNull();
    await fireEvent.press(screen.getByRole('button', {name: 'Consultar rota baixada'}));
    expect(aoAbrir).toHaveBeenCalledTimes(1);
  });

  test('com a sessão do motorista guardada no aparelho (Manter conectado), a consulta também coleta assinaturas', async () => {
    const aoAbrir = jest.fn();
    await abrirLogin({
      rotaBaixada: {rotaNome: 'Rota Vale', baixadoEm: new Date(2026, 10, 7, 9, 5).getTime()},
      podeColetarSemEntrar: true,
      aoAbrirRotaBaixada: aoAbrir,
    });

    expect(screen.getByText(/consulta a rota e coleta assinaturas, pois este aparelho guarda a sua sessão/)).toBeOnTheScreen();
    expect(screen.getByText(/Para enviar, entre com seu acesso/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Consultar rota baixada'}));
    expect(aoAbrir).toHaveBeenCalledTimes(1);
  });
});
