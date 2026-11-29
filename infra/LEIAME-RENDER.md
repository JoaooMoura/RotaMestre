# Publicar a API no Render (gratuito) e gerar o APK

1. Envie o repositório para o GitHub (o `render.yaml` fica na raiz).
2. No painel do Render: **New +** → **Blueprint** → conecte o repositório → branch `main` → **Apply**.
   O Render lê o `render.yaml`, cria o serviço `rotamestre-api` (plano Free) e gera o `JWT_SECRET` sozinho.
3. Aguarde o deploy ficar **Live** (a primeira vez leva alguns minutos). Teste no navegador:
   `https://<seu-servico>.onrender.com/api/health` → `{"status":"ok"}`.
4. Copie a URL do serviço (topo da página do serviço, `https://<seu-servico>.onrender.com`).
5. Em `src/configuracao.ts`, preencha `URL_PRODUCAO = 'https://<seu-servico>.onrender.com/api'` (com `/api` no fim, sem barra final).
6. Gere o APK de release (PowerShell, na raiz): `Remove-Item Env:NoDefaultCurrentDirectoryInExePath; cd android; .\gradlew.bat assembleRelease`.
   Saída: `android/app/build/outputs/apk/release/app-release.apk`.
   Se existirem `ROTAMESTRE_STORE_FILE`, `ROTAMESTRE_STORE_PASSWORD`, `ROTAMESTRE_KEY_ALIAS` e `ROTAMESTRE_KEY_PASSWORD` em `~/.gradle/gradle.properties`, o release é assinado com essa chave; senão, com a de debug.

## Limites do plano gratuito
- O serviço **dorme após ~15 min sem uso**; a primeira requisição depois disso leva ~30–60 s. Abra o `/api/health` antes de demonstrar.
- O disco é **efêmero**: a cada deploy/reinício o banco é recriado (contas demo + RT-001). Cadastros, comprovantes e posições se perdem.
- OSRM público: no máximo 1 requisição/s (o backend já espaça as chamadas com `OSRM_INTERVALO_MS=1000`), uso não comercial, sem garantia de disponibilidade.
- Mapa: OpenFreeMap; downloads offline limitados a 3.000 blocos/50 MB, 4 requisições paralelas e User-Agent próprio (já configurados).
