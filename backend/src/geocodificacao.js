const USER_AGENT = 'RotaMestre-Fatec/1.0 (projeto academico)';
const URL_NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const URL_PHOTON = 'https://photon.komoot.io/api/';
const TEMPO_LIMITE_MS = 6000;
const MAXIMO_CANDIDATOS = 5;
// Política do Nominatim: no máximo 1 pedido por segundo. A margem evita estourar por jitter de relógio.
const INTERVALO_PADRAO_MS = 1100;
const VALIDADE_ACHADO_MS = 30 * 24 * 60 * 60 * 1000;
// "Não encontrado" pode virar encontrado quando o OpenStreetMap é corrigido: cache curto.
const VALIDADE_NAO_ACHADO_MS = 24 * 60 * 60 * 1000;

function erroServico(status, mensagem) {
  const erro = new Error(mensagem);
  erro.status = status;
  return erro;
}

/** Chave do cache: minúsculas, sem acentos, sem pontuação solta e com espaços colapsados. */
function normalizarEndereco(endereco) {
  return String(endereco)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function candidatoValido(rotulo, latitude, longitude) {
  return (
    typeof rotulo === 'string' &&
    rotulo.length > 0 &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    Math.abs(latitude) <= 90 &&
    Math.abs(longitude) <= 180
  );
}

function candidatosDoNominatim(corpo) {
  if (!Array.isArray(corpo)) {
    throw new Error('Resposta inesperada do Nominatim.');
  }
  return corpo
    .map(item => ({rotulo: item?.display_name, latitude: Number(item?.lat), longitude: Number(item?.lon)}))
    .filter(c => candidatoValido(c.rotulo, c.latitude, c.longitude))
    .slice(0, MAXIMO_CANDIDATOS);
}

function rotuloDoPhoton(propriedades = {}) {
  const rua = [propriedades.street, propriedades.housenumber].filter(Boolean).join(', ');
  const partes = [
    propriedades.name && propriedades.name !== propriedades.street ? propriedades.name : null,
    rua || null,
    propriedades.district,
    propriedades.city,
    propriedades.state,
    propriedades.country,
  ].filter(Boolean);
  return partes.join(' - ');
}

function candidatosDoPhoton(corpo) {
  if (!Array.isArray(corpo?.features)) {
    throw new Error('Resposta inesperada do Photon.');
  }
  return corpo.features
    .filter(f => !f?.properties?.countrycode || String(f.properties.countrycode).toUpperCase() === 'BR')
    .map(f => ({
      rotulo: rotuloDoPhoton(f?.properties),
      latitude: Number(f?.geometry?.coordinates?.[1]),
      longitude: Number(f?.geometry?.coordinates?.[0]),
    }))
    .filter(c => candidatoValido(c.rotulo, c.latitude, c.longitude))
    .slice(0, MAXIMO_CANDIDATOS);
}

/**
 * Serviço de geocodificação: Nominatim primeiro, Photon como reserva (HTTP 429, timeout, erro de rede ou resposta
 * quebrada). Resultados (inclusive "não encontrado") vão para o cache SQLite; falhas nunca são cacheadas.
 * Os pedidos à rede são espaçados (fila interna) para respeitar o limite de 1 pedido/s do Nominatim.
 * Quando os dois provedores falham, lança erro 503 com mensagem clara (nunca 500).
 */
function criarServicoGeocodificacao({
  repositorio,
  buscar = fetch,
  urlNominatim = URL_NOMINATIM,
  urlPhoton = URL_PHOTON,
  tempoLimiteMs = TEMPO_LIMITE_MS,
  intervaloMinimoMs = INTERVALO_PADRAO_MS,
  agora = Date.now,
  userAgent = USER_AGENT,
}) {
  let proximaVaga = 0;

  async function esperarVaga() {
    if (intervaloMinimoMs <= 0) {
      return;
    }
    const momento = agora();
    const minha = Math.max(momento, proximaVaga);
    proximaVaga = minha + intervaloMinimoMs;
    if (minha > momento) {
      await new Promise(resolve => setTimeout(resolve, minha - momento));
    }
  }

  async function pedirJson(url) {
    await esperarVaga();
    const resposta = await buscar(url, {
      signal: AbortSignal.timeout(tempoLimiteMs),
      headers: {'User-Agent': userAgent, Accept: 'application/json', 'Accept-Language': 'pt-BR,pt;q=0.9'},
    });
    if (!resposta.ok) {
      throw new Error(`HTTP ${resposta.status}`);
    }
    return resposta.json();
  }

  async function consultarNominatim(endereco) {
    const parametros = new URLSearchParams({q: endereco, format: 'jsonv2', countrycodes: 'br', limit: String(MAXIMO_CANDIDATOS)});
    return candidatosDoNominatim(await pedirJson(`${urlNominatim}?${parametros}`));
  }

  async function consultarPhoton(endereco) {
    const parametros = new URLSearchParams({q: endereco, limit: String(MAXIMO_CANDIDATOS), lang: 'default'});
    return candidatosDoPhoton(await pedirJson(`${urlPhoton}?${parametros}`));
  }

  function doCache(chave) {
    let guardado;
    try {
      guardado = repositorio?.buscarGeocodificacao(chave);
    } catch {
      return null;
    }
    if (!guardado) {
      return null;
    }
    const validade = guardado.candidatos.length > 0 ? VALIDADE_ACHADO_MS : VALIDADE_NAO_ACHADO_MS;
    return agora() - guardado.criadoEm <= validade ? guardado.candidatos : null;
  }

  function guardar(chave, candidatos) {
    try {
      repositorio?.salvarGeocodificacao(chave, candidatos, agora());
    } catch {
      // Cache é só otimização: falhar ao gravar não derruba a resposta.
    }
  }

  /** Devolve até 5 candidatos {rotulo, latitude, longitude}; lista vazia = endereço não localizado. */
  async function geocodificar(endereco) {
    const chave = normalizarEndereco(endereco);
    if (chave.length === 0) {
      return [];
    }
    const guardado = doCache(chave);
    if (guardado) {
      return guardado;
    }

    let candidatos;
    try {
      candidatos = await consultarNominatim(endereco);
    } catch {
      // 429, timeout, erro de rede ou resposta inválida: tenta o Photon.
      try {
        candidatos = await consultarPhoton(endereco);
      } catch {
        throw erroServico(
          503,
          'Não foi possível localizar o endereço agora: os serviços de mapas estão indisponíveis. Tente novamente em instantes.',
        );
      }
    }
    guardar(chave, candidatos);
    return candidatos;
  }

  return {geocodificar};
}

module.exports = {criarServicoGeocodificacao, normalizarEndereco, USER_AGENT, URL_NOMINATIM, URL_PHOTON};
