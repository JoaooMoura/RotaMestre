// Otimização da ordem das paradas (caixeiro-viajante com origem fixa e sem retorno).
//
// Caminho principal: serviço `trip` do OSRM (ordem pelo menor caminho de verdade, por vias).
// Reserva própria: matriz por distância em linha reta (haversine) + vizinho mais próximo + 2-opt.
//
// REGRA DAS JANELAS DE HORÁRIO (aplicada depois de qualquer um dos dois métodos): a distância manda, a janela só
// desempata. Para cada par de paradas vizinhas (A seguida de B, sem mexer na origem), se B tem a janela começando
// pelo menos 30 min antes que a de A, trocamos A e B desde que o caminho total em linha reta aumente no máximo 10%
// ("quando o custo for parecido"). Paradas sem janela definida nunca são movidas por esta regra. Cada troca reduz o
// número de pares fora de ordem, então o processo sempre termina.

const RAIO_TERRA_M = 6371008.8;
// Reserva em linha reta: ruas são mais longas que a reta (fator típico urbano) e a velocidade média é de cidade.
const FATOR_SINUOSIDADE = 1.3;
const VELOCIDADE_MEDIA_MS = 30 / 3.6;
const DIFERENCA_MINIMA_JANELA_MIN = 30;
const TOLERANCIA_CUSTO_JANELA = 0.1;
const MAXIMO_PARADAS = 50;

function erroServico(status, mensagem) {
  const erro = new Error(mensagem);
  erro.status = status;
  return erro;
}

