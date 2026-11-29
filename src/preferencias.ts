/** Preferências do usuário guardadas no aparelho (US11.02): tamanho do texto. */
export type TamanhoDoTexto = 'normal' | 'grande' | 'extraGrande';

export const TAMANHOS_DO_TEXTO: {valor: TamanhoDoTexto; rotulo: string; fator: number}[] = [
  {valor: 'normal', rotulo: 'Normal', fator: 1},
  {valor: 'grande', rotulo: 'Grande', fator: 1.15},
  {valor: 'extraGrande', rotulo: 'Extra grande', fator: 1.3},
];

export type Preferencias = {tamanhoDoTexto: TamanhoDoTexto};

export const PREFERENCIAS_PADRAO: Preferencias = {tamanhoDoTexto: 'normal'};

export const fatorDoTamanho = (tamanho: TamanhoDoTexto) => TAMANHOS_DO_TEXTO.find(t => t.valor === tamanho)?.fator ?? 1;

/**
 * Teto do aumento vindo do tamanho de fonte DO SISTEMA (fontScale): acima disso o layout quebra. Vale 1,6 vezes;
 * somado à escolha do app (até 1,3) o texto chega a ~2 vezes o tamanho de projeto.
 */
export const LIMITE_DO_FONT_SCALE = 1.6;

/** Lê o que veio do armazenamento: qualquer coisa fora do formato volta ao padrão (nunca quebra a tela). */
export function preferenciasValidas(dados: unknown): Preferencias {
  const tamanho = (dados as Partial<Preferencias> | null)?.tamanhoDoTexto;
  return TAMANHOS_DO_TEXTO.some(t => t.valor === tamanho) ? {tamanhoDoTexto: tamanho as TamanhoDoTexto} : PREFERENCIAS_PADRAO;
}

type EstiloPlano = Record<string, unknown>;

/** Multiplica tamanho e altura de linha do estilo; o resto fica igual. Fator 1 devolve o estilo sem mexer. */
export function escalarEstilo<T>(estiloAchatado: T, fator: number): T {
  if (fator === 1 || !estiloAchatado || typeof estiloAchatado !== 'object') {
    return estiloAchatado;
  }
  const estilo = estiloAchatado as EstiloPlano;
  const escalado: EstiloPlano = {...estilo};
  for (const chave of ['fontSize', 'lineHeight'] as const) {
    if (typeof estilo[chave] === 'number') {
      escalado[chave] = Math.round((estilo[chave] as number) * fator * 10) / 10;
    }
  }
  // Texto sem tamanho explícito usa o padrão do React Native (14); sem isso ele não acompanharia a escolha.
  if (estilo.fontSize === undefined) {
    escalado.fontSize = Math.round(14 * fator * 10) / 10;
  }
  return escalado as T;
}
