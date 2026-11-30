const crypto = require('node:crypto');

const DISTANCIA_MAXIMA_ENCAIXE_M = 300;
const TEMPO_LIMITE_MS = 10000;

function erroServico(status, mensagem) {
  const erro = new Error(mensagem);
  erro.status = status;
  return erro;
}

function hashDosPontos(pontos) {
  const normalizados = pontos.map(({latitude, longitude}) => [
    Number(latitude.toFixed(6)),
    Number(longitude.toFixed(6)),
  ]);
  return crypto.createHash('sha256').update(JSON.stringify(normalizados)).digest('hex');
}

const TOLERANCIA_DE_COORDENADA = 1e-6;

function localizarIndice(coordenadas, [longitude, latitude], desde) {
  let melhor = desde;
  let menorDistancia = Infinity;
  for (let i = desde; i < coordenadas.length; i++) {
    const dx = coordenadas[i][0] - longitude;
    const dy = coordenadas[i][1] - latitude;
    if (Math.abs(dx) < TOLERANCIA_DE_COORDENADA && Math.abs(dy) < TOLERANCIA_DE_COORDENADA) {
      return i;
    }
    const distancia = dx * dx + dy * dy;
    if (distancia < menorDistancia) {
      menorDistancia = distancia;
      melhor = i;
    }
  }
  return melhor;
}

/**
 * Converte os passos do OSRM em manobras ordenadas ao longo da geometria. O campo indice aponta o ponto
 * da geometria onde a manobra acontece; a busca só anda para a frente, então rotas que se cruzam não confundem.
 */
function extrairManobras(corpo, coordenadas) {
  const pernas = corpo.routes[0].legs;
  if (pernas === undefined) {
    return [];
  }
  if (!Array.isArray(pernas) || pernas.some(perna => !Array.isArray(perna.steps))) {
    throw erroServico(502, 'O serviço de rotas devolveu uma resposta inesperada.');
  }

  const manobras = [];
  let busca = 0;
  pernas.forEach((perna, indicePerna) => {
    perna.steps.forEach(passo => {
      const tipo = passo.maneuver?.type;
      const localizacao = passo.maneuver?.location;
      if (!tipo || !Array.isArray(localizacao)) {
        throw erroServico(502, 'O serviço de rotas devolveu uma resposta inesperada.');
      }
      // A saída de uma parada intermediária é a chegada anterior vista do outro lado: não vira manobra.
      if (tipo === 'depart' && indicePerna > 0) {
        return;
      }
      busca = localizarIndice(coordenadas, localizacao, busca);
      manobras.push({
        tipo,
        modificador: passo.maneuver.modifier ?? null,
        saida: passo.maneuver.exit ?? null,
        via: passo.name || passo.ref || '',
        indice: busca,
        distanciaM: Math.round(passo.distance ?? 0),
        duracaoS: Math.round(passo.duration ?? 0),
        perna: indicePerna,
      });
    });
  });
  return manobras;
}

