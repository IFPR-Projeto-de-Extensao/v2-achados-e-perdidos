/**
 * Helper compartilhado de isolamento e handshake para testes no Cloud Firestore Emulator.
 *
 * Garantias:
 * - Restringe execução exclusivamente a loopback local (`127.0.0.1` ou `localhost`).
 * - Bloqueia qualquer referência ao projeto ou banco de produção.
 * - Permite portas locais isoladas (ex.: `18080` via `firebase.homologation.emulator.json`)
 *   sem dependência rígida da porta `8080`.
 * - Valida assinatura HTTP/REST real do Cloud Firestore Emulator, rejeitando servidores web (HTML).
 */

export const PRODUCTION_FIREBASE_PROJECT_ID = "gen-lang-client-0490390966";
export const PRODUCTION_FIRESTORE_DATABASE_ID =
  "ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1";

export const DEFAULT_ISOLATED_EMULATOR_HOST = "127.0.0.1";
export const DEFAULT_ISOLATED_EMULATOR_PORT = 18080;

const ALLOWED_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

export interface ParsedEmulatorTarget {
  host: string;
  port: number;
  hostAndPort: string;
}

export interface EmulatorHandshakeResult {
  isReady: boolean;
  host: string;
  port: number;
  reason?: string;
}

export function parseAndValidateEmulatorHost(
  rawHostEnv: string | undefined = process.env.FIRESTORE_EMULATOR_HOST,
  fallbackHost = DEFAULT_ISOLATED_EMULATOR_HOST,
  fallbackPort = DEFAULT_ISOLATED_EMULATOR_PORT
): ParsedEmulatorTarget {
  const raw = (rawHostEnv ?? "").trim();
  if (!raw) {
    return {
      host: fallbackHost,
      port: fallbackPort,
      hostAndPort: `${fallbackHost}:${fallbackPort}`,
    };
  }

  if (/^https?:\/\//i.test(raw) || raw.includes("/") || raw.includes("@")) {
    throw new Error(
      `[EmulatorIsolation] Formato inválido para FIRESTORE_EMULATOR_HOST: '${raw}'. Esperado estritamente '<loopback-host>:<port>'.`
    );
  }

  const parts = raw.split(":");
  if (parts.length !== 2) {
    throw new Error(
      `[EmulatorIsolation] Host/porta inválido em FIRESTORE_EMULATOR_HOST='${raw}'. Esperado '<host>:<port>'.`
    );
  }

  const host = parts[0].trim().toLowerCase();
  const port = Number(parts[1].trim());

  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `[EmulatorIsolation] Violação de isolamento: host '${host}' não é loopback autorizado (permitidos apenas 127.0.0.1 ou localhost).`
    );
  }

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `[EmulatorIsolation] Porta inválida '${parts[1]}' em FIRESTORE_EMULATOR_HOST='${raw}'.`
    );
  }

  return {
    host,
    port,
    hostAndPort: `${host}:${port}`,
  };
}

export function validateLoopbackHubHost(rawHubHost: string | undefined): string | undefined {
  const raw = (rawHubHost ?? "").trim();
  if (!raw) return undefined;
  const parsed = parseAndValidateEmulatorHost(raw);
  return parsed.hostAndPort;
}

export function assertIsolatedTestProjectId(
  projectId: string,
  env: Record<string, string | undefined> = process.env
): void {
  const cleanId = (projectId || "").trim();
  if (!cleanId) {
    throw new Error("[EmulatorIsolation] projectId sintético de teste é obrigatório.");
  }

  if (
    cleanId === PRODUCTION_FIREBASE_PROJECT_ID ||
    cleanId.includes(PRODUCTION_FIRESTORE_DATABASE_ID)
  ) {
    throw new Error(
      `[EmulatorIsolation] Bloqueado uso de identificador de produção ('${cleanId}') em testes do Emulator.`
    );
  }

  for (const key of [
    "GCLOUD_PROJECT",
    "GOOGLE_CLOUD_PROJECT",
    "CLOUDSDK_CORE_PROJECT",
    "GOOGLE_CLOUD_QUOTA_PROJECT",
    "FIRESTORE_DATABASE_ID",
  ] as const) {
    const val = (env[key] || "").trim();
    if (
      val === PRODUCTION_FIREBASE_PROJECT_ID ||
      val.includes(PRODUCTION_FIRESTORE_DATABASE_ID)
    ) {
      throw new Error(
        `[EmulatorIsolation] Variável de ambiente ${key} aponta para o projeto/banco de produção ('${val}'). Execução bloqueada.`
      );
    }
  }

  const firebaseConfigEnv = env.FIREBASE_CONFIG || "";
  if (
    firebaseConfigEnv.includes(PRODUCTION_FIREBASE_PROJECT_ID) ||
    firebaseConfigEnv.includes(PRODUCTION_FIRESTORE_DATABASE_ID)
  ) {
    throw new Error(
      "[EmulatorIsolation] Variável FIREBASE_CONFIG referencia o projeto/banco de produção. Execução bloqueada."
    );
  }
}

