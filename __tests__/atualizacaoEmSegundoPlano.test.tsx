import React from 'react';
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import {criarArmazenamentoFalso, criarPacoteDeTeste, criarPendenciaDeTeste, criarRotaDeTeste, motorista} from '../__mocks__/offlineFalso';
import {
  assinaturaDasParadas,
  deveRecuperar,
  descreverAtualizacao,
  ESTADO_INICIAL_DA_ATUALIZACAO,
  EstadoDaAtualizacao,
  POLITICA_ATUALIZACAO,
} from '../src/atualizacao';
import {AvisoDeAtualizacao} from '../src/componentesOffline';
import {ErroApi, SEM_CONEXAO, comToken, definirToken, tokenEmUso} from '../src/servicos/api';
import {ArmazenamentoDeAtualizacao} from '../src/servicos/armazenamentoAtualizacao';
import {atualizarProgramacao, DependenciasDoAtualizador} from '../src/servicos/atualizadorDeRotas';
import {criarTarefaEmSegundoPlano} from '../src/servicos/tarefaEmSegundoPlano';
import {Rota, Sessao} from '../src/tipos';
import {AtualizacaoProvider, DependenciasDaAtualizacao, useAtualizacao} from '../src/viewmodels/AtualizacaoViewModel';
import {criarRotaDeReferencia} from '../__mocks__/rotaSintetica';

const AGORA = 10_000_000;
const sessaoValida: Sessao = {token: 'tok-motorista', usuario: motorista, expiraEm: AGORA + 3_600_000};

function criarEstadoFalso(inicial: EstadoDaAtualizacao | null = null) {
  let valor = inicial;
  const armazenamento: ArmazenamentoDeAtualizacao & {valor: () => EstadoDaAtualizacao | null} = {
    ler: async () => valor,
    salvar: async e => {
      valor = e;
    },
    valor: () => valor,
  };
  return armazenamento;
}

async function montar(opcoes: {sessao?: Sessao | null; rota?: Rota | null | Error; trajetoFalha?: boolean; tokenDaTela?: string | null} = {}) {
  const pacotes = criarArmazenamentoFalso();
  await pacotes.salvarPacote(criarPacoteDeTeste());
  const estado = criarEstadoFalso();
  const rotaServidor = opcoes.rota === undefined ? criarRotaDeTeste() : opcoes.rota;
  const chamadas: string[] = [];
  const trajetoNovo = {...criarRotaDeReferencia().trajeto, calculadoEm: 777};
  let tokenAtual: string | null = opcoes.tokenDaTela ?? null;
  const deps: DependenciasDoAtualizador = {
    sessao: {ler: async () => (opcoes.sessao === undefined ? sessaoValida : opcoes.sessao)},
    api: {
      tokenEmUso: () => tokenAtual,
      comToken: async (token, tarefa) => {
        chamadas.push(`token:${token}`);
        return tarefa();
      },
      buscarRotaAtual: async () => {
        chamadas.push('rota');
        if (rotaServidor instanceof Error) {
          throw rotaServidor;
        }
        return rotaServidor;
      },
      obterTrajeto: async () => {
        chamadas.push('trajeto');
        if (opcoes.trajetoFalha) {
          throw new ErroApi('Serviço de rotas indisponível.', 503);
        }
        return trajetoNovo;
      },
    },
    pacotes,
    estado,
    agora: () => AGORA,
  };
  return {deps, pacotes, estado, chamadas, trajetoNovo, definirTokenDaTela: (t: string | null) => (tokenAtual = t)};
}

