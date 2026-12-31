import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const readWorkspaceFile = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

describe("ETAPA 2.3 — Auditoria de Evidências, Privacidade e Acessibilidade", () => {
  describe("PRIV-IP — Pseudonimização de IP em rate limit, auditoria de IA e logs globais", () => {
    it("server.ts aplica hashTechnicalId(..., 'ip') no rate limiter, logAIAudit e Global Error Handler sem armazenar IP bruto", () => {
      const serverSrc = readWorkspaceFile("server.ts");

      expect(serverSrc).toContain('hashTechnicalId(getClientIp(req), "ip")');
      expect(serverSrc).not.toContain('const identifier = req.authUser?.uid ? `user:${req.authUser.uid}` : getClientIp(req);');
      expect(serverSrc).not.toMatch(/\[(?:System Config|Global Error)[^\n]*\n(?:[^\n]*\n){0,4}\s*ip:\s*getClientIp\(req\)/);
      expect(serverSrc).not.toMatch(/activity_logs"\)\.add\(\{[\s\S]{0,400}ip:\s*getClientIp\(req\)/);

      expect(serverSrc).toContain('typeof entry.details.ip === "string"');
      expect(serverSrc).toContain('hashTechnicalId(entry.details.ip, "ip")');
      expect(serverSrc).toContain('typeof entry.ip === "string" ? { ip: hashTechnicalId(entry.ip, "ip") } : {}');
    });
  });

  describe("A11Y-STRUCT — Semântica de cards, modais e imagens seguras", () => {
    it("ItemCard.tsx evita elementos interativos aninhados (<article> com checkbox irmão ao trigger principal)", () => {
      const itemCardSrc = readWorkspaceFile("src/components/ItemCard.tsx");
      expect(itemCardSrc).toContain("<article");
      expect(itemCardSrc).toContain('role="button"');
      expect(itemCardSrc).toContain('role="checkbox"');
      expect(itemCardSrc).not.toMatch(/<button[^>]*>[\s\S]*role="checkbox"/);
    });

    it("RestrictedQRViewModal.tsx e QRCodeScannerModal.tsx protegem <img> contra imageUrl vazio e sinalizam erros com role='alert'", () => {
      const restrictedSrc = readWorkspaceFile("src/components/RestrictedQRViewModal.tsx");
      const scannerSrc = readWorkspaceFile("src/components/QRCodeScannerModal.tsx");

      expect(restrictedSrc).toContain("item.imageUrl ?");
      expect(restrictedSrc).toContain('<QrCode className="w-8 h-8" aria-hidden="true" />');

      expect(scannerSrc).toContain('role="alert"');
      expect(scannerSrc).toContain("foundItem.imageUrl ?");
      expect(scannerSrc).toContain('<QrCode className="w-6 h-6" aria-hidden="true" />');
    });

    it("VoiceSearchModal.tsx, AccountManagementView.tsx, ManageUserStatusModal.tsx e DashboardView.tsx possuem modais acessíveis com Escape e ARIA", () => {
      const voiceSrc = readWorkspaceFile("src/components/VoiceSearchModal.tsx");
      const accountSrc = readWorkspaceFile("src/components/AccountManagementView.tsx");
      const statusModalSrc = readWorkspaceFile("src/components/ManageUserStatusModal.tsx");
      const dashboardSrc = readWorkspaceFile("src/components/DashboardView.tsx");

      expect(voiceSrc).toContain('aria-labelledby="voice-search-modal-title"');
      expect(voiceSrc).toContain('role="dialog"');
      expect(voiceSrc).toContain('e.key === "Escape"');

      expect(accountSrc).toContain('aria-labelledby="account-delete-modal-title"');
      expect(accountSrc).toContain('role="dialog"');
      expect(accountSrc).toContain('e.key === "Escape"');
      expect(accountSrc).toContain("aria-pressed={statusFilter ===");

      expect(statusModalSrc).toContain('e.key === "Escape"');
      expect(statusModalSrc).toContain('id="manage-status-group-label"');
      expect(statusModalSrc).toContain('role="group"');
      expect(statusModalSrc).toContain('htmlFor="manage-status-duration"');
      expect(statusModalSrc).toContain('htmlFor="manage-status-reason"');

      expect(dashboardSrc).toContain('if (e.key !== "Escape") return;');
      expect(dashboardSrc).toContain('aria-pressed={activeDashboardRole === "ALUNO"}');
      expect(dashboardSrc).toContain('aria-pressed={userRoleFilter === "ALL"}');
      expect(dashboardSrc).toContain('aria-pressed={serverFilterStatus === st}');
      expect(dashboardSrc).toContain('aria-current={isActive ? "page" : undefined}');
      expect(dashboardSrc).toContain('aria-modal="true"');
    });
  });

  describe("A11Y-CONTROLS — Teclado, estados dinâmicos, foco, labels e contraste", () => {
    it("ObjectsView.tsx garante rótulos explícitos nos filtros, aria-expanded, aria-pressed, role='status' e linhas acessíveis por teclado", () => {
      const objectsSrc = readWorkspaceFile("src/components/ObjectsView.tsx");
      expect(objectsSrc).toContain('htmlFor="objects-filter-block"');
      expect(objectsSrc).toContain('id="objects-filter-block"');
      expect(objectsSrc).toContain('htmlFor="objects-filter-period"');
      expect(objectsSrc).toContain('htmlFor="objects-filter-sort"');
      expect(objectsSrc).toContain("aria-expanded={isAdvancedFiltersOpen}");
      expect(objectsSrc).toContain("aria-pressed={isSelectableMode}");
      expect(objectsSrc).toContain("aria-pressed={selectedCategory === \"TODAS\"}");
      expect(objectsSrc).toContain('role="status"');
      expect(objectsSrc).toContain("tabIndex={0}");
    });

    it("Navbar.tsx gerencia Escape e retorno de foco para menu móvel e notificações, além de aria-current='page'", () => {
      const navbarSrc = readWorkspaceFile("src/components/Navbar.tsx");
      expect(navbarSrc).toContain("notificationsBtnRef");
      expect(navbarSrc).toContain("mobileMenuBtnRef");
      expect(navbarSrc).toContain('e.key !== "Escape"');
      expect(navbarSrc).toContain('aria-current={routeKey === "register" ? "page" : undefined}');
      expect(navbarSrc).toContain("min-w-[32px] min-h-[32px]");
    });

    it("RegisterItemView.tsx usa input file sr-only focável com Escape no modal da câmera e status live na compressão", () => {
      const regSrc = readWorkspaceFile("src/components/RegisterItemView.tsx");
      expect(regSrc).toContain('if (e.key === "Escape")');
      expect(regSrc).toContain("focus-within:ring-2");
      expect(regSrc).toContain('className="sr-only"');
      expect(regSrc).toContain('<div role="status" aria-live="polite"');
    });

    it("RemoteSignatureModal.tsx e ResetPasswordView.tsx anunciam estados de carregamento com role='status'", () => {
      const remoteSrc = readWorkspaceFile("src/components/RemoteSignatureModal.tsx");
      const resetSrc = readWorkspaceFile("src/components/ResetPasswordView.tsx");

      expect(remoteSrc).toContain('<div role="status" aria-live="polite"');
      expect(resetSrc).toContain('role="status"');
      expect(resetSrc).toContain('type="button"');
    });

    it("ProfileView, NotificationsView, MyItemsView, ItemDetailModal, LegalDocumentLayout, PWAInstallBanner, Footer, SupportView e ErrorBoundary aplicam controles e contraste adequados", () => {
      const profileSrc = readWorkspaceFile("src/components/ProfileView.tsx");
      const notificationsSrc = readWorkspaceFile("src/components/NotificationsView.tsx");
      const myItemsSrc = readWorkspaceFile("src/components/MyItemsView.tsx");
      const detailSrc = readWorkspaceFile("src/components/ItemDetailModal.tsx");
      const legalSrc = readWorkspaceFile("src/components/legal/LegalDocumentLayout.tsx");
      const pwaSrc = readWorkspaceFile("src/components/PWAInstallBanner.tsx");
      const footerSrc = readWorkspaceFile("src/components/Footer.tsx");
      const supportSrc = readWorkspaceFile("src/components/SupportView.tsx");
      const errorBoundarySrc = readWorkspaceFile("src/components/ErrorBoundary.tsx");

      expect(profileSrc).toContain("aria-expanded={showBadges}");
      expect(profileSrc).toContain("aria-pressed={!darkMode}");
      expect(profileSrc).toContain("aria-pressed={darkMode}");

      expect(notificationsSrc).toContain('aria-pressed={filter === "ALL"}');
      expect(notificationsSrc).toContain('aria-pressed={filter === "UNREAD"}');
      expect(notificationsSrc).toContain('aria-pressed={filter === "READ"}');

      expect(myItemsSrc).toContain('aria-pressed={activeSubTab === "ALL"}');
      expect(detailSrc).toContain('aria-pressed={returnSignatureMode === "IN_PERSON_DEVICE"}');
      expect(detailSrc).toContain('aria-pressed={returnSignatureMode === "REMOTE_EMAIL"}');

      expect(legalSrc).toContain('aria-current={activeSectionId === sec.id ? "true" : undefined}');
      expect(pwaSrc).toContain('type="button"');
      expect(footerSrc).toContain("text-slate-600 dark:text-slate-400");
      expect(supportSrc).toContain("text-neutral-600 dark:text-neutral-400");
      expect(errorBoundarySrc).toContain('type="button"');
    });
  });
});
