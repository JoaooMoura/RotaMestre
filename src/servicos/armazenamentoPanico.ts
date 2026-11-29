import EncryptedStorage from 'react-native-encrypted-storage';
import {AlertaPendente, alertaPendenteValido, contatoValido} from '../panico';
import {ContatoDeEmergencia} from '../tipos';

/** Alertas de pânico por enviar e cópia local dos contatos, no armazenamento cifrado do aparelho. */
export type ArmazenamentoPanico = {
  lerFila: (usuarioId: string) => Promise<AlertaPendente[]>;
  salvarFila: (usuarioId: string, fila: AlertaPendente[]) => Promise<void>;
  lerContatos: (usuarioId: string) => Promise<ContatoDeEmergencia[]>;
  salvarContatos: (usuarioId: string, contatos: ContatoDeEmergencia[]) => Promise<void>;
};

const CHAVE_FILA = 'rotamestre.panico.fila.v1.';
const CHAVE_CONTATOS = 'rotamestre.contatos.v1.';

async function lerLista<T>(chave: string, valido: (dado: unknown) => dado is T): Promise<T[]> {
  try {
    const bruto = await EncryptedStorage.getItem(chave);
    const dados = bruto ? JSON.parse(bruto) : [];
    return Array.isArray(dados) ? dados.filter(valido) : [];
  } catch {
    return [];
  }
}

export const armazenamentoPanicoSeguro: ArmazenamentoPanico = {
  lerFila: usuarioId => lerLista(CHAVE_FILA + usuarioId, alertaPendenteValido),
  async salvarFila(usuarioId, fila) {
    if (fila.length === 0) {
      await EncryptedStorage.removeItem(CHAVE_FILA + usuarioId);
    } else {
      await EncryptedStorage.setItem(CHAVE_FILA + usuarioId, JSON.stringify(fila));
    }
  },
  lerContatos: usuarioId => lerLista(CHAVE_CONTATOS + usuarioId, contatoValido),
  async salvarContatos(usuarioId, contatos) {
    await EncryptedStorage.setItem(CHAVE_CONTATOS + usuarioId, JSON.stringify(contatos));
  },
};
