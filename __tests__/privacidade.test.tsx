import React from 'react';
import {AccessibilityInfo, Alert} from 'react-native';
import {act, fireEvent, render, renderHook, screen, waitFor} from '@testing-library/react-native';
import {criarPendenciaDeTeste, criarArmazenamentoFalso, criarDependenciasOffline, criarPacoteDeTeste, motorista} from '../__mocks__/offlineFalso';
import {criarArmazenamentoDeViagensFalso, resumoDeTeste} from '../__mocks__/viagensFalso';
import {
  aceiteValido,
  DADOS_DO_GESTOR,
  DADOS_DO_MOTORISTA,
  O_QUE_APAGA_DO_MOTORISTA,
  O_QUE_NAO_APAGA,
  TEXTO_DO_CONSENTIMENTO,
  VERSAO_DO_CONSENTIMENTO,
} from '../src/privacidade';
import {ArmazenamentoConsentimento} from '../src/servicos/armazenamentoConsentimento';
import {ArmazenamentoPanico} from '../src/servicos/armazenamentoPanico';
import {ArmazenamentoPreferencias} from '../src/servicos/armazenamentoPreferencias';
import {TelaConsentimento} from '../src/telas/TelaConsentimento';
import {TelaPrivacidade} from '../src/telas/TelaPrivacidade';
import {useApagarDadosViewModel} from '../src/viewmodels/ApagarDadosViewModel';
import {useConsentimentoViewModel} from '../src/viewmodels/ConsentimentoViewModel';
import {ContatoDeEmergencia} from '../src/tipos';
import {useOfflineViewModel} from '../src/viewmodels/OfflineViewModel';

declare const __dirname: string;

jest.setTimeout(20000);

function criarArmazenamentoDeConsentimento(inicial: Record<string, any> = {}) {
  const guardado = new Map<string, any>(Object.entries(inicial));
  const armazenamento: ArmazenamentoConsentimento = {
    ler: jest.fn(async id => guardado.get(id) ?? null),
    salvar: jest.fn(async (id, aceite) => {
      guardado.set(id, aceite);
    }),
    remover: jest.fn(async id => {
      guardado.delete(id);
    }),
  };
  return {armazenamento, guardado};
}

describe('textos de privacidade', () => {
  test('o motorista vê todos os dados que o app guarda, cada um com onde fica e para que serve', () => {
    const ids = DADOS_DO_MOTORISTA.map(d => d.id);
    for (const esperado of ['localizacao', 'trajeto', 'comprovantes', 'contatos', 'chat', 'panico', 'conta', 'sessao']) {
      expect(ids).toContain(esperado);
    }
    for (const item of [...DADOS_DO_MOTORISTA, ...DADOS_DO_GESTOR]) {
      expect(item.titulo.length).toBeGreaterThan(5);
      expect(item.onde.length).toBeGreaterThan(10);
      expect(item.para.length).toBeGreaterThan(10);
    }
    expect(DADOS_DO_GESTOR.map(d => d.id)).not.toContain('localizacao');
  });

  test('o que a tela promete bate com o que o código faz', () => {
    // O trajeto não vai ao servidor: nenhum endpoint da API leva pontos de viagem.
    const api = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'servicos', 'api.ts'), 'utf8');
    expect(api).not.toMatch(/\/viagens/);
    expect(DADOS_DO_MOTORISTA.find(d => d.id === 'trajeto')!.onde).toMatch(/Só no aparelho/);
    // A posição guardada no servidor expira em 12 h (RETENCAO_DA_POSICAO_MS no backend).
    const servidor = require('fs').readFileSync(require('path').join(__dirname, '..', 'backend', 'src', 'server.js'), 'utf8');
    expect(servidor).toMatch(/RETENCAO_DA_POSICAO_MS = 12 \* 60 \* 60 \* 1000/);
    expect(DADOS_DO_MOTORISTA.find(d => d.id === 'localizacao')!.onde).toMatch(/12 horas/);
  });

  test('o aceite só vale com a versão atual do texto', () => {
    expect(aceiteValido({aceitoEm: 1, versao: VERSAO_DO_CONSENTIMENTO})).toBe(true);
    expect(aceiteValido({aceitoEm: 1, versao: VERSAO_DO_CONSENTIMENTO + 1})).toBe(false);
    expect(aceiteValido({aceitoEm: 'x', versao: VERSAO_DO_CONSENTIMENTO})).toBe(false);
    expect(aceiteValido(null)).toBe(false);
  });
});

