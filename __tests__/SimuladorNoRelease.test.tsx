import React from 'react';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {criarObservadorDeAppStateFalso, criarPrimeiroPlanoFalso, criarServicoFalso} from '../__mocks__/localizacaoFalsa';
import {PerfilUsuario} from '../src/componentes';
import {criarSimuladorGps} from '../src/servicos/servicoLocalizacaoSimulado';
import {PainelSimuladorGps, SimuladorGpsDoPerfil} from '../src/telas/PainelSimuladorGps';
import {
  DependenciasLocalizacao,
  LocalizacaoProvider,
  useLocalizacao,
  useRestricaoPorMovimento,
} from '../src/viewmodels/LocalizacaoViewModel';

// O release roda com __DEV__ falso: o simulador precisa continuar existindo e aparecendo, só desligado por padrão.
const devOriginal = (globalThis as any).__DEV__;

beforeEach(() => {
  (globalThis as any).__DEV__ = false;
  jest.useFakeTimers({now: 2_000_000});
});

afterEach(() => {
  (globalThis as any).__DEV__ = devOriginal;
  jest.useRealTimers();
});

const ROTA = [
  {latitude: -23.18, longitude: -45.88},
  {latitude: -23.12, longitude: -45.88},
];

function criarDependencias(extra: Partial<DependenciasLocalizacao> = {}) {
  const fake = criarServicoFalso();
  const dependencias: DependenciasLocalizacao = {
    servico: fake.servico,
    primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
    relogio: {agora: () => Date.now()},
    observarAppState: criarObservadorDeAppStateFalso().observar,
    ...extra,
  };
  return {...fake, dependencias};
}

async function passar(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

describe('simulador de GPS no release (__DEV__ falso)', () => {
  test('o painel é renderizado com __DEV__ falso, desligado e sem os números do ensaio', async () => {
    expect(__DEV__).toBe(false);
    const simulador = criarSimuladorGps({rota: ROTA});
    const {dependencias} = criarDependencias({simulador});
    await render(
      <LocalizacaoProvider ativo={false} dependencias={dependencias}>
        <PainelSimuladorGps rota={ROTA} />
      </LocalizacaoProvider>,
    );

    expect(screen.getByText('GPS simulado: desligado')).toBeTruthy();
    expect(screen.queryByText(/Leituras:/)).toBeNull();
    expect(screen.queryByText('Andar')).toBeNull();
  });

  test('ligado, mostra Andar, Parar, Desviar e Sem sinal', async () => {
    const simulador = criarSimuladorGps({rota: ROTA});
    const {dependencias} = criarDependencias({simulador});
    await render(
      <LocalizacaoProvider ativo={false} dependencias={dependencias}>
        <PainelSimuladorGps rota={ROTA} />
      </LocalizacaoProvider>,
    );

    await fireEvent.press(screen.getByRole('switch', {name: 'GPS simulado'}));
    expect(screen.getByText('GPS simulado: ligado')).toBeTruthy();
    for (const rotulo of ['Andar', 'Parar', 'Desviar', 'Sem sinal']) {
      expect(screen.getByText(rotulo)).toBeTruthy();
    }
  });

  test('Perfil → "Simulador de GPS (demonstração)" aparece com o simulador e some sem ele', async () => {
    const simulador = criarSimuladorGps({rota: ROTA});
    const {dependencias} = criarDependencias({simulador});
    const usuario = {id: '1', nome: 'Carlos Mendes', email: 'm@x.com', papel: 'motorista'} as const;
    const {unmount} = await render(
      <LocalizacaoProvider ativo={false} dependencias={dependencias}>
        <PerfilUsuario usuario={usuario} onSair={() => {}} simuladorGps={<SimuladorGpsDoPerfil />} />
      </LocalizacaoProvider>,
    );
    expect(screen.getByText('Simulador de GPS (demonstração)')).toBeTruthy();
    expect(screen.getByText('GPS simulado: desligado')).toBeTruthy();
    expect(screen.getByText('RotaMestre · Sprint 3')).toBeTruthy();
    expect(screen.queryByText(/Sprint 1/)).toBeNull();
    await unmount();

    const semSimulador = criarDependencias().dependencias;
    await render(
      <LocalizacaoProvider ativo={false} dependencias={semSimulador}>
        <PerfilUsuario usuario={usuario} onSair={() => {}} simuladorGps={<SimuladorGpsDoPerfil />} />
      </LocalizacaoProvider>,
    );
    expect(screen.queryByText('Simulador de GPS (demonstração)')).toBeNull();
  });

  test('sem ligar o simulador o app usa o GPS real', async () => {
    const simulador = criarSimuladorGps({rota: ROTA});
    const espiao = jest.spyOn(simulador.servico, 'iniciarColeta');
    const {dependencias, servico} = criarDependencias({simulador});
    await render(
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <PainelSimuladorGps rota={ROTA} />
      </LocalizacaoProvider>,
    );
    await passar(500);
    expect(servico.iniciarColeta).toHaveBeenCalled();
    expect(espiao).not.toHaveBeenCalled();
  });

  test('simulado: Andar restringe a digitação acima de 8 km/h; Parar libera depois de 3 leituras; Sem sinal avisa', async () => {
    const simulador = criarSimuladorGps({rota: ROTA, velocidadeKmh: 40});
    const {dependencias} = criarDependencias({simulador});
    const result: {current: {restrito: boolean; localizacao: ReturnType<typeof useLocalizacao>}} = {current: null as any};
    function Sonda() {
      result.current = {restrito: useRestricaoPorMovimento(), localizacao: useLocalizacao()};
      return null;
    }
    await render(
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <Sonda />
      </LocalizacaoProvider>,
    );
    await passar(0);
    await act(async () => result.current.localizacao.usarSimulador(true));
    await passar(15_000);
    expect(result.current.localizacao.fonteSimulada).toBe(true);
    expect(result.current.restrito).toBe(true);

    await act(async () => result.current.localizacao.definirCenarioSimulado('parado'));
    await passar(60_000);
    expect(result.current.restrito).toBe(false);

    await act(async () => result.current.localizacao.definirCenarioSimulado('semSinal'));
    await passar(30_000);
    expect(result.current.localizacao.estado).toMatchObject({tipo: 'gpsIndisponivel'});
  });

  test('as dependências padrão do app trazem o simulador mesmo com __DEV__ falso', () => {
    jest.isolateModules(() => {
      jest.doMock('../src/servicos/servicoLocalizacao', () => ({servicoLocalizacaoNativo: {}}));
      jest.doMock('../src/servicos/primeiroPlano', () => ({servicoPrimeiroPlanoNativo: {}}));
      const {dependenciasLocalizacaoPadrao} = require('../src/viewmodels/dependenciasLocalizacao');
      expect(__DEV__).toBe(false);
      expect(dependenciasLocalizacaoPadrao.simulador).toBeDefined();
    });
  });
});
