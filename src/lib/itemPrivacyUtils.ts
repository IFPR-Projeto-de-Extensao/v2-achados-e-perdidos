import { LostFoundItem, ItemHistoryLog } from "../types";

/**
 * Lista canônica de campos privados/sensíveis de devolução, assinatura,
 * identificação pessoal (PII) e segredos de verificação que NUNCA devem
 * permanecer expostos nas coleções de catálogo público (/items, /found_items, /lost_items)
 * ou em caches locais de visitantes/alunos.
 */
export const PRIVATE_ITEM_FIELDS = [
  "recipientName",
  "recipientEmail",
  "recipientContact",
  "recipientBond",
  "recipientDocument",
  "recipientUid",
  "returnObservations",
  "receiptValidationCode",
  "recipientSignatureUrl",
  "recipientSignatureType",
  "recipientSignatureMethod",
  "recipientSignatureStatus",
  "recipientSignatureName",
  "recipientSignatureEmail",
  "recipientSignatureBond",
  "recipientSignatureDate",
  "signatureData",
  "staffSignatureStatus",
  "staffSignatureMethod",
  "staffSignatureUrl",
  "staffSignedAt",
  "staffSignerUid",
  "staffSignerName",
  "staffSignerEmail",
  "returnedByUserId",
  "returnedByName",
  "returnedByRole",
  "returnDate",
  "returnTime",
  "signedAt",
  "signatureToken",
  "signatureTokenExpiresAt",
  "signatureTokenUsed",
  "signatureIpOrDevice",
  "secretVerificationKey",
  "secretVerificationHint",
  "devolutionNotified",
  "returnEmailNotified",
  "devolutionNotificationStatus",
  "devolutionNotifiedAt",
  "devolutionNotifiedBy",
  "requiresAdminClaimReview",
  "privateContactInfo",
  "privateContactPhone",
  "registeredByFullName",
] as const;

export type PrivateItemFieldName = (typeof PRIVATE_ITEM_FIELDS)[number];

export const DEFAULT_INSTITUTIONAL_CONTACT_POINT =
  "Guarita Principal / SEBAC — IFPR Campus Ivaiporã";

const PERSONAL_EMAIL_REGEX = /[^\s@]+@[^\s@]+\.[^\s@]+/gi;
const PERSONAL_PHONE_REGEX =
  /(?:\+?55[\s().-]*)?(?:\(?[1-9]\d\)?[\s.-]*)(?:9\d{4}[\s.-]?\d{4}|[2-9]\d{3}[\s.-]+\d{4})|(?:^|[^\d])(?:[1-9]\d9\d{8}|[1-9]\d[2-9]\d{7}|[2-9]\d{3}[\s.-]\d{4}|9\d{4}[\s.-]?\d{4})(?=$|[^\d])/g;
