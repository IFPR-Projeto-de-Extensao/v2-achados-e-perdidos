import crypto from "crypto";

export type CoarseDeviceCategory = "mobile" | "tablet" | "desktop" | "unknown";

export interface SanitizedAnalyticsEvent {
  eventName: string;
  path: string;
  deviceCategory: CoarseDeviceCategory;
  params: Record<string, string | number | boolean>;
  timestamp: string;
}

export type AnalyticsPayloadValidationResult =
  | { valid: true; event: SanitizedAnalyticsEvent }
  | { valid: false; statusCode: number; code: string; error: string };

export interface AnalyticsRateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  count: number;
  limit: number;
  layer: "memory" | "distributed";
}

const VALID_EVENT_NAME_REGEX = /^[a-zA-Z0-9_.:-]{2,64}$/;
const SENSITIVE_PARAM_KEY_REGEX =
  /(email|mail|phone|tel|whats|cpf|rg|doc|matricula|name|nome|user|uid|token|secret|pass|senha|auth|cookie|ip|addr|endereco|query|search|href|url|referer|agent)/i;
const EMAIL_VALUE_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_VALUE_REGEX = /(?:\+?55\s?)?(?:\(?\d{2}\)?[\s.-]?)?(?:9?\d{4}[\s.-]?\d{4})/;
const JWT_VALUE_REGEX = /\beyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\b/;

const MAX_PARAMS_KEYS = 10;
const MAX_PARAM_VALUE_LENGTH = 80;
const MAX_PATH_LENGTH = 120;
const MAX_PAYLOAD_BYTES = 4096;

const DEFAULT_RATE_LIMIT_MAX = 45;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60 * 1000;

const EPHEMERAL_BOOT_SALT = crypto.randomBytes(16).toString("hex");
const memoryAnalyticsRateMap = new Map<string, { count: number; resetAt: number }>();

export function resetAnalyticsRateLimitMemoryForTests(): void {
  memoryAnalyticsRateMap.clear();
}

function getAnalyticsHashKey(): string {
  // Uses existing project/server secret material when present so serverless instances
  // produce consistent non-reversible bucket hashes without introducing new env vars.
  const seed =
    process.env.FIREBASE_PRIVATE_KEY ||
    process.env.SMTP_PASS ||
    process.env.FIREBASE_PROJECT_ID ||
    EPHEMERAL_BOOT_SALT;
  return crypto
    .createHash("sha256")
    .update(`localiza-analytics-rate-key-v1:${seed}`)
    .digest("hex");
}

/**
 * Strips protocol, host, query string (?...), and hash (#...) so only a clean
 * application route pathname is persisted (never oobCode, tokens, search terms, or emails).
 */
export function sanitizeAnalyticsPath(rawPathOrUrl: unknown): string {
  if (typeof rawPathOrUrl !== "string") return "/";
  const trimmed = rawPathOrUrl.trim();
  if (!trimmed) return "/";

  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname || "/";
    } catch {
      pathname = "/";
    }
  } else {
    pathname = trimmed.split("?")[0].split("#")[0];
  }

  if (!pathname.startsWith("/")) {
    pathname = `/${pathname}`;
  }

  // Collapse repeated slashes and strip any control characters or email-like segments
  pathname = pathname
    .replace(/\/{2,}/g, "/")
    .replace(/[\r\n\t\x00-\x1f]/g, "")
    .replace(EMAIL_VALUE_REGEX, "[redacted]");

  return pathname.slice(0, MAX_PATH_LENGTH) || "/";
}

/**
 * Converts a User-Agent string into a coarse device category so raw browser
 * fingerprints are never persisted.
 */
export function classifyDeviceCategory(userAgent: unknown): CoarseDeviceCategory {
  if (typeof userAgent !== "string" || !userAgent.trim()) return "unknown";
  const ua = userAgent.toLowerCase();
  if (/(ipad|tablet|playbook|silk)|(android(?!.*mobi))/i.test(ua)) {
    return "tablet";
  }
  if (/(mobile|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini)/i.test(ua)) {
    return "mobile";
  }
  if (/(mozilla|chrome|safari|firefox|edg|opera|windows|macintosh|linux)/i.test(ua)) {
    return "desktop";
  }
  return "unknown";
}

/**
 * Sanitizes event params by dropping any PII/credential keys or PII-like values
 * and enforcing strict primitive types and size bounds.
 */
