import React from 'react';
import {Alert, AppState} from 'react-native';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {TelaGestorSprint} from '../src/telas/TelaGestorSprint';
import {Motorista, Rota, Usuario} from '../src/tipos';

jest.setTimeout(20000);

const usuario: Usuario = {
  id: 'G-1',
  nome: 'Ana Gestora',
  email: 'ana@rotamestre.com',
  papel: 'gestor',
};

const motoristas: Motorista[] = [
  {id: '1', nome: 'Carlos Mendes', email: 'carlos@rotamestre.com', veiculo: 'Sprinter • ABC-1234', disponivel: true},
  {id: '2', nome: 'Bruna Lima', email: 'bruna@rotamestre.com', veiculo: 'Fiorino • XYZ-9876', disponivel: true},
];

const rota: Rota = {
  id: 'RT-001',
  nome: 'Entregas Vale',
  data: 'Hoje',
  horario: '08:00',
  motoristaId: '1',
  status: 'Programada',
  paradas: [
    {id: 'p1', tipo: 'Entrega', destinatario: 'Mercado Bom Preço', endereco: 'Rua A, 10', janela: '08:30 - 09:30', observacao: '', status: 'Concluída'},
    {id: 'p2', tipo: 'Coleta', destinatario: 'Distribuidora Vale', endereco: 'Rua B, 20', janela: '10:00 - 11:00', observacao: '', status: 'Pendente'},
  ],
};

let alerta: jest.SpyInstance;

beforeEach(() => {
  alerta = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  alerta.mockRestore();
});

async function renderizar(onAtualizarRota = jest.fn().mockResolvedValue(true), onSair = jest.fn()) {
  await render(
    <TelaGestorSprint
      usuario={usuario}
      rota={rota}
      motoristas={motoristas}
      onAtualizarRota={onAtualizarRota}
      onSair={onSair}
    />,
  );
  return {onAtualizarRota, onSair};
}

function botao(nome: string) {
  return screen.getByRole('button', {name: nome});
}

async function preencher(rotulo: string, valor: string) {
  await fireEvent.changeText(screen.getByLabelText(rotulo), valor);
}