describe('useConsentimentoViewModel', () => {
  test('sem aceite guardado: pendente e NÃO rastreia; aceitar guarda no aparelho e libera', async () => {
    const {armazenamento, guardado} = criarArmazenamentoDeConsentimento();
    const {result} = await renderHook(() => useConsentimentoViewModel('M-1', armazenamento, () => 1234));
    await waitFor(() => expect(result.current.estado).toBe('pendente'));
    expect(result.current.permiteRastrear).toBe(false);

    let ok = false;
    await act(async () => {
      ok = await result.current.aceitar();
    });
    expect(ok).toBe(true);
    expect(result.current.estado).toBe('aceito');
    expect(result.current.permiteRastrear).toBe(true);
    expect(result.current.aceitoEm).toBe(1234);
    expect(guardado.get('M-1')).toEqual({aceitoEm: 1234, versao: VERSAO_DO_CONSENTIMENTO});
  });

  test('aceite já guardado: libera sem perguntar de novo', async () => {
    const {armazenamento} = criarArmazenamentoDeConsentimento({'M-1': {aceitoEm: 5, versao: VERSAO_DO_CONSENTIMENTO}});
    const {result} = await renderHook(() => useConsentimentoViewModel('M-1', armazenamento));
    await waitFor(() => expect(result.current.estado).toBe('aceito'));
    expect(result.current.permiteRastrear).toBe(true);
  });

  test('o aceite é por conta e o do texto antigo não vale', async () => {
    const {armazenamento} = criarArmazenamentoDeConsentimento({
      'M-1': {aceitoEm: 5, versao: VERSAO_DO_CONSENTIMENTO},
    });
    const {result} = await renderHook(() => useConsentimentoViewModel('M-2', armazenamento));
    await waitFor(() => expect(result.current.estado).toBe('pendente'));
  });

  test('"Agora não" não guarda nada e continua sem rastrear; aceitar depois funciona', async () => {
    const {armazenamento, guardado} = criarArmazenamentoDeConsentimento();
    const {result} = await renderHook(() => useConsentimentoViewModel('M-1', armazenamento));
    await waitFor(() => expect(result.current.estado).toBe('pendente'));
    await act(async () => result.current.adiar());
    expect(result.current.estado).toBe('adiado');
    expect(result.current.permiteRastrear).toBe(false);
    expect(guardado.size).toBe(0);
    await act(async () => {
      await result.current.aceitar();
    });
    expect(result.current.permiteRastrear).toBe(true);
  });

  test('falha ao guardar o aceite: não vale (continua sem rastrear)', async () => {
    const {armazenamento} = criarArmazenamentoDeConsentimento();
    (armazenamento.salvar as jest.Mock).mockRejectedValue(new Error('sem espaço'));
    const {result} = await renderHook(() => useConsentimentoViewModel('M-1', armazenamento));
    await waitFor(() => expect(result.current.estado).toBe('pendente'));
    let ok = true;
    await act(async () => {
      ok = await result.current.aceitar();
    });
    expect(ok).toBe(false);
    expect(result.current.estado).toBe('pendente');
    expect(result.current.permiteRastrear).toBe(false);
  });

  test('retirar o aceite apaga o que foi guardado e para de rastrear', async () => {
    const {armazenamento, guardado} = criarArmazenamentoDeConsentimento({'M-1': {aceitoEm: 5, versao: VERSAO_DO_CONSENTIMENTO}});
    const {result} = await renderHook(() => useConsentimentoViewModel('M-1', armazenamento));
    await waitFor(() => expect(result.current.estado).toBe('aceito'));
    await act(async () => result.current.revogar());
    expect(guardado.size).toBe(0);
    expect(result.current.permiteRastrear).toBe(false);
  });

  test('sem usuário (ou gestor, que não rastreia): não se aplica e nada é lido', async () => {
    const {armazenamento} = criarArmazenamentoDeConsentimento();
    const {result} = await renderHook(() => useConsentimentoViewModel(null, armazenamento));
    expect(result.current.estado).toBe('aceito');
    expect(armazenamento.ler).not.toHaveBeenCalled();
  });
});

