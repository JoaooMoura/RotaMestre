import {ResumoDaViagem, StatusDaViagem, statusDaViagem} from './viagens';

/** Filtros do histórico de viagens (US09.01). Tudo é calculado no aparelho, sem internet. */
export type PeriodoDoHistorico = 'todos' | 'hoje' | '7dias' | '30dias' | 'intervalo';
export type StatusDoFiltro = 'todos' | StatusDaViagem;

export type FiltroDoHistorico = {
  periodo: PeriodoDoHistorico;
  /** Datas do intervalo, como digitadas (dd/mm/aaaa). Campo vazio = sem limite daquele lado. */
  de: string;
  ate: string;
  /** Trecho do nome ou do código da rota. */
  rota: string;
  status: StatusDoFiltro;
};

export const FILTRO_VAZIO: FiltroDoHistorico = {periodo: 'todos', de: '', ate: '', rota: '', status: 'todos'};

export const ROTULOS_DO_PERIODO: Record<PeriodoDoHistorico, string> = {
  todos: 'Tudo',
  hoje: 'Hoje',
  '7dias': '7 dias',
  '30dias': '30 dias',
  intervalo: 'Intervalo',
};

export const MENSAGEM_DATA_INVALIDA = 'Data inválida. Use dia/mês/ano, ex.: 29/11/2026.';
export const MENSAGEM_INTERVALO_INVERTIDO = 'A data final deve ser igual ou depois da inicial.';

const ANO_MINIMO = 2000;
const ANO_MAXIMO = 2100;

/** Dia (meia-noite local) de uma data dd/mm/aaaa; nulo se não existir no calendário (ex.: 31/02). */
export function interpretarData(texto: string): number | null {
  const partes = texto.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!partes) {
    return null;
  }
  const [dia, mes, ano] = [Number(partes[1]), Number(partes[2]), Number(partes[3])];
  if (ano < ANO_MINIMO || ano > ANO_MAXIMO) {
    return null;
  }
  const data = new Date(ano, mes - 1, dia);
  const valida = data.getFullYear() === ano && data.getMonth() === mes - 1 && data.getDate() === dia;
  return valida ? data.getTime() : null;
}

/** Erro de uma data digitada do intervalo; vazio é válido (sem limite). */
export function validarDataDoFiltro(texto: string): string | null {
  return texto.trim() === '' || interpretarData(texto) !== null ? null : MENSAGEM_DATA_INVALIDA;
}

export type ErrosDoFiltro = {de: string | null; ate: string | null; intervalo: string | null};

export function validarFiltro(filtro: FiltroDoHistorico): ErrosDoFiltro {
  if (filtro.periodo !== 'intervalo') {
    return {de: null, ate: null, intervalo: null};
  }
  const de = validarDataDoFiltro(filtro.de);
  const ate = validarDataDoFiltro(filtro.ate);
  const inicio = interpretarData(filtro.de);
  const fim = interpretarData(filtro.ate);
  const invertido = !de && !ate && inicio !== null && fim !== null && inicio > fim;
  return {de, ate, intervalo: invertido ? MENSAGEM_INTERVALO_INVERTIDO : null};
}

export const filtroTemErro = (erros: ErrosDoFiltro) => !!(erros.de || erros.ate || erros.intervalo);

export function filtroAtivo(filtro: FiltroDoHistorico): boolean {
  return (
    filtro.periodo !== 'todos' ||
    filtro.rota.trim() !== '' ||
    filtro.status !== 'todos'
  );
}

const DIA_MS = 24 * 60 * 60 * 1000;

function inicioDoDia(instante: number) {
  const d = new Date(instante);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Texto sem acento e em minúsculas, para a busca por rota não depender de acentos nem de maiúsculas. */
const normalizar = (texto: string) =>
  texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();

/** [início, fim) do período em ms, ou nulo se não limita. Datas inválidas do intervalo não limitam (a tela mostra o erro). */
export function limitesDoPeriodo(filtro: FiltroDoHistorico, agora: number): {desde: number | null; ate: number | null} {
  const hoje = inicioDoDia(agora);
  switch (filtro.periodo) {
    case 'hoje':
      return {desde: hoje, ate: null};
    case '7dias':
      return {desde: hoje - 6 * DIA_MS, ate: null};
    case '30dias':
      return {desde: hoje - 29 * DIA_MS, ate: null};
    case 'intervalo': {
      const de = interpretarData(filtro.de);
      const ate = interpretarData(filtro.ate);
      return {desde: de, ate: ate === null ? null : ate + DIA_MS};
    }
    default:
      return {desde: null, ate: null};
  }
}

/**
 * Aplica os filtros (período pelo início da viagem, rota por nome ou código, status). Um filtro com erro de data
 * nunca quebra: a parte inválida simplesmente não restringe, e a tela mostra a mensagem.
 */
export function filtrarViagens(viagens: ResumoDaViagem[], filtro: FiltroDoHistorico, agora: number): ResumoDaViagem[] {
  const {desde, ate} = limitesDoPeriodo(filtro, agora);
  const busca = normalizar(filtro.rota);
  const intervaloInvertido = filtro.periodo === 'intervalo' && desde !== null && ate !== null && desde >= ate;
  return viagens
    .filter(v => {
      if (!intervaloInvertido && desde !== null && v.iniciadaEm < desde) {
        return false;
      }
      if (!intervaloInvertido && ate !== null && v.iniciadaEm >= ate) {
        return false;
      }
      if (busca && !normalizar(`${v.rotaNome} ${v.rotaId}`).includes(busca)) {
        return false;
      }
      return filtro.status === 'todos' || statusDaViagem(v) === filtro.status;
    })
    .sort((a, b) => b.iniciadaEm - a.iniciadaEm);
}

/** Texto do resultado: "3 viagens" ou "2 de 5 viagens" quando há filtro. */
export function descreverQuantidade(mostradas: number, total: number): string {
  const palavra = (n: number) => (n === 1 ? 'viagem' : 'viagens');
  return mostradas === total ? `${total} ${palavra(total)}` : `${mostradas} de ${total} ${palavra(total)}`;
}