describe('TelaGestorSprint', () => {
  test('início usa o nome real do gestor e dados da rota, sem textos fixos', async () => {
    await renderizar();

    expect(screen.getByText('Olá, Ana')).toBeOnTheScreen();
    expect(screen.getByText('Entregas Vale')).toBeOnTheScreen();
    expect(screen.getByText('Carlos Mendes')).toBeOnTheScreen();
    expect(screen.getByText('1 de 2 paradas concluídas')).toBeOnTheScreen();
    expect(screen.queryByText('Rodrigo Matos')).toBeNull();
    expect(screen.queryByText('Rotas programadas')).toBeNull();
  });

  test('perfil mostra os dados do usuário logado e sai da conta', async () => {
    const {onSair} = await renderizar();

    await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));

    expect(screen.getByText('Ana Gestora')).toBeOnTheScreen();
    expect(screen.getByText('ana@rotamestre.com')).toBeOnTheScreen();
    expect(screen.getAllByText('Gestor').length).toBeGreaterThan(0);
    expect(screen.queryByText('RotaMestre Logística')).toBeNull();

    await fireEvent.press(botao('Sair da conta'));
    expect(onSair).toHaveBeenCalledTimes(1);
  });

  test('aba Motoristas mostra a situação de cada um', async () => {
    await renderizar();

    await fireEvent.press(screen.getByRole('tab', {name: 'Motoristas'}));

    expect(screen.getByText('Rota atual')).toBeOnTheScreen();
    expect(screen.getByText('Disponível')).toBeOnTheScreen();
  });

  test('criar e atribuir rota envia as paradas e o motorista escolhido', async () => {
    const {onAtualizarRota} = await renderizar();

    await fireEvent.press(botao('Criar rota'));
    expect(botao('Organizar paradas')).toBeDisabled();

    await preencher('Nome da rota', 'Entregas Centro');
    await preencher('Destinatário', 'Padaria Sol');
    await preencher('Endereço', 'Rua C, 30');
    await fireEvent.press(botao('Adicionar parada'));
    await fireEvent.press(screen.getByRole('radio', {name: 'Coleta'}));
    await preencher('Destinatário', 'Depósito Norte');
    await preencher('Endereço', 'Rua D, 40');
    await preencher('Janela de atendimento', '14:00 - 15:00');
    await fireEvent.press(botao('Adicionar parada'));

    await fireEvent.press(botao('Organizar paradas'));
    await fireEvent.press(botao('Escolher motorista'));
    await fireEvent.press(screen.getByRole('radio', {name: 'Bruna Lima'}));
    await fireEvent.press(botao('Confirmar atribuição'));

    expect(onAtualizarRota).toHaveBeenCalledTimes(1);
    const enviada: Rota = onAtualizarRota.mock.calls[0][0];
    expect(enviada).toMatchObject({nome: 'Entregas Centro', horario: '08:00', motoristaId: '2', status: 'Programada'});
    expect(enviada.paradas).toEqual([
      expect.objectContaining({tipo: 'Entrega', destinatario: 'Padaria Sol', endereco: 'Rua C, 30', janela: 'Sem janela definida', status: 'Pendente'}),
      expect.objectContaining({tipo: 'Coleta', destinatario: 'Depósito Norte', endereco: 'Rua D, 40', janela: '14:00 - 15:00', status: 'Pendente'}),
    ]);
    expect(enviada.data).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(alerta).toHaveBeenCalledWith('Rota atribuída', expect.any(String));
  });

  test('atribuir sem escolher motorista avisa e não salva', async () => {
    const {onAtualizarRota} = await renderizar();

    await fireEvent.press(botao('Criar rota'));
    await preencher('Nome da rota', 'Entregas Centro');
    for (const destino of ['Padaria Sol', 'Depósito Norte']) {
      await preencher('Destinatário', destino);
      await preencher('Endereço', 'Rua X, 1');
      await fireEvent.press(botao('Adicionar parada'));
    }
    await fireEvent.press(botao('Organizar paradas'));
    await fireEvent.press(botao('Escolher motorista'));
    await fireEvent.press(botao('Confirmar atribuição'));

    expect(onAtualizarRota).not.toHaveBeenCalled();
    expect(alerta).toHaveBeenCalledWith('Motorista obrigatório', expect.any(String));
  });

  test('parada sem destinatário ou endereço não é adicionada', async () => {
    await renderizar();

    await fireEvent.press(botao('Criar rota'));
    await preencher('Destinatário', 'Padaria Sol');

    // Sem endereço o botão fica desabilitado, então nada é adicionado.
    expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(botao('Adicionar parada'));
    expect(screen.getByText('Paradas adicionadas (0)')).toBeOnTheScreen();
  });

  describe('validação e máscara da nova rota', () => {
    async function abrirCriacao() {
      await renderizar();
      await fireEvent.press(botao('Criar rota'));
    }

    test('janela com texto livre é barrada e o botão fica desabilitado enquanto inválida', async () => {
      await abrirCriacao();
      await preencher('Destinatário', 'Padaria Sol');
      await preencher('Endereço', 'Rua das Flores, 100');
      await preencher('Janela de atendimento', 'Ndjdjens');
      expect(screen.getByLabelText('Janela de atendimento').props.value).toBe('');

      await preencher('Janela de atendimento', '10000900');
      expect(screen.getByLabelText('Janela de atendimento').props.value).toBe('10:00 - 09:00');
      expect(screen.getByText('O horário inicial da janela deve ser anterior ao final.')).toBeOnTheScreen();
      expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(true);

      await preencher('Janela de atendimento', '09001000');
      expect(screen.getByLabelText('Janela de atendimento').props.value).toBe('09:00 - 10:00');
      expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(false);
    });

    test('janela vazia continua permitida', async () => {
      await abrirCriacao();
      await preencher('Destinatário', 'Padaria Sol');
      await preencher('Endereço', 'Rua das Flores, 100');
      expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(false);
    });

    test('horário tem máscara HH:MM e rejeita hora ou minuto fora da faixa', async () => {
      await abrirCriacao();
      await preencher('Horário previsto', '2575');
      expect(screen.getByLabelText('Horário previsto').props.value).toBe('25:75');
      expect(screen.getByText('A hora deve estar entre 00 e 23.')).toBeOnTheScreen();
      await preencher('Horário previsto', '2360');
      expect(screen.getByText('Os minutos devem estar entre 00 e 59.')).toBeOnTheScreen();
      await preencher('Horário previsto', 'ab12:3x4');
      expect(screen.getByLabelText('Horário previsto').props.value).toBe('12:34');
    });

    test('data tem máscara, rejeita 31/02 e data passada', async () => {
      await abrirCriacao();
      await preencher('Data', '31022099');
      expect(screen.getByLabelText('Data').props.value).toBe('31/02/2099');
      expect(screen.getByText('Informe uma data válida no formato DD/MM/AAAA.')).toBeOnTheScreen();
      await preencher('Data', '01012020');
      expect(screen.getByText('A data da rota não pode ser anterior a hoje.')).toBeOnTheScreen();
    });

    test('nome da rota só com espaços ou curto demais bloqueia "Organizar paradas"', async () => {
      await abrirCriacao();
      await preencher('Nome da rota', '     ');
      expect(botao('Organizar paradas').props.accessibilityState.disabled).toBe(true);
      await preencher('Nome da rota', 'ab');
      expect(screen.getByText('O nome da rota deve ter pelo menos 3 caracteres.')).toBeOnTheScreen();
    });

    test('destinatário e endereço curtos mostram a mensagem no campo', async () => {
      await abrirCriacao();
      await preencher('Destinatário', 'A');
      await preencher('Endereço', 'Rua');
      expect(screen.getByText('O destinatário deve ter pelo menos 2 caracteres.')).toBeOnTheScreen();
      expect(screen.getByText('O endereço deve ter pelo menos 5 caracteres.')).toBeOnTheScreen();
    });

    test('observação acima de 300 caracteres é barrada', async () => {
      await abrirCriacao();
      await preencher('Destinatário', 'Padaria Sol');
      await preencher('Endereço', 'Rua das Flores, 100');
      await preencher('Observações', 'x'.repeat(301));
      expect(screen.getByText('A observação deve ter no máximo 300 caracteres.')).toBeOnTheScreen();
      expect(botao('Adicionar parada').props.accessibilityState.disabled).toBe(true);
    });
  });

  test('reatribuir envia a mesma rota com o novo motorista', async () => {
    const {onAtualizarRota} = await renderizar();

    await fireEvent.press(screen.getByRole('button', {name: 'Rota Entregas Vale'}));
    await fireEvent.press(botao('Reatribuir motorista'));
    await fireEvent.press(screen.getByRole('radio', {name: 'Bruna Lima'}));
    await fireEvent.press(botao('Confirmar reatribuição'));

    expect(onAtualizarRota).toHaveBeenCalledWith({...rota, motoristaId: '2'});
    expect(alerta).toHaveBeenCalledWith('Rota reatribuída', expect.any(String));
  });

  describe('atualização automática', () => {
    beforeEach(() => {
      jest.useFakeTimers({doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask']});
    });
    afterEach(() => {
      jest.useRealTimers();
    });

    async function montar() {
      const onAtualizar = jest.fn().mockResolvedValue(undefined);
      const tela = (rotaAtual: Rota) => (
        <TelaGestorSprint
          usuario={usuario}
          rota={rotaAtual}
          motoristas={motoristas}
          onAtualizarRota={jest.fn().mockResolvedValue(true)}
          onAtualizar={onAtualizar}
          onSair={jest.fn()}
        />
      );
      const resultado = await render(tela(rota));
      return {onAtualizar, tela, ...resultado};
    }

    const passar = (ms: number) =>
      act(async () => {
        await jest.advanceTimersByTimeAsync(ms);
      });

    test('relê a cada 15 s nas telas de acompanhamento, e não na montagem', async () => {
      const {onAtualizar} = await montar();
      expect(onAtualizar).not.toHaveBeenCalled();

      await passar(14_000);
      expect(onAtualizar).not.toHaveBeenCalled();
      await passar(1_000);
      expect(onAtualizar).toHaveBeenCalledTimes(1);
      await passar(30_000);
      expect(onAtualizar).toHaveBeenCalledTimes(3);
    });

    test('relê ao abrir cada aba e ao abrir o detalhe da rota', async () => {
      const {onAtualizar} = await montar();

      await fireEvent.press(screen.getByRole('tab', {name: 'Motoristas'}));
      expect(onAtualizar).toHaveBeenCalledTimes(1);
      await fireEvent.press(screen.getByRole('tab', {name: 'Perfil'}));
      expect(onAtualizar).toHaveBeenCalledTimes(2);
      await fireEvent.press(screen.getByRole('tab', {name: 'Rotas'}));
      expect(onAtualizar).toHaveBeenCalledTimes(3);
      await fireEvent.press(screen.getByRole('button', {name: 'Rota Entregas Vale'}));
      expect(onAtualizar).toHaveBeenCalledTimes(4);
    });

    test('no formulário de criação não relê nada, e o que foi digitado resiste a uma nova rota nas props', async () => {
      const {onAtualizar, tela, rerender} = await montar();
      await fireEvent.press(botao('Criar rota'));
      onAtualizar.mockClear();
      await preencher('Nome da rota', 'Rota em edição');

      await passar(60_000);
      expect(onAtualizar).not.toHaveBeenCalled();

      await rerender(tela({...rota, status: 'Em andamento'}));
      expect(screen.getByLabelText('Nome da rota').props.value).toBe('Rota em edição');
    });

    test('para de reler ao desmontar a tela', async () => {
      const {onAtualizar, unmount} = await montar();
      await unmount();
      await passar(60_000);
      expect(onAtualizar).not.toHaveBeenCalled();
    });

    test('ao voltar ao primeiro plano relê na hora', async () => {
      let aoMudar: (estado: string) => void = () => {};
      const assinatura = {remove: jest.fn()};
      const espiao = jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, ouvinte: (e: string) => void) => {
        aoMudar = ouvinte;
        return assinatura;
      }) as never);
      const {onAtualizar} = await montar();

      await act(async () => aoMudar('background'));
      await passar(60_000);
      expect(onAtualizar).not.toHaveBeenCalled();
      await act(async () => aoMudar('active'));
      expect(onAtualizar).toHaveBeenCalledTimes(1);
      espiao.mockRestore();
    });
  });
});
