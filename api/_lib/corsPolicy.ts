export type CorsPolicyClass =
  | "ADMIN_SENSITIVE"
  | "AUTHENTICATED_OR_TELEMETRY"
  | "PUBLIC_READ";

export interface CorsEvaluationResult {
  allowed: boolean;
  origin: string | null;
  policyClass: CorsPolicyClass;
  statusCode?: number;
  error?: string;
  code?: string;
}

const STATIC_TRUSTED_ORIGINS = new Set<string>([
  "https://localizamais.pclp.com.br",
  "https://www.localizamais.pclp.com.br",
  "https://localiza-plus-ifpr.vercel.app",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
]);

const TRUSTED_PREVIEW_ORIGIN_PATTERNS: RegExp[] = [
  /^https:\/\/localiza-plus-ifpr-[a-z0-9-]+\.vercel\.app$/i,
  /^https:\/\/ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i,
];

function extractNormalizedOrigin(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function getTrustedCorsOrigins(): Set<string> {
  const origins = new Set<string>(STATIC_TRUSTED_ORIGINS);

  const appUrlOrigin = extractNormalizedOrigin(process.env.APP_URL);
  if (appUrlOrigin) origins.add(appUrlOrigin);

  const vercelUrlOrigin = extractNormalizedOrigin(process.env.VERCEL_URL);
  if (vercelUrlOrigin) origins.add(vercelUrlOrigin);

  return origins;
}

export function isTrustedCorsOrigin(rawOrigin: string | undefined | null): boolean {
  const normalized = extractNormalizedOrigin(rawOrigin);
  if (!normalized) return false;

  const trustedSet = getTrustedCorsOrigins();
  if (trustedSet.has(normalized)) return true;

  return TRUSTED_PREVIEW_ORIGIN_PATTERNS.some((pattern) => pattern.test(normalized));
}

export const NON_API_ALIAS_PREFIXES = [
  "/analytics/",
  "/ai/",
  "/gemini/",
  "/fcm/",
  "/notifications/",
  "/auth/",
  "/admin/",
  "/items/",
  "/system/",
  "/debug/",
  "/monitoring/",
  "/automation/",
  "/signature/",
  "/support/",
] as const;

export function isKnownApiRoutePath(pathname: string): boolean {
  const raw = (pathname || "/").split("?")[0].toLowerCase();
  if (raw === "/api" || raw.startsWith("/api/")) return true;
  if (raw === "/health" || raw.startsWith("/health/")) return true;
  return NON_API_ALIAS_PREFIXES.some((prefix) => raw.startsWith(prefix));
}

export function normalizeApiRoutePath(pathname: string): string {
  const raw = (pathname || "/").split("?")[0].toLowerCase();
  if (raw.startsWith("/api/") || raw === "/api") return raw;
  if (raw === "/health" || raw.startsWith("/health/")) return `/api${raw}`;
  if (NON_API_ALIAS_PREFIXES.some((prefix) => raw.startsWith(prefix))) {
    return `/api${raw}`;
  }
  return raw;
}

export function classifyApiRouteCorsPolicy(
  pathname: string,
  method: string,
  hasAuthorizationHeader = false
): CorsPolicyClass {
  const cleanPath = normalizeApiRoutePath(pathname).replace(/\/+$/, "") || "/";
  const upperMethod = (method || "GET").toUpperCase();

  // Strictly sensitive / administrative / privileged dispatch & return routes
  if (
    cleanPath.startsWith("/api/admin/") ||
    cleanPath.startsWith("/api/debug/") ||
    cleanPath.startsWith("/api/auth/") ||
    cleanPath.startsWith("/api/notifications/") ||
    cleanPath.startsWith("/api/fcm/") ||
    cleanPath.startsWith("/api/monitoring/") ||
    cleanPath.startsWith("/api/automation/") ||
    cleanPath.startsWith("/api/items/notify-") ||
    cleanPath === "/api/items/register-return" ||
    cleanPath === "/api/items/reopen-return" ||
    cleanPath === "/api/items/private-return-records" ||
    cleanPath === "/api/signature/send-request" ||
    cleanPath === "/api/signature/confirm-staff-signature" ||
    cleanPath.startsWith("/api/ai/") ||
    cleanPath.startsWith("/api/gemini/") ||
    (cleanPath === "/api/system/config" && upperMethod !== "GET" && upperMethod !== "HEAD") ||
    (cleanPath === "/api/analytics/metrics" && hasAuthorizationHeader)
  ) {
    return "ADMIN_SENSITIVE";
  }

  // Public read-only endpoints (GET/HEAD)
  if (
    (cleanPath === "/api" ||
      cleanPath === "/api/status" ||
      cleanPath === "/api/health" ||
      cleanPath === "/api/items/public-catalog" ||
      cleanPath === "/api/items/public-history" ||
      cleanPath === "/api/system/config" ||
      cleanPath === "/api/analytics/metrics") &&
    (upperMethod === "GET" || upperMethod === "HEAD" || upperMethod === "OPTIONS")
  ) {
    return "PUBLIC_READ";
  }

  return "AUTHENTICATED_OR_TELEMETRY";
}

function appendVaryOrigin(res: any): void {
  if (!res || typeof res.setHeader !== "function") return;
  const existing =
    typeof res.getHeader === "function" ? res.getHeader("Vary") : undefined;
  if (!existing) {
    res.setHeader("Vary", "Origin");
    return;
  }
  const existingStr = Array.isArray(existing) ? existing.join(", ") : String(existing);
  if (!existingStr.toLowerCase().includes("origin")) {
    res.setHeader("Vary", `${existingStr}, Origin`);
  }
}

export function applyEndpointCorsPolicy(
  req: any,
  res: any,
  options: {
    policyClass: CorsPolicyClass;
    methods: string;
    headers?: string;
  }
): CorsEvaluationResult {
  const {
    policyClass,
    methods,
    headers = "Origin, X-Requested-With, Content-Type, Accept, Authorization",
  } = options;

  appendVaryOrigin(res);

  const rawOriginHeader = req?.headers?.origin || req?.headers?.Origin;
  const origin = typeof rawOriginHeader === "string" ? rawOriginHeader.trim() : "";
  const method = String(req?.method || "GET").toUpperCase();

  // Same-origin / server-to-server / direct requests without Origin header
  if (!origin) {
    res.setHeader("Access-Control-Allow-Methods", methods);
    res.setHeader("Access-Control-Allow-Headers", headers);
    return {
      allowed: true,
      origin: null,
      policyClass,
    };
  }

  // Trusted browser origin: echo exact origin (never wildcard '*')
  if (isTrustedCorsOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", methods);
    res.setHeader("Access-Control-Allow-Headers", headers);
    res.setHeader("Access-Control-Max-Age", "600");
    return {
      allowed: true,
      origin,
      policyClass,
    };
  }

  // Untrusted cross-origin request:
  // - Never emit Access-Control-Allow-Origin
  // - Actively reject (403) on ADMIN_SENSITIVE, AUTHENTICATED_OR_TELEMETRY, or mutating/preflight calls
  const isMutatingOrPreflight =
    method === "POST" ||
    method === "PUT" ||
    method === "PATCH" ||
    method === "DELETE" ||
    method === "OPTIONS";

  if (
    policyClass === "ADMIN_SENSITIVE" ||
    policyClass === "AUTHENTICATED_OR_TELEMETRY" ||
    isMutatingOrPreflight
  ) {
    return {
      allowed: false,
      origin,
      policyClass,
      statusCode: 403,
      error: "Origem não autorizada pela política de segurança CORS.",
      code: "CORS_ORIGIN_FORBIDDEN",
    };
  }

  // PUBLIC_READ GET from an untrusted Origin: do not emit ACAO header (browser blocks cross-origin read)
  return {
    allowed: true,
    origin,
    policyClass,
  };
}
