import React from 'react';
import {AccessibilityInfo, StyleSheet} from 'react-native';
import {act, fireEvent, render, renderHook, screen} from '@testing-library/react-native';
import {Anuncio, anunciar} from '../src/acessibilidade';
import {NavegacaoInferior, PerfilUsuario} from '../src/componentes';
import {cores, estilos} from '../src/estilos';
import {estilosConducao} from '../src/estilosConducao';
import {
  escalarEstilo,
  fatorDoTamanho,
  LIMITE_DO_FONT_SCALE,
  PREFERENCIAS_PADRAO,
  preferenciasValidas,
  TAMANHOS_DO_TEXTO,
} from '../src/preferencias';
import {ArmazenamentoPreferencias} from '../src/servicos/armazenamentoPreferencias';
import {Text} from '../src/texto';
import {PreferenciasProvider, usePreferencias} from '../src/viewmodels/PreferenciasViewModel';

// ---------------------------------------------------------------------------------------------
// Contraste (WCAG AA: 4,5:1 para texto)
// ---------------------------------------------------------------------------------------------

const luminancia = (hex: string) => {
  const [r, g, b] = (hex.replace('#', '').match(/../g) as string[])
    .map(h => parseInt(h, 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const razao = (a: string, b: string) => {
  const [claro, escuro] = [luminancia(a), luminancia(b)].sort((x, y) => y - x);
  return (claro + 0.05) / (escuro + 0.05);
};

describe('contraste de cores (WCAG AA, 4,5:1)', () => {
  const BRANCO = '#FFFFFF';
  const PARES: [string, string, string][] = [
    ['texto forte sobre o card', cores.textoForte, cores.card],
    ['texto forte sobre o fundo', cores.textoForte, cores.fundo],
    ['texto legado sobre o fundo', cores.texto, cores.fundo],
    ['texto de apoio sobre o card', cores.textoApoio, cores.card],
    ['texto de apoio sobre o fundo', cores.textoApoio, cores.fundo],
    ['texto de apoio sobre azul claro', cores.textoApoio, cores.primariaClara],
    ['borda de campo sobre o card', cores.contorno, cores.card],
    ['primária sobre o card', cores.primaria, cores.card],
    ['primária sobre azul claro', cores.primaria, cores.primariaClara],
    ['primária pressionada sobre azul claro', cores.primariaPressionada, cores.primariaClara],
    ['branco sobre a primária', BRANCO, cores.primaria],
    ['texto sobre a faixa azul', cores.textoSobrePrimaria, cores.primaria],
    ['sucesso sobre o fundo de sucesso', cores.sucesso, cores.sucessoFundo],
    ['sucesso sobre o card', cores.sucesso, cores.card],
    ['erro sobre o card', cores.erro, cores.card],
    ['erro sobre o fundo de erro', cores.erro, cores.perigoFundo],
    ['acento (texto) sobre o acento claro', cores.acentoTexto, cores.acentoClaro],
    ['acento (texto) sobre o card', cores.acentoTexto, cores.card],
    ['alerta sobre o fundo de alerta', cores.alerta, cores.alertaFundo],
    ['roxo sobre o fundo roxo', cores.roxo, cores.roxoFundo],
    ['botão de pânico (branco sobre vermelho)', BRANCO, cores.erro],
    ['botão de pânico pressionado', BRANCO, '#991B1B'],
    ['selo de contador (branco sobre acento)', BRANCO, cores.acentoTexto],
    ['modo condução: branco sobre fundo escuro', BRANCO, cores.textoForte],
    ['modo condução: texto de apoio sobre fundo escuro', '#CBD5E1', cores.textoForte],
    ['modo condução: branco sobre o cartão', BRANCO, '#1E293B'],
    ['modo condução: aviso sobre o cartão', '#FDBA74', '#1E293B'],
    ['modo condução: "Ouvir instrução"', cores.textoForte, cores.acento],
  ];

  test.each(PARES)('%s', (_nome, texto, fundo) => {
    expect(razao(texto, fundo)).toBeGreaterThanOrEqual(4.5);
  });

  test('o distintivo "Não realizada" deixou o vermelho legado (3,95:1) pelo vermelho do design (5,3:1)', () => {
    expect(razao('#DC2626', cores.perigoFundo)).toBeLessThan(4.5);
    expect(razao(cores.erro, cores.perigoFundo)).toBeGreaterThanOrEqual(4.5);
  });
});

// ---------------------------------------------------------------------------------------------
// Alvos de toque
// ---------------------------------------------------------------------------------------------

describe('alvos de toque', () => {
  const altura = (estilo: unknown) => (StyleSheet.flatten(estilo as never) as {minHeight?: number; height?: number}).minHeight ?? 0;

  test('botões e linhas tocáveis do app têm 48 dp ou mais', () => {
    const todos = estilos as unknown as Record<string, unknown>;
    for (const nome of [
      'botao',
      'voltarAlvo',
      'opcao',
      'aba',
      'loginLink',
      'loginOpcao',
      'localizacaoAcao',
      'mapaDevBotao',
      'navegacaoItem',
      'acessibilidadeOpcao',
      'acessibilidadeLinha',
    ]) {
      expect({nome, altura: altura(todos[nome])}).toEqual({nome, altura: expect.any(Number)});
      expect(altura(todos[nome])).toBeGreaterThanOrEqual(48);
    }
  });

  test('modo condução: alvos de 64 dp ou mais e texto de 20 sp ou mais', () => {
    const e = estilosConducao as unknown as Record<string, {minHeight?: number; fontSize?: number}>;
    expect(e.ouvir.minHeight).toBeGreaterThanOrEqual(64);
    expect(e.sair.minHeight).toBeGreaterThanOrEqual(64);
    for (const [nome, estilo] of Object.entries(e)) {
      if (estilo.fontSize !== undefined) {
        expect({nome, fontSize: estilo.fontSize}).toEqual({nome, fontSize: expect.any(Number)});
        expect(estilo.fontSize).toBeGreaterThanOrEqual(20);
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Tamanho do texto
// ---------------------------------------------------------------------------------------------

describe('regras do tamanho do texto', () => {
  test('três opções (Normal, Grande, Extra grande) com fatores 1, 1,15 e 1,3', () => {
    expect(TAMANHOS_DO_TEXTO.map(t => [t.rotulo, t.fator])).toEqual([
      ['Normal', 1],
      ['Grande', 1.15],
      ['Extra grande', 1.3],
    ]);
    expect(fatorDoTamanho('extraGrande')).toBe(1.3);
    expect(LIMITE_DO_FONT_SCALE).toBe(1.6);
  });

  test('escalar multiplica tamanho e altura de linha; fator 1 não mexe; sem tamanho usa o padrão 14', () => {
    const estilo = {fontSize: 16, lineHeight: 24, color: '#000'};
    expect(escalarEstilo(estilo, 1)).toBe(estilo);
    expect(escalarEstilo(estilo, 1.3)).toEqual({fontSize: 20.8, lineHeight: 31.2, color: '#000'});
    expect(escalarEstilo({color: '#000'}, 1.3)).toEqual({color: '#000', fontSize: 18.2});
    expect(escalarEstilo(undefined, 1.3)).toBeUndefined();
  });

  test('preferências inválidas ou ausentes voltam ao padrão, sem quebrar', () => {
    expect(preferenciasValidas(null)).toEqual(PREFERENCIAS_PADRAO);
    expect(preferenciasValidas({tamanhoDoTexto: 'gigante'})).toEqual(PREFERENCIAS_PADRAO);
    expect(preferenciasValidas('x')).toEqual(PREFERENCIAS_PADRAO);
    expect(preferenciasValidas({tamanhoDoTexto: 'grande'})).toEqual({tamanhoDoTexto: 'grande'});
  });
});

function criarArmazenamento(inicial = PREFERENCIAS_PADRAO) {
  let guardado = inicial;
  const armazenamento: ArmazenamentoPreferencias = {
    ler: jest.fn(async () => guardado),
    salvar: jest.fn(async novas => {
      guardado = novas;
    }),
    apagar: jest.fn(async () => {
      guardado = PREFERENCIAS_PADRAO;
    }),
  };
  return {armazenamento, guardado: () => guardado};
}

describe('PreferenciasProvider e o Text do app', () => {
  const tamanhoDoTexto = (nome: string) => StyleSheet.flatten(screen.getByText(nome).props.style).fontSize;

  test('sem o provider (telas isoladas) vale o tamanho normal e o limite do fontScale do sistema', async () => {
    await render(<Text style={{fontSize: 16}}>Olá</Text>);
    expect(tamanhoDoTexto('Olá')).toBe(16);
    expect(screen.getByText('Olá').props.maxFontSizeMultiplier).toBe(LIMITE_DO_FONT_SCALE);
  });

  test('o texto acompanha a escolha e ela é guardada no aparelho', async () => {
    const memoria = criarArmazenamento();
    const Tela = () => {
      const {definirTamanhoDoTexto} = usePreferencias();
      return (
        <>
          <Text style={{fontSize: 16, lineHeight: 24}}>Exemplo</Text>
          <Text accessibilityRole="button" onPress={() => definirTamanhoDoTexto('extraGrande')}>
            Aumentar
          </Text>
        </>
      );
    };
    await render(
      <PreferenciasProvider armazenamento={memoria.armazenamento}>
        <Tela />
      </PreferenciasProvider>,
    );
    await act(async () => {});
    expect(tamanhoDoTexto('Exemplo')).toBe(16);

    await fireEvent.press(screen.getByText('Aumentar'));
    expect(tamanhoDoTexto('Exemplo')).toBe(20.8);
    expect(StyleSheet.flatten(screen.getByText('Exemplo').props.style).lineHeight).toBe(31.2);
    expect(memoria.guardado()).toEqual({tamanhoDoTexto: 'extraGrande'});
  });

  test('ao abrir o app, lê a escolha guardada', async () => {
    const memoria = criarArmazenamento({tamanhoDoTexto: 'grande'});
    await render(
      <PreferenciasProvider armazenamento={memoria.armazenamento}>
        <Text style={{fontSize: 20}}>Guardado</Text>
      </PreferenciasProvider>,
    );
    await act(async () => {});
    expect(tamanhoDoTexto('Guardado')).toBe(23);
  });

  test('falha ao guardar não derruba a tela: a escolha vale na sessão', async () => {
    const memoria = criarArmazenamento();
    (memoria.armazenamento.salvar as jest.Mock).mockRejectedValue(new Error('sem espaço'));
    const {result} = await renderHook(() => usePreferencias(), {
      wrapper: ({children}: {children: React.ReactNode}) => (
        <PreferenciasProvider armazenamento={memoria.armazenamento}>{children}</PreferenciasProvider>
      ),
    });
    await act(async () => {});
    await act(async () => result.current.definirTamanhoDoTexto('grande'));
    expect(result.current.tamanhoDoTexto).toBe('grande');
    expect(result.current.fator).toBe(1.15);
  });

  test('o modo condução manual vale só na sessão (não é guardado)', async () => {
    const memoria = criarArmazenamento();
    const {result} = await renderHook(() => usePreferencias(), {
      wrapper: ({children}: {children: React.ReactNode}) => (
        <PreferenciasProvider armazenamento={memoria.armazenamento}>{children}</PreferenciasProvider>
      ),
    });
    await act(async () => {});
    await act(async () => result.current.definirConducaoManual(true));
    expect(result.current.conducaoManual).toBe(true);
    expect(memoria.armazenamento.salvar).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// Perfil: tamanho do texto e interruptor
// ---------------------------------------------------------------------------------------------

describe('Perfil: Tamanho do texto e Modo condução', () => {
  const usuario = {id: 'M1', nome: 'Carlos Mendes', email: 'c@r.com', papel: 'motorista' as const};

  async function montar(comModoConducao: boolean) {
    const memoria = criarArmazenamento();
    await render(
      <PreferenciasProvider armazenamento={memoria.armazenamento}>
        <PerfilUsuario usuario={usuario} onSair={jest.fn()} comModoConducao={comModoConducao} />
      </PreferenciasProvider>,
    );
    await act(async () => {});
    return memoria;
  }

  test('três opções com papel de rádio e a escolhida marcada; escolher guarda e anuncia', async () => {
    const anuncio = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    const memoria = await montar(false);
    expect(screen.getByRole('radio', {name: 'Tamanho do texto: Normal'}).props.accessibilityState).toMatchObject({selected: true});
    expect(screen.getByRole('radio', {name: 'Tamanho do texto: Grande'}).props.accessibilityState).toMatchObject({selected: false});

    await fireEvent.press(screen.getByRole('radio', {name: 'Tamanho do texto: Extra grande'}));
    expect(screen.getByRole('radio', {name: 'Tamanho do texto: Extra grande'}).props.accessibilityState).toMatchObject({selected: true});
    expect(memoria.guardado()).toEqual({tamanhoDoTexto: 'extraGrande'});
    expect(anuncio).toHaveBeenCalledWith('Tamanho do texto: Extra grande');
    anuncio.mockRestore();
  });

  test('o interruptor "Modo condução" só aparece para o motorista, liga e desliga e diz o estado por texto', async () => {
    const anuncio = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    await montar(false);
    expect(screen.queryByRole('switch', {name: 'Modo condução'})).toBeNull();
    await screen.unmount();

    await montar(true);
    const chave = screen.getByRole('switch', {name: 'Modo condução'});
    expect(chave.props.accessibilityState).toMatchObject({checked: false});
    expect(screen.getByText(/Desligado/)).toBeOnTheScreen();
    await fireEvent.press(chave);
    expect(screen.getByRole('switch', {name: 'Modo condução'}).props.accessibilityState).toMatchObject({checked: true});
    expect(screen.getByText(/Ligado/)).toBeOnTheScreen();
    expect(anuncio).toHaveBeenCalledWith('Modo condução ligado');
    await fireEvent.press(screen.getByRole('switch', {name: 'Modo condução'}));
    expect(anuncio).toHaveBeenCalledWith('Modo condução desligado');
    anuncio.mockRestore();
  });
});

// ---------------------------------------------------------------------------------------------
// Rótulos, selos e anúncios
// ---------------------------------------------------------------------------------------------

describe('rótulos de acessibilidade', () => {
  test('abas com selo dizem a quantidade: "2 não lidas" e "1 alertas abertos"', async () => {
    await render(
      <NavegacaoInferior
        itens={[
          {nome: 'Início', icone: 'home-outline', iconeAtivo: 'home', selo: 1, seloUrgente: true},
          {nome: 'Central', icone: 'message-text-outline', iconeAtivo: 'message-text', selo: 2},
          {nome: 'Perfil', icone: 'account-circle-outline', iconeAtivo: 'account-circle'},
        ]}
        ativa="Início"
        onPress={jest.fn()}
      />,
    );
    expect(screen.getByRole('tab', {name: 'Central, 2 não lidas'})).toBeOnTheScreen();
    expect(screen.getByRole('tab', {name: 'Início, 1 alertas abertos'})).toBeOnTheScreen();
    expect(screen.getByRole('tab', {name: 'Perfil'}).props.accessibilityState).toMatchObject({selected: false});
  });

  test('ícones são decorativos: escondidos do leitor de tela', async () => {
    const {MaterialDesignIcons} = require('../src/icone');
    await render(<MaterialDesignIcons name="alert-octagon" size={24} />);
    const icone = screen.toJSON() as {props: Record<string, unknown>};
    expect(icone.props.accessible).toBe(false);
    expect(icone.props.importantForAccessibility).toBe('no');
    expect(icone.props.accessibilityElementsHidden).toBe(true);
  });

  test('anunciar() e <Anuncio> falam pelo leitor de tela; null não fala', async () => {
    const anuncio = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    anunciar('Mensagem enviada');
    expect(anuncio).toHaveBeenCalledWith('Mensagem enviada');
    await render(<Anuncio texto="Entrega registrada." />);
    expect(anuncio).toHaveBeenCalledWith('Entrega registrada.');
    anuncio.mockClear();
    await render(<Anuncio texto={null} />);
    expect(anuncio).not.toHaveBeenCalled();
    anuncio.mockRestore();
  });

  test('Text do app repassa as props de acessibilidade ao Text nativo', async () => {
    await render(
      <Text accessibilityRole="header" accessibilityLabel="Título">
        Oi
      </Text>,
    );
    const nativo = screen.getByText('Oi');
    expect(nativo.props.accessibilityRole).toBe('header');
    expect(nativo.props.accessibilityLabel).toBe('Título');
  });
});