export async function verifyCloudFirestoreEmulatorHandshake(options: {
  host: string;
  port: number;
  projectId: string;
  hubHost?: string;
  timeoutMs?: number;
}): Promise<EmulatorHandshakeResult> {
  const validated = parseAndValidateEmulatorHost(`${options.host}:${options.port}`);
  assertIsolatedTestProjectId(options.projectId);
  const safeHub = validateLoopbackHubHost(options.hubHost ?? process.env.FIREBASE_EMULATOR_HUB);

  const timeoutMs = options.timeoutMs ?? 2500;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const rootUrl = `http://${validated.host}:${validated.port}/`;

  try {
    if (safeHub) {
      try {
        const hubRes = await fetch(`http://${safeHub}/emulators`, { signal: controller.signal });
        if (hubRes.ok && (hubRes.headers.get("content-type") || "").includes("application/json")) {
          const emulators = (await hubRes.json()) as Record<string, { host?: string; port?: number }>;
          const hubFs = emulators?.firestore;
          if (hubFs?.host) {
            const normalizedHubHost = String(hubFs.host).trim().toLowerCase();
            if (!ALLOWED_LOOPBACK_HOSTS.has(normalizedHubHost)) {
              return {
                isReady: false,
                host: validated.host,
                port: validated.port,
                reason: `Hub local reportou host não-loopback inválido para Firestore Emulator: '${hubFs.host}'.`,
              };
            }
          }
          if (typeof hubFs?.port === "number" && hubFs.port !== validated.port) {
            return {
              isReady: false,
              host: validated.host,
              port: validated.port,
              reason: `Hub local reportou porta divergente (${hubFs.port}) da porta esperada (${validated.port}).`,
            };
          }
        }
      } catch {
        // Segue para validação HTTP direta no endpoint do Firestore Emulator
      }
    }

    const res = await fetch(rootUrl, { signal: controller.signal });
    const contentType = res.headers.get("content-type") || "";
    const bodyText = await res.text();

    if (contentType.includes("text/html") || bodyText.trimStart().startsWith("<")) {
      return {
        isReady: false,
        host: validated.host,
        port: validated.port,
        reason: `Endpoint ${rootUrl} respondeu HTML (${contentType || `HTTP ${res.status}`}), indicando servidor web e não Cloud Firestore Emulator. Trecho: "${bodyText.slice(0, 100)}"`,
      };
    }

    const hasKnownSignature =
      bodyText.includes("Cloud Firestore emulator") ||
      res.headers.has("firebase-emulator-version") ||
      res.headers.has("x-emulator-version");

    if (hasKnownSignature) {
      return { isReady: true, host: validated.host, port: validated.port };
    }

    if (res.ok && bodyText.trim() === "Ok") {
      const restProbe = await fetch(
        `http://${validated.host}:${validated.port}/v1/projects/${options.projectId}/databases/(default)/documents`,
        { signal: controller.signal }
      );
      const restContentType = restProbe.headers.get("content-type") || "";
      if (restContentType.includes("application/json")) {
        return { isReady: true, host: validated.host, port: validated.port };
      }
    }

    return {
      isReady: false,
      host: validated.host,
      port: validated.port,
      reason: `Endpoint ${rootUrl} respondeu HTTP ${res.status} sem assinatura válida do Cloud Firestore Emulator. Trecho: "${bodyText.slice(0, 100)}"`,
    };
  } catch (err: any) {
    return {
      isReady: false,
      host: validated.host,
      port: validated.port,
      reason: err?.message || `Conexão recusada ao emulador local (${validated.hostAndPort})`,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
