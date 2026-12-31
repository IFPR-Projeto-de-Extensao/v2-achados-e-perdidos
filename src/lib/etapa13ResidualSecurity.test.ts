import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import http from "http";
import type { AddressInfo } from "net";

const firebaseAdminMocks = vi.hoisted(() => ({
  verifyIdToken: vi.fn(),
  verifyServerlessCallerAccess: vi.fn(),
  docGet: vi.fn(),
  docUpdate: vi.fn(),
  getAdminAuth: vi.fn(),
  getAdminFirestore: vi.fn(),
}));

vi.mock("../../api/_lib/firebaseAdmin.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/_lib/firebaseAdmin.js")>();
  return {
    ...actual,
    getAdminAuth: firebaseAdminMocks.getAdminAuth,
    getAdminFirestore: firebaseAdminMocks.getAdminFirestore,
    verifyServerlessCallerAccess: firebaseAdminMocks.verifyServerlessCallerAccess,
    getFirebaseAdminCredentialDiagnostics: () => ({
      hasExplicitServiceAccount: false,
      source: "none",
    }),
  };
});

import {
  NON_API_ALIAS_PREFIXES,
  isKnownApiRoutePath,
  normalizeApiRoutePath,
  classifyApiRouteCorsPolicy,
  applyEndpointCorsPolicy,
} from "../../api/_lib/corsPolicy";
import {
  hashTechnicalId,
  redactEmailForLog,
  redactLogMessage,
  stripUrlQueryString,
} from "../../api/_lib/logRedaction";
import {
  resolveDiscordInstitutionalRegistrar,
  sanitizeDiscordPublicText,
} from "../../api/_lib/discordPrivacy";
import notifyNovosAchadosHandler from "../../api/items/notify-novos-achados";
import notifyNovasPerdasHandler from "../../api/items/notify-novas-perdas";
import {
  minimizeSupportClientDiagnostics,
  executeSupportFeedback,
  resetFeedbackDedupeCacheForTesting,
} from "../../api/support/send-feedback";
import { CSP_DIRECTIVES, buildContentSecurityPolicy } from "./securityHeaders";
import { getSafeAvatarUrl } from "./avatarUtils";

