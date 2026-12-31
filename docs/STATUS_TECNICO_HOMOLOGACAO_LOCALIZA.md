# STATUS TÉCNICO DE CONSOLIDAÇÃO E HOMOLOGAÇÃO — LOCALIZA+

> **Declaração Explícita de Status:** **A HOMOLOGAÇÃO DA ETAPA 1 PERMANECE PENDENTE (NÃO HOMOLOGADA).**  
> Os **156 cenários** do Cloud Firestore Emulator permanecem **IGNORADOS** neste ambiente por ausência de JDK 17/21 e do binário em cache do Emulator. Testes ignorados **nunca** são contabilizados como aprovados, e nenhuma operação em produção ou alteração de `firestore.rules` foi realizada.

---

## 1. Identificação da Versão

- **Sistema:** LOCALIZA+ — Sistema Institucional de Achados e Perdidos (IFPR Campus Ivaiporã)
- **Versão consolidada:** `v1.10.13` (`package.json`, `src/data/versionsData.ts`)
- **Etapa atual:** Etapa 2.1.7 — Consolidação Técnica e Preparação para Homologação Final
- **Data de referência da consolidação:** 31/12/2026
- **Runtime e ferramentas verificadas no workspace:**
  - Node.js: `v22.24.0`
  - TypeScript: `~5.8.2`
  - Vitest: `^4.1.10`
  - `firebase-tools`: `^15.34.2` (`node_modules/firebase-tools/lib/bin/firebase.js`)
  - `@firebase/rules-unit-testing`: `5.0.2`
- **Alvos de produção (estritamente preservados, sem acesso ou escrita):**
  - Projeto Firebase: `gen-lang-client-0490390966`
  - Banco Cloud Firestore nomeado: `ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1`

---

## 2. Histórico das Etapas 2.1.3 a 2.1.7

| Etapa | Escopo Realizado | Registro Factual / Evidência |
| :--- | :--- | :--- |
| **Etapa 2.1.3** | Organização explícita da execução automatizada em `vitest.config.ts` e `package.json`, separando suítes Vitest (`npm test`), scripts independentes `node:test` (`npm run test:audit`) e atalho das suítes do Emulator (`npm run test:emulator`) sem excluir testes nem enfraquecer asserções. | Vitest encerrado com `97 passed \| 4 skipped (101)` arquivos e `1.548 passed \| 156 skipped (1.704)` testes; `node:test` com `70` aprovados, `3` ignorados e `1` falha preservada em `E30-09`. |
| **Etapa 2.1.4** | Investigação técnica das pendências sem mascaramento: análise da trava histórica `E30-09` (comparação do SHA-256 `2f2a2ffc...` da Etapa 21 frente às regras atuais `3419bf83...`, sem arquivo histórico nem `.git` no workspace) e levantamento dos pré-requisitos dos 156 testes do Firestore Emulator (JDK 17/21, cache `.jar` e dependência da porta `8080`). | Falha `E30-09` preservada integralmente; bloqueios ambientais dos 156 testes do Emulator diagnosticados sem falsear resultados. |
| **Etapa 2.1.5** | Construção do ambiente isolado de homologação local sem dependência da porta `8080`: `firebase.homologation.emulator.json` (`127.0.0.1:18080` e Hub `127.0.0.1:14400`, `ui.enabled: false`, `singleProjectMode: false`), helper `src/lib/firestoreEmulatorTestHelper.ts`, orquestrador `scripts/homologation/run-firestore-emulator-homologation.mjs`, scripts `test:emulator:check` / `test:emulator:isolated`, alinhamento das 5 suítes do Emulator, `docs/HOMOLOGACAO_FIRESTORE_EMULATOR.md` e suíte `src/lib/etapa215EmulatorIsolation.test.ts` (5 testes). | Infraestrutura isolada com bloqueio *fail-closed* contra host não-loopback e contra projeto/banco de produção; Etapa 1 mantida `NÃO HOMOLOGADA`. |
| **Etapa 2.1.6** | Auditoria técnica independente e endurecimento da infraestrutura da Etapa 2.1.5: invocação direta de `node_modules/firebase-tools/lib/bin/firebase.js` via `process.execPath` (portabilidade Windows e Linux sem `npx`), suporte a `FIREBASE_EMULATORS_PATH`, sanitização expandida de variáveis GCP/Firestore e rejeição *fail-closed* de flags inválidas, eliminação do atalho positivo pelo Hub em `verifyCloudFirestoreEmulatorHandshake()`, extração de `buildUserStatusTransitionData` para `src/lib/accountStatusUtils.ts` removendo a inicialização implícita de `firebaseInit.ts` em 2 suítes do Emulator, e ampliação de `etapa215EmulatorIsolation.test.ts` para `9/9` testes. | `npm test` elevado para `98 passed \| 4 skipped (102)` arquivos e `1.557 passed \| 156 skipped (1.713)` testes; `tsc --noEmit` e `npm run build` aprovados; Etapa 1 mantida `NÃO HOMOLOGADA`. |
| **Etapa 2.1.7** | Consolidação técnica do inventário completo de testes, auditoria de consistência da documentação existente (`docs/HOMOLOGACAO_FIRESTORE_EMULATOR.md`, `docs/ENTREGA_PROFESSOR_APS.md` e `src/data/versionsData.ts`) sem reescrita de históricos anteriores, verificação de hashes SHA-256 e criação deste documento centralizado. | Consolidação documental e revalidação integral de `npm test`, `npm run test:emulator:check`, `npm run test:audit`, `npx tsc --noEmit` e `npm run build`. |