describe('regras da atualização (US06.05)', () => {
  test('recupera se nunca atualizou, se faz mais de 30 min, ou se a última tentativa falhou há mais de 2 min', () => {
    const ok: EstadoDaAtualizacao = {...ESTADO_INICIAL_DA_ATUALIZACAO, ultimaTentativaEm: AGORA - 1000, ultimoSucessoEm: AGORA - 1000, resultado: 'atualizada'};
    expect(deveRecuperar(null, AGORA)).toBe(true);
    expect(deveRecuperar({...ok, ultimoSucessoEm: null}, AGORA)).toBe(true);
    expect(deveRecuperar(ok, AGORA)).toBe(false);
    expect(deveRecuperar({...ok, ultimoSucessoEm: AGORA - POLITICA_ATUALIZACAO.recuperarAposMs - 1}, AGORA)).toBe(true);
    expect(deveRecuperar({...ok, resultado: 'falhou', ultimaTentativaEm: AGORA - 60_000}, AGORA)).toBe(false);
    expect(deveRecuperar({...ok, resultado: 'falhou', ultimaTentativaEm: AGORA - 130_000}, AGORA)).toBe(true);
  });

  test('textos: em dia, falha recente, sem sessão e sessão vencida', () => {
    const base: EstadoDaAtualizacao = {...ESTADO_INICIAL_DA_ATUALIZACAO, ultimoSucessoEm: new Date(2026, 10, 8, 9, 5).getTime(), resultado: 'atualizada'};
    expect(descreverAtualizacao(base)).toBe('Programação atualizada às 09:05.');
    expect(descreverAtualizacao({...base, resultado: 'falhou'})).toMatch(/Última atualização da programação: 09:05.*refeita/);
    expect(descreverAtualizacao({...base, resultado: 'semSessao'})).toMatch(/Manter conectado/);
    expect(descreverAtualizacao({...base, resultado: 'sessaoExpirada'})).toMatch(/entre de novo/);
    expect(descreverAtualizacao(null)).toBeNull();
  });

  test('a assinatura das paradas muda com a ordem, as paradas e as coordenadas', () => {
    const rota = criarRotaDeTeste();
    const invertida = {...rota, paradas: [...rota.paradas].reverse()};
    const movida = {...rota, paradas: rota.paradas.map((p, i) => (i === 0 ? {...p, latitude: 1, longitude: 2} : p))};
    expect(assinaturaDasParadas(rota)).toBe(assinaturaDasParadas({...rota, nome: 'outro nome'}));
    expect(assinaturaDasParadas(rota)).not.toBe(assinaturaDasParadas(invertida));
    expect(assinaturaDasParadas(rota)).not.toBe(assinaturaDasParadas(movida));
  });
});

