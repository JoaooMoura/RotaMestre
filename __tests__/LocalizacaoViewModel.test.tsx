import React from 'react';
import {Text} from 'react-native';
import {act, render, renderHook, screen} from '@testing-library/react-native';
import {criarObservadorDeAppStateFalso, criarPrimeiroPlanoFalso, criarServicoFalso, leitura} from '../__mocks__/localizacaoFalsa';
import {descreverLocalizacao, IndicadorLocalizacao, IndicadorLocalizacaoConectado} from '../src/componentesLocalizacao';
import {criarSimuladorGps} from '../src/servicos/servicoLocalizacaoSimulado';
import {
  DependenciasLocalizacao,
  LocalizacaoProvider,
  useLocalizacao,
  useLocalizacaoViewModel,
  usePosicaoAtual,
} from '../src/viewmodels/LocalizacaoViewModel';
import {EstadoLocalizacao} from '../src/viewmodels/rastreamentoLocalizacao';
import {Posicao} from '../src/localizacao';
import {PainelSimuladorGps} from '../src/telas/PainelSimuladorGps';

beforeEach(() => {
  jest.useFakeTimers({now: 2_000_000});
});

afterEach(() => {
  jest.useRealTimers();
});

function criarDependencias(extra: Partial<DependenciasLocalizacao> = {}) {
  const fake = criarServicoFalso();
  const appState = criarObservadorDeAppStateFalso();
  const primeiroPlano = criarPrimeiroPlanoFalso('ativo', fake.controle);
  const dependencias: DependenciasLocalizacao = {
    servico: fake.servico,
    primeiroPlano,
    relogio: {agora: () => Date.now()},
    observarAppState: appState.observar,
    ...extra,
  };
  return {...fake, appState, primeiroPlano, dependencias};
}

