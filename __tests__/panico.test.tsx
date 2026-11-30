import React from 'react';
import {Alert} from 'react-native';
import {act, fireEvent, render, renderHook, screen} from '@testing-library/react-native';
import {BotaoDePanico, FaixaDePanico, PainelDoPanico} from '../src/componentesPanico';
import {
  alertaPendenteValido,
  contatoValido,
  descreverContato,
  esperaDoReenvioMs,
  formatarTelefone,
  linkDeLigacao,
  POLITICA_PANICO,
  validarNomeDoContato,
  validarRelacaoDoContato,
} from '../src/panico';
import {ErroApi, SEM_CONEXAO} from '../src/servicos/api';
import {ArmazenamentoPanico} from '../src/servicos/armazenamentoPanico';
import {TelaContatosEmergencia} from '../src/telas/TelaContatosEmergencia';
import {AlertaDePanico, ContatoDeEmergencia} from '../src/tipos';
import {useAlertasDePanicoViewModel} from '../src/viewmodels/AlertasDePanicoViewModel';
import {useContatosViewModel} from '../src/viewmodels/ContatosViewModel';
import {DependenciasPanico, usePanicoViewModel} from '../src/viewmodels/PanicoViewModel';

jest.setTimeout(20000);
const AGORA = 1_795_000_000_000;

function criarArmazenamento(inicial: {fila?: any[]; contatos?: ContatoDeEmergencia[]} = {}) {
  let fila = [...(inicial.fila ?? [])];
  let contatos = [...(inicial.contatos ?? [])];
  const armazenamento: ArmazenamentoPanico = {
    lerFila: jest.fn(async () => [...fila]),
    salvarFila: jest.fn(async (_id, nova) => {
      fila = [...nova];
    }),
    lerContatos: jest.fn(async () => [...contatos]),
    salvarContatos: jest.fn(async (_id, novos) => {
      contatos = [...novos];
    }),
  };
  return {armazenamento, fila: () => fila, contatos: () => contatos};
}

const contato = (parcial: Partial<ContatoDeEmergencia> = {}): ContatoDeEmergencia => ({
  id: 1,
  nome: 'Ana Souza',
  telefone: '12998765432',
  relacao: 'Esposa',
  ...parcial,
});

describe('regras do pânico e dos contatos', () => {
  test('telefone formatado, link de ligação e descrição', () => {
    expect(formatarTelefone('12998765432')).toBe('(12) 99876-5432');
    expect(formatarTelefone('1239221234')).toBe('(12) 3922-1234');
    expect(formatarTelefone('123')).toBe('123');
    expect(linkDeLigacao('12998765432')).toBe('tel:12998765432');
    expect(linkDeLigacao('(12) 99876-5432')).toBe('tel:12998765432');
    expect(linkDeLigacao('190')).toBe('tel:190');
    expect(descreverContato(contato())).toBe('Ana Souza (Esposa)');
    expect(descreverContato(contato({relacao: null}))).toBe('Ana Souza');
  });

  test('validação do nome (1 a 60) e da relação (até 30)', () => {
    expect(validarNomeDoContato('')).toMatch(/Informe o nome/);
    expect(validarNomeDoContato('   ')).toMatch(/Informe o nome/);
    expect(validarNomeDoContato('a'.repeat(60))).toBeNull();
    expect(validarNomeDoContato('a'.repeat(61))).toMatch(/no máximo 60/);
    expect(validarRelacaoDoContato('')).toBeNull();
    expect(validarRelacaoDoContato('a'.repeat(31))).toMatch(/no máximo 30/);
  });

  test('reenvio: 5 s, 10 s, 20 s... até 1 min', () => {
    expect([0, 1, 2, 3, 4, 10].map(esperaDoReenvioMs)).toEqual([5000, 10_000, 20_000, 40_000, 60_000, 60_000]);
  });

  test('validação do que vem do armazenamento', () => {
    const ok = {idEnvio: 'a', usuarioId: 'u', latitude: -23, longitude: -45, criadoEm: 1, tentativas: 0};
    expect(alertaPendenteValido(ok)).toBe(true);
    expect(alertaPendenteValido({...ok, latitude: null, longitude: null})).toBe(true);
    expect(alertaPendenteValido({...ok, idEnvio: ''})).toBe(false);
    expect(alertaPendenteValido({...ok, latitude: 'x'})).toBe(false);
    expect(alertaPendenteValido(null)).toBe(false);
    expect(contatoValido(contato())).toBe(true);
    expect(contatoValido({id: 'x', nome: 'a', telefone: '1'})).toBe(false);
  });
});