function haversineM(a, b) {
  const rad = grau => (grau * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * RAIO_TERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Início da janela em minutos desde 00:00, ou null quando não há janela ("HH:MM - HH:MM"). */
function inicioDaJanela(janela) {
  const achado = typeof janela === 'string' ? janela.match(/^\s*(\d{1,2}):(\d{2})/) : null;
  if (!achado) {
    return null;
  }
  const horas = Number(achado[1]);
  const minutos = Number(achado[2]);
  return horas < 24 && minutos < 60 ? horas * 60 + minutos : null;
}

function comprimento(ordem, pontos) {
  let total = 0;
  for (let i = 1; i < ordem.length; i++) {
    total += haversineM(pontos[ordem[i - 1]], pontos[ordem[i]]);
  }
  return total;
}

function vizinhoMaisProximo(pontos) {
  const restantes = new Set(pontos.map((_, i) => i).slice(1));
  const ordem = [0];
  while (restantes.size > 0) {
    const atual = pontos[ordem[ordem.length - 1]];
    let melhor = null;
    let menor = Infinity;
    for (const i of restantes) {
      const distancia = haversineM(atual, pontos[i]);
      if (distancia < menor) {
        menor = distancia;
        melhor = i;
      }
    }
    ordem.push(melhor);
    restantes.delete(melhor);
  }
  return ordem;
}

/** 2-opt em caminho aberto: inverte trechos [i..j] (a origem na posição 0 nunca se move) enquanto encurtar. */
function doisOpt(ordem, pontos) {
  const d = (a, b) => haversineM(pontos[a], pontos[b]);
  const n = ordem.length;
  let melhorou = true;
  while (melhorou) {
    melhorou = false;
    for (let i = 1; i < n - 1; i++) {
      for (let j = i + 1; j < n; j++) {
        const antes = d(ordem[i - 1], ordem[i]) + (j < n - 1 ? d(ordem[j], ordem[j + 1]) : 0);
        const depois = d(ordem[i - 1], ordem[j]) + (j < n - 1 ? d(ordem[i], ordem[j + 1]) : 0);
        if (depois < antes - 1e-6) {
          ordem.splice(i, j - i + 1, ...ordem.slice(i, j + 1).reverse());
          melhorou = true;
        }
      }
    }
  }
  return ordem;
}

/** Aplica a regra das janelas descrita no topo do arquivo. Não altera o vetor recebido. */
function aplicarJanelas(ordemEntrada, pontos, inicios) {
  const ordem = [...ordemEntrada];
  let trocou = true;
  while (trocou) {
    trocou = false;
    for (let i = 1; i < ordem.length - 1; i++) {
      const a = inicios[ordem[i]];
      const b = inicios[ordem[i + 1]];
      if (a === null || b === null || b + DIFERENCA_MINIMA_JANELA_MIN > a) {
        continue;
      }
      const antes = comprimento(ordem, pontos);
      const trocada = [...ordem];
      [trocada[i], trocada[i + 1]] = [trocada[i + 1], trocada[i]];
      if (comprimento(trocada, pontos) <= antes * (1 + TOLERANCIA_CUSTO_JANELA)) {
        ordem[i] = trocada[i];
        ordem[i + 1] = trocada[i + 1];
        trocou = true;
      }
    }
  }
  return ordem;
}

function estimativa(ordem, pontos) {
  const distanciaM = Math.round(comprimento(ordem, pontos) * FATOR_SINUOSIDADE);
  return {distanciaM, duracaoS: Math.round(distanciaM / VELOCIDADE_MEDIA_MS)};
}

function mesmaOrdem(a, b) {
  return a.length === b.length && a.every((valor, i) => valor === b[i]);
}

function temCoordenadas(parada) {
  return Number.isFinite(parada?.latitude) && Number.isFinite(parada?.longitude);
}

function criarServicoOtimizacao({servicoRoteamento}) {
  /**
   * `paradas` na ordem atual: [{id, latitude?, longitude?, janela?}]. A primeira parada localizada é a origem
   * e fica no lugar. Devolve a nova ordem (só das paradas localizadas), os totais, a economia e como foi calculado.
   */
  async function otimizar(paradas) {
    if (paradas.length > MAXIMO_PARADAS) {
      throw erroServico(400, `Otimize no máximo ${MAXIMO_PARADAS} paradas por vez.`);
    }
    const localizadas = paradas.filter(temCoordenadas);
    const semCoordenadas = paradas.filter(parada => !temCoordenadas(parada)).map(parada => parada.id);
    if (localizadas.length < 2) {
      throw erroServico(422, 'Para otimizar, ao menos duas paradas precisam ter o endereço localizado no mapa.');
    }

    const pontos = localizadas.map(({latitude, longitude}) => ({latitude, longitude}));
    const inicios = localizadas.map(parada => inicioDaJanela(parada.janela));
    const original = pontos.map((_, i) => i);
    const avisos = [];
    if (semCoordenadas.length > 0) {
      avisos.push(`${semCoordenadas.length} parada(s) sem endereço localizado ficaram fora da otimização.`);
    }

    let ordem;
    let totais;
    let totaisOriginal;
    let metodo;
    try {
      if (typeof servicoRoteamento?.otimizarTrip !== 'function') {
        throw new Error('OSRM indisponível');
      }
      const trip = await servicoRoteamento.otimizarTrip(pontos);
      ordem = aplicarJanelas(trip.ordem, pontos, inicios);
      totais = mesmaOrdem(ordem, trip.ordem)
        ? {distanciaM: trip.distanciaM, duracaoS: trip.duracaoS}
        : await servicoRoteamento.consultarRota(ordem.map(i => pontos[i]));
      totaisOriginal = await servicoRoteamento.consultarRota(pontos);
      metodo = 'osrm';
    } catch {
      ordem = aplicarJanelas(doisOpt(vizinhoMaisProximo(pontos), pontos), pontos, inicios);
      totais = estimativa(ordem, pontos);
      totaisOriginal = estimativa(original, pontos);
      metodo = 'estimativa';
      avisos.push('O serviço de rotas não respondeu: a ordem foi calculada por distância em linha reta e os valores são estimativas.');
    }

    return {
      ordem: ordem.map(i => localizadas[i].id),
      semCoordenadas,
      mudou: !mesmaOrdem(ordem, original),
      distanciaM: totais.distanciaM,
      duracaoS: totais.duracaoS,
      distanciaOriginalM: totaisOriginal.distanciaM,
      duracaoOriginalS: totaisOriginal.duracaoS,
      economiaM: totaisOriginal.distanciaM - totais.distanciaM,
      metodo,
      aviso: avisos.length > 0 ? avisos.join(' ') : null,
    };
  }

  return {otimizar};
}

module.exports = {
  criarServicoOtimizacao,
  haversineM,
  inicioDaJanela,
  vizinhoMaisProximo,
  doisOpt,
  aplicarJanelas,
  MAXIMO_PARADAS,
};
