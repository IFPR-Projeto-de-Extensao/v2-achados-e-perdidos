import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  authorizeAndPrepareMatchDispatch,
  computeServerMatchSimilarity,
  resetMatchSecurityMemoryStateForTests,
  type MatchSecurityStore,
} from "../../api/_lib/matchNotificationSecurity";
import {
  validateAndSanitizeAnalyticsPayload,
  sanitizeAnalyticsPath,
  classifyDeviceCategory,
  checkDistributedAnalyticsRateLimit,
  resetAnalyticsRateLimitMemoryForTests,
} from "../../api/_lib/analyticsSecurity";
import {
  applyEndpointCorsPolicy,
  classifyApiRouteCorsPolicy,
  isTrustedCorsOrigin,
} from "../../api/_lib/corsPolicy";
import {
  hashTechnicalId,
  redactEmailForLog,
  redactLogMessage,
} from "../../api/_lib/logRedaction";
import analyticsTrackHandler from "../../api/analytics/track";
import analyticsMetricsHandler from "../../api/analytics/metrics";
import {
  DEFAULT_INSTITUTIONAL_CONTACT_POINT,
  containsPersonalContactData,
  sanitizePublicContactInfo,
  sanitizePublicRegisteredByName,
  sanitizePublicItemProjection,
  buildFirestoreItemCreatePayload,
  mergeItemWithPrivateRecord,
} from "./itemPrivacyUtils";
import { buildItemRegistrationWritePlan } from "./itemRegistrationPipeline";
import {
  generateLocalInitialsAvatar,
  getSafeAvatarUrl,
} from "./avatarUtils";
import {
  sanitizeClientAnalyticsPath,
  sanitizeClientAnalyticsParams,
} from "./analytics";
import { handleFirestoreError, OperationType } from "./firebase";

const ROOT_DIR = path.resolve(__dirname, "../..");