describe('atualizar a programação em segundo plano', () => {
  test('sem mudanças: registra o sucesso, não grava o pacote de novo nem baixa o trajeto', async () => {
    const m = await montar();
    const salvar = jest.spyOn(m.pacotes, 'salvarPacote');
    const estado = await atualizarProgramacao(m.deps);
    expect(estado).toMatchObject({resultado: 'atualizada', mudou: false, ultimoSucessoEm: AGORA, execucoes: 1, falhas: 0});
    expect(m.chamadas).toEqual(['token:tok-motorista', 'rota']);
    expect(salvar).not.toHaveBeenCalled();
    expect(estado.bytesAprox).toBeGreaterThan(0);
    expect(m.estado.valor()).toEqual(estado);
  });

  test('programação mudou (status/observação): atualiza a rota do pacote sem baixar trajeto', async () => {
    const nova = criarRotaDeTeste({nome: 'Rota atualizada', paradas: criarRotaDeTeste().paradas.map(p => ({...p, observacao: 'Portão azul'}))});
    const m = await montar({rota: nova});
    const estado = await atualizarProgramacao(m.deps);
    expect(estado).toMatchObject({resultado: 'atualizada', mudou: true, trajetoDesatualizado: false});
    expect((await m.pacotes.lerPacote('M-1'))?.rota.nome).toBe('Rota atualizada');
    expect(m.chamadas).not.toContain('trajeto');
  });

  test('paradas mudaram: baixa o trajeto novo e guarda junto; o mapa baixado e a data do download não mudam', async () => {
    const base = criarRotaDeTeste();
    const nova = {...base, paradas: [...base.paradas].reverse()};
    const m = await montar({rota: nova});
    const antes = await m.pacotes.lerPacote('M-1');
    const estado = await atualizarProgramacao(m.deps);
    const depois = await m.pacotes.lerPacote('M-1');
    expect(estado.mudou).toBe(true);
    expect(m.chamadas).toContain('trajeto');
    expect(depois?.trajeto.calculadoEm).toBe(777);
    expect(depois?.mapa).toEqual(antes?.mapa);
    expect(depois?.baixadoEm).toBe(antes?.baixadoEm);
  });

  test('paradas mudaram mas o trajeto não veio: guarda a rota e marca o mapa como desatualizado', async () => {
    const base = criarRotaDeTeste();
    const m = await montar({rota: {...base, paradas: [...base.paradas].reverse()}, trajetoFalha: true});
    const antes = await m.pacotes.lerPacote('M-1');
    const estado = await atualizarProgramacao(m.deps);
    expect(estado).toMatchObject({resultado: 'atualizada', mudou: true, trajetoDesatualizado: true});
    expect((await m.pacotes.lerPacote('M-1'))?.trajeto).toEqual(antes?.trajeto);
  });

  test('assinaturas pendentes e outros registros locais ficam intactos', async () => {
    const m = await montar({rota: criarRotaDeTeste({nome: 'Mudou'})});
    await m.pacotes.salvarPendencia(criarPendenciaDeTeste());
    await atualizarProgramacao(m.deps);
    const pendencias = await m.pacotes.listarPendencias();
    expect(pendencias).toEqual([criarPendenciaDeTeste()]);
    // A rota guardada é a do servidor (sem a assinatura aplicada por cima): a pendência continua sendo aplicada ao exibir.
    expect((await m.pacotes.lerPacote('M-1'))?.rota.paradas[0].status).toBe('Pendente');
  });

  test('rota diferente da baixada: só avisa que há uma nova rota; o pacote não é trocado', async () => {
    const m = await montar({rota: criarRotaDeTeste({id: 'RT-NOVA', nome: 'Rota nova'})});
    const estado = await atualizarProgramacao(m.deps);
    expect(estado).toMatchObject({resultado: 'novaRota', mudou: true, novaRota: {id: 'RT-NOVA', nome: 'Rota nova'}});
    expect((await m.pacotes.lerPacote('M-1'))?.rota.id).toBe('RT-1');
  });

  test('sem rota atribuída e sem pacote: registra sem erro', async () => {
    const semRota = await montar({rota: null});
    expect((await atualizarProgramacao(semRota.deps)).resultado).toBe('semRota');
    const semPacote = await montar();
    await semPacote.pacotes.removerPacote('M-1');
    expect((await atualizarProgramacao(semPacote.deps)).resultado).toBe('semPacote');
  });

  test('sem sessão guardada, sessão vencida, gestor ou token de outra pessoa: não busca nada', async () => {
    for (const [opcoes, esperado] of [
      [{sessao: null}, 'semSessao'],
      [{sessao: {...sessaoValida, expiraEm: AGORA - 1}}, 'sessaoExpirada'],
      [{sessao: {...sessaoValida, usuario: {...motorista, papel: 'gestor' as const}}}, 'naoAplicavel'],
      [{tokenDaTela: 'token-de-outra-pessoa'}, 'naoAplicavel'],
    ] as const) {
      const m = await montar(opcoes as Parameters<typeof montar>[0]);
      const estado = await atualizarProgramacao(m.deps);
      expect(estado.resultado).toBe(esperado);
      expect(m.chamadas).toEqual([]);
      expect(estado.ultimoSucessoEm).toBeNull();
    }
  });

  test('rota de outro motorista nunca vai para o pacote deste', async () => {
    const m = await montar({rota: criarRotaDeTeste({motoristaId: 'OUTRO', nome: 'Alheia'})});
    expect((await atualizarProgramacao(m.deps)).resultado).toBe('naoAplicavel');
    expect((await m.pacotes.lerPacote('M-1'))?.rota.nome).toBe('Rota de teste');
  });

  test('sem conexão: registra a falha, mantém o último sucesso e não apaga nada; 401 vira sessão vencida', async () => {
    const m = await montar({rota: new ErroApi('Sem conexão com o servidor.', SEM_CONEXAO)});
    await m.estado.salvar({...ESTADO_INICIAL_DA_ATUALIZACAO, ultimoSucessoEm: 123, resultado: 'atualizada', execucoes: 4});
    const estado = await atualizarProgramacao(m.deps);
    expect(estado).toMatchObject({resultado: 'falhou', ultimoSucessoEm: 123, execucoes: 5, falhas: 1, mensagem: 'Sem conexão com o servidor.'});
    expect(await m.pacotes.lerPacote('M-1')).not.toBeNull();

    const expirada = await montar({rota: new ErroApi('Sessão expirada.', 401)});
    expect((await atualizarProgramacao(expirada.deps)).resultado).toBe('sessaoExpirada');
  });

  test('duas chamadas ao mesmo tempo viram uma só', async () => {
    const m = await montar();
    const [a, b] = await Promise.all([atualizarProgramacao(m.deps), atualizarProgramacao(m.deps)]);
    expect(a).toBe(b);
    expect(m.chamadas.filter(c => c === 'rota')).toHaveLength(1);
  });

  test('os contadores acumulam entre execuções (para medir periodicidade e consumo)', async () => {
    const m = await montar();
    await atualizarProgramacao(m.deps);
    const segunda = await atualizarProgramacao(m.deps);
    expect(segunda.execucoes).toBe(2);
    expect(segunda.bytesAprox).toBeGreaterThan(JSON.stringify(criarRotaDeTeste()).length);
  });
});

