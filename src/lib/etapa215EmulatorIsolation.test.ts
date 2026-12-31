import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import {
  PRODUCTION_FIREBASE_PROJECT_ID,
  PRODUCTION_FIRESTORE_DATABASE_ID,
  assertIsolatedTestProjectId,
  parseAndValidateEmulatorHost,
  validateLoopbackHubHost,
  verifyCloudFirestoreEmulatorHandshake,
} from "./firestoreEmulatorTestHelper";

const ROOT_DIR = path.resolve(__dirname, "../..");

describe("ETAPA 2.1.5 — Isolamento e Preparação do Ambiente do Firestore Emulator", () => {
  it("1. parseAndValidateEmulatorHost aceita loopback em portas isoladas e rejeita hosts externos/0.0.0.0", () => {
    expect(parseAndValidateEmulatorHost(undefined)).toEqual({
      host: "127.0.0.1",
      port: 18080,
      hostAndPort: "127.0.0.1:18080",
    });
    expect(parseAndValidateEmulatorHost("127.0.0.1:18080")).toEqual({
      host: "127.0.0.1",
      port: 18080,
      hostAndPort: "127.0.0.1:18080",
    });
    expect(parseAndValidateEmulatorHost("localhost:8085")).toEqual({
      host: "localhost",
      port: 8085,
      hostAndPort: "localhost:8085",
    });

    expect(() => parseAndValidateEmulatorHost("0.0.0.0:8080")).toThrow(/loopback/i);
    expect(() => parseAndValidateEmulatorHost("10.0.0.5:8080")).toThrow(/loopback/i);
    expect(() => parseAndValidateEmulatorHost("firestore.googleapis.com:443")).toThrow(/loopback/i);
    expect(() => parseAndValidateEmulatorHost("http://127.0.0.1:8080")).toThrow(/Formato inválido/i);
    expect(() => parseAndValidateEmulatorHost("127.0.0.1:99999")).toThrow(/Porta inválida/i);
    expect(() => validateLoopbackHubHost("192.168.1.10:4400")).toThrow(/loopback/i);
  });

  it("2. assertIsolatedTestProjectId bloqueia projeto e banco de produção", () => {
    expect(() => assertIsolatedTestProjectId("demo-localiza-homologation", {})).not.toThrow();
    expect(() => assertIsolatedTestProjectId(PRODUCTION_FIREBASE_PROJECT_ID, {})).toThrow(/produção/i);
    expect(() =>
      assertIsolatedTestProjectId(`prefix-${PRODUCTION_FIRESTORE_DATABASE_ID}`, {})
    ).toThrow(/produção/i);
    expect(() =>
      assertIsolatedTestProjectId("demo-localiza-homologation", {
        GCLOUD_PROJECT: PRODUCTION_FIREBASE_PROJECT_ID,
      })
    ).toThrow(/GCLOUD_PROJECT/i);
    expect(() =>
      assertIsolatedTestProjectId("demo-localiza-homologation", {
        GOOGLE_CLOUD_PROJECT: PRODUCTION_FIREBASE_PROJECT_ID,
      })
    ).toThrow(/GOOGLE_CLOUD_PROJECT/i);
    expect(() =>
      assertIsolatedTestProjectId("demo-localiza-homologation", {
        FIREBASE_CONFIG: JSON.stringify({ projectId: PRODUCTION_FIREBASE_PROJECT_ID }),
      })
    ).toThrow(/FIREBASE_CONFIG/i);
  });

  it("3. verifyCloudFirestoreEmulatorHandshake rejeita servidor HTML web e aceita assinatura real do Emulator", async () => {
    const htmlServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body>Web App</body></html>");
    });
    await new Promise<void>((resolve) => htmlServer.listen(0, "127.0.0.1", () => resolve()));
    const htmlPort = (htmlServer.address() as AddressInfo).port;

    try {
      const htmlRes = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port: htmlPort,
        projectId: "demo-localiza-homologation",
        hubHost: "",
      });
      expect(htmlRes.isReady).toBe(false);
      expect(htmlRes.reason).toContain("respondeu HTML");
    } finally {
      await new Promise<void>((resolve) => htmlServer.close(() => resolve()));
    }

    const emulatorMock = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("Ok");
        return;
      }
      if (req.url?.startsWith("/v1/projects/demo-localiza-homologation/databases/(default)/documents")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ documents: [] }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => emulatorMock.listen(0, "127.0.0.1", () => resolve()));
    const emuPort = (emulatorMock.address() as AddressInfo).port;

    try {
      const emuRes = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port: emuPort,
        projectId: "demo-localiza-homologation",
        hubHost: "",
      });
      expect(emuRes.isReady).toBe(true);
      expect(emuRes.port).toBe(emuPort);
    } finally {
      await new Promise<void>((resolve) => emulatorMock.close(() => resolve()));
    }
  });

  it("4. firebase.homologation.emulator.json usa portas loopback isoladas sem referenciar produção, preservando firebase.json e firestore.rules", () => {
    const isolatedRaw = fs.readFileSync(
      path.join(ROOT_DIR, "firebase.homologation.emulator.json"),
      "utf8"
    );
    expect(isolatedRaw).not.toContain(PRODUCTION_FIREBASE_PROJECT_ID);
    expect(isolatedRaw).not.toContain(PRODUCTION_FIRESTORE_DATABASE_ID);

    const isolatedCfg = JSON.parse(isolatedRaw);
    expect(isolatedCfg.firestore.rules).toBe("firestore.rules");
    expect(isolatedCfg.firestore.database).toBeUndefined();
    expect(isolatedCfg.emulators.firestore.host).toBe("127.0.0.1");
    expect(isolatedCfg.emulators.firestore.port).toBe(18080);
    expect(isolatedCfg.emulators.hub.host).toBe("127.0.0.1");
    expect(isolatedCfg.emulators.hub.port).toBe(14400);
    expect(isolatedCfg.emulators.ui.enabled).toBe(false);
    expect(isolatedCfg.emulators.singleProjectMode).toBe(false);

    // firebase.json raiz preservado intacto
    const rootCfg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "firebase.json"), "utf8"));
    expect(rootCfg.firestore.database).toBe(PRODUCTION_FIRESTORE_DATABASE_ID);
    expect(rootCfg.firestore.rules).toBe("firestore.rules");

    // firestore.rules preservado intacto (SHA-256 3419bf83...)
    const rulesSha = crypto
      .createHash("sha256")
      .update(fs.readFileSync(path.join(ROOT_DIR, "firestore.rules")))
      .digest("hex");
    expect(rulesSha).toBe("3419bf83ae23779b18afcc8b6deb5efc0b8e7ec49f04cffd8f3a875720b4dcff");
  });

  it("5. As 5 suítes do Emulator usam o helper de isolamento sem trava rígida na porta 8080 e preservam baseline da Etapa 33", () => {
    const emulatorFiles = [
      "src/__tests__/claimsRulesHomologation.test.ts",
      "src/lib/firestoreRules.emulator.test.ts",
      "src/lib/etapa33RulesReconstruction.emulator.test.ts",
      "src/lib/catalogDeletion.emulator.test.ts",
      "src/lib/etapa12PrivacyAndAccess.emulator.test.ts",
    ];

    for (const rel of emulatorFiles) {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
      expect(content).toContain("firestoreEmulatorTestHelper");
      expect(content).toContain("assertIsolatedTestProjectId");
      expect(content).toContain("parseAndValidateEmulatorHost");
      expect(content).toContain("verifyCloudFirestoreEmulatorHandshake");
    }

    const claimsContent = fs.readFileSync(
      path.join(ROOT_DIR, "src/__tests__/claimsRulesHomologation.test.ts"),
      "utf8"
    );
    expect(claimsContent).not.toContain("REQUIRED_EMULATOR_PORT = 8080");

    const etapa33Content = fs.readFileSync(
      path.join(ROOT_DIR, "src/lib/etapa33RulesReconstruction.emulator.test.ts"),
      "utf8"
    );
    expect(etapa33Content).toContain("scripts/audit/candidates/etapa33-reconstrucao/firestore.rules");
  });

  it("6. Nenhuma das 5 suítes do Emulator importa AppContext ou lib/firebase (evita inicialização contra produção)", () => {
    const emulatorFiles = [
      "src/__tests__/claimsRulesHomologation.test.ts",
      "src/lib/firestoreRules.emulator.test.ts",
      "src/lib/etapa33RulesReconstruction.emulator.test.ts",
      "src/lib/catalogDeletion.emulator.test.ts",
      "src/lib/etapa12PrivacyAndAccess.emulator.test.ts",
    ];

    for (const rel of emulatorFiles) {
      const content = fs.readFileSync(path.join(ROOT_DIR, rel), "utf8");
      expect(content).not.toMatch(/context\/AppContext/);
      expect(content).not.toMatch(/from\s+["']\.\.?\/lib\/firebase["']/);
      expect(content).not.toMatch(/from\s+["']\.\/firebase["']/);
    }
  });

  it("7. verifyCloudFirestoreEmulatorHandshake não confia cegamente no Hub quando a porta do Firestore responde HTML", async () => {
    const htmlServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><body>Web Server</body></html>");
    });
    await new Promise<void>((resolve) => htmlServer.listen(0, "127.0.0.1", () => resolve()));
    const htmlPort = (htmlServer.address() as AddressInfo).port;

    const hubServer = http.createServer((req, res) => {
      if (req.url === "/emulators") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ firestore: { host: "127.0.0.1", port: htmlPort } }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => hubServer.listen(0, "127.0.0.1", () => resolve()));
    const hubPort = (hubServer.address() as AddressInfo).port;

    try {
      const res = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port: htmlPort,
        projectId: "demo-localiza-homologation",
        hubHost: `127.0.0.1:${hubPort}`,
      });
      expect(res.isReady).toBe(false);
      expect(res.reason).toContain("respondeu HTML");
    } finally {
      await new Promise<void>((resolve) => htmlServer.close(() => resolve()));
      await new Promise<void>((resolve) => hubServer.close(() => resolve()));
    }
  });

  it("8. assertIsolatedTestProjectId bloqueia variáveis adicionais GCP/Firestore com projeto ou banco de produção", () => {
    for (const key of ["CLOUDSDK_CORE_PROJECT", "GOOGLE_CLOUD_QUOTA_PROJECT", "FIRESTORE_DATABASE_ID"]) {
      expect(() =>
        assertIsolatedTestProjectId("demo-localiza-homologation", {
          [key]: PRODUCTION_FIREBASE_PROJECT_ID,
        })
      ).toThrow();
      expect(() =>
        assertIsolatedTestProjectId("demo-localiza-homologation", {
          [key]: PRODUCTION_FIRESTORE_DATABASE_ID,
        })
      ).toThrow();
    }
  });

  it("9. Executor isolado usa binário local Node (Windows/Linux), suporta FIREBASE_EMULATORS_PATH, sanitiza env e rejeita flags inválidas", async () => {
    const runner = await import("../../scripts/homologation/run-firestore-emulator-homologation.mjs");

    const cli = runner.resolveFirebaseCliInvocation(ROOT_DIR, {});
    expect(cli.command).toBe(process.execPath);
    expect(cli.args[0]).toBe(path.resolve(ROOT_DIR, "node_modules/firebase-tools/lib/bin/firebase.js"));
    expect(cli.args).toContain("--config");
    expect(cli.args).toContain("firebase.homologation.emulator.json");
    expect(cli.args).toContain("--project");
    expect(cli.args).toContain("demo-localiza-homologation");

    const sanitized = runner.buildSanitizedEmulatorEnv({
      PATH: process.env.PATH,
      GOOGLE_APPLICATION_CREDENTIALS: "/secret/sa.json",
      FIREBASE_TOKEN: "secret-token",
      GCLOUD_PROJECT: PRODUCTION_FIREBASE_PROJECT_ID,
      GOOGLE_CLOUD_PROJECT: PRODUCTION_FIREBASE_PROJECT_ID,
      CLOUDSDK_CORE_PROJECT: PRODUCTION_FIREBASE_PROJECT_ID,
      GOOGLE_CLOUD_QUOTA_PROJECT: PRODUCTION_FIREBASE_PROJECT_ID,
      FIRESTORE_DATABASE_ID: PRODUCTION_FIRESTORE_DATABASE_ID,
      FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
      FIREBASE_EMULATOR_HUB: "127.0.0.1:4400",
      FIREBASE_CONFIG: JSON.stringify({ projectId: PRODUCTION_FIREBASE_PROJECT_ID }),
    });
    expect(sanitized.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined();
    expect(sanitized.FIREBASE_TOKEN).toBeUndefined();
    expect(sanitized.GOOGLE_CLOUD_PROJECT).toBeUndefined();
    expect(sanitized.CLOUDSDK_CORE_PROJECT).toBeUndefined();
    expect(sanitized.GOOGLE_CLOUD_QUOTA_PROJECT).toBeUndefined();
    expect(sanitized.FIRESTORE_DATABASE_ID).toBeUndefined();
    expect(sanitized.FIRESTORE_EMULATOR_HOST).toBeUndefined();
    expect(sanitized.FIREBASE_EMULATOR_HUB).toBeUndefined();
    expect(sanitized.FIREBASE_CONFIG).toBeUndefined();
    expect(sanitized.METADATA_SERVER_DETECTION).toBe("none");
    expect(sanitized.GCLOUD_PROJECT).toBe("demo-localiza-homologation");

    const tmpCache = fs.mkdtempSync(path.join(ROOT_DIR, ".tmp-emu-cache-"));
    try {
      fs.writeFileSync(path.join(tmpCache, "cloud-firestore-emulator-v1.22.0.jar"), "jar");
      const cacheRes = runner.checkEmulatorCache({ FIREBASE_EMULATORS_PATH: tmpCache });
      expect(cacheRes.present).toBe(true);
      expect(cacheRes.firestoreJar).toBe("cloud-firestore-emulator-v1.22.0.jar");
    } finally {
      fs.rmSync(tmpCache, { recursive: true, force: true });
    }

    expect(runner.parseCliArgs(["--check"])).toEqual({ checkOnly: true });
    expect(runner.parseCliArgs([])).toEqual({ checkOnly: false });
    expect(() => runner.parseCliArgs(["--unknown-flag"])).toThrow(/Parâmetro\(s\) inválido\(s\)/);
  });

  it("10. Handshake aceita 'Ok\\n' quando /documents raiz retorna 404 texto puro mas :ruleCoverage responde JSON válido do Emulator", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("Ok\n");
        return;
      }
      if (req.url === "/v1/projects/localiza-plus-emulator-test/databases/(default)/documents") {
        res.writeHead(404, { "Content-Type": "text/plain" });
        res.end("Not Found");
        return;
      }
      if (req.url === "/emulator/v1/projects/localiza-plus-emulator-test:ruleCoverage") {
        res.writeHead(200, { "Content-Type": "Application/JSON; charset=utf-8" });
        res.end(JSON.stringify({ rules: { files: [] }, report: {} }));
        return;
      }
      res.writeHead(404).end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;

    try {
      const res = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port,
        projectId: "localiza-plus-emulator-test",
        hubHost: "",
      });
      expect(res.isReady).toBe(true);
      expect(res.port).toBe(port);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("11. Handshake aceita 'Ok' quando probe de coleção __emulator_handshake__ retorna erro proto 403 do Firestore com Content-Type em maiúsculas", async () => {
    const server = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("Ok");
        return;
      }
      if (
        req.url ===
        "/v1/projects/demo-localiza-homologation/databases/(default)/documents/__emulator_handshake__"
      ) {
        expect(req.headers.authorization).toBe("Bearer owner");
        res.writeHead(403, { "Content-Type": "Application/JSON; charset=utf-8" });
        res.end(
          JSON.stringify({
            error: {
              code: 403,
              message: "Missing or insufficient permissions.",
              status: "PERMISSION_DENIED",
            },
          })
        );
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" }).end("Not Found");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const port = (server.address() as AddressInfo).port;

    try {
      const res = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port,
        projectId: "demo-localiza-homologation",
        hubHost: "",
      });
      expect(res.isReady).toBe(true);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("12. Handshake rejeita servidor genérico 'Ok' com JSON arbitrário ou HTML nos probes e reporta diagnóstico detalhado", async () => {
    const fakeJsonServer = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("Ok");
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "generic-api" }));
    });
    await new Promise<void>((resolve) => fakeJsonServer.listen(0, "127.0.0.1", () => resolve()));
    const jsonPort = (fakeJsonServer.address() as AddressInfo).port;

    try {
      const res = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port: jsonPort,
        projectId: "demo-localiza-homologation",
        hubHost: "",
      });
      expect(res.isReady).toBe(false);
      expect(res.reason).toContain("Probes:");
      expect(res.reason).toContain(":ruleCoverage -> HTTP 200");
      expect(res.reason).toContain("__emulator_handshake__ -> HTTP 200");
      expect(res.reason).toContain("/databases/(default)/documents -> HTTP 200");
    } finally {
      await new Promise<void>((resolve) => fakeJsonServer.close(() => resolve()));
    }

    const fakeHtmlProbeServer = http.createServer((req, res) => {
      if (req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("Ok");
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>Proxy</body></html>");
    });
    await new Promise<void>((resolve) =>
      fakeHtmlProbeServer.listen(0, "127.0.0.1", () => resolve())
    );
    const htmlProbePort = (fakeHtmlProbeServer.address() as AddressInfo).port;

    try {
      const res = await verifyCloudFirestoreEmulatorHandshake({
        host: "127.0.0.1",
        port: htmlProbePort,
        projectId: "demo-localiza-homologation",
        hubHost: "",
      });
      expect(res.isReady).toBe(false);
      expect(res.reason).toContain("text/html");
    } finally {
      await new Promise<void>((resolve) => fakeHtmlProbeServer.close(() => resolve()));
    }
  });

  it("13. claimsRulesHomologation falha explicitamente quando FIRESTORE_EMULATOR_HOST está definido e o handshake falha", () => {
    const claimsContent = fs.readFileSync(
      path.join(ROOT_DIR, "src/__tests__/claimsRulesHomologation.test.ts"),
      "utf8"
    );
    expect(claimsContent).toContain("if (process.env.FIRESTORE_EMULATOR_HOST)");
    expect(claimsContent).toContain("throw new Error(");
  });
});
