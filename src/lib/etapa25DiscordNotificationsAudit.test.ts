import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildDiscordItemWebhookPayload,
  dispatchDiscordWebhookSafely,
  isSafeDiscordMediaUrl,
  sanitizeDiscordProtocol,
  sanitizeDiscordPublicText,
} from "../../api/_lib/discordPrivacy";
import {
  buildNovasPerdasEmbed,
  buildNovosAchadosEmbed,
  isSafeDiscordMediaUrl as isSafeFnDiscordMediaUrl,
  resolveInstitutionalRegistrar,
  sanitizePii,
} from "../../functions/src/discordEmbedHelper";

const ROOT = resolve(__dirname, "../..");

function readRepoFile(relPath: string): string {
  return readFileSync(resolve(ROOT, relPath), "utf8");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Etapa 2.5 — api/_lib/discordPrivacy (Express + Vercel)", () => {
  it("redacts email, phone, CPF and RG across public text fields", () => {
    const raw =
      "Contato maria.silva@ifpr.edu.br ou (43) 99876-5432, CPF 123.456.789-01 e RG 12.345.678-9";
    const sanitized = sanitizeDiscordPublicText(raw, 400);

    expect(sanitized).not.toContain("maria.silva@ifpr.edu.br");
    expect(sanitized).not.toContain("99876-5432");
    expect(sanitized).not.toContain("123.456.789-01");
    expect(sanitized).not.toContain("12.345.678-9");
    expect(sanitized).toContain("[contato privado]");
    expect(sanitized).toContain("[telefone privado]");
    expect(sanitized).toContain("[documento privado]");
  });

  it("blocks external Lucide icon URLs and non-HTTP schemes while allowing real item photos", () => {
    expect(
      isSafeDiscordMediaUrl(
        "https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/shield-check.png"
      )
    ).toBe(false);
    expect(
      isSafeDiscordMediaUrl(
        "https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/package-search.png"
      )
    ).toBe(false);
    expect(isSafeDiscordMediaUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeDiscordMediaUrl("data:image/png;base64,abc")).toBe(false);
    expect(
      isSafeDiscordMediaUrl("https://firebasestorage.googleapis.com/v0/b/test/o/item.jpg?alt=media")
    ).toBe(true);
  });

  it("sanitizes protocol values without dropping legitimate protocol identifiers", () => {
    expect(sanitizeDiscordProtocol("IFPR-2026-00042")).toBe("IFPR-2026-00042");
    expect(sanitizeDiscordProtocol("N/A")).toBeNull();
    expect(sanitizeDiscordProtocol("user@ifpr.edu.br")).toBe("[contato privado]");
    expect(sanitizeDiscordProtocol("  `LOC-99`\n ")).toBe("LOC-99");
  });

  it.each(["ENCONTRADO", "PERDIDO"] as const)(
    "builds %s payload without civil names, PII, avatar_url or footer.icon_url while preserving protocol and safe photo",
    (channel) => {
      const payload = buildDiscordItemWebhookPayload(
        {
          id: "item-123",
          title: "Carteira de joao@ifpr.edu.br",
          category: "Documentos",
          description: "Achada perto da cantina. Ligar 43988776655 ou CPF 111.222.333-44 RG 12.345.678-X.",
          location: "Bloco 2 - contato secretaria@ifpr.edu.br",
          color: "Preta",
          brand: "Couro",
          date: "2026-12-30",
          qrCodeId: "IFPR-QR-7788",
          registeredByName: "João da Silva Completo",
          registeredByEmail: "joao.silva@ifpr.edu.br",
          registeredByUserId: "uid-secret-999",
          registeredByRole: "SERVIDOR",
          imageUrl:
            "https://firebasestorage.googleapis.com/v0/b/test/o/carteira.jpg?alt=media",
          createdAt: "2026-12-30T15:00:00.000Z",
        },
        channel
      );

      const serialized = JSON.stringify(payload);
      const embed = payload.embeds[0];

      expect(payload).not.toHaveProperty("avatar_url");
      expect(embed.footer).not.toHaveProperty("icon_url");
      expect(serialized).not.toContain("raw.githubusercontent.com");
      expect(serialized).not.toContain("lucide-icons");
      expect(serialized).not.toContain("João da Silva Completo");
      expect(serialized).not.toContain("joao@ifpr.edu.br");
      expect(serialized).not.toContain("joao.silva@ifpr.edu.br");
      expect(serialized).not.toContain("secretaria@ifpr.edu.br");
      expect(serialized).not.toContain("43988776655");
      expect(serialized).not.toContain("111.222.333-44");
      expect(serialized).not.toContain("12.345.678-X");
      expect(serialized).not.toContain("uid-secret-999");

      expect(serialized).toContain("Servidor IFPR");
      expect(serialized).toContain("IFPR-QR-7788");
      expect(embed.image?.url).toBe(
        "https://firebasestorage.googleapis.com/v0/b/test/o/carteira.jpg?alt=media"
      );
      expect(embed.fields.length).toBeGreaterThanOrEqual(6);
      expect(embed.footer.text).toContain("IFPR Campus Ivaiporã");
    }
  );

  it("drops external Lucide icon passed as item imageUrl", () => {
    const payload = buildDiscordItemWebhookPayload(
      {
        id: "item-icon",
        title: "Chave encontrada",
        imageUrl: "https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/search.png",
        registeredByRole: "ADMIN",
      },
      "ENCONTRADO"
    );

    expect(payload.embeds[0].image).toBeUndefined();
    expect(JSON.stringify(payload)).toContain("Administração IFPR");
  });

  it("handles webhook NOT_CONFIGURED, success, HTTP error (omitting raw body), timeout and network error", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const fetchMock = vi.fn();
    const unconfigured = await dispatchDiscordWebhookSafely("", { embeds: [] }, { fetchImpl: fetchMock });
    expect(unconfigured).toEqual({ sent: false, reason: "NOT_CONFIGURED" });
    expect(fetchMock).not.toHaveBeenCalled();

    const okFetch = vi.fn().mockResolvedValue({ ok: true, status: 204 });
    const okResult = await dispatchDiscordWebhookSafely(
      "https://discord.com/api/webhooks/123456/secret-token",
      { embeds: [] },
      { fetchImpl: okFetch, logLabel: "TestHook" }
    );
    expect(okResult).toEqual({ sent: true, status: 204 });

    const sensitiveBody = "Webhook failed for user@ifpr.edu.br secret-token-value";
    const errFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => sensitiveBody,
    });
    const httpErrResult = await dispatchDiscordWebhookSafely(
      "https://discord.com/api/webhooks/123456/secret-token",
      { embeds: [] },
      { fetchImpl: errFetch, logLabel: "TestHook" }
    );
    expect(httpErrResult).toEqual({ sent: false, status: 400, reason: "HTTP_ERROR" });
    const warnMsg = warnSpy.mock.calls.flat().join(" ");
    expect(warnMsg).toContain("400");
    expect(warnMsg).toContain(`${sensitiveBody.length} bytes`);
    expect(warnMsg).not.toContain("user@ifpr.edu.br");
    expect(warnMsg).not.toContain("secret-token-value");

    const abortErr = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
    const timeoutFetch = vi.fn().mockRejectedValue(abortErr);
    const timeoutResult = await dispatchDiscordWebhookSafely(
      "https://discord.com/api/webhooks/123456/secret-token",
      { embeds: [] },
      { fetchImpl: timeoutFetch, logLabel: "TestHook", timeoutMs: 100 }
    );
    expect(timeoutResult).toEqual({ sent: false, reason: "TIMEOUT" });

    const netFetch = vi.fn().mockRejectedValue(
      new Error("connect failed https://discord.com/api/webhooks/123456/secret-token")
    );
    const netResult = await dispatchDiscordWebhookSafely(
      "https://discord.com/api/webhooks/123456/secret-token",
      { embeds: [] },
      { fetchImpl: netFetch, logLabel: "TestHook" }
    );
    expect(netResult).toEqual({ sent: false, reason: "NETWORK_ERROR" });
    const errMsg = errorSpy.mock.calls.flat().join(" ");
    expect(errMsg).not.toContain("secret-token");
    expect(errMsg).toContain("[REDACTED]");
  });
});

