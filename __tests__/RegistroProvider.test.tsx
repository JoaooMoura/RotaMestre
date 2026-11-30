import React from 'react';
import {act, renderHook} from '@testing-library/react-native';
import {criarObservadorDeAppStateFalso, criarPrimeiroPlanoFalso, criarServicoFalso, leitura} from '../__mocks__/localizacaoFalsa';
import {criarArmazenamentoDeViagensFalso} from '../__mocks__/viagensFalso';
import {DadosDaViagem} from '../src/viewmodels/registroDeViagem';
import {DependenciasLocalizacao, LocalizacaoProvider} from '../src/viewmodels/LocalizacaoViewModel';
import {RegistroDeViagemProvider, useEstadoDoRegistro} from '../src/viewmodels/ViagensViewModel';

describe('RegistroDeViagemProvider', () => {
  test('grava enquanto há viagem (rota em andamento), mesmo sem internet, e fecha a viagem ao terminar', async () => {
    const fake = criarServicoFalso();
    const dependencias: DependenciasLocalizacao = {
      servico: fake.servico,
      primeiroPlano: criarPrimeiroPlanoFalso('ativo', fake.controle),
      relogio: {agora: () => Date.now()},
      observarAppState: criarObservadorDeAppStateFalso().observar,
    };
    const armazenamento = criarArmazenamentoDeViagensFalso();
    let viagem: DadosDaViagem | null = null;
    const Envoltorio = ({children}: {children: React.ReactNode}) => (
      <LocalizacaoProvider ativo dependencias={dependencias}>
        <RegistroDeViagemProvider viagem={viagem} armazenamento={armazenamento}>
          {children}
        </RegistroDeViagemProvider>
      </LocalizacaoProvider>
    );
    const {result, rerender} = await renderHook(() => useEstadoDoRegistro(), {wrapper: Envoltorio});
    await act(async () => {});
    expect(result.current).toBe('inativo');
    expect(armazenamento.resumos.size).toBe(0);

    viagem = {usuarioId: 'M-1', rotaId: 'RT-1', rotaNome: 'Rota'};
    await rerender({});
    await act(async () => {
      fake.ultimaColeta().aoLeitura(leitura({registradaEm: Date.now()}));
      await Promise.resolve();
    });
    expect(result.current).toBe('gravando');
    expect(armazenamento.resumos.size).toBe(1);

    viagem = null;
    await rerender({});
    await act(async () => {});
    expect(result.current).toBe('inativo');
    expect([...armazenamento.resumos.values()][0].encerradaEm).not.toBeNull();
    expect([...armazenamento.resumos.values()][0].pontos).toBe(1);
  });
});
