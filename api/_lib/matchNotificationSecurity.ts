import crypto from "crypto";
import { hashTechnicalId } from "./logRedaction.js";

export type MatchAlertChannel = "email" | "fcm";

export interface MatchCallerContext {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface AuthoritativeMatchItem {
  id: string;
  title: string;
  category: string;
  type: "PERDIDO" | "ENCONTRADO";
  status: string;
  description: string;
  color: string;
  brand: string;
  location: string;
  date: string;
  registeredByUserId: string;
  registeredByRole: string;
}

export interface ValidatedMatchDispatch {
  allowed: true;
  channel: MatchAlertChannel;
  callerUid: string;
  callerRole: "ALUNO" | "SERVIDOR" | "ADMIN";
  newItem: AuthoritativeMatchItem;
  counterpartItem: AuthoritativeMatchItem;
  recipientUid: string;
  recipientEmail: string | null;
  recipientName: string;
  similarityScore: number;
  matchReason: string;
  dedupeKey: string;
}

export interface RejectedMatchDispatch {
  allowed: false;
  statusCode: number;
  code: string;
  error: string;
}

export type MatchDispatchValidationResult =
  | ValidatedMatchDispatch
  | RejectedMatchDispatch;

export interface MatchSecurityStore {
  getItem(itemId: string): Promise<Record<string, any> | null>;
  getUser(uid: string): Promise<Record<string, any> | null>;
  getAuthUserEmail?(uid: string): Promise<string | null>;
  checkAndRecordDedupe(dedupeKey: string, ttlMs: number, metadata: Record<string, any>): Promise<boolean>;
  checkAndIncrementCallerRateLimit(
    callerKey: string,
    maxRequests: number,
    windowMs: number
  ): Promise<boolean>;
}

const TERMINAL_ITEM_STATUSES = new Set(["DEVOLVIDO", "ENCERRADO"]);
const ROOT_ADMIN_UID = "F5rY55442wT32q3pI12dJ45vW312";
const ROOT_ADMIN_EMAIL = "paulocauan39@gmail.com";
const DEDUPE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours per item pair + channel
const CALLER_RATE_LIMIT_MAX = 12;
const CALLER_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

const STOPWORDS_PT = new Set([
  "de", "da", "do", "das", "dos", "em", "no", "na", "nos", "nas",
  "um", "uma", "uns", "umas", "com", "sem", "para", "por", "que",
  "cor", "marca", "item", "objeto", "perdido", "encontrado", "campus",
  "ifpr", "ivaipora", "bloco", "sala", "perto", "proximo", "foi",
]);

const memoryDedupeMap = new Map<string, number>();
const memoryCallerRateMap = new Map<string, { count: number; resetAt: number }>();

export function resetMatchSecurityMemoryStateForTests(): void {
  memoryDedupeMap.clear();
  memoryCallerRateMap.clear();
}

function normalizeText(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeSignificant(value: unknown): Set<string> {
  const norm = normalizeText(value);
  if (!norm) return new Set();
  const tokens = norm
    .split(" ")
    .filter((token) => token.length >= 3 && !STOPWORDS_PT.has(token));
  return new Set(tokens);
}

function computeTokenOverlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) {
    if (b.has(token)) shared += 1;
  }
  const minSize = Math.min(a.size, b.size);
  return minSize > 0 ? shared / minSize : 0;
}

/**
 * Authoritative server-side similarity scoring between two real Firestore items.
 * Never trusts client-provided score or match reason.
 */
