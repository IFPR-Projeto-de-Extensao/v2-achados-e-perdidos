#!/usr/bin/env node
/**
 * LOCALIZA+ v1.10.13 — Etapas 2.1.5 / 2.1.6
 * Orquestrador isolado de pré-voo e execução para homologação local no Cloud Firestore Emulator.
 *
 * Garantias estritas de segurança e isolamento:
 * - Nunca acessa o projeto Firebase de produção (`gen-lang-client-0490390966`) nem o banco nomeado.
 * - Utiliza projeto sintético `demo-localiza-homologation` e portas loopback isoladas (18080 / 14400).
 * - Remove variáveis de credenciais GCP/Firebase reais do processo filho.
 * - Invoca diretamente `node_modules/firebase-tools/lib/bin/firebase.js` via `process.execPath`,
 *   garantindo compatibilidade nativa em Windows e Linux sem depender de `npx.cmd` ou `shell: true`.
 * - Não instala JDK nem altera configurações de produção.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PRODUCTION_PROJECT_ID = "gen-lang-client-0490390966";
export const PRODUCTION_DATABASE_ID = "ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1";
export const SYNTHETIC_PROJECT_ID = "demo-localiza-homologation";
export const CONFIG_FILE = "firebase.homologation.emulator.json";

export function parseCliArgs(argv = process.argv.slice(2)) {
  const allowed = new Set(["--check", "--dry-run"]);
  const unknown = argv.filter((arg) => !allowed.has(arg));
  if (unknown.length > 0) {
    throw new Error(
      `Parâmetro(s) inválido(s) para o executor isolado: ${unknown.join(", ")}. Flags permitidas: --check, --dry-run.`
    );
  }
  return {
    checkOnly: argv.includes("--check") || argv.includes("--dry-run"),
  };
}

export function parseJavaVersionOutput(output) {
  const match = output.match(/version\s+"(\d+)(?:\.(\d+))?/i) || output.match(/openjdk\s+(\d+)/i);
  if (!match) return null;
  const first = Number(match[1]);
  const second = match[2] ? Number(match[2]) : 0;
  const major = first === 1 && second > 0 ? second : first;
  return {
    major,
    compatibleJreForFirebase: major >= 17,
    isRecommendedLts: major === 17 || major === 21,
    rawLine: output.split(/\r?\n/)[0]?.trim() || output.trim(),
  };
}

export function checkJavaRuntime() {
  const res = spawnSync("java", ["-version"], { encoding: "utf8" });
  if (res.error) {
    return {
      available: false,
      reason: res.error.code === "ENOENT" ? "java não encontrado no PATH" : res.error.message,
    };
  }
  const combined = `${res.stdout || ""}\n${res.stderr || ""}`.trim();
  if (res.status !== 0 && !combined) {
    return { available: false, reason: `java -version retornou código ${res.status}` };
  }
  const parsed = parseJavaVersionOutput(combined);
  if (!parsed) {
    return { available: false, reason: `Saída não reconhecida de java -version: ${combined}` };
  }
  return { available: true, ...parsed };
}

export function resolveEmulatorCacheDir(env = process.env) {
  const customPath = (env.FIREBASE_EMULATORS_PATH || "").trim();
  if (customPath) {
    return path.resolve(customPath);
  }
  return path.join(os.homedir(), ".cache", "firebase", "emulators");
}

export function checkEmulatorCache(env = process.env) {
  const cacheDir = resolveEmulatorCacheDir(env);
  if (!existsSync(cacheDir)) {
    return { cacheDir, present: false, firestoreJar: null };
  }
  try {
    if (!statSync(cacheDir).isDirectory()) {
      return { cacheDir, present: false, firestoreJar: null, reason: "CACHE_PATH_NOT_DIRECTORY" };
    }
    const entries = readdirSync(cacheDir);
    const firestoreJar =
      entries.find((name) => /^cloud-firestore-emulator-.*\.jar$/i.test(name)) || null;
    return { cacheDir, present: Boolean(firestoreJar), firestoreJar };
  } catch (err) {
    return {
      cacheDir,
      present: false,
      firestoreJar: null,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

function checkPortFree(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    const finish = (free, detail) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ host, port, free, detail });
    };
    socket.setTimeout(1000);
    socket.on("connect", () => finish(false, "PORT_IN_USE"));
    socket.on("timeout", () => finish(false, "PORT_TIMEOUT"));
    socket.on("error", (err) => {
      if (err && err.code === "ECONNREFUSED") {
        finish(true, "AVAILABLE");
      } else {
        finish(false, err?.code || "PORT_CHECK_ERROR");
      }
    });
  });
}

export function loadAndValidateConfig(rootDir = process.cwd()) {
  const absConfig = path.resolve(rootDir, CONFIG_FILE);
  if (!existsSync(absConfig)) {
    throw new Error(`Arquivo de configuração isolada ausente: ${CONFIG_FILE}`);
  }
  const raw = readFileSync(absConfig, "utf8");
  if (raw.includes(PRODUCTION_PROJECT_ID) || raw.includes(PRODUCTION_DATABASE_ID)) {
    throw new Error(`${CONFIG_FILE} não pode referenciar projeto ou banco de produção.`);
  }
  const parsed = JSON.parse(raw);
  if (parsed?.firestore?.database !== undefined) {
    throw new Error(`${CONFIG_FILE} não deve definir firestore.database (uso estrito de emulação isolada).`);
  }
  if (parsed?.firestore?.rules !== "firestore.rules") {
    throw new Error(`${CONFIG_FILE} deve definir firestore.rules = "firestore.rules".`);
  }
  const fsHost = parsed?.emulators?.firestore?.host;
  const fsPort = parsed?.emulators?.firestore?.port;
  const hubHost = parsed?.emulators?.hub?.host;
  const hubPort = parsed?.emulators?.hub?.port;
  if (fsHost !== "127.0.0.1" || hubHost !== "127.0.0.1") {
    throw new Error(
      `${CONFIG_FILE} deve restringir emulators.firestore.host e emulators.hub.host a 127.0.0.1.`
    );
  }
  if (!Number.isInteger(fsPort) || fsPort === 8080 || !Number.isInteger(hubPort) || hubPort === 4400) {
    throw new Error(`${CONFIG_FILE} deve utilizar portas isoladas distintas de 8080/4400.`);
  }
  if (parsed?.emulators?.ui?.enabled !== false) {
    throw new Error(`${CONFIG_FILE} deve definir emulators.ui.enabled = false.`);
  }
  if (parsed?.emulators?.singleProjectMode !== false) {
    throw new Error(`${CONFIG_FILE} deve definir emulators.singleProjectMode = false.`);
  }

  const rulesPath = path.resolve(rootDir, parsed.firestore.rules);
  if (!existsSync(rulesPath)) {
    throw new Error(`Arquivo de regras não encontrado: ${rulesPath}`);
  }
  const rulesSha256 = createHash("sha256").update(readFileSync(rulesPath)).digest("hex");

  const etapa33Path = path.resolve(rootDir, "scripts/audit/candidates/etapa33-reconstrucao/firestore.rules");
  const etapa33Sha256 = existsSync(etapa33Path)
    ? createHash("sha256").update(readFileSync(etapa33Path)).digest("hex")
    : null;

  return {
    configFile: CONFIG_FILE,
    firestoreHost: fsHost,
    firestorePort: fsPort,
    hubHost,
    hubPort,
    rulesFile: parsed.firestore.rules,
    rulesSha256,
    etapa33Sha256,
  };
}

export function buildSanitizedEmulatorEnv(baseEnv = process.env) {
  const cleanEnv = { ...baseEnv };
  const strippedVars = [
    "GOOGLE_APPLICATION_CREDENTIALS",
    "FIREBASE_TOKEN",
    "GCLOUD_PROJECT",
    "GOOGLE_CLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "CLOUDSDK_PROJECT",
    "GOOGLE_CLOUD_QUOTA_PROJECT",
    "FIREBASE_CONFIG",
    "FIREBASE_DATABASE_EMULATOR_HOST",
    "FIREBASE_STORAGE_EMULATOR_HOST",
    "CLOUD_STORAGE_EMULATOR_HOST",
    "FIREBASE_AUTH_EMULATOR_HOST",
    "FIRESTORE_EMULATOR_HOST",
    "FIREBASE_EMULATOR_HUB",
    "CLOUD_RUNTIME_CONFIG",
    "FIRESTORE_DATABASE_ID",
  ];
  for (const key of strippedVars) {
    delete cleanEnv[key];
  }
  cleanEnv.METADATA_SERVER_DETECTION = "none";
  cleanEnv.GCLOUD_PROJECT = SYNTHETIC_PROJECT_ID;
  return cleanEnv;
}

export function resolveFirebaseCliInvocation(rootDir = process.cwd(), env = process.env) {
  const localFirebaseBin = path.resolve(rootDir, "node_modules", "firebase-tools", "lib", "bin", "firebase.js");
  if (!existsSync(localFirebaseBin)) {
    throw new Error(
      `Binário local do firebase-tools não encontrado em ${localFirebaseBin}. Execute 'npm ci --ignore-scripts' antes de iniciar a homologação.`
    );
  }

  const emulatorArgs = [
    "emulators:exec",
    "--only",
    "firestore",
    "--config",
    CONFIG_FILE,
    "--project",
    SYNTHETIC_PROJECT_ID,
    "npm run test:emulator",
  ];

  return {
    command: process.execPath,
    args: [localFirebaseBin, ...emulatorArgs],
    localFirebaseBin,
    hasCustomEmulatorsPath: Boolean((env.FIREBASE_EMULATORS_PATH || "").trim()),
  };
}

async function main() {
  const { checkOnly } = parseCliArgs(process.argv.slice(2));

  const configInfo = loadAndValidateConfig();
  const javaInfo = checkJavaRuntime();
  const cacheInfo = checkEmulatorCache();
  const firestorePortStatus = await checkPortFree(configInfo.firestoreHost, configInfo.firestorePort);
  const hubPortStatus = await checkPortFree(configInfo.hubHost, configInfo.hubPort);
  const port8080Status = await checkPortFree("127.0.0.1", 8080);

  const pkg = JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf8"));
  const firebaseToolsVersion = pkg?.devDependencies?.["firebase-tools"] || "desconhecida";
  const rulesUnitTestingVersion = pkg?.devDependencies?.["@firebase/rules-unit-testing"] || "desconhecida";
  const cliInvocation = resolveFirebaseCliInvocation();

  const blockers = [];
  if (!javaInfo.available) {
    blockers.push(`JDK 17/21 ausente: ${javaInfo.reason}`);
  } else if (!javaInfo.compatibleJreForFirebase) {
    blockers.push(`Versão Java incompatível (major=${javaInfo.major}); exigido JDK 17 ou 21.`);
  }
  if (!cacheInfo.present) {
    blockers.push(`Binário do Cloud Firestore Emulator ausente no cache (${cacheInfo.cacheDir}).`);
  }
  if (!firestorePortStatus.free) {
    blockers.push(
      `Porta isolada ${configInfo.firestoreHost}:${configInfo.firestorePort} indisponível (${firestorePortStatus.detail}).`
    );
  }
  if (!hubPortStatus.free) {
    blockers.push(
      `Porta isolada Hub ${configInfo.hubHost}:${configInfo.hubPort} indisponível (${hubPortStatus.detail}).`
    );
  }

  const report = {
    stage: "ETAPA_2_1_5_ISOLATED_EMULATOR_PREFLIGHT",
    auditRevision: "ETAPA_2_1_6",
    mode: checkOnly ? "CHECK_ONLY" : "EXECUTE",
    platform: process.platform,
    syntheticProjectId: SYNTHETIC_PROJECT_ID,
    nodeVersion: process.version,
    firebaseToolsRange: firebaseToolsVersion,
    firebaseCliBin: path.relative(process.cwd(), cliInvocation.localFirebaseBin),
    rulesUnitTestingVersion,
    config: configInfo,
    java: javaInfo,
    emulatorCache: cacheInfo,
    ports: {
      firestoreIsolated: firestorePortStatus,
      hubIsolated: hubPortStatus,
      legacy8080Occupied: !port8080Status.free,
    },
    readyToExecute: blockers.length === 0,
    blockers,
  };

  process.stdout.write(JSON.stringify(report, null, 2) + "\n");

  if (checkOnly) {
    process.exitCode = 0;
    return;
  }

  if (blockers.length > 0) {
    process.stderr.write(
      `[Etapa 2.1.6] Execução abortada sem alterações em produção. Bloqueios: ${blockers.join(" | ")}\n`
    );
    process.exitCode = 2;
    return;
  }

  const cleanEnv = buildSanitizedEmulatorEnv(process.env);
  const execRes = spawnSync(cliInvocation.command, cliInvocation.args, {
    stdio: "inherit",
    env: cleanEnv,
    windowsHide: true,
  });

  if (execRes.error) {
    process.stderr.write(
      `[Etapa 2.1.6] Falha ao iniciar Firebase CLI (${cliInvocation.command}): ${execRes.error.message}\n`
    );
    process.exitCode = 1;
    return;
  }

  if (execRes.signal) {
    process.stderr.write(`[Etapa 2.1.6] Execução interrompida por sinal ${execRes.signal}.\n`);
    process.exitCode = 1;
    return;
  }

  process.exitCode = execRes.status ?? 1;
}

const isDirectExecution =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    process.stderr.write(`[Etapa 2.1.6] Erro na preparação isolada: ${err?.message || err}\n`);
    process.exitCode = 2;
  });
}