describe('usePanicoViewModel', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  function preparar(opcoes: {fila?: any[]; posicao?: {latitude: number; longitude: number} | null} = {}) {
    const memoria = criarArmazenamento({fila: opcoes.fila});
    const disparar = jest.fn(async (_envio: any) => ({id: 1}));
    const apps = {chamadas: [] as ((v: boolean) => void)[]};
    let contadorDeIds = 0;
    const dependencias: DependenciasPanico = {
      servico: {disparar},
      armazenamento: memoria.armazenamento,
      agora: () => Date.now(),
      gerarId: () => `env-${++contadorDeIds}`,
      observarAppState: aoMudar => {
        apps.chamadas.push(aoMudar);
        return () => apps.chamadas.splice(apps.chamadas.indexOf(aoMudar), 1);
      },
    };
    const posicao = opcoes.posicao === undefined ? {latitude: -23.18, longitude: -45.88} : opcoes.posicao;
    return {memoria, disparar, apps, dependencias, posicao};
  }

  async function montar(p: ReturnType<typeof preparar>) {
    const resultado = await renderHook(() =>
      usePanicoViewModel({usuarioId: 'M1', obterPosicao: () => p.posicao, dependencias: p.dependencias}),
    );
    await passar(0);
    return resultado;
  }

  test('o toque abre o painel e inicia a contagem de 5 s; o alerta só sai no fim', async () => {
    const p = preparar();
    const {result} = await montar(p);
    expect(result.current.estado).toEqual({tipo: 'ocioso'});

    await act(async () => result.current.acionar());
    expect(result.current.painelAberto).toBe(true);
    expect(result.current.estado).toEqual({tipo: 'contagem', restante: 5});

    await passar(1000);
    expect(result.current.estado).toEqual({tipo: 'contagem', restante: 4});
    await passar(3000);
    expect(result.current.estado).toEqual({tipo: 'contagem', restante: 1});
    expect(p.disparar).not.toHaveBeenCalled();

    await passar(1000);
    expect(p.disparar).toHaveBeenCalledTimes(1);
    expect(p.disparar).toHaveBeenCalledWith({
      idEnvio: 'env-1',
      latitude: -23.18,
      longitude: -45.88,
      criadoEm: AGORA + 5000,
    });
    expect(result.current.estado).toMatchObject({tipo: 'enviado'});
    expect(p.memoria.fila()).toEqual([]);
  });

  test('"Cancelar" interrompe a contagem: nada é enviado nem guardado', async () => {
    const p = preparar();
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(2000);
    await act(async () => result.current.cancelar());
    expect(result.current.estado).toEqual({tipo: 'ocioso'});
    expect(result.current.painelAberto).toBe(false);
    await passar(10_000);
    expect(p.disparar).not.toHaveBeenCalled();
    expect(p.memoria.armazenamento.salvarFila).not.toHaveBeenCalled();
  });

  test('o alerta é gravado no aparelho ANTES da primeira tentativa de envio', async () => {
    const p = preparar();
    const ordem: string[] = [];
    (p.memoria.armazenamento.salvarFila as jest.Mock).mockImplementation(async (_id, fila) => {
      ordem.push(`salvar:${fila.length}`);
    });
    p.disparar.mockImplementation(async () => {
      ordem.push('enviar');
      return {id: 1};
    });
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    expect(ordem).toEqual(['salvar:1', 'enviar', 'salvar:0']);
  });

  test('sem GPS o alerta sai sem coordenadas (o servidor usa a última posição que conhece)', async () => {
    const p = preparar({posicao: null});
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    expect(p.disparar).toHaveBeenCalledWith(expect.objectContaining({latitude: null, longitude: null}));
  });

  test('sem conexão: fica guardado e é reenviado sozinho (5 s, 10 s) com o MESMO idEnvio, sem duplicar', async () => {
    const p = preparar();
    p.disparar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);

    expect(result.current.estado).toMatchObject({tipo: 'guardado'});
    expect(result.current.pendentes).toBe(1);
    expect(p.memoria.fila()).toHaveLength(1);
    expect(p.disparar).toHaveBeenCalledTimes(1);

    await passar(4999);
    expect(p.disparar).toHaveBeenCalledTimes(1);
    await passar(1);
    expect(p.disparar).toHaveBeenCalledTimes(2);
    await passar(10_000);
    expect(p.disparar).toHaveBeenCalledTimes(3);
    const ids = p.disparar.mock.calls.map(([envio]) => envio.idEnvio);
    expect(new Set(ids)).toEqual(new Set(['env-1']));

    // A conexão volta: o próximo reenvio confirma e a fila esvazia.
    p.disparar.mockResolvedValue({id: 7});
    await passar(20_000);
    expect(result.current.estado).toMatchObject({tipo: 'enviado'});
    expect(result.current.pendentes).toBe(0);
    expect(p.memoria.fila()).toEqual([]);
    await passar(120_000);
    expect(p.disparar).toHaveBeenCalledTimes(4);
  });

  test('ao voltar ao primeiro plano reenvia na hora', async () => {
    const p = preparar();
    p.disparar.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    expect(result.current.estado).toMatchObject({tipo: 'guardado'});

    await act(async () => p.apps.chamadas.forEach(chamar => chamar(true)));
    await passar(0);
    expect(result.current.estado).toMatchObject({tipo: 'enviado'});
    expect(p.disparar).toHaveBeenCalledTimes(2);
  });

  test('o servidor recusar (400/403...) não fica insistindo: avisa e descarta', async () => {
    const p = preparar();
    p.disparar.mockRejectedValue(new ErroApi('Acesso não permitido para este perfil.', 403));
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    expect(result.current.estado).toEqual({tipo: 'falhou', mensagem: 'Acesso não permitido para este perfil.'});
    expect(result.current.pendentes).toBe(0);
    expect(p.memoria.fila()).toEqual([]);
    await passar(60_000);
    expect(p.disparar).toHaveBeenCalledTimes(1);
  });

  test('sessão expirada (401): continua guardado para sair quando entrar de novo', async () => {
    const p = preparar();
    p.disparar.mockRejectedValue(new ErroApi('Sessão expirada', 401));
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    expect(result.current.estado).toMatchObject({tipo: 'guardado', motivo: expect.stringMatching(/Sessão expirada/)});
    expect(p.memoria.fila()).toHaveLength(1);
  });

  test('ao abrir o app, retoma o alerta que ficou guardado antes de fechar', async () => {
    const pendente = {idEnvio: 'env-antigo', usuarioId: 'M1', latitude: -23, longitude: -45, criadoEm: AGORA - 60_000, tentativas: 2};
    const p = preparar({fila: [pendente]});
    const {result} = await montar(p);
    expect(p.disparar).toHaveBeenCalledWith({idEnvio: 'env-antigo', latitude: -23, longitude: -45, criadoEm: AGORA - 60_000});
    expect(result.current.estado).toMatchObject({tipo: 'enviado'});
    expect(p.memoria.fila()).toEqual([]);
  });

  test('tocar de novo durante o envio só reabre o painel (não cria outro alerta); depois de enviado, permite um novo', async () => {
    const p = preparar();
    p.disparar.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    const {result} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    await act(async () => result.current.fechar());
    expect(result.current.painelAberto).toBe(false);
    expect(result.current.estado).toMatchObject({tipo: 'guardado'});

    await act(async () => result.current.acionar());
    expect(result.current.painelAberto).toBe(true);
    expect(result.current.estado).toMatchObject({tipo: 'guardado'});

    await passar(5000);
    expect(result.current.estado).toMatchObject({tipo: 'enviado'});
    await act(async () => result.current.fechar());
    expect(result.current.estado).toEqual({tipo: 'ocioso'});
    await act(async () => result.current.acionar());
    expect(result.current.estado).toEqual({tipo: 'contagem', restante: 5});
  });

  test('sair da tela para a contagem e os reenvios', async () => {
    const p = preparar();
    p.disparar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    const {result, unmount} = await montar(p);
    await act(async () => result.current.acionar());
    await passar(5000);
    await unmount();
    await passar(120_000);
    expect(p.disparar).toHaveBeenCalledTimes(1);
  });
});