---

## 3. Estado Atual dos Testes

### 3.1 Suítes Vitest (`npm test` / `npx vitest run`)

- **Arquivos de teste:** `98` aprovados | `0` falhos | `4` ignorados (**total: `102`**)
- **Casos de teste:** `1.557` aprovados | `0` falhos | `156` ignorados (**total: `1.713`**)
- **Observação:** Os `4` arquivos totalmente ignorados e `60` dos `90` casos de `src/__tests__/claimsRulesHomologation.test.ts` compõem exatamente os **156 testes do Cloud Firestore Emulator** aguardando estação com JDK 17/21 e binário em cache.

### 3.2 Scripts Independentes de Auditoria (`node:test` — `npm run test:audit`)

Execução agregada de `npm run test:audit`: **`74` testes totais | `70` aprovados | `1` falho (`E30-09`) | `3` ignorados | código de saída `1`**.

| Script `package.json` | Arquivo | Aprovados | Falhos | Ignorados | Total | Saída |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `npm run test:audit:users` | `scripts/audit/audit-users-readonly.test.mjs` | 15 | 0 | 0 | 15 | `0` |
| `npm run test:audit:summary` | `scripts/audit/validate-audit-summary.test.mjs` | 25 | 0 | 0 | 25 | `0` |
| `npm run test:audit:e28` | `scripts/audit/candidates/etapa28/etapa28-security.test.mjs` | 11 | 0 | 0 | 11 | `0` |
| `npm run test:audit:e29` | `scripts/audit/candidates/etapa29/etapa29-audit.test.mjs` | 10 | 0 | 1 | 11 | `0` |
| `npm run test:audit:e30` | `scripts/audit/candidates/etapa30/etapa30-consolidated.test.mjs` | 9 | 1 (`E30-09`) | 2 (`E30-EXT-01`, `E30-EXT-02`) | 12 | `1` |

### 3.3 TypeScript e Build

- **`npx tsc --noEmit`:** **Aprovado** (`exit 0`, zero erros de tipagem).
- **`npm run build` (`vite build && esbuild server.ts ...`):** **Aprovado** (`exit 0`, artefatos frontend e `dist/server.cjs` compilados sem erros).

### 3.4 Estado das Cinco Suítes do Cloud Firestore Emulator (`npm run test:emulator`)

Execução isolada sem Emulator ativo (`1` arquivo aprovado com parte unitária | `4` arquivos ignorados | `30` aprovados | `156` ignorados | total `186`):

| Suíte | Baseline Avaliada | Unitários Aprovados | Emulator Ignorados | Total |
| :--- | :--- | :---: | :---: | :---: |
| `src/__tests__/claimsRulesHomologation.test.ts` | `firestore.rules` | 30 | 60 | 90 |
| `src/lib/firestoreRules.emulator.test.ts` | `firestore.rules` | 0 | 74 | 74 |
| `src/lib/etapa33RulesReconstruction.emulator.test.ts` | `scripts/audit/candidates/etapa33-reconstrucao/firestore.rules` | 0 | 10 | 10 |
| `src/lib/catalogDeletion.emulator.test.ts` | `firestore.rules` | 0 | 7 | 7 |
| `src/lib/etapa12PrivacyAndAccess.emulator.test.ts` | `firestore.rules` | 0 | 5 | 5 |
| **Total do conjunto Emulator** | — | **30** | **156** | **186** |

### 3.5 Estado da Infraestrutura Isolada (`npm run test:emulator:check`)