function criarServicoRoteamento({
  urlOsrm,
  buscar = fetch,
  tempoLimiteMs = TEMPO_LIMITE_MS,
  distanciaMaximaEncaixeM = DISTANCIA_MAXIMA_ENCAIXE_M,
  // O servidor público do OSRM pede no máximo 1 requisição por segundo; 0 desliga o espaçamento (OSRM local).
  intervaloMinimoMs = 0,
}) {
  const base = urlOsrm.replace(/\/+$/, '');
  let proximaVaga = 0;

  async function esperarVaga() {
    if (intervaloMinimoMs <= 0) {
      return;
    }
    const agora = Date.now();
    const minha = Math.max(agora, proximaVaga);
    proximaVaga = minha + intervaloMinimoMs;
    if (minha > agora) {
      await new Promise(resolve => setTimeout(resolve, minha - agora));
    }
  }

  /** Pedido ao OSRM com espaçamento, tradução de falhas (503/422) e corpo JSON; a validação do conteúdo é de quem chama. */
  async function pedirOsrm(url) {
    await esperarVaga();
    let resposta;
    try {
      resposta = await buscar(url, {
        signal: AbortSignal.timeout(tempoLimiteMs),
        headers: {'User-Agent': 'RotaMestre/1.0 (projeto academico)'},
      });
    } catch {
      throw erroServico(503, 'Serviço de rotas indisponível. Tente novamente em instantes.');
    }

    if (resposta.status === 429) {
      throw erroServico(503, 'O serviço de rotas está ocupado. Tente novamente em alguns segundos.');
    }
    const corpo = await resposta.json().catch(() => null);
    if (corpo?.code === 'NoRoute') {
      throw erroServico(422, 'Não há caminho entre as paradas informadas.');
    }
    if (corpo?.code === 'NoSegment') {
      throw erroServico(422, 'Alguma parada está longe de qualquer via mapeada.');
    }
    return {resposta, corpo};
  }

  function paraTexto(pontos) {
    return pontos.map(({latitude, longitude}) => `${longitude},${latitude}`).join(';');
  }

  async function consultarOsrm(pontos) {
    const url = `${base}/route/v1/driving/${paraTexto(pontos)}?overview=full&geometries=geojson&steps=true`;
    const {resposta, corpo} = await pedirOsrm(url);
    const respostaCompleta =
      resposta.ok &&
      corpo?.code === 'Ok' &&
      corpo.routes?.[0] &&
      Array.isArray(corpo.waypoints) &&
      corpo.waypoints.length === pontos.length;
    if (!respostaCompleta) {
      throw erroServico(502, 'O serviço de rotas devolveu uma resposta inesperada.');
    }
    return corpo;
  }

  /** Distância e duração totais de percorrer os pontos na ordem dada (sem geometria nem manobras). */
  async function consultarRota(pontos) {
    const url = `${base}/route/v1/driving/${paraTexto(pontos)}?overview=false&steps=false`;
    const {resposta, corpo} = await pedirOsrm(url);
    const rota = corpo?.routes?.[0];
    if (!resposta.ok || corpo?.code !== 'Ok' || !Number.isFinite(rota?.distance) || !Number.isFinite(rota?.duration)) {
      throw erroServico(502, 'O serviço de rotas devolveu uma resposta inesperada.');
    }
    return {distanciaM: Math.round(rota.distance), duracaoS: Math.round(rota.duration)};
  }

  /**
   * Serviço trip do OSRM (caixeiro-viajante): ordena os pontos pelo menor caminho, mantendo o primeiro como origem
   * e sem voltar a ele. Devolve `ordem` (índices dos pontos de entrada na sequência otimizada) e os totais.
   */
  async function otimizarTrip(pontos) {
    const url = `${base}/trip/v1/driving/${paraTexto(pontos)}?source=first&roundtrip=false&geometries=geojson&overview=false`;
    const {resposta, corpo} = await pedirOsrm(url);
    const viagem = corpo?.trips?.[0];
    const posicoes = Array.isArray(corpo?.waypoints) ? corpo.waypoints.map(ponto => ponto?.waypoint_index) : [];
    const ehPermutacao =
      posicoes.length === pontos.length &&
      new Set(posicoes).size === pontos.length &&
      posicoes.every(posicao => Number.isInteger(posicao) && posicao >= 0 && posicao < pontos.length);
    if (!resposta.ok || corpo?.code !== 'Ok' || !ehPermutacao || !Number.isFinite(viagem?.distance) || !Number.isFinite(viagem?.duration)) {
      throw erroServico(502, 'O serviço de rotas devolveu uma resposta inesperada.');
    }
    const ordem = [];
    posicoes.forEach((posicao, indice) => {
      ordem[posicao] = indice;
    });
    return {ordem, distanciaM: Math.round(viagem.distance), duracaoS: Math.round(viagem.duration)};
  }

  async function calcularTrajeto(pontos) {
    const corpo = await consultarOsrm(pontos);

    const distantes = corpo.waypoints
      .map((ponto, indice) => ({indice, distancia: ponto.distance}))
      .filter(({distancia}) => distancia > distanciaMaximaEncaixeM);
    if (distantes.length > 0) {
      const nomes = distantes.map(({indice}) => `"${pontos[indice].rotulo ?? indice + 1}"`).join(', ');
      throw erroServico(
        422,
        `Parada fora da cobertura (a mais de ${distanciaMaximaEncaixeM} m de uma via mapeada): ${nomes}.`,
      );
    }

    const rota = corpo.routes[0];
    return {
      geometria: rota.geometry,
      distanciaM: Math.round(rota.distance),
      duracaoS: Math.round(rota.duration),
      manobras: extrairManobras(corpo, rota.geometry.coordinates),
    };
  }

  return {calcularTrajeto, consultarRota, otimizarTrip};
}

module.exports = {criarServicoRoteamento, extrairManobras, hashDosPontos, DISTANCIA_MAXIMA_ENCAIXE_M};