async function passar(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

describe('useLocalizacaoViewModel', () => {
  test('rota fora de andamento: nada é pedido nem iniciado', async () => {
    const {dependencias, servico, primeiroPlano} = criarDependencias();
    const {result} = await renderHook(() => useLocalizacaoViewModel(false, dependencias));
    await passar(5000);

    expect(result.current.viewModel.estado).toEqual({tipo: 'inativa'});
    expect(servico.verificarPermissao).not.toHaveBeenCalled();
    expect(primeiroPlano.ativar).not.toHaveBeenCalled();
  });

  test('rota entra em andamento: começa; sai de andamento: libera tudo e volta a "inativa"', async () => {
    const {dependencias, ultimaColeta, primeiroPlano, appState} = criarDependencias();
    const {result, rerender} = await renderHook(({ativo}: {ativo: boolean}) => useLocalizacaoViewModel(ativo, dependencias), {
      initialProps: {ativo: false},
    });

    await rerender({ativo: true});
    await passar(0);
    expect(result.current.viewModel.estado).toEqual({tipo: 'aguardandoPosicao', semSinal: false});

    await act(async () => ultimaColeta().aoLeitura(leitura({velocidadeMs: 10})));
    expect(result.current.viewModel.estado).toMatchObject({tipo: 'ativa'});
    expect(result.current.posicaoStore.obter()).not.toBeNull();

    await rerender({ativo: false});
    expect(result.current.viewModel.estado).toEqual({tipo: 'inativa'});
    expect(ultimaColeta().parar).toHaveBeenCalledTimes(1);
    expect(primeiroPlano.desativar).toHaveBeenCalled();
    expect(appState.cancelar).toHaveBeenCalled();
    expect(result.current.posicaoStore.obter()).toBeNull();

    // Encerrado: o tempo passando não reativa nada (sem conferência nem aviso de "sem sinal").
    await passar(120_000);
    expect(result.current.viewModel.estado).toEqual({tipo: 'inativa'});
  });

  test('desmontar a tela libera as escutas', async () => {
    const {dependencias, ultimaColeta, primeiroPlano} = criarDependencias();
    const {unmount, rerender} = await renderHook(({ativo}: {ativo: boolean}) => useLocalizacaoViewModel(ativo, dependencias), {
      initialProps: {ativo: false},
    });
    await rerender({ativo: true});
    await passar(0);

    await unmount();

    expect(ultimaColeta().parar).toHaveBeenCalledTimes(1);
    expect(primeiroPlano.desativar).toHaveBeenCalled();
    await passar(120_000);
    expect(ultimaColeta().parar).toHaveBeenCalledTimes(1);
  });

  test('várias leituras no mesmo modo não rerenderizam a tela (só quem usa a posição)', async () => {
    const {dependencias, ultimaColeta} = criarDependencias();
    let renderizacoes = 0;
    await renderHook(() => {
      renderizacoes++;
      return useLocalizacaoViewModel(true, dependencias);
    });
    await passar(0);
    await act(async () => ultimaColeta().aoLeitura(leitura({velocidadeMs: 10})));
    const depoisDaPrimeira = renderizacoes;

    for (let i = 0; i < 10; i++) {
      await act(async () => ultimaColeta().aoLeitura(leitura({velocidadeMs: 10, latitude: -23.18 + i / 10000})));
    }

    expect(renderizacoes).toBe(depoisDaPrimeira);
  });

  test('"tentar novamente" reinicia a coleta (ex.: depois de conceder a permissão)', async () => {
    const {dependencias, controle, servico} = criarDependencias();
    controle.permissaoAtual = 'negada';
    controle.permissaoAposPedir = 'negada';
    const {result} = await renderHook(() => useLocalizacaoViewModel(true, dependencias));
    await passar(0);
    expect(result.current.viewModel.estado).toEqual({tipo: 'permissaoNegada', permanente: false});

    controle.permissaoAtual = 'concedida';
    await act(async () => result.current.viewModel.tentarNovamente());
    await passar(0);

    expect(result.current.viewModel.estado).toEqual({tipo: 'aguardandoPosicao', semSinal: false});
    expect(servico.iniciarColeta).toHaveBeenCalledTimes(1);
  });

  test('abrirConfiguracoes encaminha ao serviço e engole falhas', async () => {
    const {dependencias, servico} = criarDependencias();
    servico.abrirConfiguracoes.mockRejectedValueOnce(new Error('sem tela de configurações'));
    const {result} = await renderHook(() => useLocalizacaoViewModel(false, dependencias));

    await act(async () => result.current.viewModel.abrirConfiguracoes('localizacao'));

    expect(servico.abrirConfiguracoes).toHaveBeenCalledWith('localizacao');
  });

  test('sem simulador nas dependências, o modo simulado não existe', async () => {
    const {dependencias} = criarDependencias();
    const {result} = await renderHook(() => useLocalizacaoViewModel(true, dependencias));

    expect(result.current.viewModel.simuladorDisponivel).toBe(false);
    await act(async () => result.current.viewModel.usarSimulador(true));
    expect(result.current.viewModel.fonteSimulada).toBe(false);
  });

  test('com simulador: trocar de fonte reinicia a coleta no simulado e dá para escolher o cenário', async () => {
    const simulador = criarSimuladorGps({
      rota: [
        {latitude: -23.18, longitude: -45.88},
        {latitude: -23.17, longitude: -45.88},
      ],
    });
    const {dependencias, servico} = criarDependencias({simulador});
    const {result} = await renderHook(() => useLocalizacaoViewModel(true, dependencias));
    await passar(0);
    expect(servico.iniciarColeta).toHaveBeenCalledTimes(1);

    await act(async () => result.current.viewModel.usarSimulador(true));
    await passar(3000);
    expect(result.current.viewModel.fonteSimulada).toBe(true);
    expect(result.current.viewModel.estado).toMatchObject({tipo: 'ativa', modo: 'emMovimento'});
    expect(servico.iniciarColeta).toHaveBeenCalledTimes(1);

    await act(async () => result.current.viewModel.definirCenarioSimulado('parado'));
    await passar(4000);
    expect(result.current.viewModel.estado).toMatchObject({modo: 'parado'});

    await act(async () => result.current.viewModel.definirCenarioSimulado('semSinal'));
    await passar(35_000);
    expect(result.current.viewModel.estado).toEqual({tipo: 'gpsIndisponivel'});
  });

  test('serviço em primeiro plano indisponível fica visível no ViewModel', async () => {
    const fake = criarServicoFalso();
    const dependencias: DependenciasLocalizacao = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('indisponivel'),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const {result} = await renderHook(() => useLocalizacaoViewModel(true, dependencias));
    await passar(0);

    expect(result.current.viewModel.somentePrimeiroPlano).toBe(true);
  });
});

describe('Provider e hooks de consumo', () => {
  function Consumidor() {
    const {estado} = useLocalizacao();
    const posicao = usePosicaoAtual();
    return <Text>{`${estado.tipo}|${posicao ? Math.round(posicao.precisaoM ?? -1) : 'sem posição'}`}</Text>;
  }

  test('sem Provider as telas veem localização inativa, sem erro', async () => {
    await render(<Consumidor />);
    expect(screen.getByText('inativa|sem posição')).toBeTruthy();
  });

  test('com Provider, o consumidor acompanha estado e posição', async () => {
    const {dependencias, ultimaColeta} = criarDependencias();
    await render(
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <Consumidor />
      </LocalizacaoProvider>,
    );
    await passar(0);
    expect(screen.getByText('aguardandoPosicao|sem posição')).toBeTruthy();

    await act(async () => ultimaColeta().aoLeitura(leitura({precisaoM: 7})));
    expect(screen.getByText('ativa|7')).toBeTruthy();
  });

  test('o indicador conectado não aparece com a rota fora de andamento', async () => {
    const {dependencias} = criarDependencias();
    await render(
      <LocalizacaoProvider ativo={false} dependencias={dependencias}>
        <IndicadorLocalizacaoConectado />
      </LocalizacaoProvider>,
    );
    expect(screen.queryByText(/Localização/)).toBeNull();
  });

  test('o indicador conectado mostra permissão negada e o botão pede de novo', async () => {
    const {dependencias, controle, servico} = criarDependencias();
    controle.permissaoAtual = 'negada';
    controle.permissaoAposPedir = 'negada';
    await render(
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <IndicadorLocalizacaoConectado />
      </LocalizacaoProvider>,
    );
    await passar(0);
    expect(screen.getByText('Localização negada')).toBeTruthy();

    controle.permissaoAtual = 'concedida';
    await act(async () => {
      screen.getByRole('button', {name: 'Permitir'}).props.onClick?.();
    });
    expect(servico.solicitarPermissao).toHaveBeenCalledTimes(1);
  });

  test('posição desatualizada: o indicador mostra a idade e a atualiza a cada segundo', async () => {
    const {dependencias, ultimaColeta} = criarDependencias();
    await render(
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <IndicadorLocalizacaoConectado />
      </LocalizacaoProvider>,
    );
    await passar(0);
    await act(async () => ultimaColeta().aoLeitura(leitura({velocidadeMs: 10, registradaEm: Date.now()})));

    await passar(20_000);
    expect(screen.getByText('Posição desatualizada')).toBeTruthy();
    expect(screen.getByText(/Última posição há 20 s/)).toBeTruthy();

    await passar(5_000);
    expect(screen.getByText(/Última posição há 25 s/)).toBeTruthy();
  });
});

describe('acessibilidade e produção', () => {
  test('só o título é região "ao vivo" (não anuncia a precisão a cada leitura) e o botão segue acessível', async () => {
    const descricao = descreverLocalizacao({tipo: 'gpsIndisponivel'}, null, 0)!;
    await render(<IndicadorLocalizacao descricao={descricao} aoAcionar={() => {}} />);

    expect(screen.getByText('GPS indisponível').props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByText(/Ligue o GPS e confira o sinal/).props.accessibilityLiveRegion).toBeUndefined();
    expect(screen.getByRole('button', {name: 'Ligar GPS'})).toBeTruthy();
  });

  test('sem simulador (produção) o painel de desenvolvimento não aparece', async () => {
    const {dependencias} = criarDependencias();
    await render(
      <LocalizacaoProvider ativo={false} dependencias={dependencias}>
        <PainelSimuladorGps rota={[]} />
      </LocalizacaoProvider>,
    );
    expect(screen.queryByText(/GPS simulado/)).toBeNull();
  });

  test('com simulador (desenvolvimento) o painel aparece com o diagnóstico', async () => {
    const simulador = criarSimuladorGps({rota: [{latitude: -23.18, longitude: -45.88}, {latitude: -23.17, longitude: -45.88}]});
    const {dependencias} = criarDependencias({simulador});
    await render(
      <LocalizacaoProvider ativo={false} dependencias={dependencias}>
        <PainelSimuladorGps rota={[]} />
      </LocalizacaoProvider>,
    );
    expect(screen.getByText('GPS simulado: desligado')).toBeTruthy();
    expect(screen.getByText(/Leituras: 0/)).toBeTruthy();
  });

  test('o aviso de "só com o app aberto" some quando a localização é encerrada', async () => {
    const fake = criarServicoFalso();
    const dependencias: DependenciasLocalizacao = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('indisponivel'),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const {result, rerender} = await renderHook(({ativo}: {ativo: boolean}) => useLocalizacaoViewModel(ativo, dependencias), {
      initialProps: {ativo: true},
    });
    await passar(0);
    expect(result.current.viewModel.somentePrimeiroPlano).toBe(true);

    await rerender({ativo: false});
    expect(result.current.viewModel.somentePrimeiroPlano).toBe(false);
  });
});

describe('descreverLocalizacao', () => {
  const posicao: Posicao = {...leitura({precisaoM: 8.4}), recebidaEm: 0};

  test.each<[string, EstadoLocalizacao, string]>([
    ['solicitando', {tipo: 'solicitandoPermissao'}, 'Pedindo permissão de localização...'],
    ['negada', {tipo: 'permissaoNegada', permanente: false}, 'Localização negada'],
    ['aproximada', {tipo: 'permissaoAproximada'}, 'Localização aproximada'],
    ['indisponível', {tipo: 'gpsIndisponivel'}, 'GPS indisponível'],
    ['procurando', {tipo: 'aguardandoPosicao', semSinal: false}, 'Procurando sinal de GPS...'],
    ['sem sinal', {tipo: 'aguardandoPosicao', semSinal: true}, 'Sem sinal de GPS'],
    ['ativa', {tipo: 'ativa', modo: 'emMovimento', desatualizada: false, baixaPrecisao: false, restritoPorMovimento: false}, 'Localização ativa'],
  ])('%s tem título claro (ícone + texto)', (_nome, estado, titulo) => {
    const descricao = descreverLocalizacao(estado, posicao, 0);
    expect(descricao?.titulo).toBe(titulo);
    expect(descricao?.icone).toBeTruthy();
  });

  test('inativa não mostra nada', () => {
    expect(descreverLocalizacao({tipo: 'inativa'}, null, 0)).toBeNull();
  });

  test('a ação depende do problema: permitir, abrir configurações do app ou ligar o GPS', () => {
    expect(descreverLocalizacao({tipo: 'permissaoNegada', permanente: false}, null, 0)?.acao).toEqual({rotulo: 'Permitir', tipo: 'tentarNovamente'});
    expect(descreverLocalizacao({tipo: 'permissaoNegada', permanente: true}, null, 0)?.acao?.tipo).toBe('configuracoesDoAplicativo');
    expect(descreverLocalizacao({tipo: 'permissaoAproximada'}, null, 0)?.acao?.tipo).toBe('configuracoesDoAplicativo');
    expect(descreverLocalizacao({tipo: 'gpsIndisponivel'}, null, 0)?.acao?.tipo).toBe('configuracoesDeLocalizacao');
  });

  test('ativa mostra precisão e modo; parado e baixa precisão aparecem no texto', () => {
    const ativa = descreverLocalizacao({tipo: 'ativa', modo: 'parado', desatualizada: false, baixaPrecisao: false, restritoPorMovimento: false}, posicao, 0);
    expect(ativa?.apoio).toBe('precisão 8 m • parado.');
    expect(ativa?.tom).toBe('ok');

    const imprecisa = descreverLocalizacao({tipo: 'ativa', modo: 'emMovimento', desatualizada: false, baixaPrecisao: true, restritoPorMovimento: false}, {...posicao, precisaoM: 90}, 0);
    expect(imprecisa?.titulo).toBe('Localização ativa, precisão baixa');
    expect(imprecisa?.tom).toBe('aviso');
  });

  test('desatualizada mostra há quanto tempo e nunca se apresenta como atual', () => {
    const descricao = descreverLocalizacao({tipo: 'ativa', modo: 'emMovimento', desatualizada: true, baixaPrecisao: false, restritoPorMovimento: false}, posicao, 45_000);
    expect(descricao?.titulo).toBe('Posição desatualizada');
    expect(descricao?.apoio).toContain('há 45 s');
    expect(descricao?.tom).toBe('aviso');
  });

  test('sem serviço em primeiro plano, avisa que só funciona com o app aberto', () => {
    const descricao = descreverLocalizacao({tipo: 'ativa', modo: 'emMovimento', desatualizada: false, baixaPrecisao: false, restritoPorMovimento: false}, posicao, 0, true);
    expect(descricao?.apoio).toContain('Funciona só com o app aberto');
  });

  test('IndicadorLocalizacao dispara a ação ao tocar no botão', async () => {
    const aoAcionar = jest.fn();
    const descricao = descreverLocalizacao({tipo: 'gpsIndisponivel'}, null, 0)!;
    await render(<IndicadorLocalizacao descricao={descricao} aoAcionar={aoAcionar} />);

    const { fireEvent } = require('@testing-library/react-native');
    await fireEvent.press(screen.getByRole('button', {name: 'Ligar GPS'}));

    expect(aoAcionar).toHaveBeenCalledWith('configuracoesDeLocalizacao');
  });
});
