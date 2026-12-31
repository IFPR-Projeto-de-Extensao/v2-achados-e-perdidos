import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatSafeErrorForLog,
  getTargetFirestore,
  handleLegacyItemReturnedRecord,
  NAMED_FIRESTORE_DATABASE_ID,
  notifyFeedback,
  redactErrorForLog,
  triggerEmailService,
} from "../../functions/src/index";
import {
  executeFirestoreTriggerSafely,
  sanitizeDiscordErrorMessage,
} from "../../functions/src/utils/discord";
import { formatItemToDiscordEmbed } from "../../functions/src/utils/discordHelper";

const EXPECTED_NAMED_DB = "ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1";
const nodeRequire = createRequire(import.meta.url);
const fnLoggerCommon = nodeRequire(
  "../../functions/node_modules/firebase-functions/lib/logger/common.js"
);

function captureStdStreams() {
  const stderrChunks: string[] = [];
  const stdoutChunks: string[] = [];
  const errorSpy = vi
    .spyOn(fnLoggerCommon.UNPATCHED_CONSOLE, "error")
    .mockImplementation((...args: any[]) => {
      stderrChunks.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  const warnSpy = vi
    .spyOn(fnLoggerCommon.UNPATCHED_CONSOLE, "warn")
    .mockImplementation((...args: any[]) => {
      stderrChunks.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  const infoSpy = vi
    .spyOn(fnLoggerCommon.UNPATCHED_CONSOLE, "info")
    .mockImplementation((...args: any[]) => {
      stdoutChunks.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  const logSpy = vi
    .spyOn(fnLoggerCommon.UNPATCHED_CONSOLE, "log")
    .mockImplementation((...args: any[]) => {
      stdoutChunks.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  return {
    getStderr: () => stderrChunks.join("\n"),
    getStdout: () => stdoutChunks.join("\n"),
    clear: () => {
      stderrChunks.length = 0;
      stdoutChunks.length = 0;
    },
    restore: () => {
      errorSpy.mockRestore();
      warnSpy.mockRestore();
      infoSpy.mockRestore();
      logSpy.mockRestore();
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Etapa 2.8 — Higienização de logs nas Cloud Functions", () => {
  it("redactErrorForLog e formatSafeErrorForLog mascaram webhook, Bearer, JWT, query secrets e PII sem perder diagnóstico", () => {
    const err = Object.assign(
      new Error(
        "Falha ao enviar para https://discord.com/api/webhooks/123456/secret-hook-tok " +
          "com Authorization Bearer abc.def.ghi token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c " +
          "url=https://exemplo.ifpr.edu.br/x?api_key=MYSECRETKEY123&token=TOPSECRET " +
          "email=aluno@estudante.ifpr.edu.br tel=(43) 99988-7766 cpf=123.456.789-00\nSegunda linha"
      ),
      { name: "FetchError", code: "ECONNRESET" }
    );
    err.stack = "FetchError: secret\n    at secretFrame (/app/functions/src/index.ts:1:1)";

    const safeMessage = redactErrorForLog(err);
    expect(safeMessage).not.toContain("secret-hook-tok");
    expect(safeMessage).not.toContain("abc.def.ghi");
    expect(safeMessage).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(safeMessage).not.toContain("MYSECRETKEY123");
    expect(safeMessage).not.toContain("TOPSECRET");
    expect(safeMessage).not.toContain("aluno@estudante.ifpr.edu.br");
    expect(safeMessage).not.toContain("99988-7766");
    expect(safeMessage).not.toContain("123.456.789-00");
    expect(safeMessage).not.toContain("\n");
    expect(safeMessage).toContain("[REDACTED]");

    const formatted = formatSafeErrorForLog(err);
    expect(formatted.errorName).toBe("FetchError");
    expect(formatted.errorCode).toBe("ECONNRESET");
    expect(formatted.errorMessage).toBe(safeMessage);
    expect(Object.keys(formatted)).not.toContain("stack");
    expect(JSON.stringify(formatted)).not.toContain("secretFrame");
  });

  it("triggerEmailService (dbErr) e notifyFeedback (discordError) não registram objetos brutos, stack trace nem segredos", async () => {
    const capture = captureStdStreams();

    const dbErr = Object.assign(
      new Error(
        "Write denied user@ifpr.edu.br https://discord.com/api/webhooks/99/raw-wh-secret Bearer rawtoken999"
      ),
      { code: "permission-denied" }
    );
    dbErr.stack = "Error: raw\n    at internalDbSecret (/secret/path.ts:12:3)";

    const failingDb = {
      collection() {
        return {
          doc() {
            return {
              set: vi.fn().mockRejectedValue(dbErr),
            };
          },
        };
      },
    };

    const discordErr = Object.assign(
      new Error(
        "Webhook failed https://discord.com/api/webhooks/88/discord-secret-val cpf=987.654.321-11"
      ),
      { code: "ETIMEDOUT" }
    );
    discordErr.stack = "Error: discord\n    at internalDiscordFrame (/secret/discord.ts:44:9)";

    const result = await notifyFeedback(
      {
        name: "Maria Teste",
        email: "maria@estudante.ifpr.edu.br",
        category: "BUG_REPORT",
        subject: "Teste",
        message: "Mensagem de teste sem envio real",
      },
      {
        db: failingDb,
        sendDiscordFn: vi.fn().mockRejectedValue(discordErr),
      }
    );

    expect(result.smtpDispatched).toBe(false);
    expect(result.discordDispatched).toBe(false);
    expect(result.deliveryOutcome).toBe("FAILED");

    const stderrText = capture.getStderr();
    expect(stderrText).toContain("permission-denied");
    expect(stderrText).toContain("ETIMEDOUT");
    expect(stderrText).not.toContain("user@ifpr.edu.br");
    expect(stderrText).not.toContain("raw-wh-secret");
    expect(stderrText).not.toContain("rawtoken999");
    expect(stderrText).not.toContain("internalDbSecret");
    expect(stderrText).not.toContain("discord-secret-val");
    expect(stderrText).not.toContain("987.654.321-11");
    expect(stderrText).not.toContain("internalDiscordFrame");

    // Confirma comportamento preservado de triggerEmailService isolado
    const emailRes = await triggerEmailService(
      {
        name: "Maria",
        email: "maria@estudante.ifpr.edu.br",
        category: "FEEDBACK",
        subject: "Assunto",
        message: "Corpo",
      },
      "IFPR-SUP-TESTE28",
      "2026-12-31T12:00:00.000Z",
      failingDb
    );
    expect(emailRes.smtpStatus).toBe("PENDING_SMTP_CONFIG");
    expect(emailRes.ticketPersisted).toBe(false);
    capture.restore();
  });

  it("handleLegacyItemReturnedRecord (checkErr) sanitiza falha ao consultar notificação autoritativa", async () => {
    const capture = captureStdStreams();

    const checkErr = Object.assign(
      new Error("Read error for owner@ifpr.edu.br Bearer supersecretbearer123"),
      { code: "unavailable" }
    );
    checkErr.stack = "Error: check\n    at secretCheckFrame (/db/check.ts:7:1)";

    const db = {
      collection() {
        return {
          doc() {
            return {
              get: vi.fn().mockRejectedValue(checkErr),
              set: vi.fn().mockResolvedValue(undefined),
            };
          },
        };
      },
    };

    const outcome = await handleLegacyItemReturnedRecord({
      itemId: "item-e28",
      beforeData: { status: "SOB_CUSTODIA" },
      afterData: {
        status: "DEVOLVIDO",
        title: "Caderno",
        registeredByUserEmail: "dest@estudante.ifpr.edu.br",
      },
      db,
    });

    expect(outcome.skipped).toBe(false);
    expect(outcome.status).toBe("PENDING_SMTP_CONFIG");

    const stderrText = capture.getStderr();
    expect(stderrText).toContain("item-e28");
    expect(stderrText).toContain("unavailable");
    expect(stderrText).not.toContain("owner@ifpr.edu.br");
    expect(stderrText).not.toContain("supersecretbearer123");
    expect(stderrText).not.toContain("secretCheckFrame");
    capture.restore();
  });

  it("executeFirestoreTriggerSafely e formatItemToDiscordEmbed sanitizam mensagens de erro em utilitários", async () => {
    const capture = captureStdStreams();

    const triggerErr = Object.assign(
      new Error("Boom https://discord.com/api/webhooks/11/trigger-secret owner@ifpr.edu.br"),
      { code: "ABORTED" }
    );
    await executeFirestoreTriggerSafely("onItemCreated", "items/abc", async () => {
      throw triggerErr;
    });

    const triggerStderr = capture.getStderr();
    expect(triggerStderr).toContain("ABORTED");
    expect(triggerStderr).not.toContain("trigger-secret");
    expect(triggerStderr).not.toContain("owner@ifpr.edu.br");

    expect(
      sanitizeDiscordErrorMessage("Falha https://discord.com/api/webhooks/1/x Bearer tok123?secret=abc")
    ).not.toMatch(/\/x\b|tok123|secret=abc/);

    capture.clear();
    let categoryThrows = true;
    const evilItem: any = {
      id: "evil-1",
      title: "Chave",
      type: "ENCONTRADO",
      get category() {
        if (categoryThrows) {
          categoryThrows = false;
          throw new Error("Bad cat https://discord.com/api/webhooks/2/cat-secret foo@bar.com");
        }
        return "outros";
      },
    };
    const fallbackEmbed = formatItemToDiscordEmbed(evilItem);
    expect(fallbackEmbed.embeds.length).toBeGreaterThan(0);

    const helperStderr = capture.getStderr();
    expect(helperStderr).not.toContain("cat-secret");
    expect(helperStderr).not.toContain("foo@bar.com");
    expect(helperStderr).toContain("evil-1");
    capture.restore();
  });
});

describe("Etapa 2.8 — Integridade da seleção do Firestore sem fallback silencioso", () => {
  it("seleciona o banco nomeado padrão quando nenhuma variável sobrescreve", () => {
    expect(NAMED_FIRESTORE_DATABASE_ID).toBe(EXPECTED_NAMED_DB);
    const sentinelInstance = { id: "named-instance" };
    const getFirestoreFn = vi.fn().mockReturnValue(sentinelInstance);

    const db = getTargetFirestore({ getFirestoreFn, databaseIdOverride: "" });
    expect(db).toBe(sentinelInstance);
    expect(getFirestoreFn).toHaveBeenCalledTimes(1);
    expect(getFirestoreFn).toHaveBeenCalledWith(EXPECTED_NAMED_DB);
  });

  it("respeita explicitamente o sentinela (default) somente quando configurado explicitamente", () => {
    const defaultInstance = { id: "explicit-default" };
    const getFirestoreFn = vi.fn().mockReturnValue(defaultInstance);

    const db = getTargetFirestore({ getFirestoreFn, databaseIdOverride: "(default)" });
    expect(db).toBe(defaultInstance);
    expect(getFirestoreFn).toHaveBeenCalledTimes(1);
    expect(getFirestoreFn).toHaveBeenCalledWith();
  });

  it("falha explicitamente e NÃO executa fallback silencioso para (default) quando o banco nomeado falha", () => {
    const capture = captureStdStreams();
    const initErr = Object.assign(
      new Error("Named DB unreachable Bearer secret-init-token"),
      { code: "FAILED_PRECONDITION" }
    );
    const getFirestoreFn = vi.fn().mockImplementation((dbId?: string) => {
      if (dbId) throw initErr;
      return { id: "wrong-default-db" };
    });

    expect(() =>
      getTargetFirestore({ getFirestoreFn, databaseIdOverride: EXPECTED_NAMED_DB })
    ).toThrow("FIRESTORE_NAMED_DB_INIT_FAILED");

    // Prova comportamental: jamais chamou getFirestore() sem argumento (banco "(default)")
    expect(getFirestoreFn).toHaveBeenCalledTimes(1);
    expect(getFirestoreFn).toHaveBeenCalledWith(EXPECTED_NAMED_DB);

    const stderrText = capture.getStderr();
    expect(stderrText).toContain(EXPECTED_NAMED_DB);
    expect(stderrText).toContain("FAILED_PRECONDITION");
    expect(stderrText).not.toContain("secret-init-token");
    capture.restore();
  });
});
