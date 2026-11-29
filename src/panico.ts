import {Linking} from 'react-native';
import {ContatoDeEmergencia} from './tipos';
import {validarTelefone} from './validacao';

/** Regras do botão de pânico (US08.03) e dos contatos de emergência (US08.04). */
export const POLITICA_PANICO = {
  /** Depois do toque, o alerta só sai após esta contagem; "Cancelar" a interrompe. */
  contagemS: 5,
  /** O gestor consulta os alertas a cada 10 s (só em primeiro plano). */
  consultaMs: 10_000,
  /** Espera entre reenvios de um alerta guardado: 5 s, 10 s, 20 s... até 1 min (emergência não espera 15 s). */
  reenvioInicialMs: 5_000,
  reenvioMaximoMs: 60_000,
  maximoDeContatos: 3,
  tamanhoMaximoDoNome: 60,
  tamanhoMaximoDaRelacao: 30,
} as const;

/** Números que o motorista pode ligar na hora, sem internet. */
export const NUMEROS_DE_EMERGENCIA = [
  {numero: '190', nome: 'Polícia'},
  {numero: '192', nome: 'SAMU'},
] as const;

export const esperaDoReenvioMs = (falhas: number) =>
  Math.min(POLITICA_PANICO.reenvioMaximoMs, POLITICA_PANICO.reenvioInicialMs * 2 ** Math.max(0, falhas));

/** Alerta já disparado que ainda não foi aceito pelo servidor; fica no aparelho até a confirmação. */
export type AlertaPendente = {
  /** Também é a chave de idempotência enviada ao servidor. */
  idEnvio: string;
  usuarioId: string;
  latitude: number | null;
  longitude: number | null;
  criadoEm: number;
  tentativas: number;
};

export function alertaPendenteValido(dados: any): dados is AlertaPendente {
  const coordenada = (v: unknown) => v === null || (typeof v === 'number' && Number.isFinite(v));
  return (
    typeof dados?.idEnvio === 'string' &&
    dados.idEnvio.length > 0 &&
    typeof dados.usuarioId === 'string' &&
    coordenada(dados.latitude) &&
    coordenada(dados.longitude) &&
    typeof dados.criadoEm === 'number' &&
    typeof dados.tentativas === 'number'
  );
}

export function contatoValido(dados: any): dados is ContatoDeEmergencia {
  return (
    Number.isInteger(dados?.id) &&
    typeof dados.nome === 'string' &&
    typeof dados.telefone === 'string' &&
    (dados.relacao === null || typeof dados.relacao === 'string' || dados.relacao === undefined)
  );
}

export function validarNomeDoContato(nome: string): string | null {
  const limpo = nome.trim();
  if (limpo.length === 0) {
    return 'Informe o nome do contato.';
  }
  return limpo.length > POLITICA_PANICO.tamanhoMaximoDoNome
    ? `O nome deve ter no máximo ${POLITICA_PANICO.tamanhoMaximoDoNome} caracteres.`
    : null;
}

export const validarTelefoneDoContato = validarTelefone;

export function validarRelacaoDoContato(relacao: string): string | null {
  return relacao.trim().length > POLITICA_PANICO.tamanhoMaximoDaRelacao
    ? `A relação deve ter no máximo ${POLITICA_PANICO.tamanhoMaximoDaRelacao} caracteres.`
    : null;
}

/** "12998765432" → "(12) 99876-5432"; "1239221234" → "(12) 3922-1234". */
export function formatarTelefone(telefone: string): string {
  const d = telefone.replace(/\D/g, '');
  if (d.length === 11) {
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }
  if (d.length === 10) {
    return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  }
  return telefone;
}

/** Link que abre o discador já com o número (a ligação funciona sem internet). */
export const linkDeLigacao = (telefone: string) => `tel:${telefone.replace(/[^\d+]/g, '')}`;

export const descreverContato = (contato: ContatoDeEmergencia) =>
  contato.relacao ? `${contato.nome} (${contato.relacao})` : contato.nome;

/** Abre um link (`tel:`, `geo:`) no app do sistema. Chamada por arrow: `Linking.openURL` solto perde o `this`. */
export const abrirNoSistema = (url: string) => Linking.openURL(url);