export function sanitizeAnalyticsParams(
  rawParams: unknown
): Record<string, string | number | boolean> {
  if (!rawParams || typeof rawParams !== "object" || Array.isArray(rawParams)) {
    return {};
  }

  const sanitized: Record<string, string | number | boolean> = {};
  let acceptedKeys = 0;

  for (const [key, value] of Object.entries(rawParams as Record<string, unknown>)) {
    if (acceptedKeys >= MAX_PARAMS_KEYS) break;
    const cleanKey = key.trim();
    if (!cleanKey || cleanKey.length > 40 || !/^[a-zA-Z0-9_.-]+$/.test(cleanKey)) {
      continue;
    }
    if (SENSITIVE_PARAM_KEY_REGEX.test(cleanKey)) {
      continue;
    }

    if (typeof value === "boolean") {
      sanitized[cleanKey] = value;
      acceptedKeys += 1;
    } else if (typeof value === "number" && Number.isFinite(value)) {
      sanitized[cleanKey] = value;
      acceptedKeys += 1;
    } else if (typeof value === "string") {
      const trimmedVal = value.trim().slice(0, MAX_PARAM_VALUE_LENGTH);
      if (
        !trimmedVal ||
        EMAIL_VALUE_REGEX.test(trimmedVal) ||
        PHONE_VALUE_REGEX.test(trimmedVal) ||
        JWT_VALUE_REGEX.test(trimmedVal)
      ) {
        continue;
      }
      sanitized[cleanKey] = trimmedVal;
      acceptedKeys += 1;
    }
  }

  return sanitized;
}

/**
 * Validates and sanitizes incoming telemetry payloads BEFORE any metrics are incremented.
 */
export function validateAndSanitizeAnalyticsPayload(
  body: unknown,
  fallbackUserAgent?: string
): AnalyticsPayloadValidationResult {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return {
      valid: false,
      statusCode: 400,
      code: "INVALID_PAYLOAD",
      error: "Payload de telemetria inválido. Envie um objeto JSON.",
    };
  }

  try {
    const serializedSize = Buffer.byteLength(JSON.stringify(body), "utf8");
    if (serializedSize > MAX_PAYLOAD_BYTES) {
      return {
        valid: false,
        statusCode: 413,
        code: "PAYLOAD_TOO_LARGE",
        error: "Payload de telemetria excede o tamanho máximo permitido.",
      };
    }
  } catch {
    return {
      valid: false,
      statusCode: 400,
      code: "INVALID_PAYLOAD",
      error: "Não foi possível processar o payload enviado.",
    };
  }

  const record = body as Record<string, unknown>;
  const rawEventName = typeof record.eventName === "string" ? record.eventName.trim() : "";

  if (!rawEventName || !VALID_EVENT_NAME_REGEX.test(rawEventName)) {
    return {
      valid: false,
      statusCode: 400,
      code: "INVALID_EVENT_NAME",
      error: "eventName obrigatório e deve conter apenas caracteres alfanuméricos, '.', '_', '-' ou ':'.",
    };
  }

  if (
    record.params !== undefined &&
    record.params !== null &&
    (typeof record.params !== "object" || Array.isArray(record.params))
  ) {
    return {
      valid: false,
      statusCode: 400,
      code: "INVALID_PARAMS",
      error: "O campo params deve ser um objeto simples.",
    };
  }

  const rawPath =
    typeof record.path === "string"
      ? record.path
      : typeof record.url === "string"
        ? record.url
        : "/";

  const explicitCategory =
    record.deviceCategory === "mobile" ||
    record.deviceCategory === "tablet" ||
    record.deviceCategory === "desktop" ||
    record.deviceCategory === "unknown"
      ? record.deviceCategory
      : classifyDeviceCategory(
          typeof record.userAgent === "string" ? record.userAgent : fallbackUserAgent
        );

  return {
    valid: true,
    event: {
      eventName: rawEventName,
      path: sanitizeAnalyticsPath(rawPath),
      deviceCategory: explicitCategory,
      params: sanitizeAnalyticsParams(record.params),
      timestamp: new Date().toISOString(),
    },
  };
}

/**
 * Extracts client IP solely for transient non-reversible HMAC bucket hashing.
 * The raw IP is NEVER returned, logged, or persisted anywhere.
 */
export function extractTransientClientIp(req: any): string {
  const xff = req?.headers?.["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  if (Array.isArray(xff) && xff.length > 0) {
    return String(xff[0]).split(",")[0].trim();
  }
  const realIp = req?.headers?.["x-real-ip"];
  if (typeof realIp === "string" && realIp.trim()) {
    return realIp.trim();
  }
  const remote = req?.socket?.remoteAddress || req?.ip || "";
  return typeof remote === "string" && remote.trim() ? remote.trim() : "unknown";
}

