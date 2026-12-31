import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  hashTechnicalId,
  redactLogMessage,
  redactEmailForLog,
  stripUrlQueryString,
} from "../../api/_lib/logRedaction";
import { sendFeedbackToDiscord } from "../../api/support/send-feedback";

const compensationMocks = vi.hoisted(() => ({
  getAdminAuth: vi.fn(),
  getAdminFirestore: vi.fn(),
  verifyServerlessCallerAccess: vi.fn(),
}));

vi.mock("../../api/_lib/firebaseAdmin.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/_lib/firebaseAdmin.js")>();
  return {
    ...actual,
    getAdminAuth: compensationMocks.getAdminAuth,
    getAdminFirestore: compensationMocks.getAdminFirestore,
    verifyServerlessCallerAccess: compensationMocks.verifyServerlessCallerAccess,
  };
});

import compensateHandler from "../../api/auth/compensate-failed-registration";

function createMockRes() {
  const headers: Record<string, string | string[]> = {};
  let statusCode = 200;
  let body: any = null;
  return {
    get statusCode() {
      return statusCode;
    },
    getHeader(name: string) {
      return headers[name.toLowerCase()];
    },
    setHeader(name: string, value: string | string[]) {
      headers[name.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: any) {
      body = payload;
      return this;
    },
    end() {
      return this;
    },
    getBody() {
      return body;
    },
  };
}

describe("LOCALIZA+ v1.10.13 — Etapa 1.5: Regressão de Privacidade, Redação de Logs e Erro em Produção", () => {
  const repoRoot = path.resolve(__dirname, "../..");

  it("1. redactLogMessage deve redigir UIDs (via hashTechnicalId), tokens, e-mails, telefones, IPs e URLs de webhook", () => {
    const rawUid = "raw-firebase-uid-secret-123";
    const sampleJwt = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJhYmMxMjMifQ.signatureXYZ123";
    const rawHook = "https://discord.com/api/webhooks/999888777/private-hook-secret";
    const raw = `Erro uid=${hashTechnicalId(rawUid, "uid")} email=maria.teste@ifpr.edu.br fone=(43) 99876-5432 ip=198.51.100.77 Bearer tok_abc123 ${sampleJwt} hook=${rawHook} url=/reset?oobCode=OOB_SECRET&token=T_SECRET`;

    const redacted = redactLogMessage(raw);
    expect(redacted).not.toContain(rawUid);
    expect(redacted).not.toContain("maria.teste@ifpr.edu.br");
    expect(redacted).not.toContain("99876-5432");
    expect(redacted).not.toContain("198.51.100.77");
    expect(redacted).not.toContain("tok_abc123");
    expect(redacted).not.toContain(sampleJwt);
    expect(redacted).not.toContain("private-hook-secret");
    expect(redacted).not.toContain("OOB_SECRET");
    expect(redacted).not.toContain("T_SECRET");
    expect(redacted).toContain("[REDACTED_EMAIL]");
    expect(redacted).toContain("[REDACTED_PHONE]");
    expect(redacted).toContain("[REDACTED_IP]");
    expect(redacted).toContain("Bearer [REDACTED]");
    expect(redacted).toContain("[REDACTED_JWT]");
    expect(redacted).toContain("https://discord.com/api/webhooks/[REDACTED]");
    expect(redactEmailForLog("maria.teste@ifpr.edu.br")).not.toContain("maria.teste@ifpr.edu.br");
    expect(stripUrlQueryString("/api/reset?oobCode=OOB_SECRET&key=K")).toBe("/api/reset");
  });

  it("2. api/_lib/firebaseAdmin.ts deve redigir cleanUid e claimErr?.message no aviso de sincronização de claims", () => {
    const code = fs.readFileSync(path.join(repoRoot, "api/_lib/firebaseAdmin.ts"), "utf-8");
    expect(code).toContain('import { hashTechnicalId, redactLogMessage } from "./logRedaction.js";');
    expect(code).toContain('hashTechnicalId(cleanUid, "uid")');
    expect(code).toContain("redactLogMessage(claimErr?.message || claimErr)");
    expect(code).not.toContain("claims para ${cleanUid}:");
  });

  it("3. api/admin/delete-user.ts deve aplicar redactLogMessage nos quatro blocos catch identificados", () => {
    const code = fs.readFileSync(path.join(repoRoot, "api/admin/delete-user.ts"), "utf-8");
    expect(code).toContain("redactLogMessage(tokenVerifyErr?.message || tokenVerifyErr)");
    expect(code).toContain("redactLogMessage(fsReadErr?.message || fsReadErr)");
    const auditMatches = code.match(/redactLogMessage\(auditErr\?\.message \|\| auditErr\)/g) || [];
    expect(auditMatches.length).toBeGreaterThanOrEqual(2);
    expect(code).not.toMatch(/:\s*tokenVerifyErr\?\.message/);
    expect(code).not.toMatch(/:\s*fsReadErr\?\.message/);
    expect(code).not.toMatch(/:\s*auditErr\?\.message/);
  });

  describe("4. api/support/send-feedback.ts não deve registrar body bruto (errText) de erro HTTP do Discord", () => {
    const originalEnvWebhook = process.env.DISCORD_FEEDBACK_WEBHOOK_URL;
    let warnSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      process.env.DISCORD_FEEDBACK_WEBHOOK_URL = "https://discord.com/api/webhooks/111/test-hook";
      warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    });

    afterEach(() => {
      warnSpy.mockRestore();
      if (originalEnvWebhook === undefined) {
        delete process.env.DISCORD_FEEDBACK_WEBHOOK_URL;
      } else {
        process.env.DISCORD_FEEDBACK_WEBHOOK_URL = originalEnvWebhook;
      }
    });

    it("deve omitir errText externo sensível do log mantendo status HTTP e contagem de bytes", async () => {
      const sensitiveExternalBody =
        '{"message":"Invalid webhook","secret":"Bearer super_secret_ext","email":"leak@ifpr.edu.br","uid":"uid-ext-999"}';
      const mockFetch = vi.fn(async () => new Response(sensitiveExternalBody, { status: 400, statusText: "Bad Request" }));

      const result = await sendFeedbackToDiscord(
        {
          protocol: "IFPR-SUP-TESTE15",
          name: "Usuário Teste",
          email: "usuario@ifpr.edu.br",
          category: "BUG_REPORT",
          subject: "Teste",
          message: "Mensagem",
          timestamp: new Date().toISOString(),
        },
        { fetchImpl: mockFetch as any }
      );

      expect(result).toEqual({ sent: false, status: "HTTP_ERROR" });
      const combinedWarnings = warnSpy.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(combinedWarnings).toContain("HTTP 400");
      expect(combinedWarnings).toContain(`${sensitiveExternalBody.length} bytes`);
      expect(combinedWarnings).not.toContain("super_secret_ext");
      expect(combinedWarnings).not.toContain("leak@ifpr.edu.br");
      expect(combinedWarnings).not.toContain("uid-ext-999");
      expect(combinedWarnings).not.toContain("Invalid webhook");
    });
  });

  it("5. api/auth/compensate-failed-registration.ts deve usar redactLogMessage compartilhado e redigir JWT/IP/webhook no catch", async () => {
    const code = fs.readFileSync(
      path.join(repoRoot, "api/auth/compensate-failed-registration.ts"),
      "utf-8"
    );
    expect(code).toContain('import { hashTechnicalId, redactLogMessage } from "../_lib/logRedaction.js";');
    expect(code).not.toContain("function sanitizeLog(");

    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const sampleJwt = "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJ4eXoifQ.sigPart987654";
      compensationMocks.getAdminAuth.mockReturnValue({
        verifyIdToken: vi.fn(async () => ({ uid: "caller-raw-uid-555" })),
        getUser: vi.fn(async () => ({
          uid: "caller-raw-uid-555",
          emailVerified: false,
          metadata: { creationTime: new Date().toISOString() },
        })),
        deleteUser: vi.fn(async () => {
          throw new Error(
            `Falha externa ip=203.0.113.9 jwt=${sampleJwt} mail=v@ifpr.edu.br hook=https://discord.com/api/webhooks/1/secret`
          );
        }),
      });
      compensationMocks.getAdminFirestore.mockReturnValue({
        collection: () => ({
          doc: () => ({
            get: vi.fn(async () => ({ exists: false })),
          }),
        }),
      });
      compensationMocks.verifyServerlessCallerAccess.mockResolvedValue({ isAdmin: false });

      const req = {
        method: "POST",
        headers: { authorization: "Bearer valid-token" },
        body: { uid: "caller-raw-uid-555" },
      };
      const res = createMockRes();
      await compensateHandler(req, res);

      expect(res.statusCode).toBe(500);
      expect(res.getBody()?.error).toBe("Erro interno ao processar compensação de cadastro.");
      const errLog = errSpy.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(errLog).not.toContain("caller-raw-uid-555");
      expect(errLog).not.toContain("203.0.113.9");
      expect(errLog).not.toContain(sampleJwt);
      expect(errLog).not.toContain("v@ifpr.edu.br");
      expect(errLog).not.toContain("webhooks/1/secret");
      expect(errLog).toContain("[REDACTED_IP]");
      expect(errLog).toContain("[REDACTED_JWT]");
      expect(errLog).toContain("[REDACTED_EMAIL]");
    } finally {
      errSpy.mockRestore();
    }
  });

  it("6. server.ts deve redigir logs em public-catalog, public-history e notify-item-returned e ocultar error.message em HTTP 500 de produção", () => {
    const code = fs.readFileSync(path.join(repoRoot, "server.ts"), "utf-8");

    expect(code).toContain(
      'console.error("Erro ao consultar projeção pública do catálogo:", redactLogMessage(err?.message || err));'
    );
    expect(code).toContain(
      'console.error("Erro ao consultar projeção pública do histórico de itens:", redactLogMessage(err?.message || err));'
    );

    const notifyStart = code.indexOf('Erro na rota /api/automation/notify-item-returned:');
    expect(notifyStart).toBeGreaterThan(-1);
    const notifyCatchBlock = code.slice(notifyStart - 30, notifyStart + 420);
    expect(notifyCatchBlock).toContain("redactLogMessage(error?.message || error)");
    expect(notifyCatchBlock).toContain('const isProd = process.env.NODE_ENV === "production";');
    expect(notifyCatchBlock).toContain('? "Erro interno ao processar e-mail de devolução."');
    expect(notifyCatchBlock).toContain(': redactLogMessage(error?.message || "Erro interno ao processar e-mail de devolução.")');
  });

  it("7. firestore.rules e script histórico E30-09 permanecem preservados (sem alteração forçada de hash)", () => {
    const rulesSha = crypto
      .createHash("sha256")
      .update(fs.readFileSync(path.join(repoRoot, "firestore.rules")))
      .digest("hex");
    expect(rulesSha).toBe("3419bf83ae23779b18afcc8b6deb5efc0b8e7ec49f04cffd8f3a875720b4dcff");

    const e30 = fs.readFileSync(
      path.join(repoRoot, "scripts/audit/candidates/etapa30/etapa30-consolidated.test.mjs"),
      "utf-8"
    );
    expect(e30).toContain("2f2a2ffc8c471d7fe97b5d1d2bb3c2a3ca27d39947be64449ad13a532c851f9e");
  });
});
