import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  checkDistributedAnalyticsRateLimit,
  persistSanitizedAnalyticsEvent,
  resetAnalyticsRateLimitMemoryForTests,
  validateAndSanitizeAnalyticsPayload,
} from "../../api/_lib/analyticsSecurity";
import {
  maskEmailForDiscord,
  maskSenderNameForDiscord,
  sendFeedbackToDiscord,
} from "../../api/support/send-feedback";
import { PRIVACY_POLICY_DATA } from "../data/legalDocumentsData";

const repoRoot = path.resolve(__dirname, "../..");

function createInMemoryFirestoreMock() {
  const collections = new Map<string, Map<string, any>>();
  const getCol = (name: string) => {
    if (!collections.has(name)) collections.set(name, new Map());
    return collections.get(name)!;
  };

  return {
    collections,
    collection(name: string) {
      const col = getCol(name);
      return {
        doc(id: string) {
          return {
            async get() {
              const data = col.get(id);
              return { exists: data !== undefined, data: () => data };
            },
            async set(data: any, options?: { merge?: boolean }) {
              if (options?.merge && col.has(id)) {
                col.set(id, { ...col.get(id), ...data });
              } else {
                col.set(id, data);
              }
            },
          };
        },
      };
    },
    async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
      const tx = {
        async get(docRef: any) {
          return docRef.get();
        },
        set(docRef: any, data: any, options?: { merge?: boolean }) {
          return docRef.set(data, options);
        },
      };
      return fn(tx);
    },
  };
}