export function computeNonReversibleRateBucketId(
  transientClientIp: string,
  bucketIndex: number
): string {
  return crypto
    .createHmac("sha256", getAnalyticsHashKey())
    .update(`analytics-bucket:${bucketIndex}:${transientClientIp}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Two-layer anti-flooding rate limiter compatible with both Express (server.ts)
 * and distributed Vercel Serverless invocations (api/analytics/track.ts):
 * - Layer 1: bounded in-memory fast guard
 * - Layer 2: distributed Firestore atomic transaction keyed strictly by non-reversible HMAC hash
 *
 * Raw IP addresses are NEVER stored in Firestore, logs, or responses.
 */
export async function checkDistributedAnalyticsRateLimit(params: {
  transientClientIp: string;
  firestore: any | null;
  limit?: number;
  windowMs?: number;
  nowMs?: number;
}): Promise<AnalyticsRateLimitResult> {
  const {
    transientClientIp,
    firestore,
    limit = DEFAULT_RATE_LIMIT_MAX,
    windowMs = DEFAULT_RATE_LIMIT_WINDOW_MS,
    nowMs = Date.now(),
  } = params;

  const bucketIndex = Math.floor(nowMs / windowMs);
  const resetAt = (bucketIndex + 1) * windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - nowMs) / 1000));
  const bucketId = computeNonReversibleRateBucketId(transientClientIp, bucketIndex);

  // Prune stale in-memory entries to keep footprint bounded
  if (memoryAnalyticsRateMap.size > 1500) {
    for (const [k, v] of memoryAnalyticsRateMap.entries()) {
      if (v.resetAt <= nowMs) memoryAnalyticsRateMap.delete(k);
    }
  }

  // Layer 1: Fast in-memory rejection if already over limit in this warm instance
  const memEntry = memoryAnalyticsRateMap.get(bucketId);
  if (memEntry && memEntry.resetAt > nowMs && memEntry.count >= limit) {
    return {
      allowed: false,
      retryAfterSeconds,
      count: memEntry.count,
      limit,
      layer: "memory",
    };
  }

  // Layer 2: Distributed Firestore atomic bucket counter (survives cold starts & parallel serverless instances)
  if (firestore && typeof firestore.collection === "function" && typeof firestore.runTransaction === "function") {
    const docRef = firestore.collection("analytics_rate_limits").doc(bucketId);
    try {
      const txResult = await firestore.runTransaction(async (tx: any) => {
        const snap = await tx.get(docRef);
        const currentCount = snap.exists ? Number(snap.data()?.count || 0) : 0;
        if (currentCount >= limit) {
          return { allowed: false, count: currentCount };
        }
        const nextCount = currentCount + 1;
        tx.set(
          docRef,
          {
            count: nextCount,
            bucket: bucketIndex,
            expiresAtMs: resetAt,
            // Timestamp-compatible field prepared for Firestore Native TTL Policy.
            // IMPORTANT: Physical automatic deletion only happens after enabling a TTL policy
            // on collection group `analytics_rate_limits` field `expiresAt` in GCP/Firebase Console.
            expiresAt: new Date(resetAt),
            updatedAt: new Date(nowMs).toISOString(),
          },
          { merge: true }
        );
        return { allowed: true, count: nextCount };
      });

      memoryAnalyticsRateMap.set(bucketId, { count: txResult.count, resetAt });
      return {
        allowed: txResult.allowed,
        retryAfterSeconds,
        count: txResult.count,
        limit,
        layer: "distributed",
      };
    } catch {
      // Fall through cleanly to local in-memory counter if Firestore is transiently unavailable
    }
  }

  const nextMemCount = (memEntry && memEntry.resetAt > nowMs ? memEntry.count : 0) + 1;
  memoryAnalyticsRateMap.set(bucketId, { count: nextMemCount, resetAt });
  return {
    allowed: nextMemCount <= limit,
    retryAfterSeconds,
    count: nextMemCount,
    limit,
    layer: "memory",
  };
}

/**
 * Shared single-source-of-truth persistence helper for strictly minimized analytics events.
 * Reused by both Express (`server.ts`, the active production target via `vercel.json`)
 * and the standalone handler (`api/analytics/track.ts`).
 * Only the 5 sanitized non-identifying fields are persisted — never IP, UID, email, or query strings.
 */
export async function persistSanitizedAnalyticsEvent(
  firestore: any | null,
  event: SanitizedAnalyticsEvent
): Promise<{ persisted: boolean; docId?: string; reason?: string }> {
  if (!firestore || typeof firestore.collection !== "function") {
    return { persisted: false, reason: "FIRESTORE_UNAVAILABLE" };
  }

  const eventDocId = `evt-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const minimizedRecord: SanitizedAnalyticsEvent = {
    eventName: event.eventName,
    path: event.path,
    deviceCategory: event.deviceCategory,
    params: event.params,
    timestamp: event.timestamp,
  };

  await firestore.collection("analytics_events").doc(eventDocId).set(minimizedRecord);
  return { persisted: true, docId: eventDocId };
}

