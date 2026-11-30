import {formatarDistancia, formatarDuracao} from './mapa';
import {CandidatoDeEndereco, Parada, ParadaParaOtimizar, ResultadoDaOtimizacao} from './tipos';

/** Menor economia que vale mostrar: abaixo disso a diferença some no arredondamento. */
const ECONOMIA_MINIMA_M = 100;
const TAMANHO_MAXIMO_ENDERECO = 200;
export const MINIMO_CARACTERES_BUSCA = 5;

export function temLocalizacao(parada: Pick<Parada, 'latitude' | 'longitude'>) {
  return parada.latitude !== undefined && parada.longitude !== undefined;
}

/** O rótulo do candidato vira o endereço da parada (o servidor limita a 200 caracteres). */
export function enderecoDoCandidato(candidato: CandidatoDeEndereco) {
  return candidato.rotulo.length > TAMANHO_MAXIMO_ENDERECO
    ? candidato.rotulo.slice(0, TAMANHO_MAXIMO_ENDERECO).trim()
    : candidato.rotulo;
}

export function paraOtimizar(paradas: Parada[]): ParadaParaOtimizar[] {
  return paradas.map(({id, latitude, longitude, janela}) => ({
    id,
    janela,
    ...(temLocalizacao({latitude, longitude}) ? {latitude, longitude} : {}),
  }));
}

/**
 * Aplica a ordem do servidor: primeiro as paradas localizadas na nova sequência, depois as que ficaram de fora da
 * otimização (sem coordenadas), mantendo a ordem relativa que tinham.
 */
export function aplicarOrdem(paradas: Parada[], resultado: ResultadoDaOtimizacao): Parada[] {
  const porId = new Map(paradas.map(parada => [parada.id, parada]));
  const otimizadas = resultado.ordem.flatMap(id => (porId.has(id) ? [porId.get(id) as Parada] : []));
  const usadas = new Set(otimizadas.map(parada => parada.id));
  return [...otimizadas, ...paradas.filter(parada => !usadas.has(parada.id))];
}

export function textoDaEconomia(resultado: ResultadoDaOtimizacao) {
  if (!resultado.mudou) {
    return 'A ordem atual já é a mais curta.';
  }
  if (resultado.economiaM >= ECONOMIA_MINIMA_M) {
    return `${formatarDistancia(resultado.economiaM)} a menos que a ordem atual.`;
  }
  return 'Sem economia relevante em relação à ordem atual.';
}

export function textoDosTotais(resultado: ResultadoDaOtimizacao) {
  const base = `${formatarDistancia(resultado.distanciaM)} · ${formatarDuracao(resultado.duracaoS)}`;
  return resultado.metodo === 'estimativa' ? `${base} (estimativa)` : base;
}

/** Frase única para o leitor de tela anunciar quando a otimização termina. */
export function anuncioDaOtimizacao(resultado: ResultadoDaOtimizacao) {
  return `Nova ordem sugerida: ${textoDosTotais(resultado)}. ${textoDaEconomia(resultado)}`;
}