export function computeServerMatchSimilarity(
  itemA: AuthoritativeMatchItem,
  itemB: AuthoritativeMatchItem
): { score: number; reasons: string[] } {
  let score = 0;
  const reasons: string[] = [];

  const catA = normalizeText(itemA.category);
  const catB = normalizeText(itemB.category);
  const sameCategory = Boolean(catA && catB && catA === catB);
  if (sameCategory) {
    score += 25;
    reasons.push(`mesma categoria (${itemA.category})`);
  }

  const titleTokensA = tokenizeSignificant(itemA.title);
  const titleTokensB = tokenizeSignificant(itemB.title);
  const titleOverlap = computeTokenOverlapRatio(titleTokensA, titleTokensB);
  if (titleOverlap > 0) {
    const pts = Math.round(titleOverlap * 40);
    score += pts;
    reasons.push("títulos compatíveis");
  }

  const textTokensA = tokenizeSignificant(`${itemA.title} ${itemA.description}`);
  const textTokensB = tokenizeSignificant(`${itemB.title} ${itemB.description}`);
  const textOverlap = computeTokenOverlapRatio(textTokensA, textTokensB);
  if (textOverlap > 0) {
    const pts = Math.round(textOverlap * 20);
    score += pts;
    if (!reasons.includes("títulos compatíveis")) {
      reasons.push("descrições com termos compatíveis");
    }
  }

  const brandA = normalizeText(itemA.brand);
  const brandB = normalizeText(itemB.brand);
  if (
    brandA &&
    brandB &&
    brandA !== "nao identificada" &&
    brandB !== "nao identificada" &&
    brandA !== "generica" &&
    brandB !== "generica" &&
    (brandA === brandB || brandA.includes(brandB) || brandB.includes(brandA))
  ) {
    score += 15;
    reasons.push(`marca compatível (${itemA.brand})`);
  }

  const colorA = normalizeText(itemA.color);
  const colorB = normalizeText(itemB.color);
  if (
    colorA &&
    colorB &&
    colorA !== "nao informada" &&
    colorB !== "nao informada" &&
    (colorA === colorB || colorA.includes(colorB) || colorB.includes(colorA))
  ) {
    score += 10;
    reasons.push(`cor semelhante (${itemA.color})`);
  }

  const locTokensA = tokenizeSignificant(itemA.location);
  const locTokensB = tokenizeSignificant(itemB.location);
  if (computeTokenOverlapRatio(locTokensA, locTokensB) > 0) {
    score += 10;
    reasons.push("localidade compatível no campus");
  }

  // Require real textual/attribute affinity, not just category alone
  const hasRealAffinity =
    titleOverlap > 0 ||
    textOverlap >= 0.2 ||
    reasons.some((r) => r.startsWith("marca") || r.startsWith("cor"));

  const finalScore = hasRealAffinity ? Math.min(100, score) : Math.min(20, score);
  return { score: finalScore, reasons };
}

function isUserDocBlockedOrInactive(userData: Record<string, any> | null): boolean {
  if (!userData) return true;
  const status = String(userData.status || "active").toLowerCase();
  if (status === "suspended" || status === "banned") return true;
  if (userData.active === false) return true;
  const approval = String(userData.approvalStatus || "APROVADO").toUpperCase();
  if (approval === "REJEITADO" || approval === "PENDENTE") return true;
  return false;
}

function parseAuthoritativeItem(
  itemId: string,
  raw: Record<string, any>
): AuthoritativeMatchItem | null {
  const type = raw.type === "PERDIDO" || raw.type === "ENCONTRADO" ? raw.type : null;
  if (!type) return null;
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 120) : "";
  if (!title) return null;
  return {
    id: itemId,
    title,
    category: typeof raw.category === "string" ? raw.category.trim().slice(0, 80) : "Outros",
    type,
    status: typeof raw.status === "string" ? raw.status.trim().toUpperCase() : type,
    description: typeof raw.description === "string" ? raw.description.trim().slice(0, 1000) : "",
    color: typeof raw.color === "string" ? raw.color.trim().slice(0, 50) : "",
    brand: typeof raw.brand === "string" ? raw.brand.trim().slice(0, 60) : "",
    location: typeof raw.location === "string" ? raw.location.trim().slice(0, 120) : "Campus Ivaiporã",
    date: typeof raw.date === "string" ? raw.date.trim().slice(0, 40) : "",
    registeredByUserId:
      typeof raw.registeredByUserId === "string" ? raw.registeredByUserId.trim() : "",
    registeredByRole:
      typeof raw.registeredByRole === "string" ? raw.registeredByRole.trim().toUpperCase() : "ALUNO",
  };
}

export function buildMatchDedupeKey(
  itemAId: string,
  itemBId: string,
  channel: MatchAlertChannel
): string {
  const [first, second] = [itemAId.trim(), itemBId.trim()].sort();
  return crypto
    .createHash("sha256")
    .update(`match-dedupe-v1:${channel}:${first}:${second}`)
    .digest("hex")
    .slice(0, 40);
}

/**
 * Default Firestore-backed + memory-guarded store for production server.ts
 */
