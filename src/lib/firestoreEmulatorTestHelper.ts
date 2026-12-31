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

export interface HandshakeProbeDiagnostic {
  path: string;
  ok: boolean;
  status?: number;
  contentType?: string;
  snippet?: string;
  error?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFirestoreErrorProto(payload: unknown): boolean {
  if (!isPlainObject(payload)) return false;
  const err = payload.error;
  if (!isPlainObject(err)) return false;
  return (
    typeof err.code === "number" &&
    (typeof err.status === "string" || typeof err.message === "string")
  );
}

function isValidRuleCoveragePayload(status: number, payload: unknown): boolean {
  if (status >= 200 && status < 300 && isPlainObject(payload)) {
    return isPlainObject(payload.rules) || isPlainObject(payload.report);
  }
  return [400, 404, 412, 500].includes(status) && isFirestoreErrorProto(payload);
}

function isValidCollectionProbePayload(status: number, payload: unknown): boolean {
  if (status >= 200 && status < 300 && isPlainObject(payload)) {
    return (
      Object.keys(payload).length === 0 ||
      Array.isArray(payload.documents) ||
      typeof payload.nextPageToken === "string"
    );
  }
  return [400, 403, 404].includes(status) && isFirestoreErrorProto(payload);
}

function isValidDocumentsRootPayload(status: number, payload: unknown): boolean {
  if (status >= 200 && status < 300 && isPlainObject(payload)) {
    return Array.isArray(payload.documents);
  }
  return [400, 403, 404].includes(status) && isFirestoreErrorProto(payload);
}

function parseJsonSafe(rawText: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(rawText) };
  } catch {
    return { ok: false };
  }
}

function sanitizeSnippet(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 120);
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

function formatProbeDiagnostics(probes: HandshakeProbeDiagnostic[]): string {
  return probes
    .map((p) => {
      if (p.error) return `${p.path} -> erro: ${p.error}`;
      const ct = p.contentType || "sem content-type";
      const snippet = p.snippet ? `: "${p.snippet}"` : "";
      return `${p.path} -> HTTP ${p.status} (${ct})${snippet}`;
    })
    .join(" | ");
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

  const timeoutMs = options.timeoutMs ?? 5000;
  const hubTimeoutMs = Math.min(1500, timeoutMs);
  const rootUrl = `http://${validated.host}:${validated.port}/`;
  const encodedProjectId = encodeURIComponent(options.projectId);
  let hubConfirmedFirestoreMatch = false;

  try {
    if (safeHub) {
      try {
        const hubRes = await fetchWithTimeout(
          `http://${safeHub}/emulators`,
          { headers: { Accept: "application/json" } },
          hubTimeoutMs
        );
        const hubContentType = (hubRes.headers.get("content-type") || "").toLowerCase();
        if (hubRes.ok && hubContentType.includes("application/json")) {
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
          if (hubFs?.port === validated.port) {
            hubConfirmedFirestoreMatch = true;
          }
        }
      } catch {
        // Segue para validação HTTP direta no endpoint do Firestore Emulator
      }
    }

    const res = await fetchWithTimeout(rootUrl, {}, timeoutMs);
    const contentType = res.headers.get("content-type") || "";
    const contentTypeLower = contentType.toLowerCase();
    const bodyText = await res.text();

    if (contentTypeLower.includes("text/html") || bodyText.trimStart().startsWith("<")) {
      return {
        isReady: false,
        host: validated.host,
        port: validated.port,
        reason: `Endpoint ${rootUrl} respondeu HTML (${contentType || `HTTP ${res.status}`}), indicando servidor web e não Cloud Firestore Emulator. Trecho: "${sanitizeSnippet(bodyText)}"`,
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
      const probes: Array<{
        path: string;
        headers: Record<string, string>;
        validate: (status: number, payload: unknown) => boolean;
      }> = [
        {
          path: `/emulator/v1/projects/${encodedProjectId}:ruleCoverage`,
          headers: { Accept: "application/json" },
          validate: isValidRuleCoveragePayload,
        },
        {
          path: `/v1/projects/${encodedProjectId}/databases/(default)/documents/__emulator_handshake__`,
          headers: {
            Accept: "application/json",
            Authorization: "Bearer owner",
          },
          validate: isValidCollectionProbePayload,
        },
        {
          path: `/v1/projects/${encodedProjectId}/databases/(default)/documents`,
          headers: { Accept: "application/json" },
          validate: isValidDocumentsRootPayload,
        },
      ];

      const diagnostics: HandshakeProbeDiagnostic[] = [];

      for (const probe of probes) {
        try {
          const probeRes = await fetchWithTimeout(
            `http://${validated.host}:${validated.port}${probe.path}`,
            { method: "GET", headers: probe.headers },
            timeoutMs
          );
          const probeContentType = probeRes.headers.get("content-type") || "";
          const probeContentTypeLower = probeContentType.toLowerCase();
          const probeBody = await probeRes.text();
          const isHtml =
            probeContentTypeLower.includes("text/html") || probeBody.trimStart().startsWith("<");

          if (!isHtml && probeContentTypeLower.includes("application/json")) {
            const parsed = parseJsonSafe(probeBody);
            if (parsed.ok && probe.validate(probeRes.status, parsed.value)) {
              return { isReady: true, host: validated.host, port: validated.port };
            }
          }

          diagnostics.push({
            path: probe.path,
            ok: false,
            status: probeRes.status,
            contentType: probeContentType,
            snippet: sanitizeSnippet(probeBody),
          });
        } catch (probeErr: any) {
          diagnostics.push({
            path: probe.path,
            ok: false,
            error: probeErr?.message || "falha de rede/timeout no probe",
          });
        }
      }

      const hubNote = safeHub
        ? `hubConfirmouPorta=${hubConfirmedFirestoreMatch}`
        : "hub=não-informado";
      return {
        isReady: false,
        host: validated.host,
        port: validated.port,
        reason: `Endpoint ${rootUrl} respondeu HTTP ${res.status} ("Ok", ${contentType || "sem content-type"}, ${hubNote}), mas nenhum probe somente-leitura confirmou assinatura JSON do Cloud Firestore Emulator. Probes: ${formatProbeDiagnostics(diagnostics)}`,
      };
    }

    return {
      isReady: false,
      host: validated.host,
      port: validated.port,
      reason: `Endpoint ${rootUrl} respondeu HTTP ${res.status} sem assinatura válida do Cloud Firestore Emulator. Trecho: "${sanitizeSnippet(bodyText)}"`,
    };
  } catch (err: any) {
    return {
      isReady: false,
      host: validated.host,
      port: validated.port,
      reason: err?.message || `Conexão recusada ao emulador local (${validated.hostAndPort})`,
    };
  }
}
