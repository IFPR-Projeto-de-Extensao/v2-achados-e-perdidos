import {
  getFirebaseAdminApp,
  getAdminAuth,
  getAdminFirestore,
  verifyServerlessCallerAccess,
} from "../_lib/firebaseAdmin.js";
import { applyEndpointCorsPolicy } from "../_lib/corsPolicy.js";
import { hashTechnicalId, redactEmailForLog, redactLogMessage } from "../_lib/logRedaction.js";

async function parseBody(req: any): Promise<any> {
  if (req.body) {
    if (typeof req.body === "string") {
      try {
        return JSON.parse(req.body);
      } catch {
        return {};
      }
    }
    if (typeof req.body === "object") return req.body;
  }
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk: any) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

export default async function handler(req: any, res: any) {
  const corsResult = applyEndpointCorsPolicy(req, res, {
    policyClass: "ADMIN_SENSITIVE",
    methods: "POST, OPTIONS",
  });

  if (!corsResult.allowed) {
    return res.status(corsResult.statusCode || 403).json({
      success: false,
      error: corsResult.error || "Origem não autorizada.",
      code: corsResult.code || "CORS_ORIGIN_FORBIDDEN",
    });
  }

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      error: "Método não permitido. Utilize POST para exclusão administrativa de conta.",
      code: "METHOD_NOT_ALLOWED",
    });
  }

  let currentStage = "DELETE_USER_START";

  try {
    // ----------------------------------------------------
    // STAGE 1: DELETE_USER_START
    // ----------------------------------------------------
    currentStage = "DELETE_USER_START";
    console.log(`[Admin Delete User] [STAGE: DELETE_USER_START] Requisição POST recebida.`);

    // ----------------------------------------------------
    // STAGE 2: REQUEST_PARSED
    // ----------------------------------------------------
    currentStage = "REQUEST_PARSED";
    const body = await parseBody(req);
    const { targetUserId } = body || {};
    console.log(`[Admin Delete User] [STAGE: REQUEST_PARSED] Payload da requisição processado com sucesso.`);

    // ----------------------------------------------------
    // STAGE 3: AUTH_CHECK_START
    // ----------------------------------------------------
    currentStage = "AUTH_CHECK_START";
    console.log(`[Admin Delete User] [STAGE: AUTH_CHECK_START] Validando cabeçalho de autorização...`);

    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    if (!authHeader || typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      console.warn(`[Admin Delete User] [STAGE: AUTH_CHECK_START] Cabeçalho Authorization ausente ou malformatado.`);
      return res.status(401).json({
        success: false,
        error: "Autenticação obrigatória. Forneça o token Bearer de administrador.",
        code: "UNAUTHENTICATED",
        stage: "AUTH_CHECK_START",
      });
    }

    const token = authHeader.split(" ")[1]?.trim();
    if (!token) {
      console.warn(`[Admin Delete User] [STAGE: AUTH_CHECK_START] Token Bearer vazio.`);
      return res.status(401).json({
        success: false,
        error: "Token de autenticação não informado.",
        code: "TOKEN_MISSING",
        stage: "AUTH_CHECK_START",
      });
    }

    // ----------------------------------------------------
    // STAGE 8 & 9: FIREBASE_ADMIN_INIT_START & OK
    // ----------------------------------------------------
    currentStage = "FIREBASE_ADMIN_INIT_START";
    console.log(`[Admin Delete User] [STAGE: FIREBASE_ADMIN_INIT_START] Inicializando/obtendo Firebase Admin SDK...`);

    const adminApp = getFirebaseAdminApp();
    const adminAuth = getAdminAuth();
    const adminFirestore = getAdminFirestore();

    if (!adminApp || !adminAuth) {
      console.error(`[Admin Delete User] [STAGE: FIREBASE_ADMIN_INIT_START] Falha: Firebase Admin Auth indisponível.`);
      return res.status(500).json({
        error: "Não foi possível excluir a conta.",
        code: "INTERNAL_ERROR",
        stage: "FIREBASE_ADMIN_INIT_START",
      });
    }

    currentStage = "FIREBASE_ADMIN_INIT_OK";
    console.log(`[Admin Delete User] [STAGE: FIREBASE_ADMIN_INIT_OK] Firebase Admin inicializado com sucesso.`);

    // Validate Token and verify Administrator Role
    let adminUid = "";
    let adminEmail = "";
    let isAdmin = false;

    try {
      const decoded = await adminAuth.verifyIdToken(token);
      adminUid = decoded.uid;
      adminEmail = decoded.email || "";
      const callerAccess = await verifyServerlessCallerAccess(adminFirestore, decoded);
      isAdmin = callerAccess.isAdmin;
    } catch (tokenVerifyErr: any) {
      console.warn(
        `[Admin Delete User Security] verifyIdToken falhou na validação de assinatura:`,
        redactLogMessage(tokenVerifyErr?.message || tokenVerifyErr)
      );
      return res.status(401).json({
        success: false,
        error: "Token de autenticação inválido ou expirado. Assinatura não verificada.",
        code: "AUTH_INVALID_TOKEN",
        stage: "AUTH_CHECK_START",
      });
    }

    if (!adminUid) {
      console.warn(`[Admin Delete User] [STAGE: AUTH_CHECK_START] Token inválido ou expirado.`);
      return res.status(401).json({
        success: false,
        error: "Sessão inválida ou expirada. Faça login novamente.",
        code: "AUTH_EXPIRED",
        stage: "AUTH_CHECK_START",
      });
    }

    // ----------------------------------------------------
    // STAGE 4: AUTH_CHECK_OK
    // ----------------------------------------------------
    currentStage = "AUTH_CHECK_OK";
    console.log(
      `[Admin Delete User] [STAGE: AUTH_CHECK_OK] Usuário autenticado: ${hashTechnicalId(adminUid, "uid")} (${redactEmailForLog(adminEmail)})`
    );

    // ----------------------------------------------------
    // STAGE 5: ADMIN_CHECK_START
    // ----------------------------------------------------
    currentStage = "ADMIN_CHECK_START";
    if (!isAdmin) {
      console.warn(
        `[Admin Delete User] [STAGE: ADMIN_CHECK_START] Acesso negado: ${hashTechnicalId(adminUid, "uid")} não possui perfil ADMIN.`
      );
      return res.status(403).json({
        success: false,
        error: "Acesso negado. Apenas administradores autorizados do IFPR podem executar esta operação.",
        code: "FORBIDDEN",
        stage: "ADMIN_CHECK_START",
      });
    }

    // ----------------------------------------------------
    // STAGE 6: ADMIN_CHECK_OK
    // ----------------------------------------------------
    currentStage = "ADMIN_CHECK_OK";
    console.log(`[Admin Delete User] [STAGE: ADMIN_CHECK_OK] Permissão de administrador validada.`);

    // ----------------------------------------------------
    // STAGE 7: TARGET_UID_VALIDATED
    // ----------------------------------------------------
    currentStage = "TARGET_UID_VALIDATED";
    if (!targetUserId || typeof targetUserId !== "string" || !targetUserId.trim()) {
      console.warn(`[Admin Delete User] [STAGE: TARGET_UID_VALIDATED] targetUserId ausente ou inválido.`);
      return res.status(400).json({
        success: false,
        error: "ID do usuário a ser excluído não informado ou inválido.",
        code: "INVALID_TARGET_UID",
        stage: "TARGET_UID_VALIDATED",
      });
    }

    const cleanTargetId = targetUserId.trim();

    // Guard: Administrator cannot delete their own account
    if (cleanTargetId === adminUid) {
      console.warn(
        `[Admin Delete User] [STAGE: TARGET_UID_VALIDATED] Tentativa de autoexclusão bloqueada para ${hashTechnicalId(cleanTargetId, "uid")}`
      );
      return res.status(403).json({
        success: false,
        error: "Operação não permitida: um administrador não pode excluir a própria conta.",
        code: "SELF_DELETE_FORBIDDEN",
        stage: "TARGET_UID_VALIDATED",
      });
    }

    console.log(
      `[Admin Delete User] [STAGE: TARGET_UID_VALIDATED] Alvo validado: ${hashTechnicalId(cleanTargetId, "uid")}`
    );

    // Verify user exists in Firebase Auth before deletion
    let targetEmail = "";
    let targetName = "";
    let targetRole = "ALUNO";
    let targetStatus = "active";

    // Pre-fetch from Firestore for audit logs
    if (adminFirestore) {
      try {
        const uDoc = await adminFirestore.collection("users").doc(cleanTargetId).get();
        if (uDoc.exists) {
          const uData = uDoc.data();
          targetEmail = uData?.email || "";
          targetName = uData?.name || "";
          targetRole = uData?.role || "ALUNO";
          targetStatus = uData?.status || "active";
        }
      } catch (fsReadErr: any) {
        console.warn(
          `[Admin Delete User Warning] Falha na leitura preliminar do Firestore:`,
          redactLogMessage(fsReadErr?.message || fsReadErr)
        );
      }
    }

    // Verify user in Firebase Auth
    let authUserExists = false;
    try {
      const fbUser = await adminAuth.getUser(cleanTargetId);
      authUserExists = true;
      if (!targetEmail) targetEmail = fbUser.email || "";
      if (!targetName) targetName = fbUser.displayName || targetEmail.split("@")[0] || cleanTargetId;
      console.log(
        `[Admin Delete User] Usuário localizado no Firebase Authentication: ${hashTechnicalId(cleanTargetId, "uid")} (${redactEmailForLog(targetEmail)})`
      );
    } catch (getUserErr: any) {
      if (getUserErr?.code === "auth/user-not-found") {
        console.warn(
          `[Admin Delete User] Alvo ${hashTechnicalId(cleanTargetId, "uid")} não consta no Firebase Auth. Continuando remoção no Firestore.`
        );
      } else {
        console.warn(
          `[Admin Delete User Warning] Erro ao consultar usuário no Auth:`,
          redactLogMessage(getUserErr?.message)
        );
      }
    }

    // ----------------------------------------------------
    // STAGE 10: AUTH_DELETE_START
    // ----------------------------------------------------
    currentStage = "AUTH_DELETE_START";
    let authDeleted = false;
    let authErrorCode: string | null = null;
    let authErrorDetail: string | null = null;

    if (authUserExists) {
      console.log(
        `[Admin Delete User] [STAGE: AUTH_DELETE_START] Excluindo ${hashTechnicalId(cleanTargetId, "uid")} do Firebase Auth...`
      );
      try {
        await adminAuth.deleteUser(cleanTargetId);
        authDeleted = true;
      } catch (delErr: any) {
        authErrorCode = delErr?.code || "auth/unknown";
        authErrorDetail = redactLogMessage(delErr?.message || delErr);
        if (delErr?.code === "auth/user-not-found") {
          console.log(
            `[Admin Delete User] Alvo ${hashTechnicalId(cleanTargetId, "uid")} já não constava no Firebase Auth.`
          );
          authDeleted = true;
        } else {
          console.error(`[Admin Delete User Error] [STAGE: AUTH_DELETE_START]`, {
            code: authErrorCode,
            message: authErrorDetail,
            targetTag: hashTechnicalId(cleanTargetId, "uid"),
          });
          return res.status(500).json({
            error: "Não foi possível excluir a conta no Firebase Authentication.",
            code: authErrorCode || "AUTH_DELETE_FAILED",
            stage: "AUTH_DELETE_START",
          });
        }
      }
    } else {
      authDeleted = true;
    }

    // ----------------------------------------------------
    // STAGE 11: AUTH_DELETE_OK
    // ----------------------------------------------------
    currentStage = "AUTH_DELETE_OK";
    console.log(
      `[Admin Delete User] [STAGE: AUTH_DELETE_OK] Alvo ${hashTechnicalId(cleanTargetId, "uid")} excluído do Firebase Auth.`
    );

    // ----------------------------------------------------
    // STAGE 12: FIRESTORE_CLEANUP_START
    // ----------------------------------------------------
    currentStage = "FIRESTORE_CLEANUP_START";
    console.log(
      `[Admin Delete User] [STAGE: FIRESTORE_CLEANUP_START] Removendo documento de perfil ${hashTechnicalId(cleanTargetId, "uid")}...`
    );

    let firestoreDeleted = false;
    if (adminFirestore) {
      try {
        await adminFirestore.collection("users").doc(cleanTargetId).delete();
        firestoreDeleted = true;
        console.log(
          `[Admin Delete User] Perfil ${hashTechnicalId(cleanTargetId, "uid")} removido do Firestore.`
        );
      } catch (fsErr: any) {
        console.error(`[Admin Delete User Warning] [STAGE: FIRESTORE_CLEANUP_START] Falha ao remover doc do usuário:`, {
          code: fsErr?.code,
          message: redactLogMessage(fsErr?.message),
        });
      }

      // Cleanup user private notifications
      try {
        const notifs = await adminFirestore
          .collection("notifications")
          .where("userId", "==", cleanTargetId)
          .get();
        if (!notifs.empty) {
          const batch = adminFirestore.batch();
          notifs.docs.forEach((d) => batch.delete(d.ref));
          await batch.commit();
          console.log(`[Admin Delete User] ${notifs.size} notificações privadas removidas.`);
        }
      } catch (notifErr: any) {
        console.warn(
          `[Admin Delete User Warning] Falha ao limpar notificações privadas:`,
          redactLogMessage(notifErr?.message)
        );
      }
    }

    // ----------------------------------------------------
    // STAGE 13: FIRESTORE_CLEANUP_OK OR FAILED
    // ----------------------------------------------------
    if (!firestoreDeleted) {
      currentStage = "FIRESTORE_CLEANUP_FAILED";
      console.error(`[Admin Delete User Inconsistency] [STAGE: FIRESTORE_CLEANUP_FAILED] Auth foi excluído, mas o perfil no Firestore falhou ao ser removido:`, {
        targetTag: hashTechnicalId(cleanTargetId, "uid"),
        authDeleted,
        firestoreDeleted,
      });

      if (adminFirestore) {
        try {
          const nowIso = new Date().toISOString();
          const auditLogId = `audit-inc-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
          await adminFirestore.collection("audit_logs").doc(auditLogId).set({
            id: auditLogId,
            transactionId: `TX-USER-DEL-INC-${Date.now().toString(36).toUpperCase()}`,
            objectId: cleanTargetId,
            objectType: "USER",
            objectTitle: targetName || cleanTargetId,
            action: "ACCOUNT_DELETION_INCONSISTENCY",
            actorId: adminUid,
            actorName: "Administrador TI",
            actorEmail: adminEmail,
            actorRole: "ADMIN",
            timestamp: nowIso,
            fieldChanged: "account_lifecycle",
            oldValue: targetStatus,
            newValue: "AUTH_DELETED_FIRESTORE_PENDING",
            details: `INCONSISTÊNCIA DETECTADA: A conta do usuário '${targetName || cleanTargetId}' (${targetEmail}) foi excluída do Firebase Authentication, mas a remoção do documento /users/${cleanTargetId} no Firestore falhou. Perfil mantido para reconciliação manual ou reintento administrativo.`,
            immutable: true,
          });
        } catch (auditErr: any) {
          console.warn(
            `[Admin Delete User Warning] Falha ao persistir auditoria de inconsistência:`,
            redactLogMessage(auditErr?.message || auditErr)
          );
        }
      }

      return res.status(500).json({
        success: false,
        partialSuccess: true,
        authDeleted: true,
        firestoreDeleted: false,
        error: "A conta no Firebase Authentication foi excluída, mas ocorreu uma falha ao remover o perfil no Firestore. O registro de perfil permanece no banco de dados para reconciliação.",
        code: "FIRESTORE_DELETE_FAILED_AFTER_AUTH",
        targetUserId: cleanTargetId,
        stage: "FIRESTORE_CLEANUP_FAILED",
      });
    }

    currentStage = "FIRESTORE_CLEANUP_OK";
    console.log(`[Admin Delete User] [STAGE: FIRESTORE_CLEANUP_OK] Limpeza do Firestore concluída.`);

    // ----------------------------------------------------
    // STAGE 14: AUDIT_START
    // ----------------------------------------------------
    currentStage = "AUDIT_START";
    console.log(`[Admin Delete User] [STAGE: AUDIT_START] Gravando registros imutáveis de auditoria...`);

    if (adminFirestore) {
      try {
        const nowIso = new Date().toISOString();
        const auditLogId = `audit-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await adminFirestore.collection("audit_logs").doc(auditLogId).set({
          id: auditLogId,
          transactionId: `TX-USER-DEL-${Date.now().toString(36).toUpperCase()}`,
          objectId: cleanTargetId,
          objectType: "USER",
          objectTitle: targetName || cleanTargetId,
          action: "ACCOUNT_DELETED",
          actorId: adminUid,
          actorName: "Administrador TI",
          actorEmail: adminEmail,
          actorRole: "ADMIN",
          timestamp: nowIso,
          fieldChanged: "account_lifecycle",
          oldValue: targetStatus,
          newValue: "DELETED",
          details: `Conta do usuário '${targetName || cleanTargetId}' (${targetEmail}) excluída permanentemente pelo administrador ${adminEmail}. Removida do Firebase Auth e do Firestore.`,
          immutable: true,
        });

        const actLogId = `act-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        await adminFirestore.collection("activity_logs").doc(actLogId).set({
          id: actLogId,
          adminId: adminUid,
          adminName: "Administrador TI",
          action: "ACCOUNT_DELETED",
          objectId: cleanTargetId,
          objectType: "USER",
          details: `Conta de '${targetName || cleanTargetId}' (${targetEmail}) excluída permanentemente do Firebase Authentication e do Firestore.`,
          timestamp: nowIso,
        });
      } catch (auditErr: any) {
        console.warn(
          `[Admin Delete User Warning] [STAGE: AUDIT_START] Falha secundária ao persistir auditoria:`,
          redactLogMessage(auditErr?.message || auditErr)
        );
      }
    }

    // ----------------------------------------------------
    // STAGE 15: AUDIT_OK
    // ----------------------------------------------------
    currentStage = "AUDIT_OK";
    console.log(`[Admin Delete User] [STAGE: AUDIT_OK] Auditoria processada com sucesso.`);

    // ----------------------------------------------------
    // STAGE 16: DELETE_USER_SUCCESS
    // ----------------------------------------------------
    currentStage = "DELETE_USER_SUCCESS";
    console.log(
      `[Admin Delete User] [STAGE: DELETE_USER_SUCCESS] Operação finalizada com sucesso para ${hashTechnicalId(cleanTargetId, "uid")}.`
    );

    return res.status(200).json({
      success: true,
      message: `Conta do usuário '${targetName || cleanTargetId}' excluída com sucesso do Firebase Authentication e do Firestore.`,
      targetUserId: cleanTargetId,
      authDeleted,
      firestoreDeleted,
      stage: "DELETE_USER_SUCCESS",
    });
  } catch (fatalErr: any) {
    console.error(`[Admin Delete User Fatal Error] [STAGE: ${currentStage}] Exceção não tratada capturada:`, {
      stage: currentStage,
      errorName: fatalErr?.name || "Error",
      errorMessage: redactLogMessage(fatalErr?.message || fatalErr),
      errorCode: fatalErr?.code || "UNHANDLED_EXCEPTION",
    });

    if (!res.headersSent) {
      return res.status(500).json({
        error: "Não foi possível excluir a conta.",
        code: "INTERNAL_ERROR",
        stage: currentStage,
      });
    }
  }
}