describe("Etapa 2.5 — functions/src/discordEmbedHelper (Cloud Functions)", () => {
  it("redacts email, phone, CPF and RG and maps roles to institutional labels", () => {
    const cleaned = sanitizePii(
      "Email aluno@ifpr.edu.br, tel +55 (43) 99123-4567, CPF 98765432100, RG: 12345678-9"
    );
    expect(cleaned).not.toContain("aluno@ifpr.edu.br");
    expect(cleaned).not.toContain("99123-4567");
    expect(cleaned).not.toContain("98765432100");
    expect(cleaned).not.toContain("12345678-9");
    expect(cleaned).toContain("[contato privado]");
    expect(cleaned).toContain("[telefone privado]");
    expect(cleaned).toContain("[documento privado]");

    expect(resolveInstitutionalRegistrar("ADMIN")).toBe("Administração IFPR");
    expect(resolveInstitutionalRegistrar("SERVIDOR")).toBe("Servidor IFPR");
    expect(resolveInstitutionalRegistrar("ALUNO")).toBe("Comunidade Acadêmica IFPR");
    expect(resolveInstitutionalRegistrar("INTRUSO")).toBe("Comunidade Externa");
    expect(resolveInstitutionalRegistrar(undefined)).toBe("Comunidade IFPR");

    expect(
      isSafeFnDiscordMediaUrl(
        "https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/shield-check.png"
      )
    ).toBe(false);
    expect(
      isSafeFnDiscordMediaUrl("https://firebasestorage.googleapis.com/v0/b/x/o/photo.png?alt=media")
    ).toBe(true);
  });

  it("generates sanitized found and lost item embeds without external Lucide URLs or civil names", () => {
    const baseItem = {
      id: "doc-abc",
      title: "Fone encontrado — dono@ifpr.edu.br",
      description: "Entregue na portaria. Tel (43) 3472-1234 CPF 123.456.789-00",
      location: "Biblioteca",
      category: "eletronicos",
      color: "Branco",
      brand: "Sony",
      date: "2026-12-29",
      qrCodeId: "PROT-2026-009",
      registeredByName: "Maria Oliveira Santos",
      registeredByRole: "ALUNO",
      imageUrl: "https://raw.githubusercontent.com/lucide-icons/lucide/main/icons/package-search.png",
      createdAt: "2026-12-29T18:30:00.000Z",
    };

    const foundPayload = buildNovosAchadosEmbed(baseItem);
    const lostPayload = buildNovasPerdasEmbed(baseItem);

    for (const payload of [foundPayload, lostPayload]) {
      const json = JSON.stringify(payload);
      expect(payload).not.toHaveProperty("avatar_url");
      expect(payload.embeds[0].footer).not.toHaveProperty("icon_url");
      expect(payload.embeds[0].image).toBeUndefined();
      expect(json).not.toContain("raw.githubusercontent.com");
      expect(json).not.toContain("lucide-icons");
      expect(json).not.toContain("Maria Oliveira Santos");
      expect(json).not.toContain("dono@ifpr.edu.br");
      expect(json).not.toContain("3472-1234");
      expect(json).not.toContain("123.456.789-00");
      expect(json).toContain("Comunidade Acadêmica IFPR");
      expect(json).toContain("PROT-2026-009");
    }
  });
});

