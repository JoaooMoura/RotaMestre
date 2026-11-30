import React from 'react';
import {fireEvent, render, screen} from '@testing-library/react-native';
import {criarPacoteDeTeste} from '../__mocks__/offlineFalso';
import {AvisoSemConexao, CartaoDeDownload} from '../src/componentesOffline';

const pacote = criarPacoteDeTeste({baixadoEm: new Date(2026, 10, 7, 9, 5).getTime()});

async function montar(parcial: Partial<React.ComponentProps<typeof CartaoDeDownload>> = {}) {
  const aoBaixar = jest.fn();
  const aoCancelar = jest.fn();
  const resultado = await render(
    <CartaoDeDownload situacao="nenhum" pacote={null} download={{tipo: 'ocioso'}} aoBaixar={aoBaixar} aoCancelar={aoCancelar} {...parcial} />,
  );
  return {aoBaixar, aoCancelar, ...resultado};
}

describe('CartaoDeDownload (US06.01)', () => {
  test('nada baixado: avisa e oferece baixar', async () => {
    const {aoBaixar} = await montar();
    expect(screen.getByText('Rota ainda não baixada')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Baixar rota e mapa'}));
    expect(aoBaixar).toHaveBeenCalledTimes(1);
  });

  test('concluído só aparece com o pacote completo, com data e hora do download', async () => {
    await montar({situacao: 'completo', pacote});
    expect(screen.getByText('Disponível sem internet')).toBeOnTheScreen();
    expect(screen.getByText('Rota e mapa baixados em 07/11 09:05.')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Atualizar download'})).toBeOnTheScreen();
  });

  test('pacote incompleto (mapa sumiu) não é apresentado como concluído', async () => {
    await montar({situacao: 'incompleto', pacote});
    expect(screen.queryByText('Disponível sem internet')).toBeNull();
    expect(screen.getByText('Mapa não está mais no aparelho')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Baixar rota e mapa'})).toBeOnTheScreen();
  });

  test('baixando: mostra o percentual, barra de progresso acessível e permite cancelar', async () => {
    const {aoCancelar} = await montar({download: {tipo: 'baixando', etapa: 'mapa', percentual: 42.4}});
    expect(screen.getByText('Baixando o mapa... 42%')).toBeOnTheScreen();
    expect(screen.getByRole('progressbar')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Cancelar download'}));
    expect(aoCancelar).toHaveBeenCalledTimes(1);
  });

  test('interrompido: informa o motivo e mantém a versão anterior disponível', async () => {
    await montar({situacao: 'completo', pacote, download: {tipo: 'interrompido', mensagem: 'Sem conexão com o servidor.'}});
    expect(screen.getByText('Sem conexão com o servidor.')).toBeOnTheScreen();
    expect(screen.getByText('Disponível sem internet')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Tentar baixar de novo'})).toBeOnTheScreen();
  });

  test('conferindo o aparelho: sem botão para não competir com a verificação', async () => {
    await montar({situacao: 'verificando'});
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('AvisoSemConexao (US06.02)', () => {
  test('diz que mostra a rota baixada, quando foi baixada e que não recalcula a rota', async () => {
    await render(<AvisoSemConexao baixadoEm={new Date(2026, 10, 7, 9, 5).getTime()} />);
    const texto = screen.getByRole('alert');
    expect(texto).toHaveTextContent(/Sem conexão com o servidor/);
    expect(texto).toHaveTextContent(/baixada em 07\/11 09:05/);
    expect(texto).toHaveTextContent(/Não é possível recalcular a rota/);
  });

  test('sessão vencida (sessão guardada): pode coletar assinaturas e elas só são enviadas depois do login', async () => {
    await render(<AvisoSemConexao baixadoEm={null} semSessao />);
    const aviso = screen.getByRole('alert');
    expect(aviso).toHaveTextContent(/Sessão vencida/);
    expect(aviso).toHaveTextContent(/Dá para coletar assinaturas/);
    expect(aviso).toHaveTextContent(/só são enviadas depois que você entrar na conta/);
  });

  test('sem sessão guardada: somente leitura, com a mensagem de entrar para coletar', async () => {
    await render(<AvisoSemConexao baixadoEm={null} semSessao somenteLeitura />);
    const aviso = screen.getByRole('alert');
    expect(aviso).toHaveTextContent(/Somente leitura/);
    expect(aviso).toHaveTextContent(/ver a rota, o mapa e navegar/);
    expect(aviso).toHaveTextContent(/Entre na conta para coletar assinaturas\./);
  });
});