describe('BotaoDePanico e PainelDoPanico', () => {
  test('o botão é vermelho, com texto, rótulo acessível e alvo de 56 dp ou mais', async () => {
    const aoTocar = jest.fn();
    await render(<BotaoDePanico onPress={aoTocar} pendentes={0} />);
    const botao = screen.getByRole('button', {name: 'Botão de pânico'});
    expect(screen.getByText('Pânico')).toBeOnTheScreen();
    expect(botao.props.accessibilityHint).toMatch(/contagem de 5 segundos/);
    const estilo = Object.assign({}, ...[botao.props.style].flat(2).filter(Boolean).map((s: any) => (typeof s === 'function' ? {} : s)));
    expect(estilo.minHeight).toBeGreaterThanOrEqual(56);
    expect(estilo.backgroundColor).toBe('#B91C1C');
    await fireEvent.press(botao);
    expect(aoTocar).toHaveBeenCalledTimes(1);
  });

  test('o botão fica numa faixa no fluxo da tela: não é absoluto e não usa "bottom" (nunca cobre outro botão)', async () => {
    await render(<BotaoDePanico onPress={jest.fn()} pendentes={0} />);
    const botao = screen.getByRole('button', {name: 'Botão de pânico'});
    const estilo = Object.assign({}, ...[botao.props.style].flat(2).filter(Boolean));
    expect(estilo.position).toBeUndefined();
    expect(estilo.bottom).toBeUndefined();
    const faixa = botao.parent!;
    const estiloDaFaixa = Object.assign({}, ...[faixa.props.style].flat(2).filter(Boolean));
    expect(estiloDaFaixa.position).toBeUndefined();
  });

  test('com alerta guardado o botão avisa', async () => {
    await render(<BotaoDePanico onPress={jest.fn()} pendentes={1} />);
    expect(screen.getByText('Alerta guardado')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: /alerta guardado aguardando conexão/})).toBeOnTheScreen();
  });

  const painel = (estado: any, contatos: ContatoDeEmergencia[] = [], aoLigar = jest.fn().mockResolvedValue(undefined)) =>
    render(<PainelDoPanico estado={estado} contatos={contatos} aoCancelar={jest.fn()} aoFechar={jest.fn()} aoLigar={aoLigar} />);

  test('contagem: número grande, explicação e "Cancelar"; ainda sem botões de ligar', async () => {
    const aoCancelar = jest.fn();
    await render(
      <PainelDoPanico estado={{tipo: 'contagem', restante: 4}} contatos={[contato()]} aoCancelar={aoCancelar} aoFechar={jest.fn()} aoLigar={jest.fn()} />,
    );
    expect(screen.getByText('4')).toBeOnTheScreen();
    expect(screen.getByText(/Foi sem querer/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', {name: /Ligar/})).toBeNull();
    await fireEvent.press(screen.getByRole('button', {name: 'Cancelar o alerta de pânico'}));
    expect(aoCancelar).toHaveBeenCalledTimes(1);
  });

  test('estados do envio: Enviando, Enviado ao gestor, Guardado e falha', async () => {
    await painel({tipo: 'enviando'});
    expect(screen.getByText('Enviando')).toBeOnTheScreen();
    await screen.unmount();

    await painel({tipo: 'enviado', em: 1});
    expect(screen.getByText('Enviado ao gestor')).toBeOnTheScreen();
    await screen.unmount();

    await painel({tipo: 'guardado', motivo: 'Sem conexão com o servidor.'});
    expect(screen.getByText(/Guardado, será enviado quando a conexão voltar/)).toBeOnTheScreen();
    await screen.unmount();

    await painel({tipo: 'falhou', mensagem: 'Acesso negado'});
    expect(screen.getByText(/Não foi possível enviar o alerta: Acesso negado/)).toBeOnTheScreen();
  });

  test('depois do disparo: ligar para cada contato, 190 e 192 (tel:), e fechar', async () => {
    const aoLigar = jest.fn().mockResolvedValue(undefined);
    await painel({tipo: 'enviado', em: 1}, [contato(), contato({id: 2, nome: 'Casa', telefone: '1239221234', relacao: null})], aoLigar);

    await fireEvent.press(screen.getByRole('button', {name: 'Ligar para Ana Souza (Esposa), (12) 99876-5432'}));
    expect(aoLigar).toHaveBeenLastCalledWith('tel:12998765432');
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar para Casa, (12) 3922-1234'}));
    expect(aoLigar).toHaveBeenLastCalledWith('tel:1239221234');
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar 190, Polícia'}));
    expect(aoLigar).toHaveBeenLastCalledWith('tel:190');
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar 192, SAMU'}));
    expect(aoLigar).toHaveBeenLastCalledWith('tel:192');
    expect(screen.getByRole('button', {name: 'Fechar'})).toBeOnTheScreen();
  });

  test('sem contatos o painel orienta a cadastrar, mas 190 e 192 continuam', async () => {
    await painel({tipo: 'guardado', motivo: 'x'});
    expect(screen.getByText(/Cadastre contatos de emergência no Perfil/)).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Ligar 190, Polícia'})).toBeOnTheScreen();
  });

  test('sem discador: avisa em vez de quebrar', async () => {
    const aoLigar = jest.fn().mockRejectedValue(new Error('sem app'));
    await painel({tipo: 'enviado', em: 1}, [], aoLigar);
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar 190, Polícia'}));
    expect(await screen.findByText('Não foi possível abrir o discador neste aparelho.')).toBeOnTheScreen();
  });
});

