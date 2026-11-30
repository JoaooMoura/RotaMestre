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

async function abrir() {
  await render(
    <SessaoProvider>
      <TelaAutenticacao />
    </SessaoProvider>,
  );
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1000);
  });
}

const botao = (nome: string) => screen.getByRole('button', {name: nome});
const preencher = (rotulo: string, valor: string) => fireEvent.changeText(screen.getByLabelText(rotulo), valor);
const desabilitado = (nome: string) => botao(nome).props.accessibilityState.disabled === true;

describe('TelaAutenticacao - validação', () => {
  test('login: só fica desabilitado com e-mail ou senha vazios; não valida o formato do e-mail', async () => {
    await abrir();
    expect(desabilitado('Entrar')).toBe(true);

    await preencher('E-mail', 'sem-arroba');
    expect(desabilitado('Entrar')).toBe(true); // falta a senha
    expect(screen.queryByText('Informe um e-mail válido, como nome@exemplo.com.')).toBeNull();

    await preencher('Senha', '1');
    expect(desabilitado('Entrar')).toBe(false); // e-mail fora do formato e senha curta passam

    await preencher('E-mail', '   ');
    expect(desabilitado('Entrar')).toBe(true); // só espaços conta como vazio

    await preencher('E-mail', ' GESTOR@ROTAMESTRE.COM ');
    await preencher('Senha', '123');
    expect(desabilitado('Entrar')).toBe(false);

    await preencher('Senha', '');
    expect(desabilitado('Entrar')).toBe(true);
  });

  test('recuperar senha continua validando o e-mail', async () => {
    await abrir();
    await fireEvent.press(screen.getByText('Esqueci minha senha'));
    await preencher('E-mail', 'abc');
    expect(screen.getByText('Informe um e-mail válido, como nome@exemplo.com.')).toBeOnTheScreen();
    expect(desabilitado('Enviar recuperação')).toBe(true);
    await preencher('E-mail', 'motorista@rotamestre.com');
    expect(desabilitado('Enviar recuperação')).toBe(false);
  });

  test('cadastro etapa 1: nome com 2 palavras, e-mail, telefone e senha com 8+', async () => {
    await abrir();
    await fireEvent.press(screen.getByText(/Criar conta|Cadastre-se|Criar/));

    await preencher('Nome completo', 'Maria');
    expect(screen.getByText('Informe o nome completo (nome e sobrenome).')).toBeOnTheScreen();
    await preencher('Nome completo', 'Maria Souza');
    await preencher('E-mail', 'maria@teste.com');
    await preencher('Telefone', '12998765432');
    await preencher('Senha', '1234567');
    expect(screen.getByText('A senha deve ter pelo menos 8 caracteres.')).toBeOnTheScreen();
    expect(desabilitado('Continuar')).toBe(true);

    await preencher('Senha', '12345678');
    expect(desabilitado('Continuar')).toBe(false);
  });

  test('cadastro etapas 2 e 3: CNH, categoria, validade, placa, modelo e ano', async () => {
    await abrir();
    await fireEvent.press(screen.getByText(/Criar conta|Cadastre-se|Criar/));
    await preencher('Nome completo', 'Maria Souza');
    await preencher('E-mail', 'maria@teste.com');
    await preencher('Telefone', '12998765432');
    await preencher('Senha', '12345678');
    await fireEvent.press(botao('Continuar'));

    await preencher('Número da CNH', '123');
    await preencher('Categoria', 'f');
    expect(screen.getByLabelText('Categoria').props.value).toBe('F');
    expect(screen.getByText('Categoria inválida. Use A, B, C, D, E, AB, AC, AD ou AE.')).toBeOnTheScreen();
    await preencher('Data de validade', '01/01/2020');
    expect(screen.getByText('A CNH está vencida.')).toBeOnTheScreen();
    expect(desabilitado('Continuar')).toBe(true);

    await preencher('Número da CNH', '12345678901');
    await preencher('Categoria', 'ab');
    expect(screen.getByLabelText('Categoria').props.value).toBe('AB');
    await preencher('Data de validade', '31/12/2099');
    expect(desabilitado('Continuar')).toBe(false);
    await fireEvent.press(botao('Continuar'));

    await preencher('Placa', 'ABC-12');
    expect(screen.getByText('Placa inválida. Use o formato ABC-1234 ou ABC-1A23.')).toBeOnTheScreen();
    await preencher('Marca e modelo', 'X');
    expect(screen.getByText('Marca e modelo deve ter pelo menos 2 caracteres.')).toBeOnTheScreen();
    await preencher('Ano', '1975');
    expect(screen.getByText(/Informe o ano com 4 dígitos, entre 1980 e/)).toBeOnTheScreen();
    expect(desabilitado('Finalizar cadastro')).toBe(true);

    await preencher('Placa', 'ABC-1A23');
    await preencher('Marca e modelo', 'Fiorino');
    await preencher('Ano', '2020');
    expect(desabilitado('Finalizar cadastro')).toBe(false);
  });
});
