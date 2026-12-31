/**
 * LOCALIZA+ v1.10.13 — Suíte de Homologação no Firestore Emulator (Etapa 1.2)
 *
 * Requer JDK 17 ou JDK 21 e Firebase Firestore Emulator ativo (`firebase emulators:exec`).
 * Testa de forma real nas Security Rules (`firestore.rules`):
 * - VULN-01: bloqueio de get/list em /items, /found_items e /lost_items para visitante, ALUNO e INTRUSO; permissão para SERVIDOR e ADMIN ativos.
 * - VULN-02: bloqueio de e-mail, telefone formatado/sem formatação, bypass com \n, WhatsApp e nomes civis em campos públicos.
 * - VULN-05: bloqueio de get/list em /item_history para visitante e ALUNO; permissão para SERVIDOR e ADMIN ativos.
 * - RISK-01: edição de item legado por autor ALUNO sem escrita em /item_private.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import {
  assertIsolatedTestProjectId,
  parseAndValidateEmulatorHost,
  verifyCloudFirestoreEmulatorHandshake,
} from "./firestoreEmulatorTestHelper";

const ETAPA12_EMULATOR_PROJECT_ID = "localiza-etapa12-homolog";
const hasJavaRuntime = (() => {
  try {
    execSync("java -version", { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const isEmulatorAvailable = hasJavaRuntime && Boolean(process.env.FIRESTORE_EMULATOR_HOST);

describe.skipIf(!isEmulatorAvailable)("LOCALIZA+ — Etapa 1.2 Firestore Rules Emulator Homologation", () => {
  let testEnv: any;
  let assertFails: any;
  let assertSucceeds: any;
  let doc: any;
  let getDoc: any;
  let getDocs: any;
  let setDoc: any;
  let updateDoc: any;
  let collection: any;
  let writeBatch: any;

  beforeAll(async () => {
    const testing = await import("@firebase/rules-unit-testing");
    const firestore = await import("firebase/firestore");
    assertFails = testing.assertFails;
    assertSucceeds = testing.assertSucceeds;
    doc = firestore.doc;
    getDoc = firestore.getDoc;
    getDocs = firestore.getDocs;
    setDoc = firestore.setDoc;
    updateDoc = firestore.updateDoc;
    collection = firestore.collection;
    writeBatch = firestore.writeBatch;

    assertIsolatedTestProjectId(ETAPA12_EMULATOR_PROJECT_ID);
    const { host, port } = parseAndValidateEmulatorHost(process.env.FIRESTORE_EMULATOR_HOST);
    const handshake = await verifyCloudFirestoreEmulatorHandshake({
      host,
      port,
      projectId: ETAPA12_EMULATOR_PROJECT_ID,
      hubHost: process.env.FIREBASE_EMULATOR_HUB,
      timeoutMs: 3000,
    });
    if (!handshake.isReady) {
      throw new Error(`[Etapa12Emulator] ${handshake.reason}`);
    }

    const configuredRulesPath = process.env.FIRESTORE_RULES_PATH || "firestore.rules";
    const rules = fs.readFileSync(path.resolve(process.cwd(), configuredRulesPath), "utf8");
    testEnv = await testing.initializeTestEnvironment({
      projectId: ETAPA12_EMULATOR_PROJECT_ID,
      firestore: { rules, host, port },
    });
  });

  afterAll(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    if (!testEnv) return;
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
      const db = ctx.firestore();
      await setDoc(doc(db, "users", "uid-servidor"), {
        id: "uid-servidor",
        email: "servidor@ifpr.edu.br",
        role: "SERVIDOR",
        approvalStatus: "APROVADO",
        status: "active",
        active: true,
      });
      await setDoc(doc(db, "users", "uid-admin"), {
        id: "uid-admin",
        email: "admin@ifpr.edu.br",
        role: "ADMIN",
        approvalStatus: "APROVADO",
        status: "active",
        active: true,
      });
      await setDoc(doc(db, "users", "uid-aluno"), {
        id: "uid-aluno",
        email: "aluno@estudantes.ifpr.edu.br",
        role: "ALUNO",
        approvalStatus: "APROVADO",
        status: "active",
        active: true,
      });
      await setDoc(doc(db, "users", "uid-intruso"), {
        id: "uid-intruso",
        email: "externo@gmail.com",
        role: "INTRUSO",
        approvalStatus: "APROVADO",
        status: "active",
        active: true,
      });

      const legacyItem = {
        id: "item-legado-1",
        title: "Chaveiro Azul",
        description: "Chaveiro encontrado no pátio",
        category: "Chaves",
        type: "ENCONTRADO",
        status: "ENCONTRADO",
        location: "Pátio",
        date: "2026-12-01",
        contactInfo: "legado@estudantes.ifpr.edu.br",
        registeredByUserId: "uid-aluno",
        registeredByName: "Nome Civil Legado",
        registeredByRole: "ALUNO",
      };
      await setDoc(doc(db, "items", "item-legado-1"), legacyItem);
      await setDoc(doc(db, "found_items", "item-legado-1"), legacyItem);
      await setDoc(doc(db, "lost_items", "item-legado-1"), legacyItem);
      await setDoc(doc(db, "item_history", "hist-init-item-legado-1"), {
        id: "hist-init-item-legado-1",
        objectId: "item-legado-1",
        itemId: "item-legado-1",
        action: "CADASTRO_OCORRENCIA",
        actorId: "uid-aluno",
        actorName: "Nome Civil Legado",
        actorRole: "ALUNO",
        timestamp: "2026-12-01T10:00:00Z",
      });
    });
  });

  it("VULN-01: nega get e list diretos em /items, /found_items e /lost_items para visitante, ALUNO e INTRUSO", async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const alunoDb = testEnv
      .authenticatedContext("uid-aluno", { email: "aluno@estudantes.ifpr.edu.br", email_verified: true })
      .firestore();
    const intrusoDb = testEnv
      .authenticatedContext("uid-intruso", { email: "externo@gmail.com", email_verified: true })
      .firestore();

    for (const col of ["items", "found_items", "lost_items"]) {
      await assertFails(getDoc(doc(anonDb, col, "item-legado-1")));
      await assertFails(getDocs(collection(anonDb, col)));
      await assertFails(getDoc(doc(alunoDb, col, "item-legado-1")));
      await assertFails(getDocs(collection(alunoDb, col)));
      await assertFails(getDoc(doc(intrusoDb, col, "item-legado-1")));
      await assertFails(getDocs(collection(intrusoDb, col)));
    }
  });

  it("VULN-01: permite get e list diretos em /items, /found_items e /lost_items para SERVIDOR e ADMIN ativos", async () => {
    const servDb = testEnv
      .authenticatedContext("uid-servidor", { email: "servidor@ifpr.edu.br", email_verified: true })
      .firestore();
    const adminDb = testEnv
      .authenticatedContext("uid-admin", { email: "admin@ifpr.edu.br", email_verified: true })
      .firestore();

    for (const col of ["items", "found_items", "lost_items"]) {
      await assertSucceeds(getDoc(doc(servDb, col, "item-legado-1")));
      await assertSucceeds(getDocs(collection(servDb, col)));
      await assertSucceeds(getDoc(doc(adminDb, col, "item-legado-1")));
      await assertSucceeds(getDocs(collection(adminDb, col)));
    }
  });

  it("VULN-02: bloqueia e-mail, telefones formatados/crus, quebra de linha, WhatsApp e nomes civis na criação", async () => {
    const servDb = testEnv
      .authenticatedContext("uid-servidor", { email: "servidor@ifpr.edu.br", email_verified: true })
      .firestore();

    const baseItem = {
      title: "Garrafa",
      description: "Garrafa metálica",
      category: "Garrafas & Marmitas",
      type: "ENCONTRADO",
      status: "ENCONTRADO",
      location: "Bloco A",
      date: "2026-12-10",
      registeredByUserId: "uid-servidor",
      registeredByName: "Servidor IFPR",
      registeredByRole: "SERVIDOR",
    };

    const invalidContacts = [
      "user@ifpr.edu.br",
      "(43) 99988-7766",
      "43999887766",
      "4334721234",
      "Guarita\nuser@ifpr.edu.br",
      "Sala 2\nWhatsApp 43 99999-0000",
    ];
    for (let i = 0; i < invalidContacts.length; i++) {
      await assertFails(
        setDoc(doc(servDb, "items", `bad-contact-${i}`), {
          ...baseItem,
          id: `bad-contact-${i}`,
          contactInfo: invalidContacts[i],
        })
      );
    }

    await assertFails(
      setDoc(doc(servDb, "items", "bad-civil-name"), {
        ...baseItem,
        id: "bad-civil-name",
        contactInfo: "Guarita Principal / SEBAC",
        lastEditedByName: "João da Silva",
      })
    );

    await assertSucceeds(
      setDoc(doc(servDb, "items", "valid-item"), {
        ...baseItem,
        id: "valid-item",
        contactInfo: "Guarita Principal / SEBAC — Ramal 4100",
      })
    );
  });

  it("VULN-05: nega get/list em /item_history para visitante e ALUNO e permite para SERVIDOR e ADMIN", async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const alunoDb = testEnv
      .authenticatedContext("uid-aluno", { email: "aluno@estudantes.ifpr.edu.br", email_verified: true })
      .firestore();
    const servDb = testEnv
      .authenticatedContext("uid-servidor", { email: "servidor@ifpr.edu.br", email_verified: true })
      .firestore();
    const adminDb = testEnv
      .authenticatedContext("uid-admin", { email: "admin@ifpr.edu.br", email_verified: true })
      .firestore();

    await assertFails(getDoc(doc(anonDb, "item_history", "hist-init-item-legado-1")));
    await assertFails(getDocs(collection(anonDb, "item_history")));
    await assertFails(getDoc(doc(alunoDb, "item_history", "hist-init-item-legado-1")));
    await assertFails(getDocs(collection(alunoDb, "item_history")));

    await assertSucceeds(getDoc(doc(servDb, "item_history", "hist-init-item-legado-1")));
    await assertSucceeds(getDocs(collection(servDb, "item_history")));
    await assertSucceeds(getDoc(doc(adminDb, "item_history", "hist-init-item-legado-1")));
    await assertSucceeds(getDocs(collection(adminDb, "item_history")));
  });

  it("RISK-01: autor ALUNO legado edita metadados + /item_history sem /item_private; escrita em /item_private segue bloqueada", async () => {
    const alunoDb = testEnv
      .authenticatedContext("uid-aluno", { email: "aluno@estudantes.ifpr.edu.br", email_verified: true })
      .firestore();

    const okBatch = writeBatch(alunoDb);
    okBatch.update(doc(alunoDb, "items", "item-legado-1"), {
      title: "Chaveiro Azul Atualizado",
      contactInfo: "Guarita Principal / SEBAC",
      lastEditedByUserId: "uid-aluno",
      lastEditedByName: "Comunidade Acadêmica IFPR",
      lastEditedByRole: "ALUNO",
      lastEditedAt: "2026-12-12T10:00:00Z",
    });
    okBatch.set(doc(alunoDb, "item_history", "hist-edit-aluno-1"), {
      id: "hist-edit-aluno-1",
      objectId: "item-legado-1",
      itemId: "item-legado-1",
      action: "Alteração da ocorrência",
      actorId: "uid-aluno",
      actorName: "Aluno Autor",
      actorRole: "ALUNO",
      timestamp: "2026-12-12T10:00:00Z",
    });
    await assertSucceeds(okBatch.commit());

    // Tentativa direta de escrita em /item_private por ALUNO continua negada
    await assertFails(
      setDoc(doc(alunoDb, "item_private", "item-legado-1"), {
        itemId: "item-legado-1",
        registeredByUserId: "uid-aluno",
        privateContactPhone: "(43) 99988-7766",
      })
    );

    // Tentativa de gravar nome civil em lastEditedByName continua negada
    await assertFails(
      updateDoc(doc(alunoDb, "items", "item-legado-1"), {
        lastEditedByName: "Nome Civil Aluno",
      })
    );
  });
});