- **Modo de diagnóstico:** `auditRevision: "ETAPA_2_1_6"`, `syntheticProjectId: "demo-localiza-homologation"`.
- **Portas configuradas:** `127.0.0.1:18080` (Firestore, `AVAILABLE`) e `127.0.0.1:14400` (Hub, `AVAILABLE`); porta legada `8080` ocupada no ambiente (`legacy8080Occupied: true`, sem impacto).
- **Status atual neste ambiente (`readyToExecute: false`):**
  1. `JDK 17/21 ausente: java não encontrado no PATH`
  2. `Binário do Cloud Firestore Emulator ausente no cache (/home/appuser/.cache/firebase/emulators)`
- **Comportamento *fail-closed* validado:** `npm run test:emulator:isolated` aborta com código `2` sem abrir conexão com serviços remotos nem alterar produção.

### 3.6 Auditoria de Consistência da Documentação Existente

- **`docs/HOMOLOGACAO_FIRESTORE_EMULATOR.md`:** Consistente com as Etapas 2.1.5 e 2.1.6; registra explicitamente que a preparação de ambiente **não** equivale à homologação concluída da Etapa 1, exibe comandos atualizados para Windows e Linux (`node ./node_modules/firebase-tools/lib/bin/firebase.js`), documenta `FIREBASE_EMULATORS_PATH`, portas `18080`/`14400` e as baselines corretas das 5 suítes.
- **`docs/ENTREGA_PROFESSOR_APS.md`:** Consistente; documenta claramente que alterações locais em `firestore.rules` dependem de publicação manual no banco nomeado do Firebase Console e que recursos externos dependem de variáveis de ambiente reais.
- **`src/data/versionsData.ts`:** Histórico das Etapas 2.1.3, 2.1.5 e 2.1.6 fiel aos resultados obtidos em cada momento, sem reescrita retroativa e com contagem real de entradas sincronizada.

---

## 4. Pendências Técnicas

1. **Execução real dos 156 testes do Cloud Firestore Emulator:** Pendente de estação externa com JDK 17 ou 21 e cache do Emulator (`cloud-firestore-emulator-v1.22.0.jar`).
2. **Pendência histórica `E30-09`:** Permanece falhando (`exit 1`) em `npm run test:audit` e `npm run test:audit:e30` por ausência da baseline `2f2a2ffc...` da Etapa 21 no workspace.
3. **Verificações externas bloqueadas na auditoria `node:test`:** `1` cenário ignorado em `etapa29-audit.test.mjs` e `2` em `etapa30-consolidated.test.mjs` (`E30-EXT-01` e `E30-EXT-02`), que exigem conectividade autorizada e credenciais de auditoria read-only no GCP/Firestore real.
4. **Publicação e conferência controlada das regras em produção:** A publicação de `firestore.rules` no banco nomeado `ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1` deve ocorrer somente após homologação completa no Emulator e autorização expressa do responsável.

---

## 5. Requisitos para Homologação Externa

Em uma estação Windows ou Linux com acesso controlado para preparação de dependências:

1. **Runtime:** Node.js `22.x` e **JDK 17 ou JDK 21 LTS** (`java -version`).
2. **Dependências Node:**
   ```bash
   npm ci --ignore-scripts
   ```
3. **Cache do Cloud Firestore Emulator (`cloud-firestore-emulator-v1.22.0.jar`):**
   - Linux / macOS:
     ```bash
     npx firebase setup:emulators:firestore
     ```
   - Windows (PowerShell / CMD):
     ```powershell
     node .\node_modules\firebase-tools\lib\bin\firebase.js setup:emulators:firestore
     ```
   *(Suporta diretório alternativo via `FIREBASE_EMULATORS_PATH`.)*
4. **Pré-voo isolado (deve retornar `"readyToExecute": true`):**
   ```bash
   npm run test:emulator:check
   ```
5. **Execução completa e automática (startup + 5 suítes / 186 testes + teardown):**
   ```bash
   npm run test:emulator:isolated
   ```
6. **Validação complementar na estação externa:**
   ```bash
   npm test
   npx tsc --noEmit
   npm run build
   ```

---

## 6. Estado da Auditoria E30-09

- **Arquivo e localização:** `scripts/audit/candidates/etapa30/etapa30-consolidated.test.mjs` (linhas `733–737`).
- **Finalidade original:** Garantir paridade estrita entre o auditor read-only (`scripts/audit/audit-users-readonly.mjs` / `AUDITOR_METADATA.rulesSha256Expected`) e o snapshot de `firestore.rules` vigente na **Etapa 21**.
- **Causa da falha atual:** O teste compara o SHA-256 atual de `firestore.rules` (`3419bf83ae23779b18afcc8b6deb5efc0b8e7ec49f04cffd8f3a875720b4dcff`) contra o hash fixado da Etapa 21 (`2f2a2ffc8c471d7fe97b5d1d2bb3c2a3ca27d39947be64449ad13a532c851f9e`). As regras evoluíram legitimamente em etapas posteriores (incluindo endurecimentos e Etapa 2 APS), tornando o hash atual diferente da baseline histórica.
- **Decisão preservada:** Conforme política de integridade das auditorias, o hash esperado **não** foi alterado nem o teste desativado/removido. Como o workspace não possui diretório `.git` nem cópia arquivada das regras da Etapa 21, a falha permanece registrada explicitamente em `npm run test:audit` e `npm run test:audit:e30`.

