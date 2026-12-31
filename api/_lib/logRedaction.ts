import crypto from "crypto";

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const BEARER_PATTERN = /bearer\s+[a-zA-Z0-9._~+/=-]+/gi;
const JWT_PATTERN = /\beyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}\b/g;
const SECRET_PARAM_PATTERN = /\b(api[_-]?key|access[_-]?token|id[_-]?token|token|secret|password|pass|oobcode|signaturetoken|key)=([^&\s"']+)/gi;
const DISCORD_WEBHOOK_PATTERN = /https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[a-zA-Z0-9._-]+/gi;
const PHONE_PATTERN = /(?:\+?55[\s.-]*)?\([1-9]\d\)[\s.-]*(?:9\d{4}[\s.-]?\d{4}|[2-9]\d{3}[\s.-]?\d{4})|\b[1-9]\d[\s.-]+9\d{4}[\s.-]?\d{4}\b/g;
const IPV4_PATTERN = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;

function getLogHashSalt(): string {
  const stableMaterial =
    process.env.FIREBASE_PROJECT_ID ||
    process.env.VITE_FIREBASE_PROJECT_ID ||
    "localiza-plus-ifpr-log-domain";
  return `localiza-log-v1:${stableMaterial}`;
}

/**
 * Generates a short, non-reversible technical identifier for log correlation
 * without exposing raw UIDs, e-mails, or IP addresses.
 */
export function hashTechnicalId(value: string | undefined | null, prefix = "id"): string {
  const clean = typeof value === "string" ? value.trim() : "";
  if (!clean) return `${prefix}:none`;
  const digest = crypto
    .createHmac("sha256", getLogHashSalt())
    .update(clean)
    .digest("hex")
    .slice(0, 12);
  return `${prefix}:${digest}`;
}

/**
 * Converts any email address into a non-reversible redacted tag for server logs.
 */
export function redactEmailForLog(email: string | undefined | null): string {
  const clean = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!clean || !clean.includes("@")) return "[EMAIL:NONE]";
  const digest = crypto
    .createHmac("sha256", getLogHashSalt())
    .update(`email:${clean}`)
    .digest("hex")
    .slice(0, 10);
  return `[EMAIL_REDACTED#${digest}]`;
}

/**
 * Removes query strings and hash fragments from URLs before logging so tokens,
 * oobCodes, emails, or signature params never appear in stdout/stderr or 404 messages.
 */
export function stripUrlQueryString(rawUrl: string | undefined | null): string {
  if (typeof rawUrl !== "string") return "/";
  const trimmed = rawUrl.trim();
  if (!trimmed) return "/";
  const withoutFragment = trimmed.split("#")[0];
  const withoutQuery = withoutFragment.split("?")[0];
  const normalized = withoutQuery || "/";
  return redactLogMessage(normalized.startsWith("/") || /^https?:\/\//i.test(normalized) ? normalized : `/${normalized}`);
}

/**
 * Sanitizes arbitrary error or log text to strip e-mails, JWTs, bearer tokens,
 * Discord webhook secrets, query secrets, and raw IPv4 addresses before emitting to stdout/stderr.
 */
export function redactLogMessage(input: unknown): string {
  const raw =
    input instanceof Error
      ? input.message
      : typeof input === "string"
        ? input
        : input == null
          ? ""
          : (() => {
              try {
                return JSON.stringify(input);
              } catch {
                return String(input);
              }
            })();

  return raw
    .replace(DISCORD_WEBHOOK_PATTERN, "https://discord.com/api/webhooks/[REDACTED]")
    .replace(BEARER_PATTERN, "Bearer [REDACTED]")
    .replace(JWT_PATTERN, "[REDACTED_JWT]")
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]")
    .replace(PHONE_PATTERN, "[REDACTED_PHONE]")
    .replace(SECRET_PARAM_PATTERN, "$1=[REDACTED]")
    .replace(IPV4_PATTERN, "[REDACTED_IP]")
    .slice(0, 600);
}
