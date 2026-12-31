import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleNotifyItemWebhookRequest,
  handleSendFeedbackRequest,
  handleSendItemReturnedEmailRequest,
  NAMED_FIRESTORE_DATABASE_ID,
  TRUSTED_FUNCTION_CORS_ORIGINS,
  verifyCloudFunctionCaller,
} from "../../functions/src/index";

const ROOT = resolve(__dirname, "../..");

function createMockDb(initial: Record<string, Record<string, any>>) {
  const store = new Map<string, Record<string, any>>();
  for (const [key, val] of Object.entries(initial)) {
    store.set(key, { ...val });
  }
  const writes: Array<{ path: string; data: any; method: "set" | "update" }> = [];

  return {
    store,
    writes,
    collection(colName: string) {
      return {
        doc(docId: string) {
          const path = `${colName}/${docId}`;
          return {
            async get() {
              const data = store.get(path);
              return {
                exists: data !== undefined,
                data: () => (data ? { ...data } : undefined),
              };
            },
            async set(data: any) {
              writes.push({ path, data, method: "set" });
              store.set(path, { ...(store.get(path) || {}), ...data });
            },
            async update(data: any) {
              writes.push({ path, data, method: "update" });
              store.set(path, { ...(store.get(path) || {}), ...data });
            },
          };
        },
      };
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Etapa 2.7 — Cloud Functions auth & RBAC verification", () => {
  it("rejects missing, malformed, empty, and invalid Bearer tokens with 401", async () => {
    const db = createMockDb({});
    const verifyFail = vi.fn().mockRejectedValue(new Error("token expired secret-hint"));

    const missing = await verifyCloudFunctionCaller({ headers: {} }, { db, verifyIdToken: verifyFail });
    expect(missing).toMatchObject({ ok: false, statusCode: 401, code: "UNAUTHENTICATED" });

    const malformed = await verifyCloudFunctionCaller(
      { headers: { authorization: "Basic abc123" } },
      { db, verifyIdToken: verifyFail }
    );
    expect(malformed).toMatchObject({ ok: false, statusCode: 401, code: "UNAUTHENTICATED" });

    const empty = await verifyCloudFunctionCaller(
      { headers: { authorization: "Bearer   " } },
      { db, verifyIdToken: verifyFail }
    );
    expect(empty).toMatchObject({ ok: false, statusCode: 401, code: "TOKEN_MISSING" });

    const invalid = await verifyCloudFunctionCaller(
      { headers: { authorization: "Bearer bad-token" } },
      { db, verifyIdToken: verifyFail }
    );
    expect(invalid).toMatchObject({ ok: false, statusCode: 401, code: "INVALID_TOKEN" });
    expect((invalid as any).error).not.toContain("secret-hint");
  });

  it("rejects blocked/suspended accounts with 403 even if they hold a role assignment", async () => {
    const db = createMockDb({
      "users/u-blocked": { role: "ADMIN", active: false, status: "suspended" },
      "role_assignments/u-blocked": {
        targetUserId: "u-blocked",
        active: true,
        assignedRole: "ADMIN",
        approvalStatus: "APROVADO",
      },
    });
    const res = await verifyCloudFunctionCaller(
      { headers: { authorization: "Bearer valid" } },
      {
        db,
        verifyIdToken: async () => ({
          uid: "u-blocked",
          email: "admin@ifpr.edu.br",
          email_verified: true,
        }),
      }
    );
    expect(res).toMatchObject({ ok: false, statusCode: 403, code: "ACCOUNT_BLOCKED" });
  });

  it("does not grant SERVIDOR or ADMIN privileges from unverified email or missing role_assignments", async () => {
    const db = createMockDb({
      "users/u-fake-admin": { role: "ADMIN", approvalStatus: "APROVADO", active: true, status: "active" },
      "users/u-pending-srv": { role: "SERVIDOR", approvalStatus: "PENDENTE", active: true, status: "active" },
    });

    const fakeAdmin = await verifyCloudFunctionCaller(
      { headers: { authorization: "Bearer t1" } },
      {
        db,
        verifyIdToken: async () => ({
          uid: "u-fake-admin",
          email: "user@ifpr.edu.br",
          email_verified: true,
        }),
      }
    );
    expect(fakeAdmin.ok).toBe(true);
    if (fakeAdmin.ok) {
      expect(fakeAdmin.caller.isAdmin).toBe(false);
      expect(fakeAdmin.caller.role).toBe("ALUNO");
    }

    const pendingSrv = await verifyCloudFunctionCaller(
      { headers: { authorization: "Bearer t2" } },
      {
        db,
        verifyIdToken: async () => ({
          uid: "u-pending-srv",
          email: "srv@ifpr.edu.br",
          email_verified: true,
        }),
      }
    );
    expect(pendingSrv.ok).toBe(true);
    if (pendingSrv.ok) {
      expect(pendingSrv.caller.isAdmin).toBe(false);
      expect(pendingSrv.caller.role).toBe("ALUNO");
    }
  });
});

describe("Etapa 2.7 — HTTPS endpoint authorization, validation & safe error handling", () => {
  it("protects sendItemReturnedEmail against unauthenticated, non-staff, spoofed role, missing item, and non-returned item writes", async () => {
    const db = createMockDb({
      "users/aluno-1": { role: "ALUNO", active: true, status: "active" },
      "users/srv-1": { role: "SERVIDOR", approvalStatus: "APROVADO", active: true, status: "active" },
      "items/item-open": { id: "item-open", title: "Garrafa azul", status: "SOB_CUSTODIA" },
      "items/item-ret": { id: "item-ret", title: "Mochila preta", status: "DEVOLVIDO" },
    });

    const unauth = await handleSendItemReturnedEmailRequest(
      { method: "POST", headers: {}, body: { itemId: "item-ret", recipientEmail: "a@ifpr.edu.br" } },
      { db, verifyIdToken: async () => ({ uid: "x" }) }
    );
    expect(unauth.statusCode).toBe(401);

    const aluno = await handleSendItemReturnedEmailRequest(
      {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: { itemId: "item-ret", recipientEmail: "a@ifpr.edu.br", role: "ADMIN", isAdmin: true },
      },
      {
        db,
        verifyIdToken: async () => ({ uid: "aluno-1", email: "aluno@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(aluno.statusCode).toBe(403);
    expect(db.writes).toHaveLength(0);

    const missingItem = await handleSendItemReturnedEmailRequest(
      {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: { itemId: "no-such-item", recipientEmail: "a@ifpr.edu.br" },
      },
      {
        db,
        verifyIdToken: async () => ({ uid: "srv-1", email: "srv@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(missingItem.statusCode).toBe(404);
    expect(db.writes).toHaveLength(0);

    const openItem = await handleSendItemReturnedEmailRequest(
      {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: { itemId: "item-open", recipientEmail: "a@ifpr.edu.br" },
      },
      {
        db,
        verifyIdToken: async () => ({ uid: "srv-1", email: "srv@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(openItem.statusCode).toBe(409);
    expect(db.writes).toHaveLength(0);

    const valid = await handleSendItemReturnedEmailRequest(
      {
        method: "POST",
        headers: { authorization: "Bearer tok" },
        body: { itemId: "item-ret", recipientEmail: "dest@ifpr.edu.br", recipientName: "Estudante" },
      },
      {
        db,
        verifyIdToken: async () => ({ uid: "srv-1", email: "srv@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(valid.statusCode).toBe(503);
    expect(valid.payload.emailSent).toBe(false);
    expect(valid.payload.status).toBe("PENDING_SMTP_CONFIG");
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0].path).toBe("email_notifications/legacy_manual_return_item-ret");
    expect(db.writes[0].data.requestedByUid).toBe("srv-1");
    expect(db.writes[0].data.itemTitle).toBe("Mochila preta");
  });

  it("protects notifyNewFound and notifyNovaPerda with auth, author/staff ownership, type validation, and duplicate suppression", async () => {
    const db = createMockDb({
      "users/author-1": { role: "ALUNO", active: true, status: "active" },
      "users/other-1": { role: "ALUNO", active: true, status: "active" },
      "users/admin-1": { role: "ADMIN", active: true, status: "active" },
      "role_assignments/admin-1": {
        targetUserId: "admin-1",
        active: true,
        assignedRole: "ADMIN",
        approvalStatus: "APROVADO",
      },
      "items/found-1": {
        id: "found-1",
        type: "ENCONTRADO",
        title: "Chaveiro verde",
        registeredByUserId: "author-1",
      },
      "items/lost-1": {
        id: "lost-1",
        type: "PERDIDO",
        title: "Caderno azul",
        registeredByUserId: "author-1",
      },
    });
    const dispatchFn = vi.fn().mockResolvedValue({ success: true, status: 204 });

    const unauth = await handleNotifyItemWebhookRequest(
      { method: "POST", headers: {}, body: { itemId: "found-1" } },
      "ENCONTRADO",
      { db, dispatchFn }
    );
    expect(unauth.statusCode).toBe(401);
    expect(dispatchFn).not.toHaveBeenCalled();

    const forbidden = await handleNotifyItemWebhookRequest(
      { method: "POST", headers: { authorization: "Bearer t" }, body: { itemId: "found-1" } },
      "ENCONTRADO",
      {
        db,
        dispatchFn,
        verifyIdToken: async () => ({ uid: "other-1", email: "o@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(forbidden.statusCode).toBe(403);
    expect(dispatchFn).not.toHaveBeenCalled();

    const typeMismatch = await handleNotifyItemWebhookRequest(
      { method: "POST", headers: { authorization: "Bearer t" }, body: { itemId: "found-1" } },
      "PERDIDO",
      {
        db,
        dispatchFn,
        verifyIdToken: async () => ({ uid: "admin-1", email: "a@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(typeMismatch.statusCode).toBe(400);
    expect(typeMismatch.payload.code).toBe("ITEM_TYPE_MISMATCH");
    expect(dispatchFn).not.toHaveBeenCalled();

    const allowed = await handleNotifyItemWebhookRequest(
      { method: "POST", headers: { authorization: "Bearer t" }, body: { itemId: "found-1" } },
      "ENCONTRADO",
      {
        db,
        dispatchFn,
        verifyIdToken: async () => ({ uid: "author-1", email: "au@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(allowed.statusCode).toBe(200);
    expect(allowed.payload.dispatched).toBe(true);
    expect(dispatchFn).toHaveBeenCalledTimes(1);

    const duplicate = await handleNotifyItemWebhookRequest(
      { method: "POST", headers: { authorization: "Bearer t" }, body: { itemId: "found-1" } },
      "ENCONTRADO",
      {
        db,
        dispatchFn,
        verifyIdToken: async () => ({ uid: "admin-1", email: "a@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.payload.alreadyNotified).toBe(true);
    expect(dispatchFn).toHaveBeenCalledTimes(1);
  });

  it("protects sendFeedback with auth, input validation, and generic 500 responses on internal errors", async () => {
    const db = createMockDb({
      "users/u-1": { role: "ALUNO", active: true, status: "active" },
    });

    const unauth = await handleSendFeedbackRequest(
      {
        method: "POST",
        headers: {},
        body: { name: "Ana", email: "ana@ifpr.edu.br", subject: "Teste", message: "Msg" },
      },
      { db }
    );
    expect(unauth.statusCode).toBe(401);

    const badEmail = await handleSendFeedbackRequest(
      {
        method: "POST",
        headers: { authorization: "Bearer t" },
        body: { name: "Ana", email: "invalid-email", subject: "Teste", message: "Msg" },
      },
      {
        db,
        verifyIdToken: async () => ({ uid: "u-1", email: "ana@ifpr.edu.br", email_verified: true }),
      }
    );
    expect(badEmail.statusCode).toBe(400);
    expect(badEmail.payload.code).toBe("INVALID_EMAIL");

    const crash = await handleSendFeedbackRequest(
      {
        method: "POST",
        headers: { authorization: "Bearer t" },
        body: { name: "Ana", email: "ana@ifpr.edu.br", subject: "Teste", message: "Msg" },
      },
      {
        db,
        verifyIdToken: async () => ({ uid: "u-1", email: "ana@ifpr.edu.br", email_verified: true }),
        notifyFeedbackFn: vi.fn().mockRejectedValue(
          new Error("Leak https://discord.com/api/webhooks/123456/secret-token user@ifpr.edu.br")
        ),
      }
    );
    expect(crash.statusCode).toBe(500);
    expect(crash.payload.code).toBe("INTERNAL_ERROR");
    expect(crash.payload.error).not.toContain("secret-token");
    expect(crash.payload.error).not.toContain("user@ifpr.edu.br");
  });
});

describe("Etapa 2.7 — Firestore triggers named database binding & restricted CORS", () => {
  it("binds all five compiled Firestore triggers to NAMED_FIRESTORE_DATABASE_ID", async () => {
    const compiled = await import("../../functions/lib/index.js");
    const expectedDb = "ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1";
    expect(NAMED_FIRESTORE_DATABASE_ID).toBe(expectedDb);

    const expectedPaths: Record<string, string> = {
      onItemCreated: "items/{itemId}",
      onNewFoundItemCreated: "found_items/{itemId}",
      onNewLostItemCreated: "lost_items/{itemId}",
      notifyNewLoss: "perdas/{lossId}",
      onItemReturned: "items/{itemId}",
    };

    for (const [fnName, docPattern] of Object.entries(expectedPaths)) {
      const endpoint = (compiled as any)[fnName]?.__endpoint;
      expect(endpoint?.eventTrigger?.eventFilters?.database, `${fnName} database`).toBe(expectedDb);
      expect(endpoint?.eventTrigger?.eventFilterPathPatterns?.document, `${fnName} document`).toBe(docPattern);
    }
  });

  it("uses restricted CORS allowlist and omits raw emailSubject / cors: true / raw error.message", () => {
    expect(Array.isArray(TRUSTED_FUNCTION_CORS_ORIGINS)).toBe(true);
    expect(TRUSTED_FUNCTION_CORS_ORIGINS).not.toContain("*");
    expect(TRUSTED_FUNCTION_CORS_ORIGINS).not.toContain(true);
    expect(TRUSTED_FUNCTION_CORS_ORIGINS).toContain("https://localizamais.pclp.com.br");

    for (const file of ["functions/src/index.ts", "functions/lib/index.js"]) {
      const code = readFileSync(resolve(ROOT, file), "utf8");
      expect(code, `${file} must not use cors: true`).not.toContain("cors: true");
      expect(code, `${file} must not log raw emailSubject`).not.toContain("Subject: ${emailSubject}");
      expect(code, `${file} must not return raw error.message`).not.toContain("error?.message ||");
    }
  });
});
