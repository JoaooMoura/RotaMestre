import EncryptedStorage from 'react-native-encrypted-storage';
import {Preferencias, PREFERENCIAS_PADRAO, preferenciasValidas} from '../preferencias';

/** Preferências no armazenamento do aparelho (valem para quem usa o aparelho, com ou sem login). */
export type ArmazenamentoPreferencias = {
  ler: () => Promise<Preferencias>;
  salvar: (preferencias: Preferencias) => Promise<void>;
  /** "Apagar meus dados deste aparelho": remove as preferências guardadas. */
  apagar: () => Promise<void>;
};

const CHAVE = 'rotamestre.preferencias.v1';

export const armazenamentoPreferenciasSeguro: ArmazenamentoPreferencias = {
  async ler() {
    try {
      const bruto = await EncryptedStorage.getItem(CHAVE);
      return bruto ? preferenciasValidas(JSON.parse(bruto)) : PREFERENCIAS_PADRAO;
    } catch {
      return PREFERENCIAS_PADRAO;
    }
  },
  async salvar(preferencias) {
    await EncryptedStorage.setItem(CHAVE, JSON.stringify(preferencias));
  },
  async apagar() {
    await EncryptedStorage.removeItem(CHAVE);
  },
};
