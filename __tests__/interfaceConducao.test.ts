import {cores, estilos} from '../src/estilos';

/**
 * US11.01: critérios visuais do design (CLAUDE.md > Design) aplicados às telas do motorista:
 * texto de informação essencial ≥ 14 sp e nunca mais claro que #475569; alvos de toque ≥ 48 dp.
 */

function luminancia(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contraste = (a: string, b: string) => {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const CONTRASTE_MINIMO_ESSENCIAL = contraste('#475569', '#FFFFFF') - 0.01;

type Estilo = {fontSize?: number; color?: string; minHeight?: number};
const estilo = (nome: string) => (estilos as unknown as Record<string, Estilo>)[nome];

// Textos de informação essencial de rota e entrega nas telas do motorista (fundo branco).
const TEXTOS_ESSENCIAIS = [
  'rotulo',
  'texto',
  'subtitulo',
  'metricaTexto',
  'metricaRotulo',
  'badgeTexto',
  'etiquetaTexto',
  'contador',
  'fotoTexto',
  'textoApoio',
  'perfilRodapeTexto',
  'previsaoHorario',
];

describe('interface adequada à condução (US11.01)', () => {
  test.each(TEXTOS_ESSENCIAIS)('texto "%s": pelo menos 14 sp', nome => {
    expect(estilo(nome).fontSize).toBeGreaterThanOrEqual(14);
  });

  test.each(TEXTOS_ESSENCIAIS.filter(nome => estilo(nome).color))('texto "%s": contraste no mínimo o de #475569 sobre branco', nome => {
    expect(contraste(estilo(nome).color as string, '#FFFFFF')).toBeGreaterThanOrEqual(CONTRASTE_MINIMO_ESSENCIAL);
  });

  test.each(['botao', 'botaoSecundario', 'voltarAlvo', 'localizacaoAcao', 'previsaoLinha', 'navegacaoItem'])(
    'alvo de toque "%s": pelo menos 48 dp de altura',
    nome => {
      expect(estilo(nome).minHeight).toBeGreaterThanOrEqual(48);
    },
  );

  test('a borda dos campos de texto tem contraste de componente (≥ 3:1) com o fundo', () => {
    const borda = (estilos.input as unknown as {borderColor: string}).borderColor;
    expect(contraste(borda, '#FFFFFF')).toBeGreaterThanOrEqual(3);
    expect(borda).toBe(cores.contorno);
  });
});