describe("Etapa 2.5 — static audit of Discord notification files & functions/lib sync", () => {
  const auditedFiles = [
    "api/items/notify-novos-achados.ts",
    "api/items/notify-novas-perdas.ts",
    "server.ts",
    "functions/src/discordEmbedHelper.ts",
    "functions/src/utils/discordHelper.ts",
    "functions/src/utils/discord.ts",
    "functions/src/index.ts",
    "functions/lib/discordEmbedHelper.js",
    "functions/lib/utils/discordHelper.js",
    "functions/lib/utils/discord.js",
    "functions/lib/index.js",
  ];

  it("contains zero hardcoded raw.githubusercontent.com/lucide-icons image URLs", () => {
    for (const file of auditedFiles) {
      const content = readRepoFile(file);
      expect(content, `found external URL in ${file}`).not.toContain("https://raw.githubusercontent.com/lucide-icons");
    }
  });

  it("reuses shared builders and safe dispatchers across Vercel routes, Express and Cloud Functions", () => {
    for (const routeFile of ["api/items/notify-novos-achados.ts", "api/items/notify-novas-perdas.ts", "server.ts"]) {
      const content = readRepoFile(routeFile);
      expect(content).toContain("buildDiscordItemWebhookPayload");
      expect(content).toContain("dispatchDiscordWebhookSafely");
    }

    const fnHelper = readRepoFile("functions/src/utils/discordHelper.ts");
    expect(fnHelper).toContain("../discordEmbedHelper");
    expect(fnHelper).toContain("resolveInstitutionalRegistrar");
    expect(fnHelper).not.toContain("item.registeredByName");

    const fnHelperJs = readRepoFile("functions/lib/utils/discordHelper.js");
    expect(fnHelperJs).toContain("../discordEmbedHelper");
    expect(fnHelperJs).toContain("resolveInstitutionalRegistrar");
  });

  it("does not log raw Discord HTTP error bodies or raw item titles in trigger/diagnostic logs", () => {
    for (const file of ["functions/src/utils/discord.ts", "functions/lib/utils/discord.js"]) {
      const content = readRepoFile(file);
      expect(content).toContain("responseBytes");
      expect(content).not.toContain("error: `HTTP ${response.status}: ${errText}`");
      expect(content).not.toContain("`Falha HTTP no Discord (${response.status}): ${errText}`");
    }

    for (const file of ["functions/src/index.ts", "functions/lib/index.js"]) {
      const content = readRepoFile(file);
      expect(content).not.toContain("${data.title}");
    }

    const serverContent = readRepoFile("server.ts");
    expect(serverContent).not.toContain("Discord API Error: ${errText}");
    expect(serverContent).not.toContain("Discord Feedback Error: ${errText}");
  });
});