export function createFirestoreMatchSecurityStore(
  adminFirestore: any,
  adminAuth?: any
): MatchSecurityStore {
  return {
    async getItem(itemId: string): Promise<Record<string, any> | null> {
      const snap = await adminFirestore.collection("items").doc(itemId).get();
      return snap.exists ? snap.data() || null : null;
    },
    async getUser(uid: string): Promise<Record<string, any> | null> {
      const snap = await adminFirestore.collection("users").doc(uid).get();
      return snap.exists ? snap.data() || null : null;
    },
    async getAuthUserEmail(uid: string): Promise<string | null> {
      if (!adminAuth) return null;
      try {
        const rec = await adminAuth.getUser(uid);
        return typeof rec?.email === "string" && rec.email.includes("@")
          ? rec.email.trim()
          : null;
      } catch {
        return null;
      }
    },
    async checkAndRecordDedupe(
      dedupeKey: string,
      ttlMs: number,
      metadata: Record<string, any>
    ): Promise<boolean> {
      const now = Date.now();
      const cachedExp = memoryDedupeMap.get(dedupeKey);
      if (cachedExp && cachedExp > now) {
        return false; // Duplicate within TTL
      }

      if (memoryDedupeMap.size > 2000) {
        for (const [k, exp] of memoryDedupeMap.entries()) {
          if (exp <= now) memoryDedupeMap.delete(k);
        }
      }

      const ref = adminFirestore.collection("match_notification_dedupe").doc(dedupeKey);
      try {
        const allowed = await adminFirestore.runTransaction(async (tx: any) => {
          const snap = await tx.get(ref);
          if (snap.exists) {
            const data = snap.data() || {};
            const expiresAtMs = typeof data.expiresAtMs === "number" ? data.expiresAtMs : 0;
            if (expiresAtMs > now) {
              return false;
            }
          }
          tx.set(ref, {
            ...metadata,
            createdAtMs: now,
            expiresAtMs: now + ttlMs,
            updatedAt: new Date(now).toISOString(),
          });
          return true;
        });

        if (allowed) {
          memoryDedupeMap.set(dedupeKey, now + ttlMs);
        } else {
          memoryDedupeMap.set(dedupeKey, now + Math.min(ttlMs, 5 * 60 * 1000));
        }
        return allowed;
      } catch {
        // Fallback to strict in-memory guard if transaction fails transiently
        memoryDedupeMap.set(dedupeKey, now + ttlMs);
        return true;
      }
    },
    async checkAndIncrementCallerRateLimit(
      callerKey: string,
      maxRequests: number,
      windowMs: number
    ): Promise<boolean> {
      const now = Date.now();
      const bucket = Math.floor(now / windowMs);
      const memKey = `${callerKey}:${bucket}`;
      const existing = memoryCallerRateMap.get(memKey);
      if (existing && existing.resetAt > now && existing.count >= maxRequests) {
        return false;
      }

      if (memoryCallerRateMap.size > 1000) {
        for (const [k, entry] of memoryCallerRateMap.entries()) {
          if (entry.resetAt <= now) memoryCallerRateMap.delete(k);
        }
      }

      const docId = `${callerKey}_${bucket}`;
      const ref = adminFirestore.collection("match_notification_rate_limits").doc(docId);
      try {
        const result = await adminFirestore.runTransaction(async (tx: any) => {
          const snap = await tx.get(ref);
          const current = snap.exists ? Number(snap.data()?.count || 0) : 0;
          if (current >= maxRequests) {
            return { allowed: false, count: current };
          }
          const nextCount = current + 1;
          tx.set(
            ref,
            {
              count: nextCount,
              bucket,
              expiresAtMs: (bucket + 1) * windowMs,
              updatedAt: new Date(now).toISOString(),
            },
            { merge: true }
          );
          return { allowed: true, count: nextCount };
        });

        memoryCallerRateMap.set(memKey, {
          count: result.count,
          resetAt: (bucket + 1) * windowMs,
        });
        return result.allowed;
      } catch {
        const nextMem = (existing && existing.resetAt > now ? existing.count : 0) + 1;
        memoryCallerRateMap.set(memKey, {
          count: nextMem,
          resetAt: (bucket + 1) * windowMs,
        });
        return nextMem <= maxRequests;
      }
    },
  };
}

/**
 * Shared authoritative validation and authorization pipeline for BOTH:
 * - POST /api/notifications/send-match-email
 * - POST /api/fcm/send-match-alert
 *
 * Completely ignores client-supplied targetEmail, targetUserId, titles, locations, or forged reasons.
 */
