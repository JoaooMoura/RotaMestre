# RotaMestre

Aplicativo Android de **rotas e entregas** para motoristas e gestores de frota. Projeto acadêmico.

- Um único app, com dois tipos de conta: **motorista** e **gestor**.
- O backend (API + banco) roda em Node.js; a versão publicada fica no Render (plano gratuito): `https://rotamestre-api.onrender.com`.
- Tudo usa serviços gratuitos: Render, OpenFreeMap (mapa) e o servidor público do OSRM (rotas).

> O escopo original, as histórias de usuário e o backlog por sprint estão em [`docs/escopo-e-backlog.md`](docs/escopo-e-backlog.md) (documento histórico, com partes desatualizadas). Este README descreve o que existe **hoje**.

## Sumário

1. [O que é o RotaMestre](#1-o-que-é-o-rotamestre)
2. [Funcionalidades](#2-funcionalidades)
3. [Arquitetura](#3-arquitetura)
4. [Como rodar](#4-como-rodar)
5. [Gerar o APK de release](#5-gerar-o-apk-de-release)
6. [Contas de demonstração e a rota RT-001](#6-contas-de-demonstração-e-a-rota-rt-001)
7. [Limitações conhecidas](#7-limitações-conhecidas)
8. [Mapa de requisitos](#8-mapa-de-requisitos)

---

## 1. O que é o RotaMestre

O gestor cadastra rotas com paradas (coletas e entregas) e as atribui a um motorista. O motorista recebe a rota no celular, segue a navegação com instruções visuais e faladas, coleta a assinatura (e a foto) do recebedor em cada entrega e pode fazer tudo isso **sem internet**: a rota, o mapa e as assinaturas ficam guardados no aparelho e são enviados quando a conexão volta. O gestor acompanha a frota no mapa, conversa com os motoristas e recebe alertas de emergência.

**Objetivo do projeto:** entregar um MVP funcional e estável de um app de logística de última milha, com navegação, operação offline, comunicação em emergência, histórico de viagens, acessibilidade e cuidado com os dados pessoais.

## 2. Funcionalidades

### Motorista

- Cadastro (dados pessoais, CNH e veículo), login com e-mail e senha e opção "Manter conectado neste aparelho".
- Resumo do dia, central de notificações, consulta da rota e das paradas.
- Iniciar, pausar e retomar a rota; adicionar e remover paradas durante a pausa.
- Atualizar o status de cada parada (em andamento, entregue, não realizada).
- **Assinatura** do recebedor e **foto** do comprovante (câmera ou galeria, JPEG/PNG).
- **Mapa e navegação:** trajeto no mapa com as paradas, instruções visuais e faladas (voz do Android), recálculo ao sair da rota, alertas de aproximação, desvio e excesso de velocidade, previsão de chegada, limite de velocidade (quando o OpenStreetMap tem o dado).
- **Restrição de digitação em movimento:** acima de 8 km/h os campos de texto ficam bloqueados.
- **Modo condução:** tela simplificada (próxima parada, distância, tempo, "Ouvir instrução" e pânico) que liga sozinha acima de 8 km/h ou pelo interruptor no Perfil.

### Gestor

- Telas de gestão dentro do próprio app: criar rotas com paradas, atribuir e reatribuir a um motorista, ver os motoristas cadastrados.
- **Roteirização:** o gestor digita o **endereço**, o app sugere locais (geocodificação), mostra o escolhido num mapa de pré-visualização e, com **"Otimizar ordem"**, o servidor calcula a melhor sequência (caixeiro-viajante) e mostra a distância, o tempo e quantos km a nova ordem economiza; o gestor aceita ou descarta. Detalhes na seção [Roteirização](#roteirização-endereço--ordem--trajeto).
- **Frota no mapa:** motoristas com rota em andamento, o andamento das paradas e a última posição (marcada como desatualizada quando antiga).
- Conversa com cada motorista, contador de mensagens não lidas e faixa de **alerta de pânico** no topo.

### Offline

- Baixar a rota e o mapa da região (limites do OpenFreeMap: no máximo 3.000 blocos e 50 MB por download) e abrir a rota sem rede, mesmo sem entrar na conta.
- Coletar assinatura (e foto) sem internet: ficam no armazenamento cifrado e são enviadas sozinhas quando a conexão volta, sem duplicar (cada envio tem um identificador).
- Atualização da programação em segundo plano (só com "Manter conectado").

### Segurança

- Senha com bcrypt; sessão por JWT (HS256), com o papel conferido no servidor a cada requisição (nunca confiado no token).
- Cada papel só acessa o que lhe cabe (por exemplo, o motorista só altera a própria rota).
- Token, assinatura, foto, viagens e preferências ficam no **armazenamento cifrado** do aparelho (`react-native-encrypted-storage`). A senha nunca é guardada no aparelho.
- O release só aceita HTTPS (tráfego sem criptografia bloqueado no Android).
- A API nunca devolve senha, hash nem as imagens dos comprovantes.
- **Privacidade e dados** (Perfil): lista o que o app guarda, onde fica e para que serve; aviso de consentimento da localização no primeiro uso do motorista (sem o aceite o app não rastreia); botão "Apagar meus dados deste aparelho".

### Acessibilidade

- **Tamanho do texto** (Normal, Grande, Extra grande), guardado no aparelho, e respeito ao tamanho de fonte do sistema (limitado a 1,6x para o layout não quebrar).
- Rótulos e papéis de acessibilidade nos botões, campos, abas e selos; ícones decorativos escondidos do leitor de tela; mudanças importantes (mensagem enviada, pânico enviado, alerta guardado, assinatura guardada, erros) são anunciadas.
- Contraste mínimo de 4,5:1 conferido por teste; alvos de toque de 48 dp ou mais (64 dp no modo condução).

### Chat

- Uma conversa por motorista com o gestor: texto de 1 a 500 caracteres, envio da **localização** (com "Abrir no mapa") e **foto**.
- **Tempo real por WebSocket** (`ws` no backend, `wss://` em produção; `backend/src/chatTempoReal.js`, `src/servicos/socketChat.ts`). A conversa aberta conecta em `/api/chat/ws`; a primeira mensagem do cliente é `{tipo:'auth', token}` (o token não vai na URL) e uma conexão sem autenticação válida em 5 s é fechada. O servidor entrega a mensagem nova e o evento de leitura na hora, só ao motorista dono da conversa e aos gestores conectados. Enviar e carregar o histórico continuam sendo as rotas REST; o socket só entrega. Ping a cada 25 s derruba conexão morta.
- No app: o indicador "Conectado em tempo real" / "Reconectando…" (texto + ícone, anunciado pelo leitor de tela) mostra o estado. Se o socket cai, o app tenta de novo com espera crescente (1, 2, 4… até 30 s) e **volta à consulta de reserva (5 s)** até reconectar; ao reconectar faz uma consulta para recuperar o que passou. O socket é fechado em segundo plano e ao sair da conversa. O contador de não lidas continua por consulta (30 s).
- **Foto:** câmera ou galeria, comprimida no aparelho (JPEG, até 1024 px de lado, qualidade ~0,7, no máximo 400 KB), com pré-visualização "Confirmar envio"/"Cancelar"; toque na foto no balão para ampliar. Bloqueada acima de 8 km/h, como a digitação. O servidor valida o tipo (JPEG, 400) e o tamanho (413), guarda a imagem em coluna própria e a serve em `GET /api/chat/imagem/:id` só ao motorista dono e aos gestores; a listagem de mensagens não carrega os bytes.

### Pânico

- Botão vermelho sempre visível com a rota em andamento ou pausada. O toque inicia uma **contagem de 5 s com "Cancelar"**, para evitar toque acidental. Funciona mesmo em movimento.
- O alerta leva a posição e cria uma mensagem "ALERTA DE PÂNICO" na conversa. Sem internet, fica guardado no aparelho e é reenviado sozinho (sem duplicar).
- Depois do disparo: "Ligar para <contato>", "Ligar 190" e "Ligar 192" (a ligação não precisa de internet).
- **Contatos de emergência** (até 3), com cópia local para aparecerem sem internet.
- O gestor vê a faixa vermelha com o nome do motorista, a hora, "Ver no mapa" e "Marcar como atendido".

### Histórico e replay

- **Histórico** das viagens gravadas no aparelho (mais recentes primeiro) com rota, data, distância, duração e paradas concluídas; filtros por período (hoje, 7 dias, 30 dias, intervalo de datas), rota (nome ou código) e status (concluída ou interrompida).
- **Replay** do trajeto: mapa com a linha e um marcador que percorre o caminho, play/pausa, reiniciar, 1x/2x/4x, barra de tempo, hora e velocidade estimada do ponto. Sem mapa (sem internet e sem pacote baixado) mostra o trajeto numa tela simples.
- Tudo funciona sem internet. O trajeto **não vai para o servidor**.

### Roteirização (endereço → ordem → trajeto)

1. **Geocodificação** (`POST /api/geocodificar`, só o gestor): o texto do endereço (mínimo de 5 caracteres) vira até 5 candidatos `{rotulo, latitude, longitude}`. O backend consulta o **Nominatim** (`format=jsonv2`, `countrycodes=br`, `limit=5`) com o User-Agent `RotaMestre-Fatec/1.0 (projeto academico)` e, se ele falhar ou limitar (HTTP 429, timeout, erro de rede, resposta quebrada), usa o **Photon** como reserva, automaticamente. Se os dois falharem, a resposta é **503** com mensagem clara (nunca 500). Os resultados ficam num **cache SQLite** (endereço normalizado → candidatos; achados valem 30 dias, "não encontrado" 1 dia) e os pedidos à rede são espaçados em **1 por segundo**, como pede a política do Nominatim.
2. **Ao salvar a rota**, paradas com endereço e sem coordenadas são localizadas no servidor (primeiro candidato). Se não achar, a parada é salva sem coordenadas e o app avisa **"Endereço não localizado"**, com a opção de buscar o endereço de novo e escolher outro candidato. Se o serviço de mapas estiver fora do ar, o servidor tenta uma vez só e salva a rota do mesmo jeito. Coordenadas escolhidas pelo gestor são respeitadas; se o endereço mudar com as coordenadas antigas coladas, elas são descartadas e o endereço é localizado de novo. Só o salvamento do gestor localiza; o do motorista não faz chamadas externas.
3. **Otimização** (`POST /api/rotas/otimizar`, só o gestor): usa o serviço `trip` do OSRM (`source=first`, `roundtrip=false`), com a primeira parada localizada como origem fixa e sem voltar a ela. Se o `trip` falhar, a reserva própria usa distância em linha reta (haversine), vizinho mais próximo e 2-opt, e a resposta vem marcada como **estimativa**. Paradas sem coordenadas ficam fora e são listadas no aviso. A resposta traz a nova ordem, distância e duração totais e a economia em relação à ordem original.
4. **Janelas de horário:** a distância manda e a janela desempata. Se uma parada tem a janela começando pelo menos 30 minutos antes da parada que a precede, as duas trocam de lugar, desde que o caminho em linha reta aumente no máximo 10%. Paradas sem janela nunca são movidas por essa regra (explicada no cabeçalho de `backend/src/otimizacao.js`).
5. **Depois de salvar**, o trajeto completo é traçado no mapa do motorista pelo fluxo que já existia (`GET /api/rotas/:id/trajeto`), com recálculo e restrição de movimento como antes.

**Se o Render for bloqueado pelo Nominatim:** os servidores compartilhados podem receber 403/429 do Nominatim. O backend trata qualquer resposta que não seja 200 como falha e cai no Photon na mesma requisição, sem o app perceber; nada precisa ser configurado. Mesmo assim, o cache evita repetir pedidos.

## 3. Arquitetura

```mermaid
flowchart LR
  subgraph Celular["Celular Android (React Native)"]
    UI["Telas (src/telas)"] --> VM["ViewModels (src/viewmodels)"]
    VM --> SV["Serviços (src/servicos)"]
    SV --> ARM["Armazenamento cifrado<br/>(sessão, viagens, fila offline,<br/>preferências, aceite)"]
    SV --> MAPA["MapLibre<br/>(mapa e pacote offline)"]
    SV --> GPS["GPS, voz e<br/>serviço em primeiro plano"]
  end
  SV -- "HTTPS /api" --> API["API Node.js (backend/src)<br/>Render, plano gratuito"]
  API --> DB[("SQLite<br/>(node:sqlite)")]
  API -- "HTTPS, 1 requisição por segundo" --> OSRM["OSRM público<br/>(rotas, manobras e otimização)"]
  API -- "HTTPS, 1 requisição por segundo" --> GEO["Nominatim (Photon de reserva)<br/>(endereço para coordenadas)"]
  MAPA -- "HTTPS" --> OFM["OpenFreeMap<br/>(estilo liberty)"]
```

**App (React Native 0.87, TypeScript, só Android)**

- **MVVM + injeção de dependência:** a tela só desenha; a lógica fica em ViewModels (hooks em `src/viewmodels/`) que recebem os serviços por parâmetro (`ServicoOperacao`, `ServicoChat`, `ServicoPanico`...). Nos testes os serviços são trocados por falsos. As telas mais antigas (`TelaMotorista`, `TelaGestorSprint`) ainda concentram lógica de apresentação: é dívida técnica conhecida.
- `src/servicos/api.ts` é a única camada HTTP; anexa o JWT, converte falhas em `ErroApi` e trata o 401.
- Navegação sem biblioteca: cada tela principal tem um estado `fluxo` local.
- Regras puras e testáveis em arquivos próprios (`navegacao.ts`, `historico.ts`, `conducao.ts`, `panico.ts`, `privacidade.ts`...).

**Backend (Node.js 22.13 ou mais, sem framework)**

- `backend/src/server.js` (rotas e autorização), `database.js` (repositório sobre `node:sqlite`, com migrações no início), `autenticacao.js`, `roteamento.js` (OSRM), `geocodificacao.js` (Nominatim e Photon, com cache), `otimizacao.js` (ordem das paradas), `limites.js`, `validacao.js`.
- Configuração só por variáveis de ambiente (`JWT_SECRET`, `PORT`, `HOST`, `OSRM_URL`, `OSRM_INTERVALO_MS`, `GEOCODIFICACAO_INTERVALO_MS`, `GEOCODIFICACAO_DESLIGADA`, `NOMINATIM_URL`, `PHOTON_URL`, `ROTAMESTRE_SEED_DEMO`...); modelo em `backend/.env.example`.

**Serviços de terceiros (gratuitos)**

- **Render (plano gratuito):** hospeda a API. A configuração está no [`render.yaml`](render.yaml) e o passo a passo em [`infra/LEIAME-RENDER.md`](infra/LEIAME-RENDER.md).
- **OpenFreeMap:** estilo e blocos do mapa em produção (`https://tiles.openfreemap.org/styles/liberty`). O app se identifica com um User-Agent próprio e limita os downloads offline às regras do serviço (3.000 blocos, 50 MB, 4 requisições em paralelo).
- **OSRM público (`router.project-osrm.org`):** cálculo de trajeto e manobras. O backend espaça as chamadas em 1 por segundo e guarda o resultado em cache (por hash das coordenadas das paradas).
- **Nominatim (`nominatim.openstreetmap.org`) e Photon (`photon.komoot.io`):** geocodificação (endereço para coordenadas). Gratuitos, sem chave, sem garantia: no máximo 1 pedido por segundo, User-Agent identificável e cache dos resultados.
- **Em desenvolvimento** o mapa e o OSRM podem rodar localmente em Docker (`dev/mapas/`), a API em `127.0.0.1:3000` e o aparelho chega a ela por `adb reverse`.

## 4. Como rodar

Requisitos: Node 22.13 ou mais, Android SDK, um aparelho Android com depuração USB (ou emulador) e, só para o mapa local opcional, Docker.

### Backend local

```bash
cd backend
cp .env.example .env          # preencha JWT_SECRET (o arquivo mostra o comando para gerar)
npm install
ROTAMESTRE_SEED_DEMO=1 npm start   # cria as contas de demonstração e a rota RT-001
```

- A API sobe em `0.0.0.0:3000` (`PORT` e `HOST` mudam isso). Teste: `http://127.0.0.1:3000/api/health`.
- O banco fica em `backend/data/rotamestre.sqlite` (ignorado pelo git; pode apagar, ele é recriado).
- Sem `OSRM_URL` o backend procura o OSRM local em `127.0.0.1:5000`. Para usar o servidor público: `OSRM_URL=https://router.project-osrm.org OSRM_INTERVALO_MS=1000`.
- Sem o arquivo de limites de velocidade o app mostra o limite como "indisponível" (não precisa de nada para subir).
- Primeiro gestor sem o modo demo: `npm run criar-gestor -- "Nome" email` (pede a senha).

### App em modo debug

```bash
npm install
npm start                               # Metro, porta 8081
adb reverse tcp:3000 tcp:3000           # o aparelho enxerga a API local
adb reverse tcp:8081 tcp:8081           # e o Metro
npx react-native run-android --no-packager
```

- No PowerShell desta máquina, antes do build: `Remove-Item Env:NoDefaultCurrentDirectoryInExePath` (senão o `gradlew.bat` não é encontrado).
- Em debug, `src/configuracao.ts` usa a API local (`http://127.0.0.1:3000/api`) e o mapa local (`http://127.0.0.1:8080/...`, TileServer do `dev/mapas/`); sem ele o mapa fica em branco. Os túneis `adb reverse` se perdem quando o cabo é reconectado.
- **Simulador de GPS** (botões Andar, Parar, Desviar e Sem sinal), também no **release**, para demonstrar em local sem GPS: **Perfil → "Simulador de GPS (demonstração)"** ou o painel do mapa. Vem desligado; sem ligar, o app usa o GPS real. Ligado, alimenta tudo (restrição de movimento, modo condução, frota do gestor, trajeto gravado); ao abrir o mapa, passa a seguir o trajeto real da rota. Os números do ensaio (leituras, intervalo médio) só aparecem em debug. Alternativa pelo PC: `node dev/simular-motorista.js --api https://rotamestre-api.onrender.com`.
- Mapa e rotas locais (opcional): veja [`dev/mapas/LEIAME.md`](dev/mapas/LEIAME.md).

### Testes

```bash
npm test                  # app: Jest + React Native Testing Library
cd backend && npm test    # backend: node:test
npx tsc --noEmit          # tipos
npm run lint              # ESLint
```

- Os testes ficam em `__tests__/` e `backend/test/` e rodam a partir de um clone limpo, sem `.env`, banco nem a pasta `dev/mapas/dados`. Os poucos testes que dependem desses arquivos locais (dados de mapa gerados e OSRM em execução) são **pulados** com o motivo no nome.
- Suíte completa e uma suíte só: `npx jest __tests__/chat.test.tsx`; um teste: `npx jest -t "nome do teste"`.

## 5. Gerar o APK de release

1. Confirme em [`src/configuracao.ts`](src/configuracao.ts): `URL_PRODUCAO` (URL da API **com `/api` e sem barra no final**, por exemplo `https://rotamestre-api.onrender.com/api`) e `URL_ESTILO_PRODUCAO` (estilo do OpenFreeMap). O release só aceita `https://`; sem `URL_PRODUCAO` o app falha de propósito ao abrir.
2. No PowerShell, na raiz:

```powershell
Remove-Item Env:NoDefaultCurrentDirectoryInExePath
cd android
.\gradlew.bat assembleRelease
```

3. Saída: `android/app/build/outputs/apk/release/app-release.apk` (cerca de 100 MB, com as 4 arquiteturas). Instale com `adb install -r`.
4. **Assinatura:** se as propriedades `ROTAMESTRE_STORE_FILE`, `ROTAMESTRE_STORE_PASSWORD`, `ROTAMESTRE_KEY_ALIAS` e `ROTAMESTRE_KEY_PASSWORD` existirem em `~/.gradle/gradle.properties`, o release usa essa chave; senão usa a chave de debug (serve para instalar e demonstrar). Chaves (`*.keystore`, `*.jks`) e `keystore.properties` nunca vão para o git.
5. O APK de release **não precisa de cabo, de Metro nem do PC ligado**: fala com a API no Render e com o OpenFreeMap.

## 6. Contas de demonstração e a rota RT-001

Com `ROTAMESTRE_SEED_DEMO=1` (já ligado no `render.yaml`) o backend cria:

| Papel | E-mail | Senha |
| :--- | :--- | :--- |
| Gestor | `gestor@rotamestre.com` | `123` |
| Motorista | `motorista@rotamestre.com` | `123` |

- Depois do login o app pede um **código de 6 dígitos: digite quaisquer seis números** (a confirmação por e-mail é simulada).
- **Rota RT-001 — "Entregas Vale do Paraíba"**, atribuída ao motorista de demonstração, com 3 paradas em cidades do Vale do Paraíba: Mercado Bom Preço (São José dos Campos), Distribuidora Vale (Taubaté) e Farmácia São Lucas (Caçapava). Só ela e as rotas enviadas pela API têm coordenadas, então só elas têm trajeto no mapa.
- No Render gratuito o banco é recriado a cada reinício: as contas e a RT-001 voltam sozinhas, mas o que foi criado depois se perde.
- **Não habilite o modo demo em um servidor com dados reais.**

## 7. Limitações conhecidas

- **Banco do Render (plano gratuito) é efêmero:** o disco é recriado após cada deploy e depois de inatividade; cadastros, mensagens, alertas e comprovantes enviados se perdem. É adequado para demonstração, não para dados reais.
- **Cold start de cerca de 1 minuto:** o serviço dorme depois de ~15 minutos sem uso e a primeira chamada depois disso demora (em uma medição nossa levou 12 s; pode levar cerca de 1 minuto). Abra `/api/health` antes de uma demonstração.
- **O gestor não vê a assinatura nem a foto das entregas** (a API só informa quem recebeu e quando) **nem o trajeto percorrido pelo motorista**: o histórico e o replay existem só no aparelho do motorista. O gestor vê apenas a última posição, e só com a rota em andamento.
- **"Esqueci minha senha" e o código de confirmação do login são simulados:** nenhum e-mail é enviado; qualquer código de 6 dígitos vale.
- **"Verificar presença" é confirmação manual:** a tela não compara com o GPS do destino (diz isso na própria tela).
- **Previsão de chegada (ETA) sem trânsito:** vem da distância pelas vias e da velocidade média do trajeto, mais 3 minutos de serviço por parada.
- **Geocodificação e otimização dependem de serviços públicos sem garantia (Nominatim, Photon e OSRM):** limite de 1 pedido por segundo (várias paradas novas levam alguns segundos para ser localizadas), uso não comercial e possibilidade de lentidão, bloqueio de IP ou mudança de regras. Se o Nominatim falhar o backend usa o Photon; se os dois falharem a API responde 503 e a rota é salva mesmo assim.
- **A cobertura é a do OpenStreetMap:** endereços novos, números de porta ou loteamentos recentes podem não existir no mapa e o primeiro candidato pode ser um local de outro bairro. O app mostra a sugestão no mapa antes de adicionar a parada; se o endereço não for localizado, a parada fica **sem coordenadas**, não entra na otimização nem no trajeto e aparece com o aviso "Endereço não localizado" até o gestor escolher outro candidato.
- **A otimização é uma sugestão:** a primeira parada é a origem e fica no lugar, a rota não volta a ela, as janelas de horário só desempatam (regra na seção Roteirização) e o resultado não considera trânsito, restrições de veículo nem a capacidade de carga. Sem o OSRM, a reserva em linha reta devolve valores estimados, e o app diz isso na tela.
- **OSRM e OpenFreeMap são públicos, sem garantia:** podem ficar lentos, indisponíveis ou mudar as regras. O OSRM público pede no máximo 1 requisição por segundo e uso não comercial; o app mostra mensagem clara quando o cálculo de rota falha.
- **Pânico sem e-mail nem SMS:** o alerta aparece para o gestor dentro do app (e só enquanto o app dele consulta a API, a cada 10 s, em primeiro plano). Os contatos de emergência servem para ligar; nenhuma mensagem é enviada a eles.
- **Sem notificações push:** o motorista só vê a programação nova ao abrir o app ou pela atualização em segundo plano.
- **Chat em tempo real depende de o socket conectar:** atrás de proxy que bloqueie WebSocket o app cai na consulta de reserva (5 s). O token é conferido só ao conectar e a conexão cai quando ele vence. No plano gratuito do Render o serviço dorme, então o primeiro socket depois da pausa demora (o app reconecta sozinho). Não há notificação push: sem a conversa aberta o selo só atualiza a cada 30 s.
- **Fotos do chat:** só JPEG de até 400 KB por mensagem e sem legenda; a imagem fica no banco do servidor (efêmero no Render gratuito). A tela do gestor mostra as fotos, mas a ampliação é simples (sem zoom por gesto).
- **TalkBack real não foi testado:** a acessibilidade foi conferida por testes automatizados e por uma varredura da árvore de acessibilidade em algumas telas (Hoje, Central e Perfil), não com o leitor de tela ligado.
- Só Android. Uma conta de gestor não rastreia localização.

## 8. Mapa de requisitos

Legenda: **Implementado**, **Parcial** (faz parte do pedido) ou **Simulado** (a tela existe, o efeito real não). As histórias e a numeração vêm do backlog em [`docs/escopo-e-backlog.md`](docs/escopo-e-backlog.md). "Onde" são os principais arquivos.

### Acesso e perfis

| US | Situação | Onde |
| :--- | :--- | :--- |
| US02.01 Cadastrar motorista e veículo | Implementado | `src/telas/TelaAutenticacao.tsx`, `src/validacao.ts`, `backend/src/validacao.js`, `POST /api/motoristas` |
| US02.02 Entrar e manter a sessão | Implementado | `src/viewmodels/SessaoViewModel.tsx`, `src/servicos/armazenamentoSessao.ts`, `backend/src/autenticacao.js` |
| US02.03 Recuperar a senha por e-mail | **Simulado** | `src/telas/TelaAutenticacao.tsx` |
| US02.04 Confirmar acesso por código de e-mail | **Simulado** | `src/viewmodels/SessaoViewModel.tsx` |
| US02.05 Separar acesso de gestor e motorista | Implementado | `backend/src/server.js` (`exigirUsuario`), `src/telas/TelaGestorSprint.tsx`, `src/telas/TelaMotorista.tsx` |

### Gestão da frota

| US | Situação | Onde |
| :--- | :--- | :--- |
| US03.01 Telas de gestão da frota no app | Implementado | `src/telas/TelaGestorSprint.tsx` |
| US03.02 Atribuir rota a um motorista | Implementado | `src/telas/TelaGestorSprint.tsx`, `PUT /api/rotas/:id` |
| US03.03 Reatribuir rota | Implementado | `src/telas/TelaGestorSprint.tsx` |
| US03.04 Acompanhar a frota no mapa | Implementado | `src/telas/TelaFrota.tsx`, `src/viewmodels/FrotaViewModel.ts`, `src/viewmodels/compartilhamentoDePosicao.ts`, `GET /api/frota`, `PUT /api/localizacao` |
| US03.05 Push de atribuições e alterações | **Não implementado** | — (a programação é atualizada ao abrir o app e em segundo plano: `src/viewmodels/AtualizacaoViewModel.tsx`) |
| US03.06 Resumo diário | Implementado | `src/telas/TelaMotorista.tsx` (aba Hoje) |

### Planejamento e execução da rota

| US | Situação | Onde |
| :--- | :--- | :--- |
| US04.01 Cadastrar a programação de uma rota | Implementado (endereços localizados pela geocodificação) | `src/telas/TelaGestorSprint.tsx`, `src/componentesRoteirizacao.tsx`, `backend/src/server.js`, `backend/src/geocodificacao.js` |
| US04.02 Otimizar paradas | Implementado (OSRM `trip`, reserva em linha reta, janelas como desempate) | `backend/src/otimizacao.js`, `src/viewmodels/RoteirizacaoViewModel.ts`, `src/telas/TelaGestorSprint.tsx` |
| US04.03 Adicionar parada na execução | Implementado | `src/telas/TelaMotorista.tsx` |
| US04.04 Pausar e retomar a rota | Implementado | `src/telas/TelaMotorista.tsx` |
| US04.05 Ajustar paradas com a rota pausada | Implementado | `src/telas/TelaMotorista.tsx` |
| US07.01 Consultar paradas e atualizar status | Implementado | `src/telas/TelaMotorista.tsx`, `src/componentes.tsx` |
| US07.02 Verificar presença no destino | **Simulado** (só visual) | `src/telas/TelaMotorista.tsx` (tela "Verificar presença") |
| US07.03 Coletar a assinatura | Implementado | `src/telas/TelaMotorista.tsx`, `backend/src/database.js` (`comprovantes`) |
| US07.04 Anexar foto do comprovante | Implementado | `src/telas/TelaMotorista.tsx` |

### Mapa, navegação e localização

| US | Situação | Onde |
| :--- | :--- | :--- |
| US05.01 Trajeto no mapa | Implementado | `src/telas/TelaMapa.tsx`, `src/viewmodels/MapaViewModel.ts`, `backend/src/roteamento.js`, `GET /api/rotas/:id/trajeto` |
| US05.02 Instruções visuais e de voz | Implementado | `src/navegacao.ts`, `src/instrucoes.ts`, `src/viewmodels/guiaDeNavegacao.ts`, `src/servicos/servicoVoz.ts` |
| US05.03 Localização durante a viagem | Implementado | `src/localizacao.ts`, `src/viewmodels/rastreamentoLocalizacao.ts`, `src/servicos/primeiroPlano.ts` |
| US05.04 Recalcular após desvio | Implementado | `src/viewmodels/NavegacaoViewModel.tsx`, `POST /api/rotas/:id/recalcular` |
| US05.05 Alertas de navegação | Implementado | `src/alertas.ts`, `src/servicos/servicoAlerta.ts`, `backend/src/limites.js` |
| US05.06 Restringir digitação em movimento | Implementado | `src/localizacao.ts` (`proximaRestricao`), `src/componentesLocalizacao.tsx` |
| US05.07 Previsão de chegada | Implementado (sem trânsito) | `src/previsao.ts` |

### Offline

| US | Situação | Onde |
| :--- | :--- | :--- |
| US06.01 Baixar rota e mapa | Implementado | `src/viewmodels/OfflineViewModel.tsx`, `src/offline.ts`, `src/servicos/servicoMapaOffline.ts` |
| US06.02 Consultar rota baixada sem rede | Implementado | `src/viewmodels/AppViewModel.ts`, `src/telas/TelaAutenticacao.tsx` |
| US06.03 Guardar assinatura offline | Implementado | `src/servicos/armazenamentoOffline.ts`, `src/viewmodels/OfflineViewModel.tsx` |
| US06.04 Sincronizar ao reconectar | Implementado | `src/sincronizacao.ts`, `backend/src/database.js` (`envios_comprovante`) |
| US06.05 Atualização em segundo plano | Implementado (só com "Manter conectado") | `src/viewmodels/AtualizacaoViewModel.tsx`, `src/servicos/agendadorDeAtualizacao.ts` |

### Comunicação e emergência

| US | Situação | Onde |
| :--- | :--- | :--- |
| US08.01 Mensagens de texto com a central | Implementado | `src/chat.ts`, `src/viewmodels/ChatViewModel.ts`, `src/telas/TelaChat.tsx`, `GET/POST /api/chat` |
| US08.02 Fotos e localização no chat | Implementado, em tempo real por WebSocket | `src/telas/TelaChat.tsx`, `src/servicos/socketChat.ts`, `src/servicos/fotoDoChat.ts`, `backend/src/chatTempoReal.js`, `GET /api/chat/imagem/:id` |
| US08.03 Botão de pânico | Implementado (alerta no app, sem e-mail/SMS) | `src/panico.ts`, `src/viewmodels/PanicoViewModel.ts`, `src/componentesPanico.tsx`, `src/viewmodels/AlertasDePanicoViewModel.ts`, `POST/GET /api/panico` |
| US08.04 Contatos de emergência | Implementado (para ligar; sem e-mail) | `src/viewmodels/ContatosViewModel.ts`, `src/telas/TelaContatosEmergencia.tsx`, `/api/contatos-emergencia` |

### Histórico, condução e acessibilidade

| US | Situação | Onde |
| :--- | :--- | :--- |
| US09.01 Histórico de viagens com filtros | Implementado | `src/historico.ts`, `src/viewmodels/HistoricoViewModel.ts`, `src/telas/TelaViagens.tsx` |
| US09.02 Registrar e reproduzir o trajeto | Implementado | `src/viewmodels/registroDeViagem.ts`, `src/viagens.ts`, `src/telas/TelaReproducao.tsx`, `src/componentesReplay.tsx` |
| US11.01 Interface adequada à condução | Implementado | `src/conducao.ts`, `src/viewmodels/ConducaoViewModel.ts`, `src/telas/TelaConducao.tsx` |
| US11.02 TalkBack e fontes ajustáveis | Implementado (TalkBack real não testado) | `src/preferencias.ts`, `src/texto.tsx`, `src/icone.tsx`, `src/acessibilidade.tsx`, `src/componentesAcessibilidade.tsx` |

### US12 — testes, documentação e proteção de dados

| Item | Situação | Onde |
| :--- | :--- | :--- |
| Testes versionados e rodando de um clone limpo | Implementado | `__tests__/`, `__mocks__/`, `backend/test/`, `jest.config.js` |
| Tela "Privacidade e dados" | Implementado | `src/privacidade.ts`, `src/telas/TelaPrivacidade.tsx` |
| Consentimento da localização no primeiro uso do motorista | Implementado | `src/viewmodels/ConsentimentoViewModel.tsx`, `src/telas/TelaConsentimento.tsx`, `src/servicos/armazenamentoConsentimento.ts`, `App.tsx` |
| "Apagar meus dados deste aparelho" | Implementado | `src/viewmodels/ApagarDadosViewModel.ts`, `src/viewmodels/OfflineViewModel.tsx` (`apagarTudo`) |
| Senha, token e assinatura no armazenamento cifrado; sem `console.log` de dados | Implementado e testado | `__tests__/protecaoDeDados.test.ts`, `backend/test/privacidade.test.js` |
| Publicação gratuita na nuvem | Implementado | `render.yaml`, `infra/LEIAME-RENDER.md` |

Itens do backlog que **não** foram implementados: US03.05 (push), pequenas atualizações OTA (HU12.05) e o restante do backlog pós-MVP.