describe('token da tarefa em segundo plano', () => {
  afterEach(() => definirToken(null));

  test('usa o token dado e o remove ao terminar, mesmo com erro', async () => {
    expect(tokenEmUso()).toBeNull();
    await comToken('abc', async () => expect(tokenEmUso()).toBe('abc'));
    expect(tokenEmUso()).toBeNull();
    await expect(comToken('abc', async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
    expect(tokenEmUso()).toBeNull();
  });

  test('com a sessão da tela aberta, o token dela é mantido (o da tarefa nunca a substitui)', async () => {
    definirToken('token-da-tela');
    await comToken('token-da-tarefa', async () => expect(tokenEmUso()).toBe('token-da-tela'));
    expect(tokenEmUso()).toBe('token-da-tela');
  });
});

describe('tarefa headless', () => {
  test('atualiza e finaliza; em timeout só finaliza; erro inesperado também finaliza', async () => {
    const finalizar = jest.fn();
    const atualizar = jest.fn().mockResolvedValue(undefined);
    await criarTarefaEmSegundoPlano(finalizar, atualizar)({taskId: 'a'});
    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(finalizar).toHaveBeenLastCalledWith('a');

    await criarTarefaEmSegundoPlano(finalizar, atualizar)({taskId: 'b', timeout: true});
    expect(atualizar).toHaveBeenCalledTimes(1);
    expect(finalizar).toHaveBeenLastCalledWith('b');

    await criarTarefaEmSegundoPlano(finalizar, jest.fn().mockRejectedValue(new Error('x')))({taskId: 'c'});
    expect(finalizar).toHaveBeenLastCalledWith('c');
    expect(finalizar).toHaveBeenCalledTimes(3);
  });
});

describe('AtualizacaoProvider', () => {
  function dependencias(extra: Partial<DependenciasDaAtualizacao> = {}, salvo: EstadoDaAtualizacao | null = null) {
    let disparo: () => Promise<unknown> = async () => {};
    let mudarAppState: (naTela: boolean) => void = () => {};
    const agendador = {
      iniciar: jest.fn(async (aoExecutar: () => Promise<unknown>) => {
        disparo = aoExecutar;
        return true;
      }),
      parar: jest.fn(async () => {}),
    };
    const estadoNovo: EstadoDaAtualizacao = {...ESTADO_INICIAL_DA_ATUALIZACAO, ultimaTentativaEm: AGORA, ultimoSucessoEm: AGORA, resultado: 'atualizada', execucoes: 1};
    const atualizar = jest.fn(async () => estadoNovo);
    const deps: DependenciasDaAtualizacao = {
      agendador,
      armazenamento: criarEstadoFalso(salvo),
      atualizar,
      agora: () => AGORA,
      observarAppState: aoMudar => {
        mudarAppState = aoMudar;
        return () => {};
      },
      ...extra,
    };
    return {deps, agendador, atualizar, estadoNovo, disparar: () => disparo(), appState: (naTela: boolean) => mudarAppState(naTela)};
  }
  const Envoltorio = (deps: DependenciasDaAtualizacao, ativo = true) =>
    ({children}: {children: React.ReactNode}) => (
      <AtualizacaoProvider ativo={ativo} dependencias={deps}>
        {children}
      </AtualizacaoProvider>
    );

  test('ativo: liga o agendamento e, sem atualização recente, atualiza ao abrir (recupera)', async () => {
    const d = dependencias();
    const {result} = await renderHook(() => useAtualizacao(), {wrapper: Envoltorio(d.deps)});
    await waitFor(() => expect(result.current.estado).toEqual(d.estadoNovo));
    expect(d.agendador.iniciar).toHaveBeenCalledTimes(1);
    expect(d.atualizar).toHaveBeenCalledTimes(1);
  });

  test('com atualização recente não repete ao abrir; ao voltar ao app depois de muito tempo, recupera', async () => {
    const recente: EstadoDaAtualizacao = {...ESTADO_INICIAL_DA_ATUALIZACAO, ultimaTentativaEm: AGORA - 1000, ultimoSucessoEm: AGORA - 1000, resultado: 'atualizada'};
    let agora = AGORA;
    const d = dependencias({agora: () => agora}, recente);
    const {result} = await renderHook(() => useAtualizacao(), {wrapper: Envoltorio(d.deps)});
    await waitFor(() => expect(result.current.estado).toEqual(recente));
    expect(d.atualizar).not.toHaveBeenCalled();

    agora = AGORA + POLITICA_ATUALIZACAO.recuperarAposMs + 5000;
    await act(async () => d.appState(true));
    await waitFor(() => expect(d.atualizar).toHaveBeenCalledTimes(1));
  });

  test('o disparo do agendador atualiza o estado; sair da conta (inativo) para o agendamento', async () => {
    const recente: EstadoDaAtualizacao = {...ESTADO_INICIAL_DA_ATUALIZACAO, ultimaTentativaEm: AGORA, ultimoSucessoEm: AGORA, resultado: 'atualizada'};
    const d = dependencias({}, recente);
    const {result, rerender} = await renderHook(() => useAtualizacao(), {wrapper: ({children}: {children: React.ReactNode}) => Envoltorio(d.deps, ativoAtual)({children})});
    await waitFor(() => expect(d.agendador.iniciar).toHaveBeenCalled());
    await act(async () => {
      await d.disparar();
    });
    expect(result.current.estado).toEqual(d.estadoNovo);
    ativoAtual = false;
    await rerender({});
    await waitFor(() => expect(d.agendador.parar).toHaveBeenCalled());
    expect(result.current.estado).toBeNull();
  });

  test('"atualizar agora" mostra o andamento e o resultado', async () => {
    const recente: EstadoDaAtualizacao = {...ESTADO_INICIAL_DA_ATUALIZACAO, ultimaTentativaEm: AGORA, ultimoSucessoEm: AGORA, resultado: 'atualizada'};
    const d = dependencias({}, recente);
    const {result} = await renderHook(() => useAtualizacao(), {wrapper: Envoltorio(d.deps)});
    await waitFor(() => expect(result.current.estado).toEqual(recente));
    await act(async () => result.current.atualizarAgora());
    expect(d.atualizar).toHaveBeenCalledTimes(1);
    expect(result.current.atualizando).toBe(false);
  });
});
let ativoAtual = true;

describe('AvisoDeAtualizacao', () => {
  const estado = (parcial: Partial<EstadoDaAtualizacao> = {}): EstadoDaAtualizacao => ({
    ...ESTADO_INICIAL_DA_ATUALIZACAO,
    ultimoSucessoEm: new Date(2026, 10, 8, 14, 30).getTime(),
    resultado: 'atualizada',
    ...parcial,
  });

  test('mostra a hora da última atualização e o botão "Atualizar agora"', async () => {
    const aoAtualizar = jest.fn();
    await render(<AvisoDeAtualizacao estado={estado()} atualizando={false} aoAtualizar={aoAtualizar} />);
    expect(screen.getByText('Programação atualizada às 14:30.')).toBeTruthy();
    await fireEvent.press(screen.getByText('Atualizar agora'));
    expect(aoAtualizar).toHaveBeenCalled();
  });

  test('nova rota e mapa desatualizado aparecem como avisos em texto', async () => {
    await render(
      <AvisoDeAtualizacao
        estado={estado({resultado: 'novaRota', novaRota: {id: 'R2', nome: 'Rota nova'}, trajetoDesatualizado: true})}
        atualizando={false}
        aoAtualizar={() => {}}
      />,
    );
    expect(screen.getByText(/Há uma nova rota para você: Rota nova/)).toBeTruthy();
    expect(screen.getByText(/trajeto no mapa ainda não foi atualizado/)).toBeTruthy();
  });

  test('atualizando: texto de andamento e botão desabilitado; sem estado nem andamento: nada', async () => {
    const {rerender} = await render(<AvisoDeAtualizacao estado={estado()} atualizando aoAtualizar={() => {}} />);
    expect(screen.getByText('Atualizando a programação...')).toBeTruthy();
    expect(screen.getByLabelText('Atualizar programação agora').props.accessibilityState.disabled).toBe(true);
    await rerender(<AvisoDeAtualizacao estado={null} atualizando={false} aoAtualizar={() => {}} />);
    expect(screen.queryByText('Atualizar agora')).toBeNull();
  });
});
