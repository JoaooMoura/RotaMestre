import React from 'react';
import {render, screen} from '@testing-library/react-native';
import {AvisoDeCompartilhamento} from '../src/componentesLocalizacao';

describe('AvisoDeCompartilhamento', () => {
  test('rota mudou: aviso correto, sem dizer que é falta de conexão', async () => {
    await render(<AvisoDeCompartilhamento estado="rotaMudou" />);
    expect(screen.getByText('Esta rota não é mais sua ou foi encerrada. Sua localização deixou de ser compartilhada.')).toBeTruthy();
    expect(screen.queryByText(/Sem conexão/)).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
  });

  test('falha de rede continua com a mensagem de conexão', async () => {
    await render(<AvisoDeCompartilhamento estado="falhou" />);
    expect(screen.getByText('Sem conexão: o gestor não está recebendo sua localização agora.')).toBeTruthy();
  });

  test('ativo e inativo não mudam', async () => {
    const {rerender} = await render(<AvisoDeCompartilhamento estado="ativo" />);
    expect(screen.getByText(/compartilhada com o gestor/)).toBeTruthy();
    await rerender(<AvisoDeCompartilhamento estado="inativo" />);
    expect(screen.queryByText(/compartilhada/)).toBeNull();
  });
});