function createMockRes() {
  const headers: Record<string, string | string[]> = {};
  let statusCode = 200;
  let jsonBody: any = null;
  let ended = false;
  const res: any = {
    headers,
    get statusCode() {
      return statusCode;
    },
    set statusCode(val: number) {
      statusCode = val;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    setHeader(name: string, val: string | string[]) {
      headers[name.toLowerCase()] = val;
      return res;
    },
    header(name: string, val: string | string[]) {
      headers[name.toLowerCase()] = val;
      return res;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: any) {
      jsonBody = payload;
      ended = true;
      return res;
    },
    end() {
      ended = true;
      return res;
    },
    getJsonBody() {
      return jsonBody;
    },
    isEnded() {
      return ended;
    },
  };
  return res;
}

describe("LOCALIZA+ v1.10.13 — Etapa 1.3: Correção das Vulnerabilidades Residuais de Segurança", () => {
  const repoRoot = path.resolve(__dirname, "../..");

  describe("1. VULN-03 — Política CORS nas rotas alternativas e preservação de autenticação", () => {
    const aliasCases: Array<{ alias: string; canonical: string; method: string; expected: string }> = [
      { alias: "/system/config", canonical: "/api/system/config", method: "GET", expected: "PUBLIC_READ" },
      { alias: "/system/config", canonical: "/api/system/config", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/debug/env", canonical: "/api/debug/env", method: "GET", expected: "ADMIN_SENSITIVE" },
      { alias: "/monitoring/metrics", canonical: "/api/monitoring/metrics", method: "GET", expected: "ADMIN_SENSITIVE" },
      { alias: "/automation/notify-item-returned", canonical: "/api/automation/notify-item-returned", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/gemini/chat", canonical: "/api/gemini/chat", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/signature/send-request", canonical: "/api/signature/send-request", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/signature/confirm-staff-signature", canonical: "/api/signature/confirm-staff-signature", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/support/send-feedback", canonical: "/api/support/send-feedback", method: "POST", expected: "AUTHENTICATED_OR_TELEMETRY" },
      { alias: "/health", canonical: "/api/health", method: "GET", expected: "PUBLIC_READ" },
      { alias: "/items/register-return", canonical: "/api/items/register-return", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/items/reopen-return", canonical: "/api/items/reopen-return", method: "POST", expected: "ADMIN_SENSITIVE" },
      { alias: "/items/private-return-records", canonical: "/api/items/private-return-records", method: "GET", expected: "ADMIN_SENSITIVE" },
      { alias: "/items/public-history", canonical: "/api/items/public-history", method: "GET", expected: "PUBLIC_READ" },
    ];

    it("deve reconhecer todos os prefixos alternativos sem /api/ e normalizá-los corretamente", () => {
      for (const prefix of ["/system/", "/debug/", "/monitoring/", "/automation/", "/gemini/", "/signature/", "/support/"]) {
        expect(NON_API_ALIAS_PREFIXES).toContain(prefix);
      }
      expect(isKnownApiRoutePath("/health")).toBe(true);
      expect(isKnownApiRoutePath("/health/")).toBe(true);
      expect(normalizeApiRoutePath("/health")).toBe("/api/health");
      expect(normalizeApiRoutePath("/debug/env?token=abc")).toBe("/api/debug/env");
      expect(isKnownApiRoutePath("/objetos")).toBe(false);
    });

    it("deve classificar aliases sem /api/ exatamente igual às rotas /api/ equivalentes", () => {
      for (const tc of aliasCases) {
        expect(isKnownApiRoutePath(tc.alias)).toBe(true);
        expect(isKnownApiRoutePath(tc.canonical)).toBe(true);
        expect(normalizeApiRoutePath(tc.alias)).toBe(tc.canonical);

        const aliasPolicy = classifyApiRouteCorsPolicy(tc.alias, tc.method);
        const canonicalPolicy = classifyApiRouteCorsPolicy(tc.canonical, tc.method);
        expect(aliasPolicy).toBe(tc.expected);
        expect(canonicalPolicy).toBe(tc.expected);
        expect(aliasPolicy).toBe(canonicalPolicy);
      }
    });

    it("deve ecoar origem permitida (nunca '*'), bloquear origem não permitida com 403 e permitir requisição sem Origin", () => {
      // Origem permitida
      const allowedRes = createMockRes();
      const allowed = applyEndpointCorsPolicy(
        { method: "POST", headers: { origin: "https://localizamais.pclp.com.br" } },
        allowedRes,
        { policyClass: "ADMIN_SENSITIVE", methods: "POST, OPTIONS" }
      );
      expect(allowed.allowed).toBe(true);
      expect(allowedRes.getHeader("access-control-allow-origin")).toBe("https://localizamais.pclp.com.br");
      expect(allowedRes.getHeader("access-control-allow-origin")).not.toBe("*");
      expect(String(allowedRes.getHeader("vary")).toLowerCase()).toContain("origin");

      // Origem não permitida
      const blockedRes = createMockRes();
      const blocked = applyEndpointCorsPolicy(
        { method: "POST", headers: { origin: "https://attacker.example.com" } },
        blockedRes,
        { policyClass: "ADMIN_SENSITIVE", methods: "POST, OPTIONS" }
      );
      expect(blocked.allowed).toBe(false);
      expect(blocked.statusCode).toBe(403);
      expect(blocked.code).toBe("CORS_ORIGIN_FORBIDDEN");
      expect(blockedRes.getHeader("access-control-allow-origin")).toBeUndefined();

      // Sem Origin (server-to-server / curl) passa CORS, mas não substitui autenticação
      const noOriginRes = createMockRes();
      const noOrigin = applyEndpointCorsPolicy(
        { method: "POST", headers: {} },
        noOriginRes,
        { policyClass: "ADMIN_SENSITIVE", methods: "POST, OPTIONS" }
      );
      expect(noOrigin.allowed).toBe(true);
      expect(noOrigin.origin).toBeNull();
      expect(noOriginRes.getHeader("access-control-allow-origin")).toBeUndefined();
    });

    it("middleware real do server.ts deve aplicar CORS nos aliases e manter 401 sem token Bearer independentemente de Origin", async () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      expect(serverCode).toContain("const isApiRoute = isKnownApiRoutePath(requestPath);");
      expect(serverCode).toContain("const normalizedPath = normalizeApiRoutePath(requestPath);");

      const { default: app } = await import("../../server");
      const server = http.createServer(app);
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      const baseUrl = `http://127.0.0.1:${port}`;

      try {
        // 1. Alias /debug/env com origem não permitida -> 403 CORS
        const disallowedResp = await fetch(`${baseUrl}/debug/env`, {
          headers: { Origin: "https://evil.example.org" },
        });
        expect(disallowedResp.status).toBe(403);
        expect(disallowedResp.headers.get("access-control-allow-origin")).toBeNull();

        // 2. Alias /debug/env com origem permitida mas SEM Bearer -> 401 (CORS não substitui auth)
        const allowedNoAuthResp = await fetch(`${baseUrl}/debug/env`, {
          headers: { Origin: "https://localizamais.pclp.com.br" },
        });
        expect(allowedNoAuthResp.status).toBe(401);
        expect(allowedNoAuthResp.headers.get("access-control-allow-origin")).toBe(
          "https://localizamais.pclp.com.br"
        );

        // 3. Alias /debug/env SEM Origin e SEM Bearer -> 401
        const noOriginNoAuthResp = await fetch(`${baseUrl}/debug/env`);
        expect(noOriginNoAuthResp.status).toBe(401);

        // 4. Preflight OPTIONS em alias /signature/send-request de origem maliciosa -> 403
        const preflightBlocked = await fetch(`${baseUrl}/signature/send-request`, {
          method: "OPTIONS",
          headers: {
            Origin: "https://evil.example.org",
            "Access-Control-Request-Method": "POST",
          },
        });
        expect(preflightBlocked.status).toBe(403);
      } finally {
        await new Promise<void>((resolve, reject) =>
          server.close((err) => (err ? reject(err) : resolve()))
        );
      }
    });
  });

  describe("2. VULN-06 — Proteção e redação de logs sensíveis", () => {
    it("deve redigir tokens Bearer, JWTs, e-mails, IPs, webhooks Discord e parâmetros secretos de URL", () => {
      const sampleJwt = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJ1c2VyMTIzIn0.signaturepart12345";
      const sampleWebhook = "https://discord.com/api/webhooks/123456789012345678/super-secret-webhook-token";
      const rawLog = `Falha para aluno@ifpr.edu.br Bearer abcDEF123.456 jwt=${sampleJwt} ip=203.0.113.42 url=/reset?oobCode=SECRET_OOB&access_token=TOK999&id_token=IDT888&key=K777 hook=${sampleWebhook}`;

      const redacted = redactLogMessage(rawLog);
      expect(redacted).not.toContain("aluno@ifpr.edu.br");
      expect(redacted).not.toContain("abcDEF123.456");
      expect(redacted).not.toContain(sampleJwt);
      expect(redacted).not.toContain("203.0.113.42");
      expect(redacted).not.toContain("SECRET_OOB");
      expect(redacted).not.toContain("TOK999");
      expect(redacted).not.toContain("IDT888");
      expect(redacted).not.toContain("K777");
      expect(redacted).not.toContain("super-secret-webhook-token");
      expect(redacted).toContain("[REDACTED_EMAIL]");
      expect(redacted).toContain("Bearer [REDACTED]");
      expect(redacted).toContain("[REDACTED_JWT]");
      expect(redacted).toContain("[REDACTED_IP]");
      expect(redacted).toContain("https://discord.com/api/webhooks/[REDACTED]");
    });

    it("deve mascarar UIDs e e-mails de forma determinística e não reversível", () => {
      const uid = "firebase-uid-raw-987654";
      const email = "servidor.teste@ifpr.edu.br";
      const hashedUid = hashTechnicalId(uid, "uid");
      const hashedEmail = redactEmailForLog(email);

      expect(hashedUid).toMatch(/^uid:[a-f0-9]{12}$/);
      expect(hashedUid).not.toContain(uid);
      expect(hashTechnicalId(uid, "uid")).toBe(hashedUid);

      expect(hashedEmail).toMatch(/^\[EMAIL_REDACTED#[a-f0-9]{10}\]$/);
      expect(hashedEmail).not.toContain(email);
      expect(redactEmailForLog(email.toUpperCase())).toBe(hashedEmail);
    });

    it("stripUrlQueryString deve remover query strings e fragmentos antes de logging/404", () => {
      expect(
        stripUrlQueryString("/redefinir-senha?oobCode=SEGREDO123&signatureToken=SIG456#frag")
      ).toBe("/redefinir-senha");
      expect(stripUrlQueryString("api/items/public-catalog?token=xyz")).toBe("/api/items/public-catalog");
      expect(stripUrlQueryString("")).toBe("/");
      expect(stripUrlQueryString(undefined)).toBe("/");
    });

    it("api/index.ts e api/system/config.ts devem utilizar os helpers centrais de redação", () => {
      const apiIndexCode = fs.readFileSync(path.join(repoRoot, "api/index.ts"), "utf-8");
      expect(apiIndexCode).toContain("stripUrlQueryString");
      expect(apiIndexCode).toContain("redactLogMessage");

      const sysConfigCode = fs.readFileSync(path.join(repoRoot, "api/system/config.ts"), "utf-8");
      expect(sysConfigCode).toContain("hashTechnicalId(adminUid");
      expect(sysConfigCode).toContain("redactEmailForLog(adminEmail)");
      expect(sysConfigCode).toContain("redactLogMessage(");
    });
  });

  describe("3. VULN-07 — Privacidade nos webhooks públicos do Discord", () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
      vi.clearAllMocks();
      process.env.DISCORD_NOVOS_ACHADOS_WEBHOOK_URL = "https://discord.com/api/webhooks/111/test-achados";
      process.env.DISCORD_NOVAS_PERDAS_WEBHOOK_URL = "https://discord.com/api/webhooks/222/test-perdas";
      firebaseAdminMocks.getAdminAuth.mockReturnValue({
        verifyIdToken: firebaseAdminMocks.verifyIdToken,
      });
      firebaseAdminMocks.getAdminFirestore.mockReturnValue({
        collection: () => ({
          doc: () => ({
            get: firebaseAdminMocks.docGet,
          }),
        }),
      });
      firebaseAdminMocks.verifyIdToken.mockResolvedValue({ uid: "uid-staff-secret-001" });
      firebaseAdminMocks.verifyServerlessCallerAccess.mockResolvedValue({
        isBlocked: false,
        isAdmin: false,
        role: "SERVIDOR",
      });
      firebaseAdminMocks.docUpdate.mockResolvedValue(undefined);
    });

    afterEach(() => {
      global.fetch = originalFetch;
      delete process.env.DISCORD_NOVOS_ACHADOS_WEBHOOK_URL;
      delete process.env.DISCORD_NOVAS_PERDAS_WEBHOOK_URL;
    });

    it("deve mapear papéis para rótulos institucionais e redigir PII inline (e-mail, telefone, CPF, RG)", () => {
      expect(resolveDiscordInstitutionalRegistrar("ADMIN")).toBe("Administração IFPR");
      expect(resolveDiscordInstitutionalRegistrar("SERVIDOR")).toBe("Servidor IFPR");
      expect(resolveDiscordInstitutionalRegistrar("ALUNO")).toBe("Comunidade Acadêmica IFPR");
      expect(resolveDiscordInstitutionalRegistrar("INTRUSO")).toBe("Comunidade Externa");
      expect(resolveDiscordInstitutionalRegistrar(undefined)).toBe("Comunidade IFPR");

      const cleaned = sanitizeDiscordPublicText(
        "Ligar para (43) 99988-7766 ou maria.silva@ifpr.edu.br, CPF 123.456.789-01, RG 12.345.678-9.",
        500
      );
      expect(cleaned).not.toContain("99988-7766");
      expect(cleaned).not.toContain("maria.silva@ifpr.edu.br");
      expect(cleaned).not.toContain("123.456.789-01");
      expect(cleaned).not.toContain("12.345.678-9");
      expect(cleaned).toContain("[contato privado]");
      expect(cleaned).toContain("[telefone privado]");
      expect(cleaned).toContain("[documento privado]");
    });

    it("notify-novos-achados não deve enviar nome civil, e-mail, telefone, CPF ou UID em registro legado", async () => {
      let capturedPayload = "";
      global.fetch = vi.fn(async (_url: any, init: any) => {
        capturedPayload = String(init?.body || "");
        return new Response(null, { status: 204 });
      }) as any;

      firebaseAdminMocks.docGet.mockResolvedValue({
        exists: true,
        ref: { update: firebaseAdminMocks.docUpdate },
        data: () => ({
          type: "ENCONTRADO",
          title: "Carteira encontrada - contato joao@ifpr.edu.br",
          description: "Pertence localizado perto da sala 12. Fone (43) 98877-6655 CPF 111.222.333-44",
          location: "Bloco A",
          category: "Documentos",
          status: "DISPONIVEL",
          registeredByUserId: "uid-legado-privado-999",
          registeredByName: "João Carlos Pereira",
          registeredByRole: "SERVIDOR",
          discordNotified: false,
        }),
      });

      const req = {
        method: "POST",
        headers: { authorization: "Bearer valid-test-token" },
        body: { itemId: "item-achado-01" },
      };
      const res = createMockRes();
      await notifyNovosAchadosHandler(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.getJsonBody()?.discordDispatched).toBe(true);
      expect(capturedPayload).toContain("Servidor IFPR");
      expect(capturedPayload).not.toContain("João Carlos Pereira");
      expect(capturedPayload).not.toContain("joao@ifpr.edu.br");
      expect(capturedPayload).not.toContain("98877-6655");
      expect(capturedPayload).not.toContain("111.222.333-44");
      expect(capturedPayload).not.toContain("uid-legado-privado-999");
      expect(capturedPayload).not.toContain("uid-staff-secret-001");
    });

    it("notify-novas-perdas não deve enviar nome civil, e-mail, telefone ou UID em registro legado", async () => {
      let capturedPayload = "";
      global.fetch = vi.fn(async (_url: any, init: any) => {
        capturedPayload = String(init?.body || "");
        return new Response(null, { status: 204 });
      }) as any;

      firebaseAdminMocks.docGet.mockResolvedValue({
        exists: true,
        ref: { update: firebaseAdminMocks.docUpdate },
        data: () => ({
          type: "PERDIDO",
          title: "Garrafa térmica perdida (43) 99123-4567",
          description: "Qualquer aviso para aluna.teste@ifpr.edu.br ou RG 9.876.543-2",
          location: "Biblioteca",
          category: "Utensílios",
          status: "PERDIDO",
          registeredByUserId: "uid-aluna-privado-777",
          registeredByName: "Ana Beatriz Souza",
          registeredByRole: "ALUNO",
          discordNotified: false,
        }),
      });

      const req = {
        method: "POST",
        headers: { authorization: "Bearer valid-test-token" },
        body: { itemId: "item-perda-01" },
      };
      const res = createMockRes();
      await notifyNovasPerdasHandler(req, res);

      expect(res.statusCode).toBe(200);
      expect(res.getJsonBody()?.discordDispatched).toBe(true);
      expect(capturedPayload).toContain("Comunidade Acadêmica IFPR");
      expect(capturedPayload).not.toContain("Ana Beatriz Souza");
      expect(capturedPayload).not.toContain("aluna.teste@ifpr.edu.br");
      expect(capturedPayload).not.toContain("99123-4567");
      expect(capturedPayload).not.toContain("9.876.543-2");
      expect(capturedPayload).not.toContain("uid-aluna-privado-777");
      expect(capturedPayload).not.toContain("uid-staff-secret-001");
    });

    it("server.ts deve utilizar os mesmos helpers compartilhados nos dois webhooks do Discord", () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      expect(serverCode).toContain("resolveDiscordInstitutionalRegistrar");
      expect(serverCode).toContain("sanitizeDiscordPublicText");
    });
  });

  describe("4. RISK-02 — Minimização de diagnósticos no fluxo de suporte/feedback", () => {
    beforeEach(() => {
      resetFeedbackDedupeCacheForTesting();
      process.env.DISCORD_FEEDBACK_WEBHOOK_URL = "https://discord.com/api/webhooks/333/test-feedback";
    });

    afterEach(() => {
      delete process.env.DISCORD_FEEDBACK_WEBHOOK_URL;
    });

    it("minimizeSupportClientDiagnostics deve descartar IP bruto, full User-Agent e query strings", () => {
      const rawUA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A.240305) AppleWebKit/537.36 Chrome/123.0.6312.40 Mobile Safari/537.36";
      const minimized = minimizeSupportClientDiagnostics({
        ip: "203.0.113.45",
        clientIp: "198.51.100.10",
        remoteAddress: "192.0.2.5",
        userAgent: rawUA,
        screen: "390x844",
        currentPath: "/objetos?token=segredo&itemId=123#topo",
        online: true,
        language: "pt-BR",
      });

      expect(minimized).toEqual({
        screen: "390x844",
        currentPath: "/objetos",
        online: true,
        language: "pt-BR",
        clientFamily: "Mobile / Android",
      });
      const serialized = JSON.stringify(minimized);
      expect(serialized).not.toContain("203.0.113.45");
      expect(serialized).not.toContain("198.51.100.10");
      expect(serialized).not.toContain("Pixel 8");
      expect(serialized).not.toContain("token=segredo");
    });

    it("executeSupportFeedback não deve enviar IP bruto, full User-Agent nem query string para SMTP, Discord ou Firestore", async () => {
      const rawUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36";
      let capturedMail: any = null;
      let capturedDiscordBody = "";
      const savedDocs: Record<string, any> = {};

      const mockTransporter: any = {
        sendMail: vi.fn(async (mail: any) => {
          capturedMail = mail;
          return { messageId: "msg-risk02-01" };
        }),
      };

      const mockFetch = vi.fn(async (_url: any, init: any) => {
        capturedDiscordBody = String(init?.body || "");
        return new Response(null, { status: 204 });
      }) as any;

      const mockAdminDb = {
        collection: (name: string) => ({
          doc: (id: string) => ({
            get: async () => ({ exists: false }),
            set: async (data: any) => {
              savedDocs[`${name}/${id}`] = data;
            },
          }),
        }),
      };

      const result = await executeSupportFeedback(
        {
          name: "Carlos Teste",
          email: "carlos@ifpr.edu.br",
          category: "BUG_REPORT",
          subject: "Erro ao abrir filtro",
          message: "Botão não respondeu no celular.",
          priority: "MEDIA",
          clientRequestId: "risk02req001",
          clientDiagnostics: {
            ip: "203.0.113.45",
            userAgent: rawUA,
            screen: "1280x720",
            currentPath: "/suporte?secret=XYZ987",
            online: true,
            language: "pt-BR",
          },
        },
        {
          transporter: mockTransporter,
          fetchImpl: mockFetch,
          adminFirestore: mockAdminDb,
          nowMs: 1735590000000,
        }
      );

      expect(result.statusCode).toBe(200);
      expect(result.payload.deliveryOutcome).toBe("COMPLETE");

      const mailText = `${capturedMail?.text || ""}\n${capturedMail?.html || ""}`;
      expect(mailText).not.toContain("203.0.113.45");
      expect(mailText).not.toContain(rawUA);
      expect(mailText).not.toContain("secret=XYZ987");
      expect(mailText).toContain("Desktop / Chrome");
      expect(mailText).toContain("1280x720");
      expect(mailText).toContain("/suporte");

      expect(capturedDiscordBody).not.toContain("203.0.113.45");
      expect(capturedDiscordBody).not.toContain(rawUA);
      expect(capturedDiscordBody).not.toContain("secret=XYZ987");
      expect(capturedDiscordBody).toContain("Desktop / Chrome");

      const ticketDoc = Object.entries(savedDocs).find(([k]) => k.startsWith("support_tickets/"))?.[1];
      expect(ticketDoc).toBeDefined();
      expect(ticketDoc.clientDiagnostics).toEqual({
        screen: "1280x720",
        currentPath: "/suporte",
        online: true,
        language: "pt-BR",
        clientFamily: "Desktop / Chrome",
      });
    });

    it("server.ts e supportFeedbackService.ts não devem repassar IP bruto nem navigator.userAgent", () => {
      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      const feedbackStart = serverCode.indexOf('"/api/support/send-feedback"');
      const feedbackSnippet = serverCode.slice(feedbackStart, feedbackStart + 2500);
      expect(feedbackSnippet).not.toContain("ip: getClientIp(req)");
      expect(feedbackSnippet).toContain("minimizeSupportClientDiagnostics");

      const serviceCode = fs.readFileSync(path.join(repoRoot, "src/lib/supportFeedbackService.ts"), "utf-8");
      expect(serviceCode).not.toContain("navigator.userAgent");
      expect(serviceCode).not.toContain("window.location.search");
    });
  });

  describe("5. RISK-03 — Remoção de DiceBear da CSP e fallback local de avatares", () => {
    it("CSP_DIRECTIVES, vercel.json e server.ts não devem mais permitir dicebear.com", () => {
      const generated = buildContentSecurityPolicy();
      expect(CSP_DIRECTIVES["img-src"].join(" ")).not.toContain("dicebear.com");
      expect(CSP_DIRECTIVES["connect-src"].join(" ")).not.toContain("dicebear.com");
      expect(generated).not.toContain("dicebear.com");
      expect(CSP_DIRECTIVES["script-src"]).not.toContain("'unsafe-inline'");
      expect(CSP_DIRECTIVES["script-src"]).not.toContain("'unsafe-eval'");
      expect(CSP_DIRECTIVES["object-src"]).toEqual(["'none'"]);
      expect(CSP_DIRECTIVES["img-src"]).toContain("https://*.googleusercontent.com");

      const vercelJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "vercel.json"), "utf-8"));
      const rootCsp = vercelJson.headers
        .find((h: any) => h.source === "/(.*)")
        .headers.find((h: any) => h.key === "Content-Security-Policy").value;
      expect(rootCsp).not.toContain("dicebear.com");
      expect(rootCsp).toContain("https://*.googleusercontent.com");

      const serverCode = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");
      expect(serverCode).not.toContain("dicebear.com");
    });

    it("getSafeAvatarUrl deve interceptar URLs legadas do DiceBear e retornar SVG local", () => {
      const safeUrl = getSafeAvatarUrl(
        "https://api.dicebear.com/7.x/avataaars/svg?seed=usuario-legado",
        "Maria Silva"
      );
      expect(safeUrl).not.toContain("dicebear.com");
      expect(safeUrl.startsWith("data:image/svg+xml")).toBe(true);
    });
  });

  describe("6. RISK-04 — Impressão local de etiqueta QR resiliente a bloqueadores de pop-up", () => {
    it("ItemDetailModal deve renderizar QR localmente, ter guarda de impressão única, fallback iframe e avisos claros", () => {
      const modalCode = fs.readFileSync(
        path.join(repoRoot, "src/components/ItemDetailModal.tsx"),
        "utf-8"
      );
      const startIdx = modalCode.indexOf("const handlePrintQRTag = () => {");
      const endIdx = modalCode.indexOf("const handleSendEmailSubmit =", startIdx);
      expect(startIdx).toBeGreaterThan(-1);
      expect(endIdx).toBeGreaterThan(startIdx);

      const printFnCode = modalCode.slice(startIdx, endIdx);
      expect(printFnCode).toContain("renderToStaticMarkup");
      expect(printFnCode).toContain("<QRCodeSVG");
      expect(printFnCode).not.toContain("qrserver.com");
      expect(printFnCode).not.toContain("chart.googleapis.com");
      expect(printFnCode).toContain("const tryIframePrintFallback = (): boolean =>");
      expect(printFnCode).toContain("iframe.srcdoc = htmlContent;");
      expect(printFnCode).toContain("win.print();");
      expect(printFnCode).toContain("let didTriggerPrint = false;");
      expect(printFnCode).toContain("if (didTriggerPrint) return;");
      expect(printFnCode).toContain("Baixar QR PNG");
      expect(printFnCode).toContain("Pop-up bloqueado");
    });
  });
});