const WHATSAPP_LABEL_REGEX = /\bwhats\s*app\b/i;
const PERSONAL_CPF_REGEX = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const PERSONAL_RG_REGEX = /\b(?:rg[:\s#-]*[\d.xX-]{5,14}|\d{1,2}\.\d{3}\.\d{3}-[\dXx])\b/gi;

/**
 * Allowlist canônica de campos permitidos em projeções públicas do catálogo
 * (/api/items/public-catalog, estado público de visitantes/alunos e caches locais).
 * Campos ausentes desta lista — incluindo registeredByUserId, lastEditedByUserId,
 * todos os campos de PRIVATE_ITEM_FIELDS e quaisquer campos legados/desconhecidos —
 * são estritamente descartados.
 */
export const PUBLIC_ITEM_ALLOWED_FIELDS = [
  "id",
  "title",
  "category",
  "type",
  "status",
  "description",
  "color",
  "brand",
  "location",
  "date",
  "imageUrl",
  "additionalImages",
  "contactInfo",
  "contact",
  "registeredByName",
  "registeredByRole",
  "qrCodeId",
  "createdAt",
  "matchedWithItemId",
  "resolutionDate",
  "lastEditedByName",
  "lastEditedByRole",
  "lastEditedAt",
  "storageDeadlineDays",
  "storageDeadlineDate",
  "data_limite",
  "destinationReason",
  "destinationType",
  "destinationDate",
  "destinationResponsible",
  "history",
  "historyLogs",
  "isOfflineQueued",
  "syncedAt",
] as const;

const SAFE_PUBLIC_HISTORY_FIELDS = new Set<string>([
  "status",
  "status_inicial",
  "title",
  "category",
  "location",
  "description",
  "type",
  "color",
  "brand",
  "date",
]);

/**
 * Detecta se um valor textual contém dados de contato pessoal (e-mail, WhatsApp ou telefone pessoal).
 * Ramais internos curtos (ex: "SEBAC - Ramal 123") são preservados como texto institucional.
 */
export function containsPersonalContactData(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  PERSONAL_EMAIL_REGEX.lastIndex = 0;
  PERSONAL_PHONE_REGEX.lastIndex = 0;
  return (
    PERSONAL_EMAIL_REGEX.test(trimmed) ||
    PERSONAL_PHONE_REGEX.test(trimmed) ||
    WHATSAPP_LABEL_REGEX.test(trimmed)
  );
}

/**
 * Redige e-mails, telefones, CPF e RG eventualmente digitados em campos de texto livre
 * (descrição, motivo de destinação, detalhes de histórico) preservando o restante da mensagem.
 */
export function redactInlinePublicPII(text: string): string {
  if (!text || typeof text !== "string") return text;
  PERSONAL_EMAIL_REGEX.lastIndex = 0;
  PERSONAL_PHONE_REGEX.lastIndex = 0;
  PERSONAL_CPF_REGEX.lastIndex = 0;
  PERSONAL_RG_REGEX.lastIndex = 0;
  return text
    .replace(PERSONAL_EMAIL_REGEX, "[contato privado]")
    .replace(PERSONAL_PHONE_REGEX, (match) => {
      const leadingBoundary = /^[^\d+]/.test(match) ? match[0] : "";
      return `${leadingBoundary}[telefone privado]`;
    })
    .replace(PERSONAL_CPF_REGEX, "[documento privado]")
    .replace(PERSONAL_RG_REGEX, "[documento privado]");
}

/**
 * Higieniza o campo público contactInfo para conter exclusivamente o ponto institucional
 * de guarda/atendimento, removendo WhatsApp, telefones pessoais e e-mails de registros novos ou legados.
 */
export function sanitizePublicContactInfo(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_INSTITUTIONAL_CONTACT_POINT;
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_INSTITUTIONAL_CONTACT_POINT;

  const segments = trimmed
    .split(/[|;\n]+/)
    .map((segment) =>
      segment
        .replace(/^\s*(?:contato\/ponto|ponto\s*de\s*guarda|contato)\s*:\s*/i, "")
        .trim()
    )
    .filter((segment) => {
      if (!segment) return false;
      if (WHATSAPP_LABEL_REGEX.test(segment)) return false;
      PERSONAL_EMAIL_REGEX.lastIndex = 0;
      PERSONAL_PHONE_REGEX.lastIndex = 0;
      if (PERSONAL_EMAIL_REGEX.test(segment) || PERSONAL_PHONE_REGEX.test(segment)) {
        return false;
      }
      return true;
    });

  const cleanInstitutional = segments.join(" • ").trim();
  if (!cleanInstitutional || containsPersonalContactData(cleanInstitutional)) {
    return DEFAULT_INSTITUTIONAL_CONTACT_POINT;
  }

  return cleanInstitutional.slice(0, 150);
}

/**
 * Substitui nomes pessoais completos por identificação institucional de papel
 * na projeção pública do catálogo (o nome completo permanece restrito em /item_private para equipe).
 */
export function sanitizePublicRegisteredByName(role?: unknown): string {
  const normalizedRole = typeof role === "string" ? role.trim().toUpperCase() : "";
  if (normalizedRole === "ADMIN") return "Administração IFPR";
  if (normalizedRole === "SERVIDOR") return "Servidor IFPR";
  if (normalizedRole === "ALUNO") return "Comunidade Acadêmica IFPR";
  if (normalizedRole === "INTRUSO") return "Comunidade Externa";
  return "Comunidade IFPR";
}

/**
 * Retorna um rótulo institucional seguro para o campo destinationResponsible.
 */
export function sanitizePublicDestinationResponsible(role?: unknown): string {
  const normalizedRole = typeof role === "string" ? role.trim().toUpperCase() : "";
  if (normalizedRole === "ADMIN") return "Administração IFPR";
  if (normalizedRole === "SERVIDOR") return "Servidor IFPR";
  return "Equipe Institucional IFPR";
}

function normalizePublicHistoryRole(rawRole: unknown): "ADMIN" | "SERVIDOR" | "ALUNO" | "SISTEMA" {
  const upper = typeof rawRole === "string" ? rawRole.trim().toUpperCase() : "";
  if (upper === "ADMIN" || upper === "SERVIDOR" || upper === "ALUNO" || upper === "SISTEMA") {
    return upper;
  }
  return "SERVIDOR";
}

/**
 * Projeta logs públicos de histórico por allowlist estrita:
 * - Remove actorName, userName, actorId, userId, transactionId e campos desconhecidos/privados.
 * - Redige dados pessoais de devoluções, e-mails, telefones, CPF e RG.
 */
export function sanitizePublicHistoryLogs(
  logs: ItemHistoryLog[] | undefined
): ItemHistoryLog[] | undefined {
  if (!Array.isArray(logs)) return undefined;
  return logs
    .filter((log): log is ItemHistoryLog => Boolean(log && typeof log === "object" && !Array.isArray(log)))
    .map((log) => {
      const raw = log as Record<string, any>;
      const rawAction = typeof raw.action === "string" ? raw.action.trim() : "";
      const rawDetails = typeof raw.details === "string" ? raw.details.trim() : "";
      const rawDesc = typeof raw.description === "string" ? raw.description.trim() : "";
      const combinedText = `${rawAction} ${rawDetails} ${rawDesc}`;
      const isReturnRelated =
        rawAction === "RETURNED" ||
        rawAction === "DEVOLUCAO" ||
        rawAction === "REOPENED" ||
        rawAction === "REABERTURA_DEVOLUCAO" ||
        /devolvido|devolu[cç][aã]o|restitu[ií]do|assinatura|recebedor|receptor|comprovante|validador|valida[cç][aã]o|\bcpf\b|\brg\b|siape|matr[ií]cula/i.test(
          combinedText
        );

      const safeId = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : undefined;
      const rawItemId = typeof raw.itemId === "string" && raw.itemId.trim() ? raw.itemId.trim() : undefined;
      const rawObjectId =
        typeof raw.objectId === "string" && raw.objectId.trim() ? raw.objectId.trim() : undefined;
      const itemKey = rawObjectId || rawItemId;
      const safeRole = normalizePublicHistoryRole(raw.actorRole ?? raw.userRole);
      const safeTimestamp =
        typeof raw.timestamp === "string"
          ? raw.timestamp
          : typeof raw.date === "string"
          ? raw.date
          : "";

      if (isReturnRelated) {
        const isReopen =
          rawAction === "REOPENED" ||
          rawAction === "REABERTURA_DEVOLUCAO" ||
          rawAction.toLowerCase().includes("reaberta");
        const safeText = isReopen
          ? "Registro de devolução reaberto administrativamente."
          : "Devolução institucional registrada no sistema.";
        const returnEntry: Record<string, any> = {
          ...(safeId ? { id: safeId } : {}),
          ...(rawItemId ? { itemId: rawItemId } : itemKey ? { itemId: itemKey } : {}),
          ...(itemKey ? { objectId: itemKey } : {}),
          action: isReopen ? "Devolução reaberta" : "Devolução institucional registrada",
          actorRole: safeRole,
          timestamp: safeTimestamp,
          details: safeText,
        };
        return returnEntry as ItemHistoryLog;
      }

      const safeAction =
        rawAction && rawAction.length <= 120 ? redactInlinePublicPII(rawAction) : "Atualização registrada";
      const safeFieldChanged =
        typeof raw.fieldChanged === "string" && SAFE_PUBLIC_HISTORY_FIELDS.has(raw.fieldChanged.trim())
          ? raw.fieldChanged.trim()
          : undefined;
      const cleanedNonReturn: Record<string, any> = {
        ...(safeId ? { id: safeId } : {}),
        ...(rawItemId ? { itemId: rawItemId } : itemKey ? { itemId: itemKey } : {}),
        ...(itemKey ? { objectId: itemKey } : {}),
        action: safeAction,
        actorRole: safeRole,
        timestamp: safeTimestamp,
      };
      if (rawDetails) {
        cleanedNonReturn.details = redactInlinePublicPII(rawDetails);
      } else if (rawDesc) {
        cleanedNonReturn.details = redactInlinePublicPII(rawDesc);
      }
      if (safeFieldChanged) {
        cleanedNonReturn.fieldChanged = safeFieldChanged;
      }
      if (typeof raw.oldValue === "string" && raw.oldValue.trim()) {
        cleanedNonReturn.oldValue = redactInlinePublicPII(raw.oldValue.trim());
      }
      if (typeof raw.newValue === "string" && raw.newValue.trim()) {
        cleanedNonReturn.newValue = redactInlinePublicPII(raw.newValue.trim());
      }
      return cleanedNonReturn as ItemHistoryLog;
    });
}

/**
 * Produz uma projeção estritamente pública de um item baseada em allowlist explícita.
 * Exclui todos os campos privados (PRIVATE_ITEM_FIELDS), UIDs internos
 * (registeredByUserId, lastEditedByUserId), nomes civis (registeredByName,
 * lastEditedByName, destinationResponsible) e quaisquer campos extras desconhecidos.
 */
export function sanitizePublicItemProjection<T extends Record<string, any>>(item: T): T {
  if (!item || typeof item !== "object") return item;
  const projected: Record<string, any> = {};

  for (const key of PUBLIC_ITEM_ALLOWED_FIELDS) {
    if (key in item && item[key] !== undefined) {
      projected[key] = item[key];
    }
  }

  if ("description" in projected && typeof projected.description === "string") {
    projected.description = redactInlinePublicPII(projected.description);
  }
  if ("destinationReason" in projected && typeof projected.destinationReason === "string") {
    projected.destinationReason = redactInlinePublicPII(projected.destinationReason);
  }
  if ("contactInfo" in projected) {
    projected.contactInfo = sanitizePublicContactInfo(projected.contactInfo);
  }
  if ("contact" in projected) {
    projected.contact = sanitizePublicContactInfo(projected.contact);
  }
  if ("registeredByName" in projected) {
    projected.registeredByName = sanitizePublicRegisteredByName(projected.registeredByRole);
  }
  if ("lastEditedByName" in projected) {
    projected.lastEditedByName = sanitizePublicRegisteredByName(
      projected.lastEditedByRole || projected.registeredByRole
    );
  }
  if ("destinationResponsible" in projected) {
    projected.destinationResponsible = sanitizePublicDestinationResponsible(
      projected.lastEditedByRole || "ADMIN"
    );
  }

  if (Array.isArray(projected.history)) {
    projected.history = sanitizePublicHistoryLogs(projected.history);
  } else {
    delete projected.history;
  }
  if (Array.isArray(projected.historyLogs)) {
    projected.historyLogs = sanitizePublicHistoryLogs(projected.historyLogs);
  } else {
    delete projected.historyLogs;
  }

  return projected as T;
}

/**
 * Monta o payload estritamente limpo para gravação em /items/{itemId}.
 * Preserva apenas o UID de autoria `registeredByUserId` exigido por `firestore.rules`
 * na criação; remove campos privados/PII, arrays de histórico (persistidos em /item_history/{entryId})
 * e metadados locais de sincronização (isOfflineQueued, syncedAt).
 */
export function buildFirestoreItemCreatePayload<T extends Record<string, any>>(
  item: T
): Omit<T, "history" | "historyLogs" | "isOfflineQueued" | "syncedAt"> {
  const publicProj = sanitizePublicItemProjection(item) as Record<string, any>;
  delete publicProj.history;
  delete publicProj.historyLogs;
  delete publicProj.isOfflineQueued;
  delete publicProj.syncedAt;
  if (typeof item.registeredByUserId === "string" && item.registeredByUserId.trim()) {
    publicProj.registeredByUserId = item.registeredByUserId.trim();
  }
  return publicProj as Omit<T, "history" | "historyLogs" | "isOfflineQueued" | "syncedAt">;
}

export interface UpdateItemWritePlanResult {
  publicItemUpdate: Record<string, any>;
  privateItemUpdate: Record<string, any> | null;
  droppedPrivateFieldsForNonStaff: boolean;
}

/**
 * Planeja com segurança as mutações de `updateItem` (VULN-02 e RISK-01):
 * - Nunca grava nomes civis em `lastEditedByName` ou `destinationResponsible`.
 * - Nunca inclui escrita em `/item_private` quando `isStaffOrAdmin === false`,
 *   evitando falha atômica de `PERMISSION_DENIED` na edição de itens legados por autor ALUNO.
 */
export function buildUpdateItemWritePlan(params: {
  itemId: string;
  existingRegisteredByUserId?: string;
  effectiveUserId: string;
  effectiveUserRole: string;
  isStaffOrAdmin: boolean;
  updatedFields: Record<string, any>;
  nowIso?: string;
}): UpdateItemWritePlanResult {
  const {
    itemId,
    existingRegisteredByUserId,
    effectiveUserId,
    effectiveUserRole,
    isStaffOrAdmin,
    updatedFields,
    nowIso = new Date().toISOString(),
  } = params;

  const safeUpdates: Record<string, any> = { ...updatedFields };
  const {
    secretVerificationHint: nextSecretHint,
    secretVerificationKey: nextSecretKey,
    privateContactInfo: nextPrivateContactInfoRaw,
    privateContactPhone: nextPrivateContactPhone,
    registeredByFullName: _ignoredFullName,
    ...publicSafeUpdates
  } = safeUpdates;

  let nextPrivateContactInfo = nextPrivateContactInfoRaw;
  if (typeof publicSafeUpdates.contactInfo === "string") {
    if (containsPersonalContactData(publicSafeUpdates.contactInfo) && !nextPrivateContactInfo) {
      nextPrivateContactInfo = publicSafeUpdates.contactInfo.trim();
    }
    publicSafeUpdates.contactInfo = sanitizePublicContactInfo(publicSafeUpdates.contactInfo);
  }
  if (typeof publicSafeUpdates.contact === "string") {
    if (containsPersonalContactData(publicSafeUpdates.contact) && !nextPrivateContactInfo) {
      nextPrivateContactInfo = publicSafeUpdates.contact.trim();
    }
    publicSafeUpdates.contact = sanitizePublicContactInfo(publicSafeUpdates.contact);
  }

  delete publicSafeUpdates.id;
  delete publicSafeUpdates.registeredByUserId;
  delete publicSafeUpdates.registeredByRole;
  delete publicSafeUpdates.registeredByName;
  delete publicSafeUpdates.createdAt;
  delete publicSafeUpdates.history;
  delete publicSafeUpdates.historyLogs;
  for (const privKey of PRIVATE_ITEM_FIELDS) {
    delete publicSafeUpdates[privKey];
  }
  if (!isStaffOrAdmin) {
    delete publicSafeUpdates.status;
    delete publicSafeUpdates.destinationType;
    delete publicSafeUpdates.destinationReason;
    delete publicSafeUpdates.destinationDate;
    delete publicSafeUpdates.destinationResponsible;
    delete publicSafeUpdates.resolutionDate;
    delete publicSafeUpdates.matchedWithItemId;
  } else if ("destinationResponsible" in publicSafeUpdates && publicSafeUpdates.destinationResponsible !== undefined) {
    publicSafeUpdates.destinationResponsible = sanitizePublicDestinationResponsible(effectiveUserRole);
  }

  const publicItemUpdate: Record<string, any> = {
    ...publicSafeUpdates,
    lastEditedByUserId: effectiveUserId,
    lastEditedByName: sanitizePublicRegisteredByName(effectiveUserRole),
    lastEditedByRole: effectiveUserRole,
    lastEditedAt: nowIso,
  };

  const hasPrivateMutation =
    nextSecretHint !== undefined ||
    nextSecretKey !== undefined ||
    nextPrivateContactInfo !== undefined ||
    nextPrivateContactPhone !== undefined;

  if (!hasPrivateMutation) {
    return {
      publicItemUpdate,
      privateItemUpdate: null,
      droppedPrivateFieldsForNonStaff: false,
    };
  }

  if (!isStaffOrAdmin) {
    return {
      publicItemUpdate,
      privateItemUpdate: null,
      droppedPrivateFieldsForNonStaff: true,
    };
  }

  const privateItemUpdate: Record<string, any> = {
    itemId,
    ...(existingRegisteredByUserId ? { registeredByUserId: existingRegisteredByUserId } : {}),
    ...(nextSecretHint !== undefined ? { secretVerificationHint: nextSecretHint } : {}),
    ...(nextSecretKey !== undefined ? { secretVerificationKey: nextSecretKey } : {}),
    ...(nextPrivateContactInfo !== undefined ? { privateContactInfo: nextPrivateContactInfo } : {}),
    ...(nextPrivateContactPhone !== undefined ? { privateContactPhone: nextPrivateContactPhone } : {}),
    updatedAt: nowIso,
  };

  return {
    publicItemUpdate,
    privateItemUpdate,
    droppedPrivateFieldsForNonStaff: false,
  };
}

/**
 * Extrai apenas os campos privados/administrativos de devolução e assinatura
 * para persistência ou leitura na coleção restrita /item_return_records/{itemId}.
 */
export function extractPrivateReturnRecord(item: Record<string, any>): Record<string, any> {
  if (!item || typeof item !== "object") return {};
  const record: Record<string, any> = {};
  for (const field of PRIVATE_ITEM_FIELDS) {
    if (item[field] !== undefined) {
      record[field] = item[field];
    }
  }
  if (item.id !== undefined) {
    record.itemId = item.id;
  }
  if (item.status !== undefined) {
    record.status = item.status;
  }
  if (item.resolutionDate !== undefined) {
    record.resolutionDate = item.resolutionDate;
  }
  if (Array.isArray(item.history)) {
    record.privateHistory = item.history;
  }
  if (Array.isArray(item.historyLogs)) {
    record.privateHistoryLogs = item.historyLogs;
  }
  return record;
}

/**
 * Mescla o documento público do catálogo com o registro privado de devolução
 * (apenas para sessões autorizadas de SERVIDOR ativo/aprovado ou ADMIN, ou no backend).
 */
export function mergeItemWithPrivateRecord(
  publicItem: LostFoundItem,
  privateRecord?: Record<string, any> | null
): LostFoundItem {
  if (!privateRecord || typeof privateRecord !== "object") {
    return publicItem;
  }
  const merged: Record<string, any> = {
    ...publicItem
  };
  for (const field of PRIVATE_ITEM_FIELDS) {
    if (privateRecord[field] !== undefined) {
      merged[field] = privateRecord[field];
    }
  }
  if (typeof privateRecord.registeredByFullName === "string" && privateRecord.registeredByFullName.trim()) {
    merged.registeredByName = privateRecord.registeredByFullName.trim();
  }
  if (Array.isArray(privateRecord.privateHistory) && privateRecord.privateHistory.length > 0) {
    merged.history = privateRecord.privateHistory;
  }
  if (Array.isArray(privateRecord.privateHistoryLogs) && privateRecord.privateHistoryLogs.length > 0) {
    merged.historyLogs = privateRecord.privateHistoryLogs;
  }
  return merged as LostFoundItem;
}
