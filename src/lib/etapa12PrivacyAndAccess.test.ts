import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import fs from "fs";
import path from "path";
import http from "http";
import type { AddressInfo } from "net";

const hoisted = vi.hoisted(() => {
  const store = {
    items: new Map<string, Record<string, any>>(),
    item_history: new Map<string, Record<string, any>>(),
  };

  function makeQuery(collectionName: "items" | "item_history", startAfterId?: string, maxLimit?: number) {
    return {
      orderBy: () => makeQuery(collectionName, startAfterId, maxLimit),
      startAfter: (docSnap: any) => makeQuery(collectionName, docSnap?.id, maxLimit),
      limit: (n: number) => makeQuery(collectionName, startAfterId, n),
      get: async () => {
        const sortedIds = Array.from(store[collectionName].keys()).sort();
        const startIdx = startAfterId ? sortedIds.indexOf(startAfterId) + 1 : 0;
        const sliced =
          typeof maxLimit === "number"
            ? sortedIds.slice(startIdx, startIdx + maxLimit)
            : sortedIds.slice(startIdx);
        return {
          empty: sliced.length === 0,
          size: sliced.length,
          docs: sliced.map((id) => ({
            id,
            exists: true,
            data: () => ({ ...(store[collectionName].get(id) || {}) }),
          })),
        };
      },
    };
  }

  const fakeAdminDb = {
    collection: (name: string) => {
      const colName = (name === "item_history" ? "item_history" : "items") as "items" | "item_history";
      return {
        doc: (id: string) => ({
          id,
          get: async () => {
            const exists = store[colName].has(id);
            return {
              id,
              exists,
              data: () => (exists ? { ...(store[colName].get(id) || {}) } : undefined),
            };
          },
        }),
        orderBy: () => makeQuery(colName),
        limit: (n: number) => makeQuery(colName, undefined, n),
        get: async () => makeQuery(colName).get(),
      };
    },
  };

  return { store, fakeAdminDb };
});

vi.mock("firebase-admin/app", () => ({
  getApps: () => [{ name: "mock-admin-app" }],
  initializeApp: () => ({ name: "mock-admin-app" }),
  cert: (c: any) => c,
}));

vi.mock("firebase-admin/auth", () => ({
  getAuth: () => ({
    async verifyIdToken() {
      throw new Error("Mock auth unused");
    },
  }),
}));

vi.mock("firebase-admin/firestore", () => ({
  getFirestore: () => hoisted.fakeAdminDb,
  FieldValue: {
    delete: () => ({ __isDeleteTransform: true }),
    serverTimestamp: () => new Date().toISOString(),
  },
  Timestamp: {
    now: () => ({ toDate: () => new Date(), toMillis: () => Date.now() }),
    fromDate: (d: Date) => ({ toDate: () => d, toMillis: () => d.getTime() }),
  },
}));

import app, { sanitizePublicItemDocument, sanitizePublicHistoryEntry } from "../../server";
import {
  DEFAULT_INSTITUTIONAL_CONTACT_POINT,
  PRIVATE_ITEM_FIELDS,
  PUBLIC_ITEM_ALLOWED_FIELDS,
  buildFirestoreItemCreatePayload,
  buildUpdateItemWritePlan,
  containsPersonalContactData,
  redactInlinePublicPII,
  sanitizePublicContactInfo,
  sanitizePublicDestinationResponsible,
  sanitizePublicHistoryLogs,
  sanitizePublicItemProjection,
  sanitizePublicRegisteredByName,
} from "./itemPrivacyUtils";
import { buildItemRegistrationWritePlan } from "./itemRegistrationPipeline";
import { getCatalogSubscriptionMode, getItemHistorySubscriptionMode } from "./listenerGuards";

const ROOT_DIR = path.resolve(__dirname, "../..");