describe('TelaConsentimento', () => {
  test('explica o uso da localização e oferece "Entendi e aceito" e "Agora não"', async () => {
    const aceitar = jest.fn().mockResolvedValue(true);
    const adiar = jest.fn();
    await render(<TelaConsentimento aceitar={aceitar} adiar={adiar} />);
    expect(screen.getByText(TEXTO_DO_CONSENTIMENTO.titulo)).toBeOnTheScreen();
    for (const ponto of TEXTO_DO_CONSENTIMENTO.pontos) {
      expect(screen.getByText(ponto)).toBeOnTheScreen();
    }
    expect(screen.getByText(TEXTO_DO_CONSENTIMENTO.adiarExplicacao)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Entendi e aceito'}));
    expect(aceitar).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', {name: 'Agora não'}));
    expect(adiar).toHaveBeenCalledTimes(1);
  });
});

describe('ApagarDadosViewModel', () => {
  const contato = (): ContatoDeEmergencia => ({id: 1, nome: 'Ana', telefone: '12998765432', relacao: null});

  function criarArmazenamentos() {
    const viagens = criarArmazenamentoDeViagensFalso();
    let fila: any[] = [{idEnvio: 'e1', usuarioId: 'M-1', latitude: 1, longitude: 2, criadoEm: 1, tentativas: 0}];
    let contatos: ContatoDeEmergencia[] = [contato()];
    const panico: ArmazenamentoPanico = {
      lerFila: jest.fn(async () => fila),
      salvarFila: jest.fn(async (_id, nova) => {
        fila = nova;
      }),
      lerContatos: jest.fn(async () => contatos),
      salvarContatos: jest.fn(async (_id, novos) => {
        contatos = novos;
      }),
    };
    let preferencias: any = {tamanhoDoTexto: 'grande'};
    const prefs: ArmazenamentoPreferencias = {
      ler: jest.fn(async () => preferencias),
      salvar: jest.fn(async p => {
        preferencias = p;
      }),
      apagar: jest.fn(async () => {
        preferencias = null;
      }),
    };
    return {viagens, panico, prefs, fila: () => fila, contatos: () => contatos, preferencias: () => preferencias};
  }

  async function comViagens(armazenamento: ReturnType<typeof criarArmazenamentoDeViagensFalso>) {
    for (const [id, usuarioId] of [['V-1', 'M-1'], ['V-2', 'M-1'], ['V-3', 'M-2']] as const) {
      await armazenamento.salvarResumo(resumoDeTeste({id, usuarioId, segmentos: 1}));
      await armazenamento.salvarSegmento(id, 0, [{la: 1, lo: 2, t: 3, p: null}]);
    }
  }

  test('apaga viagens, cópia dos contatos, alertas não enviados e preferências do motorista (só dele)', async () => {
    const m = criarArmazenamentos();
    await comViagens(m.viagens);
    const acao = jest.fn();
    const {result} = await renderHook(() =>
      useApagarDadosViewModel({
        usuarioId: 'M-1',
        papel: 'motorista',
        acoes: [{nome: 'rota baixada', executar: acao}],
        dependencias: {viagens: m.viagens, panico: m.panico, preferencias: m.prefs},
      }),
    );
    await act(async () => {
      await result.current.apagar();
    });
    expect(acao).toHaveBeenCalledTimes(1);
    expect([...m.viagens.resumos.keys()]).toEqual(['V-3']);
    expect(m.viagens.segmentos.has('V-1.0')).toBe(false);
    expect(m.viagens.segmentos.has('V-3.0')).toBe(true);
    expect(m.contatos()).toEqual([]);
    expect(m.fila()).toEqual([]);
    expect(m.preferencias()).toBeNull();
    expect(result.current.estado).toEqual({tipo: 'concluido', resumo: {viagens: 2, falhas: []}});
  });

  test('o gestor só apaga as preferências (nada de viagens, contatos ou fila)', async () => {
    const m = criarArmazenamentos();
    await comViagens(m.viagens);
    const {result} = await renderHook(() =>
      useApagarDadosViewModel({
        usuarioId: 'M-1',
        papel: 'gestor',
        dependencias: {viagens: m.viagens, panico: m.panico, preferencias: m.prefs},
      }),
    );
    await act(async () => {
      await result.current.apagar();
    });
    expect(m.viagens.resumos.size).toBe(3);
    expect(m.contatos()).toHaveLength(1);
    expect(m.fila()).toHaveLength(1);
    expect(m.preferencias()).toBeNull();
  });

  test('uma etapa que falha não impede as outras e é relatada pelo nome', async () => {
    const m = criarArmazenamentos();
    await comViagens(m.viagens);
    (m.panico.salvarContatos as jest.Mock).mockRejectedValue(new Error('x'));
    const {result} = await renderHook(() =>
      useApagarDadosViewModel({
        usuarioId: 'M-1',
        papel: 'motorista',
        dependencias: {viagens: m.viagens, panico: m.panico, preferencias: m.prefs},
      }),
    );
    await act(async () => {
      await result.current.apagar();
    });
    expect(m.viagens.resumos.has('V-1')).toBe(false);
    expect(m.fila()).toEqual([]);
    expect(m.preferencias()).toBeNull();
    expect(result.current.estado).toMatchObject({
      tipo: 'erro',
      mensagem: expect.stringContaining('contatos de emergência (cópia local)'),
    });
  });

  test('toque duplo não roda duas vezes', async () => {
    const m = criarArmazenamentos();
    let liberar!: () => void;
    const acao = jest.fn(() => new Promise<void>(resolve => (liberar = resolve)));
    const {result} = await renderHook(() =>
      useApagarDadosViewModel({
        usuarioId: 'M-1',
        papel: 'motorista',
        acoes: [{nome: 'x', executar: acao}],
        dependencias: {viagens: m.viagens, panico: m.panico, preferencias: m.prefs},
      }),
    );
    let primeira!: Promise<unknown>;
    await act(async () => {
      primeira = result.current.apagar();
    });
    expect(result.current.estado).toEqual({tipo: 'apagando'});
    let segunda: unknown = 'x';
    await act(async () => {
      segunda = await result.current.apagar();
    });
    expect(segunda).toBeNull();
    await act(async () => {
      liberar();
      await primeira;
    });
    expect(acao).toHaveBeenCalledTimes(1);
  });
});

describe('OfflineViewModel.apagarTudo', () => {
  test('remove a rota e o mapa baixados e TODAS as assinaturas não enviadas do usuário (de outros, não)', async () => {
    const dependencias = criarDependenciasOffline();
    const armazenamento = dependencias.armazenamento as ReturnType<typeof criarArmazenamentoFalso>;
    await armazenamento.salvarPacote(criarPacoteDeTeste());
    dependencias.mapa.existentes.add('pack-1');
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'a', status: 'pendente'}));
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'b', status: 'rejeitada'}));
    await armazenamento.salvarPendencia(criarPendenciaDeTeste({id: 'c', usuarioId: 'M-9'}));

    const {result} = await renderHook(() => useOfflineViewModel(motorista, dependencias, {sessaoAtiva: false}));
    await waitFor(() => expect(result.current.situacao).toBe('completo'));
    expect(result.current.pendencias).toHaveLength(2);

    await act(async () => {
      await result.current.apagarTudo();
    });
    expect(result.current.situacao).toBe('nenhum');
    expect(result.current.pacote).toBeNull();
    expect(result.current.pendencias).toEqual([]);
    expect(armazenamento.pacotes.size).toBe(0);
    expect([...armazenamento.pendencias.keys()]).toEqual(['c']);
    expect(dependencias.mapa.removidos).toContain('pack-1');
  });
});

