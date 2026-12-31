import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PRIVACY_POLICY_DATA, TERMS_OF_USE_DATA } from "../data/legalDocumentsData";

const readWorkspaceFile = (relativePath: string): string =>
  fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");

describe("ETAPA 2.2 — Adequação de Privacidade, Transparência e Acessibilidade", () => {
  describe("DOC-01 / DOC-02 — Correspondência real da Política de Privacidade e Termos de Uso", () => {
    it("atualiza a data oficial de revisão dos documentos jurídicos para 31 de dezembro de 2026", () => {
      expect(PRIVACY_POLICY_DATA.lastUpdated).toBe("31 de dezembro de 2026");
      expect(TERMS_OF_USE_DATA.lastUpdated).toBe("31 de dezembro de 2026");
    });

    it("descreve exatamente o funcionamento real de telemetria, analytics opt-in, armazenamento local e terceiros", () => {
      const privacySrc = readWorkspaceFile("src/data/legalDocumentsData.ts");
      expect(privacySrc).toContain("/api/analytics/track");
      expect(privacySrc).toContain("Vercel Speed Insights");
      expect(privacySrc).toContain("desabilitado por padrão no código-fonte");
      expect(privacySrc).toContain("localiza-recent-items-v2");
      expect(privacySrc).toContain("Google Fonts");
      expect(privacySrc).toContain("chave criptográfica HMAC");
      expect(privacySrc).toContain("até 90 dias");
      expect(privacySrc).toContain("/item_return_records");
      expect(privacySrc).toContain("/perfil");
      expect(privacySrc).toContain("caráter técnico e provisório");
    });
  });

  describe("TRANSP-01 — Remoção de métricas e alegações não comprovadas na interface", () => {
    it("AppUptimeMonitor não exibe SLA fictício, '43.2k' ou latências estáticas inventadas", () => {
      const uptimeSrc = readWorkspaceFile("src/components/AppUptimeMonitor.tsx");
      expect(uptimeSrc).not.toContain("SLA 99,9% Ativo");
      expect(uptimeSrc).not.toContain("+0,08% acima da meta");
      expect(uptimeSrc).not.toContain("Meta SLA: 99,90%");
      expect(uptimeSrc).not.toContain("43.2k");
      expect(uptimeSrc).toContain("Registro Local PWA");
      expect(uptimeSrc).toContain("Base local do navegador (30 dias)");
      expect(uptimeSrc).toContain("Sem medição remota contínua");
    });

    it("RegisterItemView não exibe alegação estatística sem base ('até 80%')", () => {
      const regSrc = readWorkspaceFile("src/components/RegisterItemView.tsx");
      expect(regSrc).not.toContain("até 80%");
      expect(regSrc).not.toContain("up to 80%");
    });

    it("ItemDetailModal e documentação legal alinham prazo de guarda institucional em 90 dias", () => {
      const detailSrc = readWorkspaceFile("src/components/ItemDetailModal.tsx");
      expect(detailSrc).not.toContain("Até 60 dias");
      expect(detailSrc).not.toContain("Up to 60 days");
      expect(detailSrc).toContain("Após 90 dias de guarda");
    });
  });

  describe("PRIV-LGPD — Minimização, opt-in de diagnósticos e transparência em formulários", () => {
    it("AuthModal não gera matrícula sintética aleatória e expõe links de Privacidade e Termos", () => {
      const authSrc = readWorkspaceFile("src/components/AuthModal.tsx");
      expect(authSrc).not.toContain("2026${Math.floor");
      expect(authSrc).toContain("registrationNumber: regMatricula.trim()");
      expect(authSrc).toContain("/politica-de-privacidade");
      expect(authSrc).toContain("/termos-de-uso");
    });

    it("SupportView e ContactSupportModal usam opt-in explícito (default false) para diagnósticos técnicos", () => {
      const supportSrc = readWorkspaceFile("src/components/SupportView.tsx");
      const contactModalSrc = readWorkspaceFile("src/components/ContactSupportModal.tsx");

      expect(supportSrc).not.toContain("includeDiagnostics: true");
      expect(supportSrc).toContain("useState(false)");
      expect(supportSrc).toContain("feedbackIncludeDiagnostics");
      expect(supportSrc).toContain("bugIncludeDiagnostics");
      expect(supportSrc).toContain("/politica-de-privacidade");
      expect(supportSrc).toContain("Rua Max Arthur Greipel, nº 505");
      expect(supportSrc).toContain("(43) 3126-9400");

      expect(contactModalSrc).not.toContain("useState(true)");
      expect(contactModalSrc).toContain("const [includeDiagnostics, setIncludeDiagnostics] = useState(false)");
      expect(contactModalSrc).toContain("/politica-de-privacidade");
    });

    it("RegisterItemView, ItemDetailModal e ProfileView oferecem avisos e autoatendimento de direitos LGPD", () => {
      const regSrc = readWorkspaceFile("src/components/RegisterItemView.tsx");
      const detailSrc = readWorkspaceFile("src/components/ItemDetailModal.tsx");
      const profileSrc = readWorkspaceFile("src/components/ProfileView.tsx");

      expect(regSrc).toContain("/politica-de-privacidade");
      expect(regSrc).toContain("/termos-de-uso");
      expect(detailSrc).toContain("/politica-de-privacidade");
      expect(profileSrc).toContain('id="profile-lgpd-rights-card"');
      expect(profileSrc).toContain("Privacidade e Direitos do Titular (LGPD)");
      expect(profileSrc).toContain("/politica-de-privacidade");
      expect(profileSrc).toContain("/suporte");
    });
  });

  describe("A11Y — Semântica, modais, rótulos e navegação por teclado na Etapa 2.2", () => {
    it("AuthModal, SupportView e ProfileView adotam role='tablist'/'tab' com aria-selected", () => {
      for (const relPath of [
        "src/components/AuthModal.tsx",
        "src/components/SupportView.tsx",
        "src/components/ProfileView.tsx",
      ]) {
        const src = readWorkspaceFile(relPath);
        expect(src).toContain('role="tablist"');
        expect(src).toContain('role="tab"');
        expect(src).toContain("aria-selected={");
      }
    });

    it("RegisterItemView e ItemDetailModal adicionam role='dialog', aria-modal='true' e aria-labelledby aos submodais", () => {
      const regSrc = readWorkspaceFile("src/components/RegisterItemView.tsx");
      const detailSrc = readWorkspaceFile("src/components/ItemDetailModal.tsx");

      expect(regSrc).toContain('aria-labelledby="camera-modal-title"');
      expect(detailSrc).toContain('aria-labelledby="item-email-modal-title"');
      expect(detailSrc).toContain('aria-labelledby="item-return-modal-title"');
      expect(detailSrc).toContain('aria-labelledby="item-reopen-modal-title"');
      expect(detailSrc).toContain('aria-labelledby="item-destination-modal-title"');
      expect(detailSrc).toContain('aria-labelledby="item-edit-modal-title"');
      expect(detailSrc).toContain('aria-labelledby="item-staff-signature-modal-title"');
      expect(detailSrc).toContain('htmlFor="edit-item-title-input"');
      expect(detailSrc).toContain('htmlFor="edit-item-description-input"');
    });

    it("ContactSupportModal suporta Escape, role='alert' e labels explícitos", () => {
      const contactSrc = readWorkspaceFile("src/components/ContactSupportModal.tsx");
      expect(contactSrc).toContain('event.key === "Escape"');
      expect(contactSrc).toContain('role="alert"');
      expect(contactSrc).toContain('htmlFor="contact-diagnostics-checkbox"');
      expect(contactSrc).toContain('htmlFor="contact-name-input"');
      expect(contactSrc).toContain('htmlFor="contact-message-input"');
    });

    it("HomeView, ProfileView, SupportView e AppUptimeMonitor expõem atributos ARIA nos controles principais", () => {
      const homeSrc = readWorkspaceFile("src/components/HomeView.tsx");
      const profileSrc = readWorkspaceFile("src/components/ProfileView.tsx");
      const supportSrc = readWorkspaceFile("src/components/SupportView.tsx");
      const uptimeSrc = readWorkspaceFile("src/components/AppUptimeMonitor.tsx");

      expect(homeSrc).toContain("aria-expanded={showHistoryDropdown && searchHistory.length > 0}");
      expect(homeSrc).toContain("aria-pressed={activeTypeFilter ===");
      expect(profileSrc).toContain('className="sr-only"');
      expect(profileSrc).toContain('htmlFor="profile-edit-name"');
      expect(supportSrc).toContain("aria-expanded={isOpen}");
      expect(uptimeSrc).toContain("aria-pressed={isSelected}");
    });
  });
});