function extractRulesRegexes(rulesText: string): RegExp[] {
  const fnMatch = rulesText.match(
    /function hasNoPersonalContactText\(value\)\s*\{([\s\S]*?)\n    \}/
  );
  if (!fnMatch) return [];
  const body = fnMatch[1];
  const regexLiterals = Array.from(body.matchAll(/!value\.matches\('([^']+)'\)/g)).map(
    (m) => m[1]
  );
  return regexLiterals.map((raw) => {
    let pattern = raw.replace(/\\\\/g, "\\");
    let flags = "";
    const flagMatch = pattern.match(/^\(\?([a-z]+)\)/);
    if (flagMatch) {
      if (flagMatch[1].includes("i")) flags += "i";
      if (flagMatch[1].includes("s")) flags += "s";
      pattern = pattern.slice(flagMatch[0].length);
    }
    return new RegExp(`^(?:${pattern})$`, flags);
  });
}

function rulesRejectsContactText(rulesRegexes: RegExp[], value: string): boolean {
  return rulesRegexes.some((re) => re.test(value));
}

function makeUser(overrides: Record<string, any>) {
  return {
    id: "uid-default",
    name: "Usuário Teste",
    email: "teste@ifpr.edu.br",
    role: "ALUNO" as const,
    approvalStatus: "APROVADO" as const,
    status: "active" as const,
    active: true,
    ...overrides,
  };
}