---

## 7. Integridade das Regras Firestore

| Artefato | Papel | SHA-256 Verificado | Estado |
| :--- | :--- | :--- | :--- |
| `firestore.rules` | Regras vigentes avaliadas por 4 suítes do Emulator (`claimsRulesHomologation`, `firestoreRules`, `catalogDeletion`, `etapa12PrivacyAndAccess`) | `3419bf83ae23779b18afcc8b6deb5efc0b8e7ec49f04cffd8f3a875720b4dcff` | **Íntegro / Inalterado** |
| `scripts/audit/candidates/etapa33-reconstrucao/firestore.rules` | Baseline histórica reconstruída avaliada intencionalmente por `etapa33RulesReconstruction.emulator.test.ts` | `45677cbd475e3f7d3cd451640d9aceec26795484c813606fda73ec4d11da330b` | **Íntegro / Inalterado** |

- `firebase.json` raiz preservado intacto (apontando para `ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1` para publicação controlada).
- `firebase.homologation.emulator.json` mantido isolado em `127.0.0.1:18080` / `14400` sem `firestore.database` nem identificadores de produção.

---

## 8. Riscos Ainda Não Eliminados

1. **Ausência de execução empírica recente dos 156 cenários no motor CEL do Firestore Emulator:** Embora `firestore.rules` possua validações estáticas e testes unitários de apoio, os **156 testes** de comportamento real das regras não foram executados neste ambiente após as alterações mais recentes das regras.
2. **Eventual defasagem entre `firestore.rules` local e regras efetivamente implantadas no banco nomeado:** Como este ambiente não realiza consultas ao Firebase/GCP de produção, não há comprovação remota do conteúdo hoje ativo em `ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1`.
3. **Pendências abertas nos scripts `node:test`:** Trava histórica `E30-09` sem snapshot da Etapa 21 no workspace e `3` verificações externas ignoradas (`1` na Etapa 29; `E30-EXT-01` e `E30-EXT-02` na Etapa 30).
4. **Dependências de variáveis de ambiente no ambiente publicado:** Funcionalidades server-side (Root Admin `ROOT_ADMIN_UID`, IA Gemini, SMTP e webhooks Discord) dependem de configuração válida no ambiente de hospedagem e não foram exercitadas contra serviços externos reais nesta etapa.

---

## 9. Critérios Objetivos para Considerar a Etapa 1 Homologada

A Etapa 1 somente poderá ser declarada **HOMOLOGADA** quando **todos** os critérios abaixo forem comprovados em execução real com evidências registradas:

1. `npm run test:emulator:check` retornar `"readyToExecute": true` (JDK 17/21 ativo, binário do Emulator em cache e portas `127.0.0.1:18080` e `127.0.0.1:14400` disponíveis).
2. `npm run test:emulator:isolated` concluir com código de saída `0`, registrando **186/186 testes aprovados** nas 5 suítes (`30` unitários + `156` testes reais no Cloud Firestore Emulator, com **0 falhas** e **0 ignorados**).
3. `npm test` executado com Emulator/suítes completas concluir com **102/102 arquivos aprovados** e **1.713/1.713 testes aprovados** (**0 falhas** e **0 ignorados**).
4. `npx tsc --noEmit` e `npm run build` aprovarem com código de saída `0` após a verificação final.
5. `firestore.rules` validado contra a baseline esperada sem violações de RBAC, Root Admin (UID pinning), standing fail-closed ou exposição de PII, com decisão técnica documentada para `E30-09` / auditorias externas `E30-EXT-01` e `E30-EXT-02` e confirmação controlada das regras publicadas no banco nomeado quando autorizada pelo operador.

---

## 10. Declaração Explícita de Homologação Pendente

Declara-se formalmente que, até a presente consolidação (**LOCALIZA+ v1.10.13 — Etapa 2.1.7**), **a homologação integral da Etapa 1 permanece PENDENTE (NÃO HOMOLOGADA)**. A suíte unitária e os utilitários de isolamento encontram-se validados, o executor isolado está pronto e auditado para Windows e Linux, e nenhuma operação foi realizada no projeto ou banco de dados de produção.