describe("LOCALIZA+ v1.10.13 — Etapa 2.4: Privacidade e Segurança de Analytics, Discord e HMAC", () => {
  const originalDiscordWebhook = process.env.DISCORD_FEEDBACK_WEBHOOK_URL;

  beforeEach(() => {
    resetAnalyticsRateLimitMemoryForTests();
  });

  afterEach(() => {
    if (originalDiscordWebhook === undefined) {
      delete process.env.DISCORD_FEEDBACK_WEBHOOK_URL;
    } else {
      process.env.DISCORD_FEEDBACK_WEBHOOK_URL = originalDiscordWebhook;
    }
    vi.restoreAllMocks();
  });

  describe("1. Roteamento e persistência unificada de analytics", () => {
    it("vercel.json roteia /api/* para /api (api/index.ts -> Express server.ts)", () => {
      const vercelJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "vercel.json"), "utf-8"));
      const apiRewrite = (vercelJson.rewrites || []).find(
        (r: any) => r.source === "/api/(.*)"
      );
      expect(apiRewrite).toBeDefined();
      expect(apiRewrite.destination).toBe("/api?__route=$1");

      const apiIndex = fs.readFileSync(path.join(repoRoot, "api/index.ts"), "utf-8");
      expect(apiIndex).toContain("server");
    });

    it("server.ts e api/analytics/track.ts reutilizam persistSanitizedAnalyticsEvent", () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      const trackCode = fs.readFileSync(path.join(repoRoot, "api/analytics/track.ts"), "utf-8");
      expect(serverCode).toContain("persistSanitizedAnalyticsEvent(adminDb, sanitizedEvent)");
      expect(trackCode).toContain("persistSanitizedAnalyticsEvent(firestore, sanitizedEvent)");
    });

    it("persistSanitizedAnalyticsEvent grava apenas os 5 campos minimizados (sem IP, UID, email ou query string)", async () => {
      const db = createInMemoryFirestoreMock();
      const validation = validateAndSanitizeAnalyticsPayload(
        {
          eventName: "page_view",
          path: "/objetos?email=aluno@ifpr.edu.br&token=SECRET123",
          params: {
            tab: "achados",
            email: "aluno@ifpr.edu.br",
            uid: "raw-uid-123",
            count: 2,
          },
        },
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile"
      );

      expect("event" in validation).toBe(true);
      if (!("event" in validation)) return;

      // Injeta propriedades extras indevidas para confirmar que o helper nunca as persiste
      const pollutedEvent: any = {
        ...validation.event,
        ip: "203.0.113.55",
        uid: "raw-uid-123",
        email: "aluno@ifpr.edu.br",
      };

      const res = await persistSanitizedAnalyticsEvent(db, pollutedEvent);
      expect(res.persisted).toBe(true);
      expect(res.docId).toMatch(/^evt-\d+-[a-f0-9]{8}$/);

      const savedDocs = Array.from(db.collections.get("analytics_events")?.values() || []);
      expect(savedDocs).toHaveLength(1);
      const saved = savedDocs[0];
      expect(Object.keys(saved).sort()).toEqual([
        "deviceCategory",
        "eventName",
        "params",
        "path",
        "timestamp",
      ]);
      expect(saved.path).toBe("/objetos");
      expect(saved.deviceCategory).toBe("mobile");
      expect(saved.params).toEqual({ tab: "achados", count: 2 });
      expect(JSON.stringify(saved)).not.toContain("203.0.113.55");
      expect(JSON.stringify(saved)).not.toContain("raw-uid-123");
      expect(JSON.stringify(saved)).not.toContain("aluno@ifpr.edu.br");
      expect(JSON.stringify(saved)).not.toContain("SECRET123");
    });

    it("persistSanitizedAnalyticsEvent retorna FIRESTORE_UNAVAILABLE sem lançar erro quando Firestore é nulo", async () => {
      const result = await persistSanitizedAnalyticsEvent(null, {
        eventName: "page_view",
        path: "/",
        deviceCategory: "desktop",
        params: {},
        timestamp: new Date().toISOString(),
      });
      expect(result).toEqual({ persisted: false, reason: "FIRESTORE_UNAVAILABLE" });
    });

    it("server.ts /api/analytics/metrics preserva RBAC (401/403) e consulta analytics_events para ADMIN", () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      const metricsStart = serverCode.indexOf('app.get(["/api/analytics/metrics"');
      const metricsSlice = serverCode.slice(metricsStart, metricsStart + 3200);
      expect(metricsSlice).toContain('code: "AUTH_INVALID_TOKEN"');
      expect(metricsSlice).toContain('code: "FORBIDDEN_NOT_ADMIN"');
      expect(metricsSlice).toContain('.collection("analytics_events")');
    });
  });

  describe("2. Minimização de dados pessoais no Discord e opt-in real de diagnósticos", () => {
    it("maskSenderNameForDiscord e maskEmailForDiscord mascaram PII preservando utilidade operacional", () => {
      expect(maskSenderNameForDiscord("Maria Oliveira Silva")).toBe("Maria O. S.");
      expect(maskSenderNameForDiscord("João")).toBe("J***");
      expect(maskSenderNameForDiscord("")).toBe("Não informado");

      const maskedEmail = maskEmailForDiscord("maria.silva@estudantes.ifpr.edu.br");
      expect(maskedEmail).not.toContain("maria.silva@");
      expect(maskedEmail).toMatch(/^m\*+a@estudantes\.ifpr\.edu\.br$/);
      expect(maskEmailForDiscord("ab@ifpr.edu.br")).toBe("a*@ifpr.edu.br");
      expect(maskEmailForDiscord("")).toBe("Não informado");
    });

    it("sendFeedbackToDiscord envia nome/e-mail mascarados, mantém protocolo e remove avatar_url externo do GitHub", async () => {
      process.env.DISCORD_FEEDBACK_WEBHOOK_URL = "https://discord.com/api/webhooks/123456/fake-test-token";
      let capturedBody: any = null;
      const mockFetch = vi.fn(async (_url: any, init?: any) => {
        capturedBody = JSON.parse(String(init?.body || "{}"));
        return { ok: true, status: 204, statusText: "No Content", text: async () => "" } as any;
      });

      const result = await sendFeedbackToDiscord(
        {
          protocol: "IFPR-SUP-TEST01",
          name: "Carlos Eduardo Mendes",
          email: "carlos.mendes@estudantes.ifpr.edu.br",
          category: "BUG_REPORT",
          subject: "Erro ao abrir página",
          message: "Mensagem de teste para suporte.",
          priority: "ALTA",
          timestamp: "2026-12-31T12:00:00.000Z",
        },
        { fetchImpl: mockFetch as any }
      );

      expect(result).toEqual({ sent: true, status: "SENT" });
      expect(capturedBody).not.toBeNull();
      expect(capturedBody.avatar_url).toBeUndefined();
      const serialized = JSON.stringify(capturedBody);
      expect(serialized).not.toContain("raw.githubusercontent.com/lucide-icons");
      expect(serialized).not.toContain("Carlos Eduardo Mendes");
      expect(serialized).not.toContain("carlos.mendes@estudantes.ifpr.edu.br");
      expect(serialized).toContain("Carlos E. M.");
      expect(serialized).toContain("IFPR-SUP-TEST01");
      expect(serialized).toContain("@estudantes.ifpr.edu.br");
    });

    it("server.ts não sintetiza clientDiagnostics a partir de User-Agent quando usuário não optou", () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      const routeStart = serverCode.indexOf('["/api/support/send-feedback"');
      const routeSlice = serverCode.slice(routeStart, routeStart + 1800);
      expect(routeSlice).not.toContain('userAgent: req.headers["user-agent"]');
      expect(routeSlice).toContain("clientDiagnostics: safeClientDiagnostics || undefined");
    });

    it("server.ts (função legada sendFeedbackToDiscord) e functions/src/index.ts também mascaram e removem ícones externos", () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      const legacyStart = serverCode.indexOf("async function sendFeedbackToDiscord");
      const legacySlice = serverCode.slice(legacyStart, legacyStart + 4200);
      expect(legacySlice).toContain("maskSenderNameForDiscord(ticket.name)");
      expect(legacySlice).toContain("maskEmailForDiscord(ticket.email)");
      expect(legacySlice).not.toContain("raw.githubusercontent.com/lucide-icons");

      const fnSrc = fs.readFileSync(path.join(repoRoot, "functions/src/index.ts"), "utf-8");
      const fnLib = fs.readFileSync(path.join(repoRoot, "functions/lib/index.js"), "utf-8");
      expect(fnSrc).toContain("maskEmail = true, maskName = true");
      expect(fnSrc).not.toContain("life-buoy.png");
      expect(fnSrc).not.toContain("shield-check.png");
      expect(fnLib).toContain("maskEmail = true, maskName = true");
      expect(fnLib).not.toContain("life-buoy.png");
      expect(fnLib).not.toContain("shield-check.png");
    });
  });

  describe("3. Retenção e metadados TTL de analytics_rate_limits (HMAC)", () => {
    it("persiste hash HMAC não reversível, expiresAtMs e expiresAt (Date) sem IP bruto", async () => {
      const db = createInMemoryFirestoreMock();
      const rawIp = "198.51.100.77";
      const nowMs = 1798718400000;
      const res = await checkDistributedAnalyticsRateLimit({
        transientClientIp: rawIp,
        firestore: db,
        nowMs,
        limit: 10,
        windowMs: 60_000,
      });

      expect(res.allowed).toBe(true);
      expect(res.layer).toBe("distributed");

      const rateCol = db.collections.get("analytics_rate_limits");
      expect(rateCol?.size).toBe(1);

      const [[docId, docData]] = Array.from(rateCol!.entries());
      expect(docId).toMatch(/^[a-f0-9]{32}$/);
      expect(docId).not.toContain(rawIp);
      expect(JSON.stringify(docData)).not.toContain(rawIp);
      expect(docData.count).toBe(1);
      expect(typeof docData.expiresAtMs).toBe("number");
      expect(docData.expiresAt).toBeInstanceOf(Date);
      expect(docData.expiresAt.getTime()).toBe(docData.expiresAtMs);
      expect(typeof docData.updatedAt).toBe("string");
    });

    it("firebase.json não declara política TTL ativa e Política de Privacidade informa essa limitação com transparência", () => {
      const firebaseJson = fs.readFileSync(path.join(repoRoot, "firebase.json"), "utf-8");
      expect(firebaseJson.toLowerCase()).not.toContain("ttl");

      const sec7 = PRIVACY_POLICY_DATA.sections.find((s) => s.id === "sec-7");
      const sec7Text = (sec7?.bulletItems || []).join(" ");
      expect(sec7Text).toContain("analytics_rate_limits");
      expect(sec7Text).toContain("expiresAt");
      expect(sec7Text).toContain("não habilitada por padrão");
    });
  });
});