describe("LOCALIZA+ v1.10.13 — Etapa 1.2: Privacidade e Acesso ao Firestore", () => {
  let server: http.Server;
  let baseUrl: string;
  const rulesText = fs.readFileSync(path.join(ROOT_DIR, "firestore.rules"), "utf8");
  const contactRegexes = extractRulesRegexes(rulesText);

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    hoisted.store.items.clear();
    hoisted.store.item_history.clear();
  });

  describe("1. VULN-01 — Leitura do catálogo por perfil e fonte pública primária", () => {
    it("direciona visitante, ALUNO e INTRUSO para PUBLIC_API e SERVIDOR/ADMIN ativos para FIRESTORE_STAFF", () => {
      // Visitante não autenticado
      expect(
        getCatalogSubscriptionMode({
          authLoading: false,
          firebaseUser: null,
          currentUser: null,
        })
      ).toBe("PUBLIC_API");

      // ALUNO ativo
      expect(
        getCatalogSubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-aluno", email: "aluno@estudantes.ifpr.edu.br", emailVerified: true },
          currentUser: makeUser({ id: "u-aluno", role: "ALUNO", email: "aluno@estudantes.ifpr.edu.br" }),
        })
      ).toBe("PUBLIC_API");

      // INTRUSO ativo verificado
      expect(
        getCatalogSubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-intruso", email: "externo@gmail.com", emailVerified: true },
          currentUser: makeUser({ id: "u-intruso", role: "INTRUSO", email: "externo@gmail.com" }),
        })
      ).toBe("PUBLIC_API");

      // SERVIDOR pendente / suspenso -> bloqueado da leitura direta
      expect(
        getCatalogSubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-serv-pend", email: "serv@ifpr.edu.br", emailVerified: true },
          currentUser: makeUser({ id: "u-serv-pend", role: "SERVIDOR", approvalStatus: "PENDENTE" }),
        })
      ).toBe("PUBLIC_API");

      // SERVIDOR ativo e aprovado -> leitura direta
      expect(
        getCatalogSubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-serv", email: "serv@ifpr.edu.br", emailVerified: true },
          currentUser: makeUser({ id: "u-serv", role: "SERVIDOR", approvalStatus: "APROVADO" }),
        })
      ).toBe("FIRESTORE_STAFF");

      // ADMIN ativo e aprovado -> leitura direta
      expect(
        getCatalogSubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-admin", email: "admin@ifpr.edu.br", emailVerified: true },
          currentUser: makeUser({ id: "u-admin", role: "ADMIN", approvalStatus: "APROVADO" }),
        })
      ).toBe("FIRESTORE_STAFF");

      // authLoading -> WAIT (não dispara leitura prematura)
      expect(
        getCatalogSubscriptionMode({
          authLoading: true,
          firebaseUser: null,
          currentUser: null,
        })
      ).toBe("WAIT");
    });

    it("firestore.rules restringe get e list de /items, /found_items e /lost_items exclusivamente a isStaffOrAdminActive()", () => {
      for (const col of ["items", "found_items", "lost_items"]) {
        const matchRegex = new RegExp(`match \\/${col}\\/\\{itemId\\}\\s*\\{([\\s\\S]*?)\\n    \\}`);
        const block = rulesText.match(matchRegex)?.[1] || "";
        expect(block).toContain("allow get: if isStaffOrAdminActive();");
        expect(block).toContain("allow list: if isStaffOrAdminActive();");
        expect(block).not.toContain("hasNoReturnOrSignatureFields(resource.data)");
      }
    });

    it("AppContext.tsx usa getCatalogSubscriptionMode para impedir onSnapshot direto em /items para não-staff", () => {
      const ctxSrc = fs.readFileSync(path.join(ROOT_DIR, "src/context/AppContext.tsx"), "utf8");
      expect(ctxSrc).toContain(
        "const catalogMode = getCatalogSubscriptionMode({ authLoading, firebaseUser, currentUser });"
      );
      expect(ctxSrc).toContain('if (catalogMode === "PUBLIC_API") {');
      expect(ctxSrc).toContain("loadPublicCatalogFromApi()");
    });

    it("GET /api/items/public-catalog entrega catálogo funcional para visitantes/alunos sem PII ou UIDs", async () => {
      hoisted.store.items.set("cat-1", {
        id: "cat-1",
        title: "Garrafa Térmica Verde",
        category: "Garrafas & Marmitas",
        type: "ENCONTRADO",
        status: "ENCONTRADO",
        color: "Verde",
        brand: "Stanley",
        location: "Biblioteca",
        date: "2026-12-10",
        description: "Encontrada no 2º piso. Dúvidas: aluno.privado@estudantes.ifpr.edu.br",
        contactInfo: "Guarita Principal / SEBAC — IFPR Campus Ivaiporã",
        registeredByUserId: "uid-interno-999",
        registeredByName: "João Carlos da Silva",
        registeredByRole: "SERVIDOR",
        lastEditedByUserId: "uid-editor-888",
        lastEditedByName: "Maria Fernanda Souza",
        lastEditedByRole: "ADMIN",
        destinationResponsible: "Paulo Henrique Admin",
        legacyExtraSecret: "segredo-desconhecido",
        history: [
          {
            id: "h-1",
            action: "Observação",
            actorId: "uid-interno-999",
            userId: "uid-interno-999",
            actorName: "João Carlos da Silva",
            userName: "João Carlos da Silva",
            actorRole: "SERVIDOR",
            timestamp: "2026-12-10T12:00:00Z",
            details: "Contato informado: (43) 99988-7766",
          },
        ],
      });

      const res = await fetch(`${baseUrl}/api/items/public-catalog`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.items).toHaveLength(1);

      const item = body.items[0];
      expect(item.id).toBe("cat-1");
      expect(item.title).toBe("Garrafa Térmica Verde");
      expect(item.category).toBe("Garrafas & Marmitas");
      expect(item.location).toBe("Biblioteca");
      expect(item.registeredByName).toBe("Servidor IFPR");
      expect(item.lastEditedByName).toBe("Administração IFPR");
      expect(item.destinationResponsible).toBe("Administração IFPR");

      // Estritamente ausentes
      expect(item.registeredByUserId).toBeUndefined();
      expect(item.lastEditedByUserId).toBeUndefined();
      expect(item.legacyExtraSecret).toBeUndefined();
      expect(item.description).not.toContain("aluno.privado@estudantes.ifpr.edu.br");
      expect(item.description).toContain("Encontrada no 2º piso");

      const rawJson = JSON.stringify(item);
      expect(rawJson).not.toContain("uid-interno-999");
      expect(rawJson).not.toContain("uid-editor-888");
      expect(rawJson).not.toContain("João Carlos da Silva");
      expect(rawJson).not.toContain("Maria Fernanda Souza");
      expect(rawJson).not.toContain("Paulo Henrique Admin");
      expect(rawJson).not.toContain("99988-7766");
      expect(rawJson).not.toContain("segredo-desconhecido");
    });
  });

  describe("2. VULN-02 — Proteção de escrita contra PII em campos públicos", () => {
    it("regexes de hasNoPersonalContactText em firestore.rules bloqueiam todos os bypasses da auditoria", () => {
      expect(contactRegexes.length).toBeGreaterThanOrEqual(6);

      // Casos que DEVEM ser bloqueados
      const blockedSamples = [
        "aluno@estudantes.ifpr.edu.br",
        "contato.pessoal@gmail.com",
        "(43) 99988-7766",
        "43 99876-5432",
        "+55 (43) 99876-5432",
        "43999887766",
        "4334721234",
        "43 3472-1234",
        "99988-7766",
        "999887766",
        "3472-1234",
        "Guarita\nmeu@email.com",
        "Sala 2\nWhatsApp 43 99999-0000",
        "Ponto A\n43999887766",
        "Fale no wHaTs ApP",
      ];
      for (const sample of blockedSamples) {
        expect(rulesRejectsContactText(contactRegexes, sample), `Deveria bloquear: ${JSON.stringify(sample)}`).toBe(true);
      }

      // Casos institucionais legítimos que DEVEM permanecer permitidos
      const allowedSamples = [
        "",
        "Guarita Principal / SEBAC — IFPR Campus Ivaiporã",
        "Secretaria Acadêmica - Bloco A",
        "SEBAC - Ramal 4100",
        "Bloco B, Sala 204 — Atendimento 08h às 17h",
        "Portaria Central - Campus Ivaiporã",
        "Coordenação de Curso - Bloco C, 2º andar",
      ];
      for (const sample of allowedSamples) {
        expect(rulesRejectsContactText(contactRegexes, sample), `Deveria permitir: ${JSON.stringify(sample)}`).toBe(false);
      }
    });

    it("detecta e sanitiza contatos pessoais em itemPrivacyUtils sem bloquear textos institucionais", () => {
      expect(containsPersonalContactData("aluno@estudantes.ifpr.edu.br")).toBe(true);
      expect(containsPersonalContactData("(43) 99988-7766")).toBe(true);
      expect(containsPersonalContactData("43999887766")).toBe(true);
      expect(containsPersonalContactData("4334721234")).toBe(true);
      expect(containsPersonalContactData("Guarita\nmeu@email.com")).toBe(true);
      expect(containsPersonalContactData("Sala 2\nWhatsApp 43 99999-0000")).toBe(true);
      expect(containsPersonalContactData("SEBAC - Ramal 123")).toBe(false);
      expect(containsPersonalContactData(DEFAULT_INSTITUTIONAL_CONTACT_POINT)).toBe(false);

      expect(sanitizePublicContactInfo("Guarita\nmeu@email.com")).toBe("Guarita");
      expect(sanitizePublicContactInfo("43999887766")).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
      expect(sanitizePublicContactInfo("Sala 2\nWhatsApp 43 99999-0000")).toBe("Sala 2");
    });

    it("firestore.rules valida rótulos institucionais em registeredByName, lastEditedByName e destinationResponsible", () => {
      expect(rulesText).toContain("function isInstitutionalActorLabel(value)");
      expect(rulesText).toContain("hasSafePublicContactMutation(incoming(), request.resource.data.diff(resource.data).affectedKeys())");
      expect(rulesText).toContain("!('lastEditedByName' in data) || isInstitutionalActorLabel(data.lastEditedByName)");
      expect(rulesText).toContain("!('destinationResponsible' in data) || isInstitutionalActorLabel(data.destinationResponsible)");
      expect(rulesText).toContain("!('registeredByName' in data) || isInstitutionalActorLabel(data.registeredByName)");
    });

    it("buildFirestoreItemCreatePayload e buildUpdateItemWritePlan nunca gravam nomes civis em campos públicos", () => {
      const createPayload = buildFirestoreItemCreatePayload({
        id: "new-item-1",
        title: "Caderno Azul",
        description: "Encontrado no laboratório de informática",
        category: "Material Escolar",
        type: "ENCONTRADO",
        status: "ENCONTRADO",
        location: "Lab 2",
        date: "2026-12-10",
        color: "Azul",
        brand: "Tilibra",
        imageUrl: "",
        contactInfo: "43999887766",
        registeredByUserId: "uid-serv-1",
        registeredByName: "Carlos Eduardo Mendes",
        registeredByRole: "SERVIDOR",
        lastEditedByUserId: "uid-serv-1",
        lastEditedByName: "Carlos Eduardo Mendes",
        lastEditedByRole: "SERVIDOR",
        destinationResponsible: "Paulo Henrique Admin",
        createdAt: "2026-12-10T10:00:00Z",
      });
      expect(createPayload.contactInfo).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
      expect(createPayload.registeredByName).toBe("Servidor IFPR");
      expect(createPayload.lastEditedByName).toBe("Servidor IFPR");
      expect(createPayload.destinationResponsible).toBe("Servidor IFPR");
      expect(createPayload.registeredByUserId).toBe("uid-serv-1");
      expect(createPayload.lastEditedByUserId).toBeUndefined();
    });
  });

  describe("3. VULN-04 — Projeção pública por allowlist estrita (backend e frontend)", () => {
    it("remove UIDs, nomes civis, chaves desconhecidas e redige e-mail/telefone em description e history", () => {
      const dirtyDoc: Record<string, any> = {
        id: "dirty-item-allowlist",
        title: "Mochila Preta Notebook",
        category: "Mochilas & Bolsas",
        type: "ENCONTRADO",
        status: "ENCERRADO",
        location: "Bloco A",
        date: "2026-12-05",
        color: "Preto",
        brand: "Dell",
        imageUrl: "https://example.com/bag.jpg",
        description: "Mochila com caderno. Falar com joao@estudantes.ifpr.edu.br ou (43) 99911-2233 / 43999112233.",
        contactInfo: "Secretaria - Bloco A",
        registeredByUserId: "uid-reg-123",
        registeredByName: "Ana Paula Ferreira",
        registeredByRole: "ALUNO",
        lastEditedByUserId: "uid-edit-456",
        lastEditedByName: "Marcos Antônio Servidor",
        lastEditedByRole: "SERVIDOR",
        destinationType: "DOACAO",
        destinationReason: "Prazo encerrado. Avisado por admin.ifpr@gmail.com",
        destinationResponsible: "Roberto Diretor Silva",
        recipientName: "Fulano de Tal",
        recipientEmail: "fulano@gmail.com",
        secretVerificationKey: "PIN-9988",
        privateContactPhone: "(43) 98888-7777",
        campoDesconhecidoLegado: "nao-pode-sair",
        history: [
          {
            id: "hist-1",
            itemId: "dirty-item-allowlist",
            action: "Atualização",
            actorId: "uid-edit-456",
            userId: "uid-edit-456",
            actorName: "Marcos Antônio Servidor",
            userName: "Marcos Antônio Servidor",
            actorRole: "SERVIDOR",
            timestamp: "2026-12-06T10:00:00Z",
            details: "Telefone de contato 43999887766 anotado no registro.",
          },
        ],
        historyLogs: [
          {
            id: "hist-2",
            itemId: "dirty-item-allowlist",
            action: "Observação",
            actorId: "uid-reg-123",
            userId: "uid-reg-123",
            actorName: "Ana Paula Ferreira",
            userName: "Ana Paula Ferreira",
            actorRole: "ALUNO",
            timestamp: "2026-12-05T15:00:00Z",
            details: "Ligação recebida de (43) 3472-1234",
          },
        ],
      };

      const frontendProj = sanitizePublicItemProjection(dirtyDoc);
      const backendProj = sanitizePublicItemDocument(dirtyDoc);

      for (const proj of [frontendProj, backendProj]) {
        // Somente chaves da allowlist
        for (const key of Object.keys(proj)) {
          expect(
            (PUBLIC_ITEM_ALLOWED_FIELDS as readonly string[]).includes(key),
            `Chave fora da allowlist: ${key}`
          ).toBe(true);
        }

        // Campos privados e UIDs estritamente ausentes
        for (const priv of PRIVATE_ITEM_FIELDS) {
          expect(proj[priv]).toBeUndefined();
        }
        expect(proj.registeredByUserId).toBeUndefined();
        expect(proj.lastEditedByUserId).toBeUndefined();
        expect(proj.campoDesconhecidoLegado).toBeUndefined();

        // Nomes civis substituídos por rótulos institucionais
        expect(proj.registeredByName).toBe("Comunidade Acadêmica IFPR");
        expect(proj.lastEditedByName).toBe("Servidor IFPR");
        expect(proj.destinationResponsible).toBe("Servidor IFPR");

        // Conteúdo legítimo preservado com PII redigida
        expect(proj.title).toBe("Mochila Preta Notebook");
        expect(proj.description).toContain("Mochila com caderno");
        expect(proj.description).not.toContain("joao@estudantes.ifpr.edu.br");
        expect(proj.description).not.toContain("99911-2233");
        expect(proj.description).not.toContain("43999112233");
        expect(proj.destinationReason).not.toContain("admin.ifpr@gmail.com");

        // Histórico sem actorId/userId/actorName/userName e sem telefone
        const serializedHist = JSON.stringify({ h: proj.history, hl: proj.historyLogs });
        expect(serializedHist).not.toContain("uid-edit-456");
        expect(serializedHist).not.toContain("uid-reg-123");
        expect(serializedHist).not.toContain("Marcos Antônio Servidor");
        expect(serializedHist).not.toContain("Ana Paula Ferreira");
        expect(serializedHist).not.toContain("43999887766");
        expect(serializedHist).not.toContain("3472-1234");
      }

      // Redação inline preserva textos legítimos sem falsos positivos
      expect(redactInlinePublicPII("Garrafa azul de 750ml encontrada na sala 204 em 2026-12-10")).toBe(
        "Garrafa azul de 750ml encontrada na sala 204 em 2026-12-10"
      );
      expect(sanitizePublicHistoryLogs(dirtyDoc.history)?.[0].actorName).toBeUndefined();
      expect(sanitizePublicHistoryLogs(dirtyDoc.history)?.[0].userId).toBeUndefined();
    });
  });

  describe("4. VULN-05 — Restrição de leitura direta de /item_history e sanitização pública", () => {
    it("firestore.rules restringe get e list de /item_history/{entryId} exclusivamente a isStaffOrAdminActive()", () => {
      const histBlock =
        rulesText.match(/match \/item_history\/\{entryId\}\s*\{([\s\S]*?)\n    \}/)?.[1] || "";
      expect(histBlock).toContain("allow get: if isStaffOrAdminActive();");
      expect(histBlock).toContain("allow list: if isStaffOrAdminActive();");
      expect(histBlock).not.toContain("hasNoReturnOrSignatureFields(resource.data);");
    });

    it("getItemHistorySubscriptionMode envia visitante e ALUNO para PUBLIC_API e staff/admin para FIRESTORE_STAFF", () => {
      expect(
        getItemHistorySubscriptionMode({ authLoading: false, firebaseUser: null, currentUser: null })
      ).toBe("PUBLIC_API");
      expect(
        getItemHistorySubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-a", email: "a@estudantes.ifpr.edu.br", emailVerified: true },
          currentUser: makeUser({ id: "u-a", role: "ALUNO" }),
        })
      ).toBe("PUBLIC_API");
      expect(
        getItemHistorySubscriptionMode({
          authLoading: false,
          firebaseUser: { uid: "u-s", email: "s@ifpr.edu.br", emailVerified: true },
          currentUser: makeUser({ id: "u-s", role: "SERVIDOR", approvalStatus: "APROVADO" }),
        })
      ).toBe("FIRESTORE_STAFF");
    });

    it("GET /api/items/public-history nunca retorna actorName, userName, actorId, userId nem telefones sem formatação", async () => {
      hoisted.store.item_history.set("hist-init-item-1", {
        id: "hist-init-item-1",
        itemId: "item-1",
        objectId: "item-1",
        action: "CADASTRO_OCORRENCIA",
        actorId: "uid-servidor-secret",
        userId: "uid-servidor-secret",
        actorName: "Prof. Sérgio Augusto",
        userName: "Prof. Sérgio Augusto",
        actorRole: "SERVIDOR",
        timestamp: "2026-12-10T10:00:00Z",
        details: "Registrado com telefone 43999887766 para retorno",
      });

      const res = await fetch(`${baseUrl}/api/items/public-history`);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.entries).toHaveLength(1);
      const entry = body.entries[0];
      expect(entry.actorName).toBeUndefined();
      expect(entry.userName).toBeUndefined();
      expect(entry.actorId).toBeUndefined();
      expect(entry.userId).toBeUndefined();
      expect(entry.details).not.toContain("43999887766");
      expect(entry.actorRole).toBe("SERVIDOR");

      const direct = sanitizePublicHistoryEntry(hoisted.store.item_history.get("hist-init-item-1"));
      expect(direct?.actorName).toBeUndefined();
      expect(direct?.userName).toBeUndefined();
      expect(direct?.actorId).toBeUndefined();
      expect(direct?.userId).toBeUndefined();
    });
  });

  describe("5. RISK-01 e Compatibilidade — Cadastro e edição por SERVIDOR, ADMIN e autor ALUNO legado", () => {
    it("permite edição de item legado por autor ALUNO sem incluir escrita em /item_private", () => {
      // Edição simples de metadados públicos
      const simpleEdit = buildUpdateItemWritePlan({
        itemId: "legacy-aluno-1",
        existingRegisteredByUserId: "uid-aluno-autor",
        effectiveUserId: "uid-aluno-autor",
        effectiveUserRole: "ALUNO",
        isStaffOrAdmin: false,
        updatedFields: {
          title: "Garrafa Azul (atualizada)",
          description: "Tampa preta com adesivo",
          contactInfo: "Guarita Principal - Bloco A",
        },
        nowIso: "2026-12-12T10:00:00Z",
      });

      expect(simpleEdit.privateItemUpdate).toBeNull();
      expect(simpleEdit.droppedPrivateFieldsForNonStaff).toBe(false);
      expect(simpleEdit.publicItemUpdate.lastEditedByName).toBe("Comunidade Acadêmica IFPR");
      expect(simpleEdit.publicItemUpdate.lastEditedByRole).toBe("ALUNO");
      expect(simpleEdit.publicItemUpdate.contactInfo).toBe("Guarita Principal - Bloco A");

      // Edição onde o autor ALUNO legado digita um telefone/e-mail ou envia campos privados:
      // NÃO deve incluir escrita em /item_private (evitando PERMISSION_DENIED no batch atômico)
      const editWithPrivateAttempt = buildUpdateItemWritePlan({
        itemId: "legacy-aluno-1",
        existingRegisteredByUserId: "uid-aluno-autor",
        effectiveUserId: "uid-aluno-autor",
        effectiveUserRole: "ALUNO",
        isStaffOrAdmin: false,
        updatedFields: {
          title: "Garrafa Azul",
          contactInfo: "aluno@estudantes.ifpr.edu.br",
          privateContactPhone: "(43) 99988-7766",
          secretVerificationHint: "Adesivo no fundo",
          status: "DEVOLVIDO",
          destinationResponsible: "Tentativa Indevida",
        },
        nowIso: "2026-12-12T10:05:00Z",
      });

      expect(editWithPrivateAttempt.privateItemUpdate).toBeNull();
      expect(editWithPrivateAttempt.droppedPrivateFieldsForNonStaff).toBe(true);
      expect(editWithPrivateAttempt.publicItemUpdate.contactInfo).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
      expect(editWithPrivateAttempt.publicItemUpdate.privateContactPhone).toBeUndefined();
      expect(editWithPrivateAttempt.publicItemUpdate.secretVerificationHint).toBeUndefined();
      expect(editWithPrivateAttempt.publicItemUpdate.status).toBeUndefined();
      expect(editWithPrivateAttempt.publicItemUpdate.destinationResponsible).toBeUndefined();
      expect(editWithPrivateAttempt.publicItemUpdate.lastEditedByName).toBe("Comunidade Acadêmica IFPR");
    });

    it("preserva cadastro e edição completos para SERVIDOR e ADMIN com /item_private e rótulos institucionais", () => {
      for (const role of ["SERVIDOR", "ADMIN"] as const) {
        const regPlan = buildItemRegistrationWritePlan({
          item: {
            id: `item-${role.toLowerCase()}`,
            title: `Item ${role}`,
            description: "Descrição válida do objeto encontrado",
            category: "Outros",
            type: "ENCONTRADO",
            status: "ENCONTRADO",
            location: "Bloco A",
            date: "2026-12-12",
            color: "Preto",
            brand: "Genérica",
            imageUrl: "",
            contactInfo: "Guarita Principal / SEBAC",
            privateContactInfo: "contato.privado@ifpr.edu.br",
            privateContactPhone: "(43) 99876-5432",
            registeredByUserId: `uid-${role.toLowerCase()}`,
            registeredByName: `Nome Civil ${role}`,
            registeredByRole: role,
            createdAt: "2026-12-12T08:00:00Z",
          },
          authUid: `uid-${role.toLowerCase()}`,
          actorName: `Nome Civil ${role}`,
          effectiveRole: role,
        });

        expect(regPlan.itemPayload.registeredByName).toBe(sanitizePublicRegisteredByName(role));
        expect(regPlan.itemPayload.privateContactInfo).toBeUndefined();
        expect(regPlan.privatePayload?.privateContactInfo).toBe("contato.privado@ifpr.edu.br");
        // Histórico interno mantém trilha administrativa com actorId e actorName
        expect(regPlan.historyPayload.actorId).toBe(`uid-${role.toLowerCase()}`);
        expect(regPlan.historyPayload.actorName).toBe(`Nome Civil ${role}`);

        const editPlan = buildUpdateItemWritePlan({
          itemId: regPlan.itemId,
          existingRegisteredByUserId: `uid-${role.toLowerCase()}`,
          effectiveUserId: `uid-${role.toLowerCase()}`,
          effectiveUserRole: role,
          isStaffOrAdmin: true,
          updatedFields: {
            title: `Item ${role} Editado`,
            contactInfo: "novo.contato@ifpr.edu.br",
            destinationResponsible: `Nome Civil ${role}`,
          },
          nowIso: "2026-12-12T09:00:00Z",
        });

        expect(editPlan.droppedPrivateFieldsForNonStaff).toBe(false);
        expect(editPlan.publicItemUpdate.contactInfo).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
        expect(editPlan.publicItemUpdate.lastEditedByName).toBe(sanitizePublicRegisteredByName(role));
        expect(editPlan.publicItemUpdate.destinationResponsible).toBe(
          sanitizePublicDestinationResponsible(role)
        );
        expect(editPlan.privateItemUpdate?.privateContactInfo).toBe("novo.contato@ifpr.edu.br");
      }
    });
  });
});