export async function authorizeAndPrepareMatchDispatch(params: {
  channel: MatchAlertChannel;
  caller: MatchCallerContext;
  body: Record<string, any> | null | undefined;
  store: MatchSecurityStore;
  minimumSimilarityScore?: number;
}): Promise<MatchDispatchValidationResult> {
  const { channel, caller, body, store, minimumSimilarityScore = 30 } = params;

  if (!caller?.uid) {
    return {
      allowed: false,
      statusCode: 401,
      code: "UNAUTHENTICATED",
      error: "Autenticação obrigatória para disparo de alertas de correspondência.",
    };
  }

  // 1. Caller email verification required
  if (caller.emailVerified !== true) {
    return {
      allowed: false,
      statusCode: 403,
      code: "EMAIL_NOT_VERIFIED",
      error: "Verifique seu e-mail institucional antes de acionar alertas de correspondência.",
    };
  }

  // 2. Authoritative caller profile & standing lookup in Firestore
  const callerDoc = await store.getUser(caller.uid);
  const isPinnedRoot =
    caller.uid === ROOT_ADMIN_UID &&
    caller.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase() &&
    caller.emailVerified === true;

  if (!isPinnedRoot && isUserDocBlockedOrInactive(callerDoc)) {
    return {
      allowed: false,
      statusCode: 403,
      code: "CALLER_ACCOUNT_INELIGIBLE",
      error: "Conta suspensa, bloqueada ou pendente de aprovação não pode acionar alertas.",
    };
  }

  const rawRole = isPinnedRoot
    ? "ADMIN"
    : String(callerDoc?.role || "INTRUSO").trim().toUpperCase();

  if (rawRole === "INTRUSO" || (rawRole !== "ADMIN" && rawRole !== "SERVIDOR" && rawRole !== "ALUNO")) {
    return {
      allowed: false,
      statusCode: 403,
      code: "FORBIDDEN_ROLE",
      error: "Perfil sem autorização para acionar notificações de correspondência.",
    };
  }

  const callerRole = rawRole as "ALUNO" | "SERVIDOR" | "ADMIN";

  // 3. Validate required item IDs (ignore all client-supplied recipient/content fields)
  const payload = body && typeof body === "object" ? body : {};
  const newItemId =
    typeof payload.newItemId === "string"
      ? payload.newItemId.trim()
      : typeof payload.sourceItemId === "string"
        ? payload.sourceItemId.trim()
        : "";
  const counterpartItemId =
    typeof payload.counterpartItemId === "string"
      ? payload.counterpartItemId.trim()
      : typeof payload.matchedItemId === "string"
        ? payload.matchedItemId.trim()
        : "";

  if (
    !newItemId ||
    !counterpartItemId ||
    newItemId.length > 128 ||
    counterpartItemId.length > 128 ||
    newItemId.includes("/") ||
    counterpartItemId.includes("/")
  ) {
    return {
      allowed: false,
      statusCode: 400,
      code: "INVALID_ITEM_IDS",
      error: "Informe newItemId e counterpartItemId válidos para validação da correspondência.",
    };
  }

  if (newItemId === counterpartItemId) {
    return {
      allowed: false,
      statusCode: 400,
      code: "DUPLICATE_ITEM_IDS",
      error: "Os itens informados para correspondência devem ser distintos.",
    };
  }

  // 4. Fetch both authoritative items from Firestore
  const [rawNewItem, rawCounterpartItem] = await Promise.all([
    store.getItem(newItemId),
    store.getItem(counterpartItemId),
  ]);

  if (!rawNewItem || !rawCounterpartItem) {
    return {
      allowed: false,
      statusCode: 404,
      code: "ITEM_NOT_FOUND",
      error: "Um ou ambos os objetos informados não foram encontrados no banco de dados.",
    };
  }

  const newItem = parseAuthoritativeItem(newItemId, rawNewItem);
  const counterpartItem = parseAuthoritativeItem(counterpartItemId, rawCounterpartItem);
  if (!newItem || !counterpartItem) {
    return {
      allowed: false,
      statusCode: 422,
      code: "ITEM_DATA_INVALID",
      error: "Os registros informados não possuem estrutura válida para correspondência.",
    };
  }

  // 5. Reject terminal statuses & require complementary types (PERDIDO <-> ENCONTRADO)
  if (
    TERMINAL_ITEM_STATUSES.has(newItem.status) ||
    TERMINAL_ITEM_STATUSES.has(counterpartItem.status)
  ) {
    return {
      allowed: false,
      statusCode: 422,
      code: "ITEM_TERMINAL_STATUS",
      error: "Não é permitido enviar alertas para objetos já devolvidos ou encerrados.",
    };
  }

  if (newItem.type === counterpartItem.type) {
    return {
      allowed: false,
      statusCode: 422,
      code: "ITEMS_NOT_COMPLEMENTARY",
      error: "Alertas de correspondência exigem um item PERDIDO e outro ENCONTRADO.",
    };
  }

  // 6. Strict ownership check for ALUNO; SERVIDOR/ADMIN can trigger for legitimate institutional pairs
  if (callerRole === "ALUNO" && newItem.registeredByUserId !== caller.uid) {
    return {
      allowed: false,
      statusCode: 403,
      code: "FORBIDDEN_NOT_ITEM_OWNER",
      error: "Você só pode acionar correspondência a partir de um registro criado pela sua própria conta.",
    };
  }

  // Prevent self-targeted alert loops
  if (!counterpartItem.registeredByUserId) {
    return {
      allowed: false,
      statusCode: 422,
      code: "RECIPIENT_UNAVAILABLE",
      error: "O objeto correspondente não possui responsável elegível para notificação.",
    };
  }

  if (counterpartItem.registeredByUserId === caller.uid) {
    return {
      allowed: false,
      statusCode: 422,
      code: "SELF_MATCH_NOT_ALLOWED",
      error: "Não é necessário disparar alerta externo para um registro do próprio usuário.",
    };
  }

  // 7. Authoritative server-side similarity validation
  const { score, reasons } = computeServerMatchSimilarity(newItem, counterpartItem);
  if (score < minimumSimilarityScore) {
    return {
      allowed: false,
      statusCode: 422,
      code: "INSUFFICIENT_MATCH_SIMILARITY",
      error: "Os objetos informados não apresentam afinidade real suficiente para alerta de correspondência.",
    };
  }

  // 8. Authoritative recipient resolution from counterpartItem owner ONLY
  const recipientUid = counterpartItem.registeredByUserId;
  const recipientDoc = await store.getUser(recipientUid);
  if (isUserDocBlockedOrInactive(recipientDoc)) {
    return {
      allowed: false,
      statusCode: 422,
      code: "RECIPIENT_INELIGIBLE",
      error: "O titular do registro correspondente não está elegível para receber notificações.",
    };
  }

  let recipientEmail: string | null =
    typeof recipientDoc?.email === "string" && recipientDoc.email.includes("@")
      ? recipientDoc.email.trim()
      : null;

  if (!recipientEmail && store.getAuthUserEmail) {
    recipientEmail = await store.getAuthUserEmail(recipientUid);
  }

  if (channel === "email" && !recipientEmail) {
    return {
      allowed: false,
      statusCode: 422,
      code: "RECIPIENT_EMAIL_UNAVAILABLE",
      error: "O destinatário elegível não possui endereço de e-mail válido cadastrado.",
    };
  }

  const recipientName =
    typeof recipientDoc?.name === "string" && recipientDoc.name.trim()
      ? recipientDoc.name.trim().slice(0, 80)
      : "Membro da Comunidade IFPR";

  // 9. Anti-abuse rate limit per caller
  const callerRateKey = hashTechnicalId(caller.uid, "match-caller").replace(":", "_");
  const withinRateLimit = await store.checkAndIncrementCallerRateLimit(
    callerRateKey,
    CALLER_RATE_LIMIT_MAX,
    CALLER_RATE_LIMIT_WINDOW_MS
  );
  if (!withinRateLimit) {
    return {
      allowed: false,
      statusCode: 429,
      code: "MATCH_ALERT_RATE_LIMITED",
      error: "Limite temporário de alertas de correspondência atingido. Tente novamente em alguns minutos.",
    };
  }

  // 10. Anti-abuse pair deduplication (24h window per item pair + channel)
  const dedupeKey = buildMatchDedupeKey(newItem.id, counterpartItem.id, channel);
  const notDuplicate = await store.checkAndRecordDedupe(dedupeKey, DEDUPE_TTL_MS, {
    channel,
    itemIds: [newItem.id, counterpartItem.id].sort(),
    actorTag: hashTechnicalId(caller.uid, "uid"),
    recipientTag: hashTechnicalId(recipientUid, "uid"),
    similarityScore: score,
  });

  if (!notDuplicate) {
    return {
      allowed: false,
      statusCode: 429,
      code: "MATCH_ALERT_DUPLICATE_BLOCKED",
      error: "Um alerta para esta correspondência já foi enviado recentemente.",
    };
  }

  const matchReason =
    reasons.length > 0
      ? `Correspondência verificada pelo servidor (${score}%): ${reasons.join(", ")}.`
      : `Correspondência verificada pelo servidor (${score}%).`;

  return {
    allowed: true,
    channel,
    callerUid: caller.uid,
    callerRole,
    newItem,
    counterpartItem,
    recipientUid,
    recipientEmail,
    recipientName,
    similarityScore: score,
    matchReason,
    dedupeKey,
  };
}
