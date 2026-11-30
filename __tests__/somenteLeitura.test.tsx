import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import {
  ASSINATURA_TESTE,
  criarArmazenamentoFalso,
  criarPacoteDeTeste,
  criarPendenciaDeTeste,
  criarRotaDeTeste,
  motorista,
} from '../__mocks__/offlineFalso';
import {guardaSessaoDe, MENSAGEM_ENTRAR_PARA_COLETAR} from '../src/offline';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {sincronizarPendencias} from '../src/sincronizacao';
import {TelaMotorista} from '../src/telas/TelaMotorista';
import {Rota} from '../src/tipos';
import {OfflineProvider, OfflineViewModel} from '../src/viewmodels/OfflineViewModel';
import {ServicoOfflineDaOperacao, ServicoOperacao, useOperacaoViewModel} from '../src/viewmodels/OperacaoViewModel';

jest.mock('react-native-signature-canvas', () => {
  const ReactMock = require('react');
  return {__esModule: true, default: ReactMock.forwardRef(() => null)};
});
jest.mock('react-native-image-picker', () => ({launchCamera: jest.fn(), launchImageLibrary: jest.fn()}));
jest.setTimeout(20000);

describe('guardaSessaoDe', () => {
  test('só vale para o mesmo motorista da sessão guardada', () => {
    expect(guardaSessaoDe(motorista, 'M-1')).toBe(true);
    expect(guardaSessaoDe(motorista, 'OUTRO')).toBe(false);
    expect(guardaSessaoDe(null, 'M-1')).toBe(false);
    expect(guardaSessaoDe(motorista, undefined)).toBe(false);
    expect(guardaSessaoDe(motorista, null)).toBe(false);
  });
});

describe('modo somente leitura (sem sessão guardada)', () => {
  const semConexao = () => new ErroApi('Sem conexão', SEM_CONEXAO);
  const entregar = (rota: Rota): Rota => ({
    ...rota,
    paradas: rota.paradas.map((p, i) =>
      i === 0 ? {...p, status: 'Concluída' as const, comprovante: {recebedor: 'Maria', assinatura: ASSINATURA_TESTE}} : p,
    ),
  });

  async function abrir(somenteLeitura: boolean) {
    const armazenamento = criarArmazenamentoFalso();
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    const servicoApi = {
      buscarRotaAtual: jest.fn().mockRejectedValue(semConexao()),
      buscarMotoristas: jest.fn().mockResolvedValue([]),
      salvarRota: jest.fn(),
    } satisfies ServicoOperacao;
    const servico: ServicoOfflineDaOperacao = {
      lerPacote: armazenamento.lerPacote,
      listarPendencias: armazenamento.listarPendencias,
      registrarPendencia: armazenamento.salvarPendencia,
    };
    const resultado = await renderHook(() => useOperacaoViewModel(motorista, servicoApi, servico, {somenteLocal: true, somenteLeitura}));
    await waitFor(() => expect(resultado.result.current.estado.tipo).toBe('pronto'));
    return {...resultado, armazenamento, servicoApi};
  }

  test('ver a rota e o mapa continua funcionando', async () => {
    const {result} = await abrir(true);
    expect(result.current.estado).toMatchObject({tipo: 'pronto', offline: {baixadoEm: 1_000}});
  });

  test('coletar assinatura é recusado com a mensagem clara e NADA é guardado nem enviado', async () => {
    const {result, armazenamento, servicoApi} = await abrir(true);
    const base = (result.current.estado as {rota: Rota}).rota;

    let resposta: unknown;
    await act(async () => {
      resposta = await result.current.atualizarRota(entregar(base));
    });

    expect(resposta).toEqual({ok: false, mensagem: 'Entre na conta para coletar assinaturas.'});
    expect(MENSAGEM_ENTRAR_PARA_COLETAR).toBe('Entre na conta para coletar assinaturas.');
    expect(armazenamento.pendencias.size).toBe(0);
    expect(servicoApi.salvarRota).not.toHaveBeenCalled();
    expect((result.current.estado as {rota: Rota}).rota.paradas[0].status).toBe('Pendente');
  });

  test('com a sessão guardada (não é somente leitura), a mesma coleta é aceita e fica pendente de envio', async () => {
    const {result, armazenamento} = await abrir(false);
    const base = (result.current.estado as {rota: Rota}).rota;

    let resposta: unknown;
    await act(async () => {
      resposta = await result.current.atualizarRota(entregar(base));
    });

    expect(resposta).toEqual({ok: true});
    expect([...armazenamento.pendencias.values()][0]).toMatchObject({usuarioId: 'M-1', status: 'pendente'});
  });
});

describe('TelaMotorista em somente leitura', () => {
  beforeEach(() => {
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  const valor = (somenteLeitura: boolean): OfflineViewModel => ({
    semConexao: true,
    semSessao: true,
    somenteLeitura,
    situacao: 'completo',
    pacote: criarPacoteDeTeste(),
    download: {tipo: 'ocioso'},
    baixar: jest.fn(),
    cancelar: jest.fn(),
    pendencias: [],
    registrarPendencia: jest.fn(),
    envio: {tipo: 'ocioso'},
    confirmacoes: [],
    desfechos: 0,
    enviarAgora: jest.fn(),
    descartarPendencia: jest.fn(),
    dispensarConfirmacao: jest.fn(),
    apagarTudo: jest.fn(),
  });

  async function abrirDetalhe(somenteLeitura: boolean) {
    await render(
      <OfflineProvider valor={valor(somenteLeitura)}>
        <TelaMotorista usuario={motorista} rota={criarRotaDeTeste()} onAtualizarRota={jest.fn()} onSair={jest.fn()} />
      </OfflineProvider>,
    );
    await fireEvent.press(screen.getByRole('button', {name: 'Ver minha rota'}));
    await fireEvent.press(screen.getByText('Mercado'));
  }

  test('somente leitura: avisa que precisa entrar e não deixa iniciar a coleta', async () => {
    await abrirDetalhe(true);
    expect(screen.getByText('Entre na conta para coletar assinaturas.')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Confirmar chegada'})).toBeDisabled();
  });

  test('com sessão guardada: a coleta fica liberada', async () => {
    await abrirDetalhe(false);
    expect(screen.queryByText('Entre na conta para coletar assinaturas.')).toBeNull();
    expect(screen.getByRole('button', {name: 'Confirmar chegada'})).toBeEnabled();
  });
});

describe('sincronização com o login de outra conta', () => {
  test('o servidor diz que a assinatura é de outra conta: a pendência NÃO vira rejeitada (o dono ainda pode enviar) e o laço para', async () => {
    const pendencia = criarPendenciaDeTeste();
    const salvas: string[] = [];
    const resumo = await sincronizarPendencias([pendencia], {
      enviar: jest.fn().mockRejectedValue(new ErroApi('Coletada em outra conta', 409, 'COLETADO_POR_OUTRO_USUARIO')),
      salvar: async p => {
        salvas.push(`${p.status}:${p.tentativas}`);
      },
      remover: jest.fn(),
    });

    expect(resumo).toEqual({confirmadas: 0, rejeitadas: 0, restantes: 1, parou: 'precisaLogin'});
    expect(salvas).toEqual(['enviando:0', 'pendente:0']);
  });
});
