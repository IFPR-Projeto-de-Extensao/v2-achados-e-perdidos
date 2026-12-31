import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const readWorkspaceFile = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

// WCAG 2.1 relative luminance & contrast ratio helpers
const hexToRgb = (hex: string): [number, number, number] => {
  const clean = hex.replace("#", "");
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
};

const relativeLuminance = (hex: string): number => {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrastRatio = (fgHex: string, bgHex: string): number => {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
};

describe("ETAPA 2.1 — Privacidade, Integridade e Acessibilidade", () => {
  describe("PRIV-07 — FCM sem VAPID de exemplo nem tokens sintéticos", () => {
    const originalEnv = process.env.VITE_FIREBASE_VAPID_KEY;

    beforeEach(() => {
      vi.resetModules();
      delete process.env.VITE_FIREBASE_VAPID_KEY;
    });

    afterEach(() => {
      if (originalEnv === undefined) {
        delete process.env.VITE_FIREBASE_VAPID_KEY;
      } else {
        process.env.VITE_FIREBASE_VAPID_KEY = originalEnv;
      }
      vi.restoreAllMocks();
    });

    it("remove chave VAPID de exemplo e geração de token sintético do código-fonte", () => {
      const fcmSrc = readWorkspaceFile("src/lib/fcm.ts");
      expect(fcmSrc).not.toContain(
        "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZ_WJJn_9tghPvPGQn5UzVmxuvZ4qV1v0Z0K7wM"
      );
      expect(fcmSrc).not.toContain("`fcm_ifpr_");
      expect(fcmSrc).toContain("KNOWN_SYNTHETIC_FCM_PREFIXES");
      expect(fcmSrc).toContain('"fcm_ifpr_"');
      expect(fcmSrc).toContain("normalized.startsWith(prefix)");
    });

    it("identifica corretamente ausência de VAPID e prefixos sintéticos sem falsos positivos", async () => {
      const { getFCMVapidKey, isFCMConfigured, isSyntheticFCMToken, isValidFCMToken } = await import("./fcm");
      expect(getFCMVapidKey()).toBe("");
      expect(isFCMConfigured()).toBe(false);

      // Prefixos sintéticos/legados conhecidos (case-insensitive)
      expect(isSyntheticFCMToken("fcm_ifpr_123456")).toBe(true);
      expect(isSyntheticFCMToken("FCM_IFPR_legacy_token")).toBe(true);
      expect(isSyntheticFCMToken("fcm_ifpr_legacy_token")).toBe(true);
      expect(isSyntheticFCMToken("fcm_sim_abc")).toBe(true);
      expect(isSyntheticFCMToken("fcm_mock_token_1234567890")).toBe(true);
      expect(isSyntheticFCMToken("fcm_fake_token_1234567890")).toBe(true);
      expect(isSyntheticFCMToken("mock_fcm_123456789012345")).toBe(true);
      expect(isSyntheticFCMToken("fake_fcm_123456789012345")).toBe(true);
      expect(isSyntheticFCMToken("test_fcm_123456789012345")).toBe(true);

      // Não classifica vazios, null/undefined ou tokens reais como sintéticos
      expect(isSyntheticFCMToken("")).toBe(false);
      expect(isSyntheticFCMToken("   ")).toBe(false);
      expect(isSyntheticFCMToken(null)).toBe(false);
      expect(isSyntheticFCMToken(undefined)).toBe(false);
      expect(isSyntheticFCMToken("real_token_value_1234567890_abcdef")).toBe(false);
      expect(
        isSyntheticFCMToken("dGVzdF9yZWFsX2ZjbV90b2tlbl8xMjM0NTY3ODkw:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx")
      ).toBe(false);

      // Validação completa de token real (isValidFCMToken)
      expect(isValidFCMToken("")).toBe(false);
      expect(isValidFCMToken("   ")).toBe(false);
      expect(isValidFCMToken(null)).toBe(false);
      expect(isValidFCMToken(undefined)).toBe(false);
      expect(isValidFCMToken("short")).toBe(false);
      expect(isValidFCMToken("token com espacos 1234567890")).toBe(false);
      expect(isValidFCMToken("token<invalid>1234567890_abcdef")).toBe(false);
      expect(isValidFCMToken("fcm_ifpr_12345678901234567890")).toBe(false);
      expect(isValidFCMToken("fcm_sim_12345678901234567890")).toBe(false);
      expect(isValidFCMToken("fcm_mock_12345678901234567890")).toBe(false);
      expect(isValidFCMToken("real_token_value_1234567890_abcdef")).toBe(true);
      expect(
        isValidFCMToken("dGVzdF9yZWFsX2ZjbV90b2tlbl8xMjM0NTY3ODkw:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx")
      ).toBe(true);
    });

    it("requestFCMPermissionAndToken retorna unavailable sem VAPID e não grava inscrição", async () => {
      const { requestFCMPermissionAndToken, checkFCMSubscriptionStatus } = await import("./fcm");
      const mockUser = {
        id: "user-123",
        name: "Usuário de Teste",
        email: "teste@ifpr.edu.br",
        role: "ALUNO" as const,
        registrationNumber: "2026001",
        courseOrDept: "ADS",
        avatarUrl: "/avatar-placeholder.svg",
      };
      const res = await requestFCMPermissionAndToken(mockUser);
      expect(res.success).toBe(false);
      expect(res.unavailable).toBe(true);
      expect(res.token).toBe("");
      expect(res.reason).toBeTruthy();

      const status = checkFCMSubscriptionStatus("user-123");
      expect(status).toBe(false);
    });

    it("requestFCMPermissionAndToken falha com segurança quando permissão é negada", async () => {
      process.env.VITE_FIREBASE_VAPID_KEY = "test-vapid-public-key-value-for-unit-test";
      const originalWindow = globalThis.window;
      const originalNotification = (globalThis as any).Notification;
      const requestPermission = vi.fn().mockResolvedValue("denied");

      const mockNotification = {
        permission: "default",
        requestPermission,
      };
      (globalThis as any).Notification = mockNotification;
      (globalThis as any).window = { Notification: mockNotification };

      try {
        const { requestFCMPermissionAndToken } = await import("./fcm");
        const mockUser = {
          id: "user-denied",
          name: "Usuário de Teste",
          email: "teste@ifpr.edu.br",
          role: "ALUNO" as const,
          registrationNumber: "2026001",
          courseOrDept: "ADS",
          avatarUrl: "/avatar-placeholder.svg",
        };
        const res = await requestFCMPermissionAndToken(mockUser);
        expect(requestPermission).toHaveBeenCalledTimes(1);
        expect(res.success).toBe(false);
        expect(res.permission).toBe("denied");
        expect(res.token).toBe("");
        expect(res.reason).toBeTruthy();
      } finally {
        (globalThis as any).window = originalWindow;
        (globalThis as any).Notification = originalNotification;
      }
    });

    it("checkFCMSubscriptionStatus rejeita estado não confirmado, vazio, inválido ou sintético", async () => {
      process.env.VITE_FIREBASE_VAPID_KEY = "test-vapid-public-key-value-for-unit-test";
      const originalWindow = globalThis.window;
      const originalStorage = globalThis.localStorage;
      const store = new Map<string, string>();

      (globalThis as any).window = {};
      (globalThis as any).localStorage = {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => { store.set(key, val); },
        removeItem: (key: string) => { store.delete(key); },
      };

      try {
        const { checkFCMSubscriptionStatus } = await import("./fcm");
        const validToken = "dGVzdF9yZWFsX2ZjbV90b2tlbl8xMjM0NTY3ODkw:APA91bHun4MxP5egoKMwt2KZFBaFUH-1RYqx";

        // Sem confirmação ativa
        store.set("ifpr_fcm_token_u1", validToken);
        expect(checkFCMSubscriptionStatus("u1")).toBe(false);

        // Ativo, mas sem token
        store.set("ifpr_fcm_active_u1", "true");
        store.delete("ifpr_fcm_token_u1");
        expect(checkFCMSubscriptionStatus("u1")).toBe(false);

        // Ativo, mas token vazio / inválido / sintético
        store.set("ifpr_fcm_token_u1", "   ");
        expect(checkFCMSubscriptionStatus("u1")).toBe(false);
        store.set("ifpr_fcm_token_u1", "invalid-short");
        expect(checkFCMSubscriptionStatus("u1")).toBe(false);
        store.set("ifpr_fcm_token_u1", "fcm_ifpr_12345678901234567890");
        expect(checkFCMSubscriptionStatus("u1")).toBe(false);
        store.set("ifpr_fcm_token_u1", "fcm_mock_12345678901234567890");
        expect(checkFCMSubscriptionStatus("u1")).toBe(false);

        // Ativo com token válido conforme contrato
        store.set("ifpr_fcm_token_u1", validToken);
        expect(checkFCMSubscriptionStatus("u1")).toBe(true);
      } finally {
        (globalThis as any).window = originalWindow;
        (globalThis as any).localStorage = originalStorage;
      }
    });

    it("AppContext e ProfileView respeitam isFCMConfigured()", () => {
      const appCtx = readWorkspaceFile("src/context/AppContext.tsx");
      const profileView = readWorkspaceFile("src/components/ProfileView.tsx");
      const fcmSrc = readWorkspaceFile("src/lib/fcm.ts");
      expect(fcmSrc).toContain("isValidFCMToken");
      expect(appCtx).toContain("isFCMConfigured");
      expect(appCtx).toContain("setFcmSubscribed(false)");
      expect(profileView).toContain("isFCMConfigured");
      expect(profileView).toContain("Indisponível neste ambiente");
    });
  });

  describe("PRIV-08 — Remoção de e-mail pessoal hardcoded nos componentes de gestão e distribuição", () => {
    it("AccountManagementView usa isRootAdmin em vez de e-mail pessoal hardcoded", () => {
      const src = readWorkspaceFile("src/components/AccountManagementView.tsx");
      expect(src).not.toContain("paulocauan39@gmail.com");
      expect(src).toContain("isRootAdmin");
    });

    it("TestDistributionSection não define e-mail pessoal como valor default", () => {
      const src = readWorkspaceFile("src/components/test-battery/TestDistributionSection.tsx");
      expect(src).not.toContain("paulocauan39@gmail.com");
    });
  });

  describe("PRIV-10 — Métrica de uptime fictícia removida do Service Worker", () => {
    it("public/sw-custom.js não expõe uptime30DaysPercentage hardcoded", () => {
      const sw = readWorkspaceFile("public/sw-custom.js");
      expect(sw).not.toContain("uptime30DaysPercentage");
      expect(sw).not.toContain("99.99");
    });
  });

  describe("PRIV-11 — Imagens externas do Unsplash removidas dos assets e componentes", () => {
    it("DEFAULT_GUEST_USER usa avatar SVG local", async () => {
      const { DEFAULT_GUEST_USER } = await import("./shared-constants");
      expect(DEFAULT_GUEST_USER.avatarUrl).toBe("/avatar-placeholder.svg");
      expect(DEFAULT_GUEST_USER.avatarUrl).not.toContain("unsplash.com");
    });

    it("firestoreDiagnostics.ts e ImageAnalyzerView.tsx não contêm URLs do Unsplash", () => {
      const diag = readWorkspaceFile("src/lib/firestoreDiagnostics.ts");
      const analyzer = readWorkspaceFile("src/components/ImageAnalyzerView.tsx");
      expect(diag).not.toContain("images.unsplash.com");
      expect(analyzer).not.toContain("images.unsplash.com");
    });
  });

  describe("PRIV-12 — Fallbacks de e-mail genérico removidos de formulários do usuário", () => {
    it("RegisterItemView.tsx e SupportView.tsx não usam || 'localizamais0@gmail.com'", () => {
      const registerItem = readWorkspaceFile("src/components/RegisterItemView.tsx");
      const supportView = readWorkspaceFile("src/components/SupportView.tsx");
      expect(registerItem).not.toContain('|| "localizamais0@gmail.com"');
      expect(supportView).not.toContain('|| "localizamais0@gmail.com"');
      // Mantém canal alternativo explícito de erro (mailto) sem atribuir como e-mail do usuário
      expect(supportView).toContain("mailto:localizamais0@gmail.com");
    });
  });

  describe("A11Y-01 — Verificação matemática de contraste WCAG 2.1 AA", () => {
    it("garante contraste >= 4.5:1 nos pares atualizados", () => {
      expect(contrastRatio("#FFFFFF", "#16845B")).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio("#64748B", "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio("#94A3B8", "#0F172A")).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio("#0F172A", "#FBBF24")).toBeGreaterThanOrEqual(4.5);
    });

    it("index.css define placeholders AA para temas claro e escuro", () => {
      const css = readWorkspaceFile("src/index.css");
      expect(css).toContain("#64748B");
      expect(css).toContain("#94A3B8");
    });
  });

  describe("A11Y-02 — Elementos interativos semânticos", () => {
    it("converte cartões e itens clicáveis em button/label nos componentes corrigidos", () => {
      const navbar = readWorkspaceFile("src/components/Navbar.tsx");
      const pwaBanner = readWorkspaceFile("src/components/PWAInstallBanner.tsx");
      const recent = readWorkspaceFile("src/components/RecentActivityWidget.tsx");
      const upload = readWorkspaceFile("src/components/UploadStatusIndicator.tsx");
      const analyzer = readWorkspaceFile("src/components/ImageAnalyzerView.tsx");
      const versionHistory = readWorkspaceFile("src/components/VersionHistoryView.tsx");
      const metricsChart = readWorkspaceFile("src/components/test-battery/TestCategoryMetricsChart.tsx");
      const distribution = readWorkspaceFile("src/components/test-battery/TestDistributionSection.tsx");

      expect(navbar).toContain('type="button"');
      expect(pwaBanner).toContain('type="button"');
      expect(recent).toContain('type="button"');
      expect(upload).toContain('aria-controls="upload-status-expanded-list"');
      expect(analyzer).toContain("</button>");
      expect(versionHistory).toContain("aria-expanded={isExpanded}");
      expect(metricsChart).toContain("focus-visible:ring-2");
      expect(distribution).toContain('name="auto-distribution-strategy"');
    });
  });

  describe("A11Y-03 — Labels explícitos em formulários", () => {
    it("SupportView e ImageAnalyzerView associam rótulos com htmlFor/id", () => {
      const support = readWorkspaceFile("src/components/SupportView.tsx");
      const analyzer = readWorkspaceFile("src/components/ImageAnalyzerView.tsx");
      expect(support).toContain('htmlFor="support-feedback-category"');
      expect(support).toContain('htmlFor="support-feedback-message"');
      expect(support).toContain('htmlFor="support-bug-title"');
      expect(support).toContain('role="alert"');
      expect(analyzer).toContain('htmlFor="image-analyzer-file-input"');
      expect(analyzer).toContain('htmlFor="image-analyzer-custom-context"');
    });
  });

  describe("A11Y-04 — Teclado e foco em modais e assinatura digital", () => {
    it("ModalShell suporta Escape, focus trap e restauração de foco", () => {
      const modalShell = readWorkspaceFile("src/components/ui/ModalShell.tsx");
      expect(modalShell).toContain("Escape");
      expect(modalShell).toContain("shiftKey");
      expect(modalShell).toContain("ariaLabelledBy");
    });

    it("RemoteSignatureModal associa título via ariaLabelledBy", () => {
      const remoteModal = readWorkspaceFile("src/components/RemoteSignatureModal.tsx");
      expect(remoteModal).toContain('ariaLabelledBy="remote-signature-modal-title"');
      expect(remoteModal).toContain('id="remote-signature-modal-title"');
    });

    it("DigitalSignaturePad oferece role, aria-pressed e label para input digitado", () => {
      const pad = readWorkspaceFile("src/components/DigitalSignaturePad.tsx");
      expect(pad).toContain('role="group"');
      expect(pad).toContain("aria-pressed");
      expect(pad).toContain('htmlFor="digital-signature-typed-name"');
      expect(pad).toContain('role="img"');
    });
  });

  describe("A11Y-05, A11Y-08 e A11Y-09 — Landmarks, imagens e reduced motion", () => {
    it("remove <main> aninhado em LegalDocumentLayout e adiciona skip link em App.tsx", () => {
      const legalLayout = readWorkspaceFile("src/components/legal/LegalDocumentLayout.tsx");
      const app = readWorkspaceFile("src/App.tsx");
      expect(legalLayout).not.toMatch(/<main[\s>]/);
      expect(app).toContain('href="#main-content"');
      expect(app).toContain('id="main-content"');
    });

    it("adiciona alt descritivo em UploadStatusIndicator e aria-label nas miniaturas de ItemDetailModal", () => {
      const upload = readWorkspaceFile("src/components/UploadStatusIndicator.tsx");
      const detail = readWorkspaceFile("src/components/ItemDetailModal.tsx");
      expect(upload).toContain('alt={task.itemTitle || (language === "en" ? "Uploaded item thumbnail" : "Miniatura do objeto enviado")}');
      expect(detail).toContain("aria-pressed");
    });

    it("index.css inclui suporte global a prefers-reduced-motion", () => {
      const css = readWorkspaceFile("src/index.css");
      expect(css).toContain("prefers-reduced-motion: reduce");
    });
  });

  describe("ETAPA 2.1.2 — ItemCard checkbox por teclado e foco visível em StatCard", () => {
    it("ItemCard role='checkbox' possui tabIndex={0}, Space/Enter com stopPropagation e focus-visible", () => {
      const itemCard = readWorkspaceFile("src/components/ItemCard.tsx");
      const checkboxIdx = itemCard.indexOf('role="checkbox"');
      expect(checkboxIdx).toBeGreaterThan(-1);
      const snippet = itemCard.slice(Math.max(0, checkboxIdx - 500), checkboxIdx + 500);
      expect(snippet).toContain("tabIndex={0}");
      expect(snippet).toContain("aria-checked={isSelected}");
      expect(snippet).toContain('e.key === " "');
      expect(snippet).toContain('e.key === "Enter"');
      expect(snippet).toContain("e.preventDefault()");
      expect(snippet).toContain("e.stopPropagation()");
      expect(snippet).toContain("focus-visible:ring-2");
    });

    it("StatCard aplica foco visível apenas quando interativo (onClick)", () => {
      const statCard = readWorkspaceFile("src/components/ui/StatCard.tsx");
      expect(statCard).toContain('role={onClick ? "button" : undefined}');
      expect(statCard).toContain("tabIndex={onClick ? 0 : undefined}");
      expect(statCard).toContain('e.key === "Enter" || e.key === " "');
      const interactiveMatch = statCard.match(/const interactiveClasses = onClick\s*\?\s*"([^"]+)"\s*:\s*"";/);
      expect(interactiveMatch).toBeTruthy();
      expect(interactiveMatch?.[1]).toContain("focus-visible:ring-2");
      expect(interactiveMatch?.[1]).toContain("focus-visible:ring-[#16845B]");
    });
  });
});
