import { getAdminFirestore } from "../_lib/firebaseAdmin.js";
import { applySecurityHeaders } from "../_lib/securityHeaders.js";
import { applyEndpointCorsPolicy } from "../_lib/corsPolicy.js";
import { redactLogMessage } from "../_lib/logRedaction.js";
import {
  checkDistributedAnalyticsRateLimit,
  extractTransientClientIp,
  persistSanitizedAnalyticsEvent,
  validateAndSanitizeAnalyticsPayload,
  type SanitizedAnalyticsEvent,
} from "../_lib/analyticsSecurity.js";

// In-memory telemetry buffer for warm container invocations (privacy-sanitized only)
const serverlessAnalyticsEvents: SanitizedAnalyticsEvent[] = [];

async function parseBody(req: any): Promise<any> {
  if (req.body !== undefined) {
    if (typeof req.body === "string") {
      try {
        return JSON.parse(req.body);
      } catch {
        return null;
      }
    }
    if (typeof req.body === "object") return req.body;
  }
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk: any) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

export default async function handler(req: any, res: any) {
  applySecurityHeaders(res, process.env.NODE_ENV === "production");

  const corsResult = applyEndpointCorsPolicy(req, res, {
    policyClass: "AUTHENTICATED_OR_TELEMETRY",
    methods: "POST, OPTIONS",
  });

  if (!corsResult.allowed) {
    return res.status(corsResult.statusCode || 403).json({
      success: false,
      code: corsResult.code || "CORS_ORIGIN_FORBIDDEN",
      error: corsResult.error || "Origem não autorizada.",
    });
  }

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      code: "METHOD_NOT_ALLOWED",
      error: "Método não permitido. Utilize POST para registrar eventos analíticos.",
    });
  }

  try {
    const firestore = getAdminFirestore();

    // 1. Distributed anti-flooding rate limit (keyed strictly by non-reversible HMAC hash; raw IP never stored/returned)
    const rateLimit = await checkDistributedAnalyticsRateLimit({
      transientClientIp: extractTransientClientIp(req),
      firestore,
    });

    if (!rateLimit.allowed) {
      res.setHeader("Retry-After", String(rateLimit.retryAfterSeconds));
      return res.status(429).json({
        success: false,
        code: "ANALYTICS_RATE_LIMITED",
        error: "Limite temporário de envio de telemetria atingido. Aguarde antes de tentar novamente.",
      });
    }

    // 2. Strict payload validation BEFORE any counter/storage write
    const body = await parseBody(req);
    const validation = validateAndSanitizeAnalyticsPayload(
      body,
      typeof req.headers?.["user-agent"] === "string" ? req.headers["user-agent"] : undefined
    );

    if (!("event" in validation)) {
      return res.status(validation.statusCode).json({
        success: false,
        code: validation.code,
        error: validation.error,
      });
    }

    const sanitizedEvent = validation.event;

    serverlessAnalyticsEvents.unshift(sanitizedEvent);
    if (serverlessAnalyticsEvents.length > 200) {
      serverlessAnalyticsEvents.pop();
    }

    // 3. Persist strictly minimized, non-identifying analytics record to Firestore via shared helper
    if (firestore) {
      try {
        await persistSanitizedAnalyticsEvent(firestore, sanitizedEvent);
      } catch (fsErr: any) {
        console.warn(
          "[Analytics Track API] Aviso ao persistir no Firestore:",
          redactLogMessage(fsErr?.message || fsErr)
        );
      }
    }

    return res.status(200).json({
      success: true,
      eventName: sanitizedEvent.eventName,
      path: sanitizedEvent.path,
      deviceCategory: sanitizedEvent.deviceCategory,
      timestamp: sanitizedEvent.timestamp,
    });
  } catch (err: any) {
    console.error("[Analytics Track API Fatal Error]:", redactLogMessage(err?.message || err));
    return res.status(500).json({
      success: false,
      code: "ANALYTICS_INTERNAL_ERROR",
      error: "Erro interno ao registrar telemetria.",
    });
  }
}
