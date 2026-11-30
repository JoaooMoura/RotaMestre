import EncryptedStorage from 'react-native-encrypted-storage';
import {AceiteDaLocalizacao, aceiteValido} from '../privacidade';

/** Aceite do uso da localização, no armazenamento cifrado do aparelho, um por conta. */
export type ArmazenamentoConsentimento = {
  ler: (usuarioId: string) => Promise<AceiteDaLocalizacao | null>;
  salvar: (usuarioId: string, aceite: AceiteDaLocalizacao) => Promise<void>;
  remover: (usuarioId: string) => Promise<void>;
};

const PREFIXO = 'rotamestre.consentimento.localizacao.v1.';

export const armazenamentoConsentimentoSeguro: ArmazenamentoConsentimento = {
  async ler(usuarioId) {
    try {
      const bruto = await EncryptedStorage.getItem(PREFIXO + usuarioId);
      const dados = bruto ? JSON.parse(bruto) : null;
      return aceiteValido(dados) ? dados : null;
    } catch {
      return null;
    }
  },
  async salvar(usuarioId, aceite) {
    await EncryptedStorage.setItem(PREFIXO + usuarioId, JSON.stringify(aceite));
  },
  async remover(usuarioId) {
    await EncryptedStorage.removeItem(PREFIXO + usuarioId);
  },
};
