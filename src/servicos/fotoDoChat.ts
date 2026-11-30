import {CameraOptions, ImageLibraryOptions, ImagePickerResponse, launchCamera, launchImageLibrary} from 'react-native-image-picker';
import {POLITICA_CHAT} from '../chat';

export type OrigemDaFoto = 'camera' | 'galeria';

export type ResultadoDaFoto =
  | {tipo: 'ok'; dataUri: string; bytes: number}
  | {tipo: 'cancelado'}
  | {tipo: 'erro'; mensagem: string};

/** Escolher a foto (câmera ou galeria); devolve a imagem já comprimida ou o motivo de não servir. */
export type EscolherFoto = (origem: OrigemDaFoto) => Promise<ResultadoDaFoto>;

// A compressão acontece aqui, antes de enviar: lado máximo de 1024 px e JPEG com qualidade ~0,7.
const OPCOES_CAMERA: CameraOptions = {
  mediaType: 'photo',
  includeBase64: true,
  maxWidth: POLITICA_CHAT.fotoLadoMaximo,
  maxHeight: POLITICA_CHAT.fotoLadoMaximo,
  quality: POLITICA_CHAT.fotoQualidade,
};
const OPCOES_GALERIA: ImageLibraryOptions = {...OPCOES_CAMERA, selectionLimit: 1, restrictMimeTypes: ['image/jpeg']};

/** Tamanho em bytes da imagem codificada em base64. */
export function bytesDoBase64(base64: string) {
  const preenchimento = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - preenchimento;
}

export function interpretarFotoEscolhida(resultado: ImagePickerResponse): ResultadoDaFoto {
  if (resultado.didCancel) {
    return {tipo: 'cancelado'};
  }
  if (resultado.errorCode) {
    return {tipo: 'erro', mensagem: resultado.errorMessage ?? 'Não foi possível obter a foto.'};
  }
  const imagem = resultado.assets?.[0];
  if (!imagem?.base64) {
    return {tipo: 'erro', mensagem: 'Não foi possível ler a foto. Tente outra.'};
  }
  if ((imagem.type ?? 'image/jpeg') !== 'image/jpeg') {
    return {tipo: 'erro', mensagem: 'Escolha uma foto em JPEG ou use a câmera.'};
  }
  const bytes = bytesDoBase64(imagem.base64);
  if (bytes > POLITICA_CHAT.fotoMaxBytes) {
    return {
      tipo: 'erro',
      mensagem: `A foto passa de ${POLITICA_CHAT.fotoMaxBytes / 1024} KB. Tire outra, de mais longe ou com menos detalhes.`,
    };
  }
  return {tipo: 'ok', dataUri: `data:image/jpeg;base64,${imagem.base64}`, bytes};
}

export const escolherFotoDoChat: EscolherFoto = async origem => {
  try {
    const resultado = origem === 'camera' ? await launchCamera(OPCOES_CAMERA) : await launchImageLibrary(OPCOES_GALERIA);
    return interpretarFotoEscolhida(resultado);
  } catch {
    return {tipo: 'erro', mensagem: 'Não foi possível abrir a câmera ou a galeria.'};
  }
};