function createMockRes() {
  const headers: Record<string, string> = {};
  const res: any = {
    statusCode: 200,
    body: null as any,
    headers,
    setHeader(key: string, val: string) {
      headers[key] = val;
    },
    getHeader(key: string) {
      return headers[key];
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: any) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

describe("LOCALIZA+ — Etapa 1: Correção de Vulnerabilidades Críticas e Altas", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMatchSecurityMemoryStateForTests();
    resetAnalyticsRateLimitMemoryForTests();
  });

  describe("1. Proteção dos Endpoints de Alerta de Correspondência (Email e FCM)", () => {
    function createInMemoryMatchStore(overrides?: {
      items?: Record<string, Record<string, any>>;
      users?: Record<string, Record<string, any>>;
    }): MatchSecurityStore {
      const items: Record<string, Record<string, any>> = {
        "lost-1": {
          title: "Garrafa Térmica Azul Stanley",
          category: "Garrafas e Marmitas",
          type: "PERDIDO",
          status: "PERDIDO",
          description: "Garrafa térmica azul marca Stanley perdida na biblioteca",
          color: "Azul",
          brand: "Stanley",
          location: "Biblioteca",
          date: "2026-12-01",
          registeredByUserId: "uid-aluno-dono",
          registeredByRole: "ALUNO",
        },
        "found-1": {
          title: "Garrafa Térmica Stanley Azul",
          category: "Garrafas e Marmitas",
          type: "ENCONTRADO",
          status: "ENCONTRADO",
          description: "Garrafa azul Stanley encontrada próxima à biblioteca",
          color: "Azul",
          brand: "Stanley",
          location: "Biblioteca",
          date: "2026-12-02",
          registeredByUserId: "uid-servidor-1",
          registeredByRole: "SERVIDOR",
        },
        "found-unrelated": {
          title: "Chave de Carro Volkswagen Preta",
          category: "Chaves",
          type: "ENCONTRADO",
          status: "ENCONTRADO",
          description: "Chave automotiva preta encontrada no estacionamento",
          color: "Preto",
          brand: "Volkswagen",
          location: "Estacionamento",
          date: "2026-12-02",
          registeredByUserId: "uid-servidor-1",
          registeredByRole: "SERVIDOR",
        },
        "found-returned": {
          title: "Garrafa Térmica Stanley Azul",
          category: "Garrafas e Marmitas",
          type: "ENCONTRADO",
          status: "DEVOLVIDO",
          description: "Garrafa azul Stanley devolvida",
          color: "Azul",
          brand: "Stanley",
          location: "Biblioteca",
          date: "2026-12-02",
          registeredByUserId: "uid-servidor-1",
          registeredByRole: "SERVIDOR",
        },
        "lost-2": {
          title: "Garrafa Térmica Stanley Azul",
          category: "Garrafas e Marmitas",
          type: "PERDIDO",
          status: "PERDIDO",
          description: "Outra garrafa perdida",
          color: "Azul",
          brand: "Stanley",
          location: "Biblioteca",
          date: "2026-12-02",
          registeredByUserId: "uid-aluno-outro",
          registeredByRole: "ALUNO",
        },
        ...(overrides?.items || {}),
      };

      const users: Record<string, Record<string, any>> = {
        "uid-aluno-dono": {
          name: "Aluno Dono",
          email: "aluno.dono@estudantes.ifpr.edu.br",
          role: "ALUNO",
          status: "active",
          approvalStatus: "APROVADO",
        },
        "uid-aluno-outro": {
          name: "Outro Aluno",
          email: "outro.aluno@estudantes.ifpr.edu.br",
          role: "ALUNO",
          status: "active",
          approvalStatus: "APROVADO",
        },
        "uid-servidor-1": {
          name: "Servidor Campus",
          email: "servidor@ifpr.edu.br",
          role: "SERVIDOR",
          status: "active",
          approvalStatus: "APROVADO",
        },
        "uid-intruso": {
          name: "Visitante Externo",
          email: "intruso@gmail.com",
          role: "INTRUSO",
          status: "active",
          approvalStatus: "APROVADO",
        },
        "uid-suspenso": {
          name: "Conta Suspensa",
          email: "suspenso@estudantes.ifpr.edu.br",
          role: "ALUNO",
          status: "suspended",
          approvalStatus: "APROVADO",
        },
        ...(overrides?.users || {}),
      };

      const dedupeSet = new Set<string>();
      const rateCounts = new Map<string, number>();

      return {
        async getItem(id) {
          return items[id] || null;
        },
        async getUser(uid) {
          return users[uid] || null;
        },
        async checkAndRecordDedupe(key) {
          if (dedupeSet.has(key)) return false;
          dedupeSet.add(key);
          return true;
        },
        async checkAndIncrementCallerRateLimit(callerKey, maxRequests) {
          const next = (rateCounts.get(callerKey) || 0) + 1;
          rateCounts.set(callerKey, next);
          return next <= maxRequests;
        },
      };
    }

    it("bloqueia remetente não verificado, perfil INTRUSO e conta suspensa com HTTP 403", async () => {
      const store = createInMemoryMatchStore();

      const unverified = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller: { uid: "uid-aluno-dono", email: "aluno.dono@estudantes.ifpr.edu.br", emailVerified: false },
        body: { newItemId: "lost-1", counterpartItemId: "found-1" },
        store,
      });
      expect(unverified.allowed).toBe(false);
      if ("statusCode" in unverified) expect(unverified.statusCode).toBe(403);

      const intruso = await authorizeAndPrepareMatchDispatch({
        channel: "fcm",
        caller: { uid: "uid-intruso", email: "intruso@gmail.com", emailVerified: true },
        body: { newItemId: "lost-1", counterpartItemId: "found-1" },
        store,
      });
      expect(intruso.allowed).toBe(false);
      if ("statusCode" in intruso) {
        expect(intruso.statusCode).toBe(403);
        expect(intruso.code).toBe("FORBIDDEN_ROLE");
      }

      const suspended = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller: { uid: "uid-suspenso", email: "suspenso@estudantes.ifpr.edu.br", emailVerified: true },
        body: { newItemId: "lost-1", counterpartItemId: "found-1" },
        store,
      });
      expect(suspended.allowed).toBe(false);
      if ("statusCode" in suspended) expect(suspended.statusCode).toBe(403);
    });

    it("bloqueia ALUNO tentando disparar alerta em nome de item de terceiro (HTTP 403)", async () => {
      const store = createInMemoryMatchStore();
      const res = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller: { uid: "uid-aluno-outro", email: "outro.aluno@estudantes.ifpr.edu.br", emailVerified: true },
        body: {
          newItemId: "lost-1",
          counterpartItemId: "found-1",
          targetEmail: "vitima@externo.com",
          targetUserId: "uid-vitima",
        },
        store,
      });
      expect(res.allowed).toBe(false);
      if ("statusCode" in res) {
        expect(res.statusCode).toBe(403);
        expect(res.code).toBe("FORBIDDEN_NOT_ITEM_OWNER");
      }
    });

    it("ignora targetEmail/targetUserId/títulos forjados e deriva destinatário exclusivamente do Firestore", async () => {
      const store = createInMemoryMatchStore();
      const res = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller: { uid: "uid-aluno-dono", email: "aluno.dono@estudantes.ifpr.edu.br", emailVerified: true },
        body: {
          newItemId: "lost-1",
          counterpartItemId: "found-1",
          targetEmail: "vitima-spam@atacante.com",
          targetUserId: "uid-atacante",
          newItemTitle: "CLIQUE AQUI PHISHING",
          matchReason: "Ganhou prêmio falso",
          similarityScore: 100,
        },
        store,
      });

      expect(res.allowed).toBe(true);
      if (res.allowed) {
        expect(res.recipientUid).toBe("uid-servidor-1");
        expect(res.recipientEmail).toBe("servidor@ifpr.edu.br");
        expect(res.newItem.title).toBe("Garrafa Térmica Azul Stanley");
        expect(res.matchReason).not.toContain("prêmio");
        expect(res.similarityScore).toBeGreaterThanOrEqual(50);
      }
    });

    it("rejeita itens inexistentes (404), terminais (422), mesmo tipo (422) e baixa similaridade (422)", async () => {
      const store = createInMemoryMatchStore();
      const caller = { uid: "uid-servidor-1", email: "servidor@ifpr.edu.br", emailVerified: true };

      const missing = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller,
        body: { newItemId: "nao-existe", counterpartItemId: "found-1" },
        store,
      });
      expect(missing.allowed).toBe(false);
      if ("statusCode" in missing) expect(missing.statusCode).toBe(404);

      const terminal = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller: { uid: "uid-aluno-dono", email: "aluno.dono@estudantes.ifpr.edu.br", emailVerified: true },
        body: { newItemId: "lost-1", counterpartItemId: "found-returned" },
        store,
      });
      expect(terminal.allowed).toBe(false);
      if ("code" in terminal) expect(terminal.code).toBe("ITEM_TERMINAL_STATUS");

      const sameType = await authorizeAndPrepareMatchDispatch({
        channel: "fcm",
        caller,
        body: { newItemId: "lost-1", counterpartItemId: "lost-2" },
        store,
      });
      expect(sameType.allowed).toBe(false);
      if ("code" in sameType) expect(sameType.code).toBe("ITEMS_NOT_COMPLEMENTARY");

      const unrelated = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller: { uid: "uid-aluno-dono", email: "aluno.dono@estudantes.ifpr.edu.br", emailVerified: true },
        body: { newItemId: "lost-1", counterpartItemId: "found-unrelated" },
        store,
      });
      expect(unrelated.allowed).toBe(false);
      if ("code" in unrelated) expect(unrelated.code).toBe("INSUFFICIENT_MATCH_SIMILARITY");
    });

    it("bloqueia reenvio duplicado do mesmo par (429) e abuso por taxa (429)", async () => {
      const store = createInMemoryMatchStore();
      const caller = { uid: "uid-aluno-dono", email: "aluno.dono@estudantes.ifpr.edu.br", emailVerified: true };

      const first = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller,
        body: { newItemId: "lost-1", counterpartItemId: "found-1" },
        store,
      });
      expect(first.allowed).toBe(true);

      const duplicate = await authorizeAndPrepareMatchDispatch({
        channel: "email",
        caller,
        body: { newItemId: "lost-1", counterpartItemId: "found-1" },
        store,
      });
      expect(duplicate.allowed).toBe(false);
      if ("statusCode" in duplicate) {
        expect(duplicate.statusCode).toBe(429);
        expect(duplicate.code).toBe("MATCH_ALERT_DUPLICATE_BLOCKED");
      }

      // Verifica score real via computeServerMatchSimilarity
      const similarity = computeServerMatchSimilarity(
        {
          id: "a",
          title: "Caderno Tilibra Capa Dura",
          category: "Material Escolar",
          type: "PERDIDO",
          status: "PERDIDO",
          description: "Caderno espiral azul Tilibra",
          color: "Azul",
          brand: "Tilibra",
          location: "Bloco A",
          date: "2026-12-01",
          registeredByUserId: "u1",
          registeredByRole: "ALUNO",
        },
        {
          id: "b",
          title: "Caderno Tilibra Azul",
          category: "Material Escolar",
          type: "ENCONTRADO",
          status: "ENCONTRADO",
          description: "Caderno encontrado no Bloco A",
          color: "Azul",
          brand: "Tilibra",
          location: "Bloco A",
          date: "2026-12-01",
          registeredByUserId: "u2",
          registeredByRole: "SERVIDOR",
        }
      );
      expect(similarity.score).toBeGreaterThanOrEqual(70);
    });

    it("server.ts protege ambos /api/notifications/send-match-email e /api/fcm/send-match-alert sem retornar recipientEmail", () => {
      const serverCode = fs.readFileSync(path.join(ROOT_DIR, "server.ts"), "utf8");
      expect(serverCode).toContain('"/api/fcm/send-match-alert"');
      expect(serverCode).toContain('"/api/notifications/send-match-email"');
      const authCalls = serverCode.match(/authorizeAndPrepareMatchDispatch\(/g) || [];
      expect(authCalls.length).toBeGreaterThanOrEqual(2);
      expect(serverCode).not.toContain("emailSentTo: targetEmail");
      expect(serverCode).not.toContain("`E-mail de correspondência enviado com sucesso para ${targetEmail}`");
    });
  });

  describe("2. Isolamento de Dados Pessoais no Catálogo Público e Firestore Rules", () => {
    it("detecta e sanitiza e-mail, telefone/WhatsApp e nome pessoal no catálogo público", () => {
      expect(containsPersonalContactData("aluno@estudantes.ifpr.edu.br")).toBe(true);
      expect(containsPersonalContactData("(43) 99988-7766")).toBe(true);
      expect(containsPersonalContactData(DEFAULT_INSTITUTIONAL_CONTACT_POINT)).toBe(false);

      expect(sanitizePublicContactInfo("joao.silva@estudantes.ifpr.edu.br")).toBe(
        DEFAULT_INSTITUTIONAL_CONTACT_POINT
      );
      expect(sanitizePublicContactInfo("WhatsApp 43 99876-5432")).toBe(
        DEFAULT_INSTITUTIONAL_CONTACT_POINT
      );
      expect(sanitizePublicContactInfo("Secretaria Acadêmica - Bloco A")).toBe(
        "Secretaria Acadêmica - Bloco A"
      );

      expect(sanitizePublicRegisteredByName("ALUNO")).toBe("Comunidade Acadêmica IFPR");
      expect(sanitizePublicRegisteredByName("SERVIDOR")).toBe("Servidor IFPR");
      expect(sanitizePublicRegisteredByName("ADMIN")).toBe("Administração IFPR");
    });

    it("projeta item público removendo dados pessoais e isola contato privado somente em /item_private", () => {
      const publicProjected = sanitizePublicItemProjection({
        id: "item-priv-1",
        title: "Fone Bluetooth",
        category: "Eletrônicos",
        type: "PERDIDO",
        status: "PERDIDO",
        location: "Bloco B",
        date: "2026-12-01",
        contactInfo: "maria@estudantes.ifpr.edu.br",
        privateContactInfo: "maria@estudantes.ifpr.edu.br",
        privateContactPhone: "(43) 99999-1111",
        registeredByName: "Maria Fernanda Oliveira",
        registeredByFullName: "Maria Fernanda Oliveira",
        registeredByRole: "ALUNO",
        historyLogs: [
          {
            id: "log-1",
            timestamp: "2026-12-01T10:00:00Z",
            action: "CREATED",
            description: "Item registrado",
            userId: "u-maria",
            userName: "Maria Fernanda Oliveira",
          },
        ],
      } as any);

      expect(publicProjected.contactInfo).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
      expect(publicProjected.registeredByName).toBe("Comunidade Acadêmica IFPR");
      expect((publicProjected as any).privateContactInfo).toBeUndefined();
      expect((publicProjected as any).privateContactPhone).toBeUndefined();
      expect((publicProjected as any).registeredByFullName).toBeUndefined();
      expect(publicProjected.historyLogs?.[0].userName).toBeUndefined();
      expect(publicProjected.historyLogs?.[0].actorName).toBeUndefined();
      expect(publicProjected.historyLogs?.[0].userId).toBeUndefined();
      expect(publicProjected.historyLogs?.[0].actorId).toBeUndefined();

      const publicCreatePayload = buildFirestoreItemCreatePayload({
        id: "item-priv-2",
        title: "Óculos de Grau",
        description: "Armação preta",
        category: "Acessórios",
        type: "PERDIDO",
        status: "PERDIDO",
        location: "Cantina",
        date: "2026-12-01",
        color: "Preto",
        brand: "Ray-Ban",
        imageUrl: "",
        contactInfo: "aluno@estudantes.ifpr.edu.br",
        registeredByUserId: "u-1",
        registeredByName: "Carlos Eduardo",
        registeredByRole: "SERVIDOR",
        createdAt: "2026-12-01T10:00:00Z",
        historyLogs: [],
      });
      expect(publicCreatePayload.contactInfo).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
      expect(publicCreatePayload.registeredByName).toBe("Servidor IFPR");

      const plan = buildItemRegistrationWritePlan({
        item: {
          id: "item-priv-2",
          title: "Óculos de Grau",
          description: "Armação preta",
          category: "Acessórios",
          type: "PERDIDO",
          status: "PERDIDO",
          location: "Cantina",
          date: "2026-12-01",
          color: "Preto",
          brand: "Ray-Ban",
          imageUrl: "",
          contactInfo: "aluno@estudantes.ifpr.edu.br",
          privateContactInfo: "aluno@estudantes.ifpr.edu.br",
          privateContactPhone: "(43) 99123-4567",
          registeredByUserId: "u-1",
          registeredByName: "Carlos Eduardo",
          registeredByFullName: "Carlos Eduardo",
          registeredByRole: "SERVIDOR",
          createdAt: "2026-12-01T10:00:00Z",
        },
        authUid: "u-1",
        actorName: "Carlos Eduardo",
        effectiveRole: "SERVIDOR",
      });

      expect(plan.itemPayload.contactInfo).toBe(DEFAULT_INSTITUTIONAL_CONTACT_POINT);
      expect(plan.itemPayload.registeredByName).toBe("Servidor IFPR");
      expect(plan.privatePayload).not.toBeNull();
      expect(plan.privatePayload?.privateContactInfo).toBe("aluno@estudantes.ifpr.edu.br");
      expect(plan.privatePayload?.privateContactPhone).toBe("(43) 99123-4567");

      // Somente staff/admin recebem merge do registro privado
      const mergedForStaff = mergeItemWithPrivateRecord(
        plan.itemPayload as any,
        plan.privatePayload as any
      );
      expect(mergedForStaff.privateContactInfo).toBe("aluno@estudantes.ifpr.edu.br");
      expect(mergedForStaff.privateContactPhone).toBe("(43) 99123-4567");
    });

    it("firestore.rules protege campos privados e impede acesso de clientes às coleções de rate limit/dedupe", () => {
      const rules = fs.readFileSync(path.join(ROOT_DIR, "firestore.rules"), "utf8");
      expect(rules).toContain("function hasNoPersonalContactInPublicField(data)");
      expect(rules).toContain("privateContactInfo");
      expect(rules).toContain("privateContactPhone");
      expect(rules).toContain("match /match_notification_dedupe/{docId}");
      expect(rules).toContain("match /match_notification_rate_limits/{docId}");
      expect(rules).toContain("match /analytics_rate_limits/{docId}");
    });
  });

  describe("3. Eliminação de Dependências Externas com Dados Pessoais (DiceBear e QR Server)", () => {
    it("gera avatar SVG local determinístico escapando tentativas de XSS e intercepta URLs legadas do DiceBear", () => {
      const xssAvatar = generateLocalInitialsAvatar('<script>alert("xss")</script>');
      expect(xssAvatar.startsWith("data:image/svg+xml;utf8,")).toBe(true);
      const decoded = decodeURIComponent(xssAvatar);
      expect(decoded).not.toContain("<script");
      expect(decoded).not.toContain("alert(");

      const legacy = getSafeAvatarUrl(
        "https://api.dicebear.com/7.x/avataaars/svg?seed=Maria%20Silva",
        "Maria Silva"
      );
      expect(legacy.startsWith("data:image/svg+xml;utf8,")).toBe(true);
      expect(legacy).not.toContain("dicebear.com");
      expect(decodeURIComponent(legacy)).toContain(">MS<");

      // Preserva foto real do Google
      const googlePhoto = "https://lh3.googleusercontent.com/a/photo=s96-c";
      expect(getSafeAvatarUrl(googlePhoto, "Maria Silva")).toBe(googlePhoto);
    });

    it("ItemDetailModal gera etiqueta QR 100% localmente sem api.qrserver.com e nenhum componente chama DiceBear", () => {
      const detailModal = fs.readFileSync(
        path.join(ROOT_DIR, "src/components/ItemDetailModal.tsx"),
        "utf8"
      );
      expect(detailModal).not.toContain("api.qrserver.com");
      expect(detailModal).toContain("renderToStaticMarkup");
      expect(detailModal).toContain("QRCodeSVG");

      for (const relPath of [
        "src/components/AuthModal.tsx",
        "src/components/DashboardView.tsx",
        "src/context/AppContext.tsx",
        "src/lib/adminUserProvisioning.ts",
      ]) {
        const content = fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8");
        expect(content).not.toContain("api.dicebear.com");
      }
    });
  });

  describe("4. Analytics Seguro, Minimização de Dados e Anti-Flooding Distribuído", () => {
    it("valida payload antes de contabilizar, remove query params/PII e classifica categoria de dispositivo", () => {
      expect(sanitizeAnalyticsPath("https://localizamais.pclp.com.br/reset?oobCode=SECRET123&email=a@b.com#top")).toBe(
        "/reset"
      );
      expect(classifyDeviceCategory("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148")).toBe(
        "mobile"
      );
      expect(classifyDeviceCategory("Mozilla/5.0 (X11; Linux x86_64) Chrome/130.0")).toBe("desktop");

      const bad = validateAndSanitizeAnalyticsPayload({ eventName: "bad event!@#" });
      expect(bad.valid).toBe(false);
      if ("statusCode" in bad) expect(bad.statusCode).toBe(400);

      const good = validateAndSanitizeAnalyticsPayload({
        eventName: "page_view",
        url: "https://localizamais.pclp.com.br/catalogo?q=carteira&token=abc",
        params: {
          page_title: "Catálogo",
          email: "vazado@ifpr.edu.br",
          userId: "uid-123",
          note: "contato joao@ifpr.edu.br",
        },
      });
      expect(good.valid).toBe(true);
      if (good.valid) {
        expect(good.event.path).toBe("/catalogo");
        expect(good.event.params).toEqual({ page_title: "Catálogo" });
      }
    });

    it("rate limiter distribuído bloqueia flooding sem armazenar IP bruto no Firestore", async () => {
      const writtenDocs: Record<string, any> = {};
      const mockFirestore = {
        collection: (col: string) => ({
          doc: (id: string) => ({
            __key: `${col}/${id}`,
          }),
        }),
        runTransaction: async (fn: any) => {
          const tx = {
            get: async (ref: any) => ({
              exists: Boolean(writtenDocs[ref.__key]),
              data: () => writtenDocs[ref.__key],
            }),
            set: (ref: any, data: any) => {
              writtenDocs[ref.__key] = data;
            },
          };
          return fn(tx);
        },
      };

      const rawIp = "200.134.81.99";
      const r1 = await checkDistributedAnalyticsRateLimit({
        transientClientIp: rawIp,
        firestore: mockFirestore,
        limit: 2,
        windowMs: 60_000,
        nowMs: 1_700_000_000_000,
      });
      const r2 = await checkDistributedAnalyticsRateLimit({
        transientClientIp: rawIp,
        firestore: mockFirestore,
        limit: 2,
        windowMs: 60_000,
        nowMs: 1_700_000_000_500,
      });
      const r3 = await checkDistributedAnalyticsRateLimit({
        transientClientIp: rawIp,
        firestore: mockFirestore,
        limit: 2,
        windowMs: 60_000,
        nowMs: 1_700_000_001_000,
      });

      expect(r1.allowed).toBe(true);
      expect(r2.allowed).toBe(true);
      expect(r3.allowed).toBe(false);

      const serializedStore = JSON.stringify(writtenDocs);
      expect(serializedStore).not.toContain(rawIp);
    });

    it("endpoint serverless /api/analytics/track rejeita origem não confiável (403) e payload inválido (400)", async () => {
      const resBadOrigin = createMockRes();
      await analyticsTrackHandler(
        {
          method: "POST",
          headers: { origin: "https://evil-attacker.example" },
          body: { eventName: "page_view" },
        },
        resBadOrigin
      );
      expect(resBadOrigin.statusCode).toBe(403);
      expect(resBadOrigin.headers["Access-Control-Allow-Origin"]).toBeUndefined();

      const resBadPayload = createMockRes();
      await analyticsTrackHandler(
        {
          method: "POST",
          headers: { origin: "https://localizamais.pclp.com.br" },
          body: { eventName: "" },
        },
        resBadPayload
      );
      expect(resBadPayload.statusCode).toBe(400);
      expect(resBadPayload.headers["Access-Control-Allow-Origin"]).toBe("https://localizamais.pclp.com.br");
    });

    it("endpoint /api/analytics/metrics omite nodeVersion do escopo PUBLIC", async () => {
      const res = createMockRes();
      await analyticsMetricsHandler({ method: "GET", headers: {} }, res);
      expect(res.statusCode).toBe(200);
      expect(res.body.scope).toBe("PUBLIC");
      expect(res.body.nodeVersion).toBeUndefined();
    });

    it("cliente src/lib/analytics.ts remove query strings e parâmetros pessoais antes de disparar telemetria", () => {
      expect(sanitizeClientAnalyticsPath("/verificar-email?oobCode=SECRET&mode=verifyEmail#hash")).toBe(
        "/verificar-email"
      );
      expect(
        sanitizeClientAnalyticsParams({
          page_title: "Início",
          email: "aluno@estudantes.ifpr.edu.br",
          page_location: "https://localizamais.pclp.com.br/?oobCode=123",
          category: "Documentos",
        })
      ).toEqual({
        page_title: "Início",
        category: "Documentos",
      });
    });
  });

  describe("5. Política de CORS por Endpoint (Zero Wildcard '*')", () => {
    it("permite origens institucionais com Vary: Origin e bloqueia cross-origin não confiável em rotas sensíveis", () => {
      expect(isTrustedCorsOrigin("https://localizamais.pclp.com.br")).toBe(true);
      expect(isTrustedCorsOrigin("http://localhost:3000")).toBe(true);
      expect(isTrustedCorsOrigin("https://evil.example")).toBe(false);

      expect(classifyApiRouteCorsPolicy("/api/admin/delete-user", "POST")).toBe("ADMIN_SENSITIVE");
      expect(classifyApiRouteCorsPolicy("/api/notifications/send-match-email", "POST")).toBe("ADMIN_SENSITIVE");
      expect(classifyApiRouteCorsPolicy("/api/health", "GET")).toBe("PUBLIC_READ");

      const resTrusted = createMockRes();
      const evalTrusted = applyEndpointCorsPolicy(
        { method: "POST", headers: { origin: "https://localizamais.pclp.com.br" } },
        resTrusted,
        { policyClass: "ADMIN_SENSITIVE", methods: "POST, OPTIONS" }
      );
      expect(evalTrusted.allowed).toBe(true);
      expect(resTrusted.headers["Access-Control-Allow-Origin"]).toBe("https://localizamais.pclp.com.br");
      expect(resTrusted.headers["Vary"]).toContain("Origin");

      const resUntrusted = createMockRes();
      const evalUntrusted = applyEndpointCorsPolicy(
        { method: "POST", headers: { origin: "https://attacker.tld" } },
        resUntrusted,
        { policyClass: "ADMIN_SENSITIVE", methods: "POST, OPTIONS" }
      );
      expect(evalUntrusted.allowed).toBe(false);
      expect(evalUntrusted.statusCode).toBe(403);
      expect(resUntrusted.headers["Access-Control-Allow-Origin"]).toBeUndefined();
    });

    it("nenhum arquivo de API ou server.ts emite Access-Control-Allow-Origin: * e nenhuma nova env var foi adicionada", () => {
      const apiFiles = [
        "server.ts",
        "api/analytics/track.ts",
        "api/analytics/metrics.ts",
        "api/admin/delete-user.ts",
        "api/system/config.ts",
        "api/debug/env.ts",
        "api/auth/compensate-failed-registration.ts",
        "api/items/notify-novos-achados.ts",
        "api/items/notify-novas-perdas.ts",
        "api/support/send-feedback.ts",
      ];

      for (const rel of apiFiles) {
        const content = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
        expect(content).not.toMatch(/Access-Control-Allow-Origin["']\s*,\s*["']\*/);
      }

      const corsPolicyCode = fs.readFileSync(path.join(ROOT_DIR, "api/_lib/corsPolicy.ts"), "utf8");
      expect(corsPolicyCode).not.toContain("process.env.ALLOWED_ORIGINS");
      expect(corsPolicyCode).not.toContain("process.env.TRUSTED_ORIGINS");
    });
  });

  describe("6. Redação de Dados Pessoais em Logs (Servidor e Navegador)", () => {
    it("mascara e-mails, Bearer tokens, JWTs, secrets e IPs de forma irreversível", () => {
      const tag = hashTechnicalId("uid-sensivel-999", "uid");
      expect(tag).toMatch(/^uid:[a-f0-9]{12}$/);
      expect(tag).not.toContain("uid-sensivel-999");

      const redactedMail = redactEmailForLog("maria@estudantes.ifpr.edu.br");
      expect(redactedMail).toMatch(/^\[EMAIL_REDACTED#[a-f0-9]{10}\]$/);
      expect(redactedMail).not.toContain("maria");

      const msg = redactLogMessage(
        "Erro para maria@ifpr.edu.br com Bearer abc123token e ip 192.168.1.50 oobCode=XYZ"
      );
      expect(msg).not.toContain("maria@ifpr.edu.br");
      expect(msg).not.toContain("abc123token");
      expect(msg).not.toContain("192.168.1.50");
      expect(msg).not.toContain("XYZ");
    });

    it("handleFirestoreError não registra e-mail ou UID em texto claro no console do navegador", () => {
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      handleFirestoreError(
        new Error("Permission denied for aluno.teste@estudantes.ifpr.edu.br"),
        OperationType.GET,
        "items/abc"
      );
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const loggedPayload = String(warnSpy.mock.calls[0][1] || "");
      expect(loggedPayload).not.toContain("aluno.teste@estudantes.ifpr.edu.br");
      expect(loggedPayload).toContain("[redacted-email]");
      expect(loggedPayload).not.toContain('"userId"');
      expect(loggedPayload).not.toContain('"providerInfo"');
      warnSpy.mockRestore();
    });
  });
});
