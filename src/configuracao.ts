const URL_DESENVOLVIMENTO = 'http://127.0.0.1:3000/api';
const URL_PRODUCAO = 'https://rotamestre-api.onrender.com/api';

export function resolverUrlApi(desenvolvimento: boolean, urlProducao: string = URL_PRODUCAO) {
  if (desenvolvimento) {
    return URL_DESENVOLVIMENTO;
  }
  if (!urlProducao) {
    throw new Error('URL da API de produção não configurada. Defina URL_PRODUCAO em src/configuracao.ts.');
  }
  if (!urlProducao.startsWith('https://')) {
    throw new Error('A URL da API de produção precisa usar HTTPS.');
  }
  return urlProducao.replace(/\/+$/, '');
}

export const API_URL = resolverUrlApi(__DEV__);

const URL_ESTILO_DESENVOLVIMENTO = 'http://127.0.0.1:8080/styles/rotamestre/style.json';
// OpenFreeMap (gratuito, sem chave). Atribuição "OpenFreeMap © OpenMapTiles, dados © OpenStreetMap" já vem no estilo.
const URL_ESTILO_PRODUCAO = 'https://tiles.openfreemap.org/styles/liberty';

export function resolverUrlEstiloMapa(
  desenvolvimento: boolean,
  urlProducao: string = URL_ESTILO_PRODUCAO,
) {
  if (desenvolvimento) {
    return URL_ESTILO_DESENVOLVIMENTO;
  }
  if (!urlProducao) {
    throw new Error('URL do estilo do mapa de produção não configurada. Defina URL_ESTILO_PRODUCAO em src/configuracao.ts.');
  }
  if (!urlProducao.startsWith('https://')) {
    throw new Error('A URL do estilo do mapa de produção precisa usar HTTPS.');
  }
  return urlProducao;
}

export const URL_ESTILO_MAPA = resolverUrlEstiloMapa(__DEV__);
