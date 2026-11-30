import {MensagemDoChat} from './tipos';

/** Regras do chat (US08.01/US08.02). O servidor aplica as mesmas. */
export const POLITICA_CHAT = {
  tamanhoMaximoDaMensagem: 500,
  /** Conversa aberta: consulta a cada 5 s (só em primeiro plano). */
  conversaMs: 5000,
  /** Contador de não lidas: consulta a cada 30 s (só em primeiro plano). */
  contadorMs: 30000,
  /** Foto: JPEG de no máximo 1024 px de lado, qualidade ~0,7 e até 400 KB (o servidor confere). */
  fotoMaxBytes: 400 * 1024,
  fotoLadoMaximo: 1024,
  fotoQualidade: 0.7,
} as const;

/** Mensagem de texto válida: 1 a 500 caracteres depois de tirar os espaços das pontas. Devolve o erro, ou null. */
export function validarTextoDaMensagem(texto: string): string | null {
  const limpo = texto.trim();
  if (limpo.length === 0) {
    return 'Escreva a mensagem.';
  }
  if (limpo.length > POLITICA_CHAT.tamanhoMaximoDaMensagem) {
    return `A mensagem deve ter no máximo ${POLITICA_CHAT.tamanhoMaximoDaMensagem} caracteres.`;
  }
  return null;
}

const doisDigitos = (n: number) => String(n).padStart(2, '0');

/** "14:20" no dia de `agora`; "28/11 14:20" nos outros dias. */
export function formatarHoraDaMensagem(criadoEm: number, agora: number) {
  const data = new Date(criadoEm);
  const hoje = new Date(agora);
  const hora = `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}`;
  const mesmoDia =
    data.getFullYear() === hoje.getFullYear() && data.getMonth() === hoje.getMonth() && data.getDate() === hoje.getDate();
  return mesmoDia ? hora : `${doisDigitos(data.getDate())}/${doisDigitos(data.getMonth() + 1)} ${hora}`;
}

/** Coordenadas com 5 casas (~1 m), no mesmo formato em todo o app. */
export const descreverCoordenadas = (latitude: number, longitude: number) =>
  `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;

/** Texto curto da mensagem para a lista de conversas. */
export function resumirMensagem(mensagem: MensagemDoChat | null) {
  if (!mensagem) {
    return 'Nenhuma mensagem ainda.';
  }
  if (mensagem.tipo === 'foto') {
    return 'Foto';
  }
  return mensagem.tipo === 'localizacao' ? (mensagem.texto ?? 'Localização compartilhada') : (mensagem.texto ?? '');
}

/** Link `geo:` que abre qualquer app de mapas do aparelho no ponto. */
export const linkDoMapa = (latitude: number, longitude: number) => `geo:${latitude},${longitude}?q=${latitude},${longitude}`;