describe('TelaPrivacidade', () => {
  beforeEach(() => jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
  afterEach(() => jest.restoreAllMocks());

  const apagarFalso = (estado: any = {tipo: 'ocioso'}) => ({
    estado,
    apagar: jest.fn().mockResolvedValue({viagens: 2, falhas: []}),
    limpar: jest.fn(),
  });

  test('lista o que o app guarda, onde fica e para que serve', async () => {
    await render(<TelaPrivacidade papel="motorista" apagar={apagarFalso()} onVoltar={jest.fn()} />);
    expect(screen.getByText('Privacidade e dados')).toBeOnTheScreen();
    for (const item of DADOS_DO_MOTORISTA) {
      expect(screen.getByText(item.titulo)).toBeOnTheScreen();
    }
    expect(screen.getAllByText('Onde fica').length).toBe(DADOS_DO_MOTORISTA.length);
    expect(screen.getAllByText('Para que serve').length).toBe(DADOS_DO_MOTORISTA.length);
    for (const linha of O_QUE_APAGA_DO_MOTORISTA) {
      expect(screen.getByText(`• ${linha}`)).toBeOnTheScreen();
    }
    for (const linha of O_QUE_NAO_APAGA) {
      expect(screen.getByText(`• ${linha}`)).toBeOnTheScreen();
    }
  });

  test('o gestor vê a lista dele (sem localização)', async () => {
    await render(<TelaPrivacidade papel="gestor" apagar={apagarFalso()} onVoltar={jest.fn()} />);
    expect(screen.queryByText('Sua localização durante a rota')).toBeNull();
    expect(screen.getByText('Rotas, paradas e motoristas que você cadastra')).toBeOnTheScreen();
    expect(screen.queryByText('Uso da sua localização')).toBeNull();
  });

  test('apagar pede confirmação e só então apaga; anuncia o resultado', async () => {
    const anuncio = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    const apagar = apagarFalso();
    await render(<TelaPrivacidade papel="motorista" apagar={apagar} onVoltar={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', {name: 'Apagar meus dados deste aparelho'}));
    expect(apagar.apagar).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith(
      'Apagar meus dados deste aparelho?',
      expect.stringContaining('Sua conta e o que já está no servidor continuam'),
      expect.any(Array),
    );
    const botoes = (Alert.alert as jest.Mock).mock.calls[0][2] as {text: string; onPress?: () => void}[];
    expect(botoes.map(b => b.text)).toEqual(['Cancelar', 'Apagar']);
    await act(async () => {
      botoes[1].onPress!();
    });
    expect(apagar.apagar).toHaveBeenCalledTimes(1);
    expect(anuncio).toHaveBeenCalledWith('Dados apagados deste aparelho');
    anuncio.mockRestore();
  });

  test('"Cancelar" não apaga nada', async () => {
    const apagar = apagarFalso();
    await render(<TelaPrivacidade papel="motorista" apagar={apagar} onVoltar={jest.fn()} />);
    await fireEvent.press(screen.getByRole('button', {name: 'Apagar meus dados deste aparelho'}));
    const botoes = (Alert.alert as jest.Mock).mock.calls[0][2] as {text: string; onPress?: () => void}[];
    expect(botoes[0].onPress).toBeUndefined();
    expect(apagar.apagar).not.toHaveBeenCalled();
  });

  test('mensagens de sucesso e de erro', async () => {
    const {rerender} = await render(
      <TelaPrivacidade papel="motorista" apagar={apagarFalso({tipo: 'concluido', resumo: {viagens: 2, falhas: []}})} onVoltar={jest.fn()} />,
    );
    expect(screen.getByText(/Dados apagados deste aparelho \(2 viagens\)\./)).toBeOnTheScreen();
    await rerender(
      <TelaPrivacidade papel="motorista" apagar={apagarFalso({tipo: 'erro', mensagem: 'Não foi possível apagar: preferências.'})} onVoltar={jest.fn()} />,
    );
    expect(screen.getByText('Não foi possível apagar: preferências.')).toBeOnTheScreen();
  });

  test('com a rota em andamento o botão fica desabilitado e explica por quê', async () => {
    const apagar = apagarFalso();
    await render(<TelaPrivacidade papel="motorista" apagar={apagar} rotaEmAndamento onVoltar={jest.fn()} />);
    expect(screen.getByRole('button', {name: 'Apagar meus dados deste aparelho'})).toBeDisabled();
    expect(screen.getByText(/Pause ou conclua a rota/)).toBeOnTheScreen();
  });

  test('mostra o estado do aceite da localização e permite aceitar ou retirar', async () => {
    const aceitar = jest.fn().mockResolvedValue(true);
    const revogar = jest.fn().mockResolvedValue(undefined);
    const base = {adiar: jest.fn(), aceitar, revogar, permiteRastrear: false, aceitoEm: null as number | null};
    const {rerender} = await render(
      <TelaPrivacidade papel="motorista" apagar={apagarFalso()} consentimento={{...base, estado: 'adiado'}} onVoltar={jest.fn()} />,
    );
    expect(screen.getByText(/Não aceito\. O app não acompanha sua localização/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Aceitar o uso da localização'}));
    expect(aceitar).toHaveBeenCalledTimes(1);

    await rerender(
      <TelaPrivacidade
        papel="motorista"
        apagar={apagarFalso()}
        consentimento={{...base, estado: 'aceito', permiteRastrear: true, aceitoEm: new Date(2026, 10, 29, 14, 5).getTime()}}
        onVoltar={jest.fn()}
      />,
    );
    expect(screen.getByText(/Aceito em 29\/11 14:05/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', {name: 'Retirar o aceite'}));
    expect(revogar).toHaveBeenCalledTimes(1);
  });
});