describe('useContatosViewModel e TelaContatosEmergencia', () => {
  beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  function criarServico(inicial: ContatoDeEmergencia[] = []) {
    const lista = [...inicial];
    let proximoId = 100;
    return {
      lista,
      servico: {
        listar: jest.fn(async () => ({contatos: [...lista]})),
        adicionar: jest.fn(async (novo: any) => {
          const criado = {id: proximoId++, relacao: null, ...novo};
          lista.push(criado);
          return criado;
        }),
        remover: jest.fn(async (id: number) => {
          lista.splice(lista.findIndex(c => c.id === id), 1);
        }),
      },
    };
  }

  test('mostra a cópia local na hora e corrige com o servidor; guarda a cópia nova', async () => {
    const memoria = criarArmazenamento({contatos: [contato({nome: 'Antigo'})]});
    const {servico} = criarServico([contato({nome: 'Novo'})]);
    const {result} = await renderHook(() => useContatosViewModel('M1', {servico, armazenamento: memoria.armazenamento}));
    await act(async () => {});
    expect(result.current.contatos.map(c => c.nome)).toEqual(['Novo']);
    expect(memoria.contatos().map(c => c.nome)).toEqual(['Novo']);
  });

  test('sem conexão com a cópia local: a lista aparece, marcada como local', async () => {
    const memoria = criarArmazenamento({contatos: [contato()]});
    const {servico} = criarServico();
    servico.listar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    const {result} = await renderHook(() => useContatosViewModel('M1', {servico, armazenamento: memoria.armazenamento}));
    await act(async () => {});
    expect(result.current.estado).toMatchObject({tipo: 'pronto', local: true, falhaRecente: expect.stringMatching(/Sem conexão/)});
    expect(result.current.contatos).toHaveLength(1);
  });

  test('descartarCopia (Apagar meus dados): a lista some da memória e uma consulta em andamento não recria a cópia', async () => {
    const memoria = criarArmazenamento({contatos: [contato({nome: 'Ana'})]});
    const {servico} = criarServico([contato({nome: 'Ana'})]);
    const {result} = await renderHook(() => useContatosViewModel('M1', {servico, armazenamento: memoria.armazenamento}));
    await act(async () => {});
    expect(result.current.contatos).toHaveLength(1);

    await act(async () => result.current.descartarCopia());
    expect(result.current.contatos).toEqual([]);
    expect(result.current.estado).toMatchObject({tipo: 'erro', mensagem: expect.stringMatching(/apagada deste aparelho/)});

    // Com o servidor fora do ar a lista não volta sozinha.
    servico.listar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    await act(async () => result.current.recarregar());
    expect(result.current.contatos).toEqual([]);
  });

  test('sem conexão e sem cópia: erro com mensagem clara', async () => {
    const memoria = criarArmazenamento();
    const {servico} = criarServico();
    servico.listar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    const {result} = await renderHook(() => useContatosViewModel('M1', {servico, armazenamento: memoria.armazenamento}));
    await act(async () => {});
    expect(result.current.estado).toEqual({
      tipo: 'erro',
      mensagem: 'Sem conexão: conecte-se à internet para alterar os contatos.',
    });
  });

  test('adicionar e remover atualizam a lista e a cópia local; sem conexão avisam', async () => {
    const memoria = criarArmazenamento();
    const {servico} = criarServico();
    const {result} = await renderHook(() => useContatosViewModel('M1', {servico, armazenamento: memoria.armazenamento}));
    await act(async () => {});
    expect(result.current.contatos).toEqual([]);

    let resposta: any;
    await act(async () => {
      resposta = await result.current.adicionar({nome: 'Ana', telefone: '12998765432'});
    });
    expect(resposta).toEqual({ok: true});
    expect(result.current.contatos.map(c => c.nome)).toEqual(['Ana']);
    expect(memoria.contatos()).toHaveLength(1);

    servico.remover.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    await act(async () => {
      resposta = await result.current.remover(result.current.contatos[0].id);
    });
    expect(resposta).toEqual({ok: false, mensagem: 'Sem conexão: conecte-se à internet para alterar os contatos.'});
    expect(result.current.contatos).toHaveLength(1);

    await act(async () => {
      resposta = await result.current.remover(result.current.contatos[0].id);
    });
    expect(resposta).toEqual({ok: true});
    expect(result.current.contatos).toEqual([]);
    expect(memoria.contatos()).toEqual([]);
  });

  test('no máximo 3: o quarto é recusado sem chamar o servidor', async () => {
    const memoria = criarArmazenamento();
    const {servico} = criarServico([contato({id: 1}), contato({id: 2}), contato({id: 3})]);
    const {result} = await renderHook(() => useContatosViewModel('M1', {servico, armazenamento: memoria.armazenamento}));
    await act(async () => {});
    expect(result.current.podeAdicionar).toBe(false);
    let resposta: any;
    await act(async () => {
      resposta = await result.current.adicionar({nome: 'Quarto', telefone: '12998765432'});
    });
    expect(resposta.ok).toBe(false);
    expect(servico.adicionar).not.toHaveBeenCalled();
  });

  async function montarTela(servicoInicial: ContatoDeEmergencia[] = [], memoria = criarArmazenamento()) {
    const fake = criarServico(servicoInicial);
    const abrirLink = jest.fn().mockResolvedValue(undefined);
    const Tela = () => {
      const vm = useContatosViewModel('M1', {servico: fake.servico, armazenamento: memoria.armazenamento});
      return <TelaContatosEmergencia contatos={vm} onVoltar={jest.fn()} abrirLink={abrirLink} />;
    };
    await render(<Tela />);
    await act(async () => {});
    return {...fake, memoria, abrirLink};
  }

  test('estado vazio explica para que servem os contatos', async () => {
    await montarTela();
    expect(screen.getByText('Nenhum contato de emergência')).toBeOnTheScreen();
    expect(screen.getByText(/mesmo sem internet/)).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Adicionar contato'})).toBeOnTheScreen();
  });

  test('adiciona um contato: máscara de telefone, validação e envio só com dígitos', async () => {
    const {servico} = await montarTela();
    await fireEvent.press(screen.getByRole('button', {name: 'Adicionar contato'}));
    expect(screen.getByRole('button', {name: 'Salvar contato'})).toBeDisabled();

    await fireEvent.changeText(screen.getByLabelText('Nome'), 'Ana Souza');
    await fireEvent.changeText(screen.getByLabelText('Telefone'), '12998765432');
    await fireEvent.changeText(screen.getByLabelText('Relação (opcional)'), 'Esposa');
    expect(screen.getByDisplayValue('(12) 99876-5432')).toBeOnTheScreen();
    expect(screen.getByRole('button', {name: 'Salvar contato'})).toBeEnabled();

    await fireEvent.press(screen.getByRole('button', {name: 'Salvar contato'}));
    await act(async () => {});
    expect(servico.adicionar).toHaveBeenCalledWith({nome: 'Ana Souza', telefone: '12998765432', relacao: 'Esposa'});
    expect(screen.getByText('Ana Souza')).toBeOnTheScreen();
    expect(screen.getByText('(12) 99876-5432 • Esposa')).toBeOnTheScreen();
  });

  test('telefone incompleto bloqueia o salvamento', async () => {
    await montarTela();
    await fireEvent.press(screen.getByRole('button', {name: 'Adicionar contato'}));
    await fireEvent.changeText(screen.getByLabelText('Nome'), 'Ana');
    await fireEvent.changeText(screen.getByLabelText('Telefone'), '1299');
    expect(screen.getByRole('button', {name: 'Salvar contato'})).toBeDisabled();
  });

  test('remover pede confirmação e só então chama o servidor', async () => {
    const {servico} = await montarTela([contato()]);
    await fireEvent.press(screen.getByRole('button', {name: 'Remover Ana Souza'}));
    const botoes = (Alert.alert as jest.Mock).mock.calls[0][2];
    expect(servico.remover).not.toHaveBeenCalled();
    await act(async () => {
      await botoes.find((b: any) => b.text === 'Remover').onPress();
    });
    expect(servico.remover).toHaveBeenCalledWith(1);
    expect(screen.queryByText('Ana Souza')).toBeNull();
    expect(screen.getByText('Nenhum contato de emergência')).toBeOnTheScreen();
  });

  test('com 3 contatos o botão de adicionar some e o limite é explicado', async () => {
    await montarTela([contato({id: 1, nome: 'A'}), contato({id: 2, nome: 'B'}), contato({id: 3, nome: 'C'})]);
    expect(screen.queryByRole('button', {name: 'Adicionar contato'})).toBeNull();
    expect(screen.getByText(/Limite de 3 contatos/)).toBeOnTheScreen();
  });

  test('o botão de ligar abre o discador com o número', async () => {
    const {abrirLink} = await montarTela([contato()]);
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar para Ana Souza'}));
    expect(abrirLink).toHaveBeenCalledWith('tel:12998765432');
  });

  test('offline: a cópia local aparece com aviso e remover mostra a falha', async () => {
    const memoria = criarArmazenamento({contatos: [contato()]});
    const fake = criarServico();
    fake.servico.listar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    fake.servico.remover.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    const Tela = () => {
      const vm = useContatosViewModel('M1', {servico: fake.servico, armazenamento: memoria.armazenamento});
      return <TelaContatosEmergencia contatos={vm} onVoltar={jest.fn()} />;
    };
    await render(<Tela />);
    await act(async () => {});
    expect(screen.getByText('Ana Souza')).toBeOnTheScreen();
    expect(screen.getByText(/mostrando os contatos guardados neste aparelho/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', {name: 'Remover Ana Souza'}));
    const botoes = (Alert.alert as jest.Mock).mock.calls[0][2];
    await act(async () => {
      await botoes.find((b: any) => b.text === 'Remover').onPress();
    });
    expect(screen.getByText('Sem conexão: conecte-se à internet para alterar os contatos.')).toBeOnTheScreen();
    expect(screen.getByText('Ana Souza')).toBeOnTheScreen();
  });

  test('erro sem cópia: mensagem e tentar novamente', async () => {
    const fake = criarServico([contato()]);
    fake.servico.listar.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    const {armazenamento} = criarArmazenamento();
    const Tela = () => {
      const vm = useContatosViewModel('M1', {servico: fake.servico, armazenamento});
      return <TelaContatosEmergencia contatos={vm} onVoltar={jest.fn()} />;
    };
    await render(<Tela />);
    await act(async () => {});
    expect(screen.getByText('Não foi possível carregar os contatos')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Tentar novamente'}));
    await act(async () => {});
    expect(screen.getByText('Ana Souza')).toBeOnTheScreen();
  });
});

describe('gestor: useAlertasDePanicoViewModel e FaixaDePanico', () => {
  beforeEach(() => jest.useFakeTimers({now: AGORA}));
  afterEach(() => jest.useRealTimers());
  const passar = (ms: number) => act(async () => jest.advanceTimersByTimeAsync(ms));

  const alerta = (parcial: Partial<AlertaDePanico> = {}): AlertaDePanico => ({
    id: 1,
    motoristaId: 'M1',
    nome: 'Carlos Mendes',
    latitude: -23.18,
    longitude: -45.88,
    criadoEm: AGORA - 120_000,
    status: 'aberto',
    atendidoEm: null,
    ...parcial,
  });

  function dependencias(alertas: AlertaDePanico[]) {
    const lista = [...alertas];
    const servico = {
      listar: jest.fn(async () => ({alertas: [...lista], abertos: lista.filter(a => a.status === 'aberto').length})),
      atender: jest.fn(async (id: number) => {
        const alvo = lista.find(a => a.id === id)!;
        alvo.status = 'atendido';
        return alvo;
      }),
    };
    return {servico, lista, dependencias: {servico, observarAppState: () => () => {}, intervaloMs: 10_000}};
  }

  test('consulta ao abrir e a cada 10 s; só os abertos entram', async () => {
    const d = dependencias([alerta({id: 1}), alerta({id: 2, status: 'atendido'})]);
    const {result} = await renderHook(() => useAlertasDePanicoViewModel(true, d.dependencias));
    await passar(0);
    expect(result.current.abertos.map(a => a.id)).toEqual([1]);
    expect(d.servico.listar).toHaveBeenCalledTimes(1);
    await passar(9_999);
    expect(d.servico.listar).toHaveBeenCalledTimes(1);
    await passar(1);
    expect(d.servico.listar).toHaveBeenCalledTimes(2);

    d.lista.push(alerta({id: 3, nome: 'Outro'}));
    await passar(10_000);
    expect(result.current.abertos.map(a => a.id)).toEqual([1, 3]);
  });

  test('marcar como atendido remove da lista; falha de rede mantém o alerta e avisa', async () => {
    const d = dependencias([alerta()]);
    const {result} = await renderHook(() => useAlertasDePanicoViewModel(true, d.dependencias));
    await passar(0);

    d.servico.atender.mockRejectedValueOnce(new ErroApi('x', SEM_CONEXAO));
    let resposta: any;
    await act(async () => {
      resposta = await result.current.atender(1);
    });
    expect(resposta).toEqual({ok: false, mensagem: 'Sem conexão: o alerta continua aberto. Tente de novo.'});
    expect(result.current.abertos).toHaveLength(1);

    await act(async () => {
      resposta = await result.current.atender(1);
    });
    expect(resposta).toEqual({ok: true});
    expect(result.current.abertos).toEqual([]);
  });

  test('consulta que falha mantém o que havia e sinaliza falta de atualização', async () => {
    const d = dependencias([alerta()]);
    const {result} = await renderHook(() => useAlertasDePanicoViewModel(true, d.dependencias));
    await passar(0);
    d.servico.listar.mockRejectedValue(new ErroApi('x', SEM_CONEXAO));
    await passar(10_000);
    expect(result.current.abertos).toHaveLength(1);
    expect(result.current.semAtualizacao).toBe(true);
  });

  test('a faixa mostra nome, hora, ver no mapa e marcar como atendido (alvos de 48 dp)', async () => {
    const aoVerNoMapa = jest.fn();
    const aoAtender = jest.fn();
    const a = alerta({criadoEm: new Date(2026, 10, 29, 14, 5).getTime()});
    await render(
      <FaixaDePanico
        alertas={[a]}
        semAtualizacao={false}
        atendendo={null}
        agora={new Date(2026, 10, 29, 14, 20).getTime()}
        aoVerNoMapa={aoVerNoMapa}
        aoAtender={aoAtender}
      />,
    );
    expect(screen.getByText('Pânico: Carlos Mendes')).toBeOnTheScreen();
    expect(screen.getByText('Disparado às 14:05')).toBeOnTheScreen();
    const ver = screen.getByRole('button', {name: 'Ver no mapa o alerta de Carlos Mendes'});
    const atender = screen.getByRole('button', {name: 'Marcar como atendido o alerta de Carlos Mendes'});
    for (const botao of [ver, atender]) {
      const estilo = Object.assign({}, ...[botao.props.style].flat(2).filter(Boolean));
      expect(estilo.minHeight).toBeGreaterThanOrEqual(48);
    }
    await fireEvent.press(ver);
    expect(aoVerNoMapa).toHaveBeenCalledWith(a);
    await fireEvent.press(atender);
    expect(aoAtender).toHaveBeenCalledWith(a);
  });

  test('sem posição conhecida o "Ver no mapa" fica desabilitado e a faixa explica', async () => {
    await render(
      <FaixaDePanico
        alertas={[alerta({latitude: null, longitude: null})]}
        semAtualizacao={false}
        atendendo={null}
        agora={AGORA}
        aoVerNoMapa={jest.fn()}
        aoAtender={jest.fn()}
      />,
    );
    expect(screen.getByRole('button', {name: 'Ver no mapa o alerta de Carlos Mendes'})).toBeDisabled();
    expect(screen.getByText(/sem posição conhecida/)).toBeOnTheScreen();
  });

  test('sem alertas a faixa não aparece; com mais de 3 resume o resto; marcando mostra o estado', async () => {
    await render(
      <FaixaDePanico alertas={[]} semAtualizacao={false} atendendo={null} agora={AGORA} aoVerNoMapa={jest.fn()} aoAtender={jest.fn()} />,
    );
    expect(screen.queryByRole('alert')).toBeNull();
    await screen.rerender(
      <FaixaDePanico
        alertas={[alerta({id: 1}), alerta({id: 2}), alerta({id: 3}), alerta({id: 4}), alerta({id: 5})]}
        semAtualizacao
        atendendo={1}
        agora={AGORA}
        aoVerNoMapa={jest.fn()}
        aoAtender={jest.fn()}
      />,
    );
    expect(screen.getByText('+ 2 alertas abertos')).toBeOnTheScreen();
    expect(screen.getByText('Marcando...')).toBeOnTheScreen();
    expect(screen.getByText(/Sem atualização do servidor/)).toBeOnTheScreen();
  });
});

test('a política: contagem de 5 s e consulta de 10 s', () => {
  expect(POLITICA_PANICO.contagemS).toBe(5);
  expect(POLITICA_PANICO.consultaMs).toBe(10_000);
  expect(POLITICA_PANICO.maximoDeContatos).toBe(3);
});

test('abrirNoSistema chama o Linking.openURL preservando o this (regressão: referência solta quebrava o discador)', async () => {
  const {Linking} = require('react-native');
  const espiao = jest.spyOn(Linking, 'openURL').mockImplementation(function (this: unknown, ..._args: unknown[]) {
    if (this !== Linking) {
      throw new TypeError('perdeu o this');
    }
    return Promise.resolve(true);
  });
  const {abrirNoSistema} = require('../src/panico');
  await expect(abrirNoSistema('tel:190')).resolves.toBe(true);
  expect(espiao).toHaveBeenCalledWith('tel:190');
  espiao.mockRestore();
});
