# LOCALIZA+ v1.10.13 — Ambiente Isolado para Homologação Firestore (Etapas 2.1.5 / 2.1.6)

> **Aviso de Status:** A existência desta documentação e dos scripts isolados representa **preparação técnica de ambiente**, **NÃO** homologação concluída da Etapa 1. A homologação só ocorre após execução real e integral dos **156 cenários** no Cloud Firestore Emulator sem falhas nem regressões.

## 1. Arquitetura de Isolamento

- **Configuração dedicada:** `firebase.homologation.emulator.json` (preservando `firebase.json` intacto para metadados de publicação).
- **Portas loopback isoladas (sem dependência da porta `8080`):**
  - Cloud Firestore Emulator: `127.0.0.1:18080`
  - Emulator Hub: `127.0.0.1:14400`
  - Emulator UI: desabilitada (`ui.enabled = false`)
  - `singleProjectMode: false` (permite múltiplos `projectId` sintéticos na mesma instância local)
- **Identificadores estritamente sintéticos:**
  - CLI `--project demo-localiza-homologation`
  - Suítes: `demo-localiza-homologation`, `localiza-plus-emulator-test`, `localiza-etapa33-homolog`, `localiza-deletion-emulator-test`, `localiza-etapa12-homolog`
- **Bloqueio fail-closed em código (`src/lib/firestoreEmulatorTestHelper.ts`):**
  - Rejeita hosts diferentes de `127.0.0.1` e `localhost` (inclusive `0.0.0.0` e IPs externos).
  - Rejeita o projeto de produção (`gen-lang-client-0490390966`) e o banco nomeado (`ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1`), inclusive via `GCLOUD_PROJECT`, `GOOGLE_CLOUD_PROJECT`, `CLOUDSDK_CORE_PROJECT`, `GOOGLE_CLOUD_QUOTA_PROJECT`, `FIRESTORE_DATABASE_ID` e `FIREBASE_CONFIG`.
  - Valida assinatura HTTP/REST real do Emulator e rejeita respostas `text/html` (como servidores web na porta `8080`), sem atalho de confiança cega pelo Hub.
- **Sanitização e portabilidade Windows/Linux (`scripts/homologation/run-firestore-emulator-homologation.mjs`):**
  - Remove `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_TOKEN`, `GCLOUD_PROJECT`, `GOOGLE_CLOUD_PROJECT`, `CLOUDSDK_CORE_PROJECT`, `CLOUDSDK_PROJECT`, `GOOGLE_CLOUD_QUOTA_PROJECT`, `FIREBASE_CONFIG`, `FIREBASE_DATABASE_EMULATOR_HOST`, `FIREBASE_STORAGE_EMULATOR_HOST`, `CLOUD_STORAGE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST`, `FIRESTORE_EMULATOR_HOST`, `FIREBASE_EMULATOR_HUB`, `CLOUD_RUNTIME_CONFIG` e `FIRESTORE_DATABASE_ID` antes de iniciar o processo filho, além de fixar `METADATA_SERVER_DETECTION=none` e `GCLOUD_PROJECT=demo-localiza-homologation`.
  - Respeita `FIREBASE_EMULATORS_PATH` (ou padrão `~/.cache/firebase/emulators` / `%USERPROFILE%\.cache\firebase\emulators`) na detecção do cache do Emulator.
  - Executa diretamente `node ./node_modules/firebase-tools/lib/bin/firebase.js` via `process.execPath` (evitando falhas de `npx.cmd` / `EINVAL` no Windows e mantendo comportamento idêntico no Linux).

## 2. Pré-requisitos da Estação Externa de Homologação (Windows ou Linux)

1. **Java (JDK 17 ou JDK 21 — recomendado OpenJDK 21 LTS):**
   ```bash
   java -version
   ```
2. **Dependências Node do projeto (`node 22.x`, `firebase-tools@15.34.2`, `@firebase/rules-unit-testing@5.0.2`):**
   ```bash
   npm ci --ignore-scripts
   ```
3. **Cache do Cloud Firestore Emulator (`cloud-firestore-emulator-v1.22.0.jar`):**
   Em estação com acesso controlado ao registro do Firebase (`storage.googleapis.com`), baixar previamente:
   - Linux / macOS:
     ```bash
     npx firebase setup:emulators:firestore
     ```
   - Windows (PowerShell / CMD) ou caminho customizado via `FIREBASE_EMULATORS_PATH`:
     ```powershell
     node .\node_modules\firebase-tools\lib\bin\firebase.js setup:emulators:firestore
     ```
4. **Verificar prontidão sem iniciar nem tocar produção:**
   ```bash
   npm run test:emulator:check
   ```

## 3. Execução Isolada Completa (Startup + 186 Testes + Teardown Automático)

Quando `npm run test:emulator:check` retornar `"readyToExecute": true`:

```bash
npm run test:emulator:isolated
```

Esse comando executa internamente via `process.execPath`:
```bash
node ./node_modules/firebase-tools/lib/bin/firebase.js emulators:exec --only firestore --config firebase.homologation.emulator.json --project demo-localiza-homologation "npm run test:emulator"
```

Isso garante inicialização limpa em `127.0.0.1:18080` (Hub em `127.0.0.1:14400`), execução das **5 suítes** (`30` unitários + `156` testes de Emulator = `186` testes) e encerramento automático do processo Java ao término.

## 4. Baselines de Regras Avaliadas

- **4 suítes avaliam `firestore.rules` atual** (`FIRESTORE_RULES_PATH || "firestore.rules"`):
  - `src/__tests__/claimsRulesHomologation.test.ts` (30 unitários + 60 Emulator)
  - `src/lib/firestoreRules.emulator.test.ts` (74 Emulator)
  - `src/lib/catalogDeletion.emulator.test.ts` (7 Emulator)
  - `src/lib/etapa12PrivacyAndAccess.emulator.test.ts` (5 Emulator)
- **1 suíte avalia intencionalmente a baseline reconstruída da Etapa 33** (`ETAPA33_RULES_PATH || "scripts/audit/candidates/etapa33-reconstrucao/firestore.rules"`):
  - `src/lib/etapa33RulesReconstruction.emulator.test.ts` (10 Emulator)
  - Para validar também a suíte da Etapa 33 contra `firestore.rules` raiz em execução comparativa, pode-se passar `ETAPA33_RULES_PATH=firestore.rules`.
