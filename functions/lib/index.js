"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendItemReturnedEmail = exports.onItemReturned = exports.notifyNewLoss = exports.onNewLostItemCreated = exports.onNewFoundItemCreated = exports.onNovaPerdaCreated = exports.onNovoAchadoCreated = exports.onItemCreated = exports.notifyNovaPerda = exports.notifyNovoAchado = exports.notifyNewFound = exports.sendFeedback = exports.CATEGORY_MAP = exports.STATUS_LABELS = exports.STATUS_COLORS = exports.getCategoryMeta = exports.getStatusLabel = exports.getStatusColor = exports.formatItemToDiscordEmbed = exports.TRUSTED_FUNCTION_CORS_ORIGINS = exports.NAMED_FIRESTORE_DATABASE_ID = void 0;
exports.redactErrorForLog = redactErrorForLog;
exports.formatSafeErrorForLog = formatSafeErrorForLog;
exports.getTargetFirestore = getTargetFirestore;
exports.verifyCloudFunctionCaller = verifyCloudFunctionCaller;
exports.sanitizeEmailForPrivacy = sanitizeEmailForPrivacy;
exports.sanitizeSenderNameForPrivacy = sanitizeSenderNameForPrivacy;
exports.formatDiscordFeedbackEmbed = formatDiscordFeedbackEmbed;
exports.getDiscordFeedbackWebhookUrl = getDiscordFeedbackWebhookUrl;
exports.sendFeedbackToDiscord = sendFeedbackToDiscord;
exports.triggerEmailService = triggerEmailService;
exports.notifyFeedback = notifyFeedback;
exports.handleSendFeedbackRequest = handleSendFeedbackRequest;
exports.getDiscordNovosAchadosWebhookUrl = getDiscordNovosAchadosWebhookUrl;
exports.formatNovosAchadosDiscordEmbed = formatNovosAchadosDiscordEmbed;
exports.sendNovoAchadoToDiscord = sendNovoAchadoToDiscord;
exports.getDiscordNovasPerdasWebhookUrl = getDiscordNovasPerdasWebhookUrl;
exports.formatNovasPerdasDiscordEmbed = formatNovasPerdasDiscordEmbed;
exports.sendNovaPerdaToDiscord = sendNovaPerdaToDiscord;
exports.handleNotifyItemWebhookRequest = handleNotifyItemWebhookRequest;
exports.handleLegacyItemReturnedRecord = handleLegacyItemReturnedRecord;
exports.handleSendItemReturnedEmailRequest = handleSendItemReturnedEmailRequest;
const https_1 = require("firebase-functions/v2/https");
const firestore_1 = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_2 = require("firebase-admin/firestore");
const discordEmbedHelper_1 = require("./discordEmbedHelper");
const discord_1 = require("./utils/discord");
const DISCORD_WEBHOOK_LOG_PATTERN = /https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi;
const BEARER_TOKEN_LOG_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const JWT_TOKEN_LOG_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const QUERY_SECRET_LOG_PATTERN = /([?&](?:token|key|api[_-]?key|secret|password|sig|signature|access_token|id_token)=)[^&\s]+/gi;
/**
 * Sanitizes error messages for Cloud Functions logs: redacts Discord webhook URLs,
 * Bearer/JWT tokens, query-string secrets, and PII (email, phone, CPF, RG),
 * strips line breaks, and limits length without exposing stack traces.
 */
function redactErrorForLog(err) {
    const raw = err instanceof Error ? err.message : String(err || "Erro desconhecido");
    const redactedSecrets = raw
        .replace(DISCORD_WEBHOOK_LOG_PATTERN, "https://discord.com/api/webhooks/[REDACTED]")
        .replace(BEARER_TOKEN_LOG_PATTERN, "Bearer [REDACTED]")
        .replace(JWT_TOKEN_LOG_PATTERN, "[JWT_REDACTED]")
        .replace(QUERY_SECRET_LOG_PATTERN, "$1[REDACTED]");
    return (0, discordEmbedHelper_1.sanitizePii)(redactedSecrets)
        .replace(/[\r\n]+/g, " ")
        .trim()
        .slice(0, 200);
}
/**
 * Produces a structured, safe error payload preserving diagnostic metadata
 * (name, code, sanitized message) while omitting raw error objects and stack traces.
 */
function formatSafeErrorForLog(err) {
    const errorName = err instanceof Error && err.name
        ? String(err.name).replace(/[\r\n]+/g, " ").trim().slice(0, 60)
        : "UnknownError";
    const rawCode = err && typeof err === "object" && "code" in err ? err.code : undefined;
    const errorCode = typeof rawCode === "string" || typeof rawCode === "number"
        ? String(rawCode).replace(/[\r\n]+/g, " ").trim().slice(0, 60)
        : undefined;
    return {
        errorName,
        ...(errorCode ? { errorCode } : {}),
        errorMessage: redactErrorForLog(err),
    };
}
// Lazy initialize Firebase Admin if not already initialized
if ((0, app_1.getApps)().length === 0) {
    try {
        (0, app_1.initializeApp)();
    }
    catch (e) {
        logger.warn("[Firebase Cloud Functions] Admin already initialized or init warning:", formatSafeErrorForLog(e));
    }
}
exports.NAMED_FIRESTORE_DATABASE_ID = (process.env.FIRESTORE_DATABASE_ID && process.env.FIRESTORE_DATABASE_ID.trim()) ||
    "ai-studio-ifprachadosperdi-d3034e26-954c-413d-8c6d-f7e508afe8b1";
/**
 * Resolves the named Firestore database used by Localiza+ instead of silently defaulting to (default).
 * If FIRESTORE_DATABASE_ID is explicitly set to "(default)", honors that explicit configuration.
 * On failure to obtain the named database, fails explicitly instead of silently falling back to (default).
 */
function getTargetFirestore(deps = {}) {
    const configuredDbId = deps.databaseIdOverride !== undefined
        ? deps.databaseIdOverride.trim()
        : (process.env.FIRESTORE_DATABASE_ID || "").trim();
    const resolveDb = deps.getFirestoreFn ?? ((id) => (id ? (0, firestore_2.getFirestore)(id) : (0, firestore_2.getFirestore)()));
    if (configuredDbId === "(default)") {
        return resolveDb();
    }
    const targetDbId = configuredDbId || exports.NAMED_FIRESTORE_DATABASE_ID;
    try {
        return resolveDb(targetDbId);
    }
    catch (err) {
        logger.error(`[Firebase Cloud Functions] Falha explícita ao inicializar o banco Firestore nomeado "${targetDbId}". Fallback silencioso para "(default)" desabilitado.`, {
            targetDatabaseId: targetDbId,
            ...formatSafeErrorForLog(err),
        });
        throw new Error(`FIRESTORE_NAMED_DB_INIT_FAILED: não foi possível inicializar o banco Firestore nomeado "${targetDbId}".`);
    }
}
/**
 * Restricted CORS allowlist aligned with api/_lib/corsPolicy.ts.
 * NOTE: CORS is defense-in-depth for browsers only and is NEVER treated as authentication.
 */
exports.TRUSTED_FUNCTION_CORS_ORIGINS = [
    "https://localizamais.pclp.com.br",
    "https://www.localizamais.pclp.com.br",
    "https://localiza-plus-ifpr.vercel.app",
    /^https:\/\/localiza-plus-ifpr-[a-z0-9-]+\.vercel\.app$/i,
    /^https:\/\/ais-(?:dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i,
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
];
const SIMPLE_EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DEFAULT_ROOT_ADMIN_EMAIL = "paulocauan39@gmail.com";
function stripHeaderControls(value, maxLen) {
    if (value === null || value === undefined)
        return "";
    return String(value).replace(/[\r\n\0]+/g, " ").trim().slice(0, maxLen);
}
function extractTimestampMsForStanding(val) {
    if (!val || typeof val !== "object" || Array.isArray(val) || val instanceof Date) {
        return null;
    }
    const c = val;
    try {
        if (typeof c.toMillis === "function") {
            const ms = c.toMillis();
            return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? ms : null;
        }
        if (typeof c.toDate === "function") {
            const d = c.toDate();
            if (d instanceof Date) {
                const ms = d.getTime();
                return Number.isFinite(ms) && ms > 0 ? ms : null;
            }
            return null;
        }
        const sec = typeof c.seconds === "number" && Number.isFinite(c.seconds)
            ? c.seconds
            : typeof c._seconds === "number" && Number.isFinite(c._seconds)
                ? c._seconds
                : null;
        if (sec !== null) {
            const rawNanos = typeof c.seconds === "number" ? c.nanoseconds : c._nanoseconds;
            if (rawNanos !== undefined && (typeof rawNanos !== "number" || !Number.isFinite(rawNanos))) {
                return null;
            }
            const ms = sec * 1000 + Math.floor((rawNanos ?? 0) / 1_000_000);
            return Number.isFinite(ms) && ms > 0 ? ms : null;
        }
    }
    catch {
        return null;
    }
    return null;
}
function isUserStandingBlocked(udata) {
    if (!udata || typeof udata !== "object")
        return false;
    if (udata.active === false)
        return true;
    const hasStatusKey = Object.prototype.hasOwnProperty.call(udata, "status") && udata.status !== undefined;
    if (hasStatusKey && udata.status !== "active" && udata.status !== "suspended") {
        return true;
    }
    const effectiveStatus = hasStatusKey ? String(udata.status) : "active";
    const nowMs = Date.now();
    const checkDeadline = (field) => {
        if (!Object.prototype.hasOwnProperty.call(udata, field) || udata[field] === undefined) {
            return { isValid: false, isInvalid: false, isActive: false, isExpired: false };
        }
        const ms = extractTimestampMsForStanding(udata[field]);
        if (ms === null) {
            return { isValid: false, isInvalid: true, isActive: false, isExpired: false };
        }
        return { isValid: true, isInvalid: false, isActive: ms > nowMs, isExpired: ms <= nowMs };
    };
    const blockEval = checkDeadline("blockExpiresAt");
    const suspendedEval = checkDeadline("suspendedUntil");
    if (blockEval.isInvalid || suspendedEval.isInvalid)
        return true;
    if (blockEval.isActive || suspendedEval.isActive)
        return true;
    if (effectiveStatus === "suspended") {
        return !(suspendedEval.isValid && suspendedEval.isExpired);
    }
    return false;
}
/**
 * Verifies Firebase ID Token cryptographically and resolves RBAC / standing
 * strictly from server-side Firestore (/users and /role_assignments) and pinned Root Admin env vars.
 * Never trusts client-supplied role/admin/UID parameters or unverified claims.
 */
async function verifyCloudFunctionCaller(req, deps = {}) {
    const rawHeader = req?.headers?.authorization || req?.headers?.Authorization;
    if (!rawHeader || typeof rawHeader !== "string" || !rawHeader.startsWith("Bearer ")) {
        return {
            ok: false,
            statusCode: 401,
            code: "UNAUTHENTICATED",
            error: "Autenticação obrigatória. Forneça um token Bearer válido.",
        };
    }
    const token = rawHeader.slice("Bearer ".length).trim();
    if (!token) {
        return {
            ok: false,
            statusCode: 401,
            code: "TOKEN_MISSING",
            error: "Token de autenticação não informado.",
        };
    }
    let decoded;
    try {
        const verifyFn = deps.verifyIdToken ?? ((t) => (0, auth_1.getAuth)().verifyIdToken(t));
        decoded = await verifyFn(token);
    }
    catch (err) {
        logger.warn("[CloudFunction Auth] Falha na validação de token Bearer:", formatSafeErrorForLog(err));
        return {
            ok: false,
            statusCode: 401,
            code: "INVALID_TOKEN",
            error: "Token de autenticação inválido ou expirado.",
        };
    }
    if (!decoded?.uid) {
        return {
            ok: false,
            statusCode: 401,
            code: "INVALID_IDENTITY",
            error: "Identidade do usuário não validada.",
        };
    }
    const configuredRootEmail = (process.env.ROOT_ADMIN_EMAIL ?? DEFAULT_ROOT_ADMIN_EMAIL).trim().toLowerCase();
    const configuredRootUid = (process.env.ROOT_ADMIN_UID || "").trim();
    const callerEmail = String(decoded.email || "").trim().toLowerCase();
    const emailVerified = decoded.email_verified === true;
    const isRoot = Boolean(configuredRootEmail) &&
        Boolean(configuredRootUid) &&
        callerEmail === configuredRootEmail &&
        emailVerified &&
        decoded.uid === configuredRootUid;
    const db = deps.db ?? getTargetFirestore();
    let isAdmin = false;
    let isBlocked = false;
    let dbRole;
    let approvalStatus;
    try {
        const uDoc = await db.collection("users").doc(decoded.uid).get();
        const uData = uDoc?.exists ? uDoc.data() || {} : {};
        isBlocked = isUserStandingBlocked(uData);
        dbRole = typeof uData.role === "string" ? uData.role.trim().toUpperCase() : undefined;
        approvalStatus =
            typeof uData.approvalStatus === "string" ? uData.approvalStatus.trim().toUpperCase() : undefined;
        let hasAdminAssignment = false;
        try {
            const assignDoc = await db.collection("role_assignments").doc(decoded.uid).get();
            if (assignDoc?.exists) {
                const aData = assignDoc.data() || {};
                if (aData.targetUserId === decoded.uid &&
                    aData.active === true &&
                    aData.assignedRole === "ADMIN" &&
                    aData.approvalStatus === "APROVADO") {
                    hasAdminAssignment = true;
                }
            }
        }
        catch {
            hasAdminAssignment = false;
        }
        if (isBlocked) {
            isAdmin = false;
        }
        else if (isRoot) {
            isAdmin = true;
            dbRole = "ADMIN";
        }
        else if (emailVerified && hasAdminAssignment) {
            isAdmin = true;
            dbRole = "ADMIN";
        }
    }
    catch (err) {
        logger.warn("[CloudFunction Auth] Falha ao consultar standing no Firestore:", formatSafeErrorForLog(err));
        if (isRoot) {
            isAdmin = true;
            dbRole = "ADMIN";
        }
        else {
            return {
                ok: false,
                statusCode: 503,
                code: "AUTH_BACKEND_UNAVAILABLE",
                error: "Não foi possível validar suas permissões no momento.",
            };
        }
    }
    if (isBlocked) {
        return {
            ok: false,
            statusCode: 403,
            code: "ACCOUNT_BLOCKED",
            error: "Conta suspensa, bloqueada ou desativada.",
        };
    }
    const safeNonAdminRole = dbRole && dbRole !== "ADMIN" && (dbRole !== "SERVIDOR" || (approvalStatus === "APROVADO" && emailVerified))
        ? dbRole
        : "ALUNO";
    return {
        ok: true,
        caller: {
            uid: decoded.uid,
            email: callerEmail,
            emailVerified,
            isAdmin,
            isRoot,
            isBlocked: false,
            role: isAdmin ? "ADMIN" : safeNonAdminRole,
        },
    };
}
// Re-export all formatting, embed, and sender utilities
__exportStar(require("./discordEmbedHelper"), exports);
__exportStar(require("./utils/discord"), exports);
var discordHelper_1 = require("./utils/discordHelper");
Object.defineProperty(exports, "formatItemToDiscordEmbed", { enumerable: true, get: function () { return discordHelper_1.formatItemToDiscordEmbed; } });
Object.defineProperty(exports, "getStatusColor", { enumerable: true, get: function () { return discordHelper_1.getStatusColor; } });
Object.defineProperty(exports, "getStatusLabel", { enumerable: true, get: function () { return discordHelper_1.getStatusLabel; } });
Object.defineProperty(exports, "getCategoryMeta", { enumerable: true, get: function () { return discordHelper_1.getCategoryMeta; } });
Object.defineProperty(exports, "STATUS_COLORS", { enumerable: true, get: function () { return discordHelper_1.STATUS_COLORS; } });
Object.defineProperty(exports, "STATUS_LABELS", { enumerable: true, get: function () { return discordHelper_1.STATUS_LABELS; } });
Object.defineProperty(exports, "CATEGORY_MAP", { enumerable: true, get: function () { return discordHelper_1.CATEGORY_MAP; } });
/**
 * Sanitizes and formats email for privacy if masking is enabled (e.g., j***o@estudante.ifpr.edu.br).
 */
function sanitizeEmailForPrivacy(email, mask = false) {
    const trimmed = String(email || "").trim();
    if (!trimmed)
        return "Não informado";
    if (!mask)
        return (0, discordEmbedHelper_1.sanitizePii)(trimmed);
    const parts = trimmed.split("@");
    if (parts.length !== 2)
        return (0, discordEmbedHelper_1.sanitizePii)(trimmed);
    const [local, domain] = parts;
    if (local.length <= 2) {
        return `${local[0]}*@${domain}`;
    }
    const maskedLocal = `${local[0]}${"*".repeat(Math.max(1, local.length - 2))}${local[local.length - 1]}`;
    return `${maskedLocal}@${domain}`;
}
/**
 * Sanitizes sender display name for Discord privacy when masking is enabled.
 */
function sanitizeSenderNameForPrivacy(name, mask = true) {
    const trimmed = (0, discordEmbedHelper_1.sanitizePii)(String(name || "").replace(/\s+/g, " ").trim());
    if (!trimmed)
        return "Não informado";
    if (!mask)
        return trimmed.substring(0, 100);
    const parts = trimmed.split(" ").filter(Boolean);
    if (parts.length === 1) {
        const word = parts[0];
        return (word.length <= 2 ? `${word[0]}*` : `${word[0]}${"*".repeat(Math.min(5, word.length - 1))}`).substring(0, 100);
    }
    const first = parts[0];
    const restInitials = parts
        .slice(1, 3)
        .map((p) => `${p[0].toUpperCase()}.`)
        .join(" ");
    return `${first} ${restInitials}`.trim().substring(0, 100);
}
/**
 * Formats a feedback ticket into a structured, color-coded Discord Embed
 * adhering to Discord embed limits, professional typography, and user privacy standards.
 */
function formatDiscordFeedbackEmbed(ticket, options = {}) {
    const { maskEmail = true, maskName = true, includeDiagnostics = true } = options;
    const categoryConfig = {
        BUG_REPORT: {
            label: "Relato de Bug / Erro no Sistema",
            color: 0xef4444, // Red
            emoji: "🐛",
            badge: "Problema Técnico",
        },
        FEEDBACK: {
            label: "Sugestão ou Melhoria",
            color: 0xf59e0b, // Amber
            emoji: "💡",
            badge: "Melhoria de Usabilidade",
        },
        BELONGING_QUERY: {
            label: "Dúvida sobre Pertence / Retirada",
            color: 0x3b82f6, // Blue
            emoji: "🔍",
            badge: "Atendimento de Itens",
        },
        OTHER: {
            label: "Elogio ou Outro Assunto",
            color: 0x10b981, // Emerald Green
            emoji: "💬",
            badge: "Geral / Elogio",
        },
    };
    const cat = categoryConfig[ticket.category] || {
        label: ticket.category || "Feedback Geral",
        color: 0x6366f1, // Indigo
        emoji: "📝",
        badge: "Geral",
    };
    const rawPriority = (ticket.priority || "MEDIA").toUpperCase();
    let priorityLabel = "🟡 Média";
    if (rawPriority === "ALTA" || rawPriority === "HIGH" || rawPriority === "CRITICAL") {
        priorityLabel = "🔴 Alta (Urgente)";
    }
    else if (rawPriority === "BAIXA" || rawPriority === "LOW") {
        priorityLabel = "🟢 Baixa (Rotina)";
    }
    let dateFormatted = ticket.timestamp;
    try {
        dateFormatted = new Date(ticket.timestamp).toLocaleString("pt-BR", {
            timeZone: "America/Sao_Paulo",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
        });
    }
    catch {
        dateFormatted = ticket.timestamp;
    }
    const sanitizedName = sanitizeSenderNameForPrivacy(ticket.name, maskName);
    const displayEmail = sanitizeEmailForPrivacy(ticket.email, maskEmail);
    const sanitizedSubject = (0, discordEmbedHelper_1.sanitizePii)(String(ticket.subject || "Sem assunto").trim()).substring(0, 200);
    const sanitizedMessage = (0, discordEmbedHelper_1.sanitizePii)(String(ticket.message || "Nenhuma mensagem fornecida.").trim()).substring(0, 3900);
    const sanitizedProtocol = String(ticket.protocol || "N/A").trim().substring(0, 60);
    const fields = [
        {
            name: "👤 Remetente",
            value: sanitizedName,
            inline: true,
        },
        {
            name: "📧 E-mail de Contato",
            value: displayEmail,
            inline: true,
        },
        {
            name: "⚡ Nível de Prioridade",
            value: priorityLabel,
            inline: true,
        },
        {
            name: "🏷️ Tipo de Atendimento",
            value: `${cat.emoji} ${cat.label}`,
            inline: true,
        },
        {
            name: "📋 Número de Protocolo",
            value: `\`${sanitizedProtocol}\``,
            inline: true,
        },
        {
            name: "🕒 Data do Registro (BRT)",
            value: dateFormatted,
            inline: true,
        },
    ];
    if (includeDiagnostics && ticket.clientDiagnostics && typeof ticket.clientDiagnostics === "object") {
        const diag = ticket.clientDiagnostics;
        const diagItems = [];
        if (diag.screen && typeof diag.screen === "string") {
            diagItems.push(`🖥️ Tela: ${String(diag.screen).replace(/[<>]/g, "").substring(0, 30)}`);
        }
        if (diag.currentPath && typeof diag.currentPath === "string") {
            diagItems.push(`📍 Rota: \`${String(diag.currentPath).replace(/[`<>]/g, "").substring(0, 60)}\``);
        }
        if (typeof diag.online === "boolean") {
            diagItems.push(`📶 Conexão: ${diag.online ? "🟢 Online" : "🔴 Offline"}`);
        }
        if (diag.language && typeof diag.language === "string") {
            diagItems.push(`🌐 Idioma: ${String(diag.language).substring(0, 10)}`);
        }
        if (diagItems.length > 0) {
            fields.push({
                name: "🛠️ Diagnóstico Técnico da Sessão",
                value: diagItems.join(" • ").substring(0, 1024),
                inline: false,
            });
        }
    }
    const embedTitle = `${cat.emoji} [${cat.badge}] ${sanitizedSubject}`.substring(0, 256);
    return {
        username: "IFPR Achados e Perdidos • Feedback",
        embeds: [
            {
                title: embedTitle,
                description: sanitizedMessage,
                color: cat.color,
                fields,
                footer: {
                    text: "IFPR Campus Ivaiporã • Central de Atendimento & Feedback (dados completos via protocolo interno/SMTP)",
                },
                timestamp: ticket.timestamp,
            },
        ],
    };
}
/**
 * Retrieves the Discord Webhook URL for Feedback using the centralized resolver.
 */
function getDiscordFeedbackWebhookUrl() {
    return (0, discord_1.getDiscordWebhookUrl)("feedback");
}
/**
 * Dispatches feedback payload to Discord using the centralized common sender.
 */
async function sendFeedbackToDiscord(ticket, options) {
    const payload = formatDiscordFeedbackEmbed(ticket, options);
    const result = await (0, discord_1.sendDiscordWebhook)("feedback", payload, {
        source: "feedback",
        entityId: ticket.protocol,
        entityTitle: ticket.subject,
    });
    return result.success;
}
/**
 * Legacy Cloud Function ticket recorder.
 * IMPORTANT: Cloud Functions do NOT hold an SMTP transport in this project.
 * Never record fake status "DISPATCHED" or claim an email was sent when no SMTP dispatch occurred.
 */
async function triggerEmailService(feedback, protocol, timestamp, dbOverride) {
    const destinationEmail = "localizamais0@gmail.com";
    const emailSubject = `[${protocol}] ${String(feedback.subject).trim().substring(0, 150)}`;
    const emailRecord = {
        protocol,
        recipient: destinationEmail,
        senderName: String(feedback.name).trim().substring(0, 100),
        senderEmail: String(feedback.email).trim().substring(0, 120),
        category: String(feedback.category || "FEEDBACK"),
        subject: emailSubject,
        body: String(feedback.message).trim().substring(0, 4000),
        priority: feedback.priority || "NORMAL",
        timestamp,
        clientDiagnostics: feedback.clientDiagnostics,
        status: "NOVO",
        smtpDispatched: false,
        emailDeliveryStatus: "PENDING_SMTP_CONFIG",
        deliveryNote: "Cloud Function legada sem transporte SMTP configurado; ticket registrado sem envio real de e-mail por esta função.",
    };
    logger.info(`[Legacy Feedback Ticket Recorded - No SMTP] Protocol: ${protocol} | From: ${sanitizeEmailForPrivacy(emailRecord.senderEmail, true)} | To: ${destinationEmail}`);
    let ticketPersisted = false;
    try {
        const db = dbOverride || getTargetFirestore();
        await db.collection("support_tickets").doc(`ticket_${protocol}`).set({
            ...emailRecord,
            id: `ticket_${protocol}`,
            createdAt: timestamp,
        }, { merge: true });
        ticketPersisted = true;
    }
    catch (dbErr) {
        logger.warn("[Legacy Email Service Warning] Failed to log ticket to Firestore:", {
            protocol,
            ...formatSafeErrorForLog(dbErr),
        });
    }
    return {
        success: false,
        emailSent: false,
        smtpDispatched: false,
        smtpStatus: "PENDING_SMTP_CONFIG",
        ticketPersisted,
        protocol,
        destinationEmail,
        emailSubject,
        message: "Ticket registrado pela Cloud Function legada sem transporte SMTP configurado. Utilize /api/support/send-feedback para despacho via SMTP + Discord.",
    };
}
/**
 * Helper function consumed by feedback triggers
 */
async function notifyFeedback(feedback, deps) {
    const protocol = `IFPR-SUP-${Date.now().toString(36).toUpperCase()}`;
    const timestamp = new Date().toISOString();
    const emailResult = await triggerEmailService(feedback, protocol, timestamp, deps?.db);
    let discordDispatched = false;
    try {
        const discordSender = deps?.sendDiscordFn || sendFeedbackToDiscord;
        discordDispatched = await discordSender({
            protocol,
            name: String(feedback.name || "").trim(),
            email: String(feedback.email || "").trim(),
            category: String(feedback.category || "FEEDBACK"),
            subject: String(feedback.subject || "").trim(),
            message: String(feedback.message || "").trim(),
            priority: String(feedback.priority || "MEDIA"),
            timestamp,
            clientDiagnostics: feedback.clientDiagnostics,
        });
    }
    catch (discordError) {
        logger.error("[notifyFeedback] Discord dispatch error:", {
            protocol,
            ...formatSafeErrorForLog(discordError),
        });
        discordDispatched = false;
    }
    const deliveryOutcome = discordDispatched ? "PARTIAL" : "FAILED";
    return {
        success: discordDispatched,
        deliveryOutcome,
        protocol,
        timestamp,
        smtpDispatched: false,
        smtpStatus: "PENDING_SMTP_CONFIG",
        discordDispatched,
        emailResult,
    };
}
async function handleSendFeedbackRequest(req, deps = {}) {
    if (req.method !== "POST") {
        return {
            statusCode: 405,
            payload: { success: false, error: "Method not allowed. Use POST." },
        };
    }
    const auth = await verifyCloudFunctionCaller(req, deps);
    if (!auth.ok) {
        const failure = auth;
        return {
            statusCode: failure.statusCode,
            payload: { success: false, error: failure.error, code: failure.code },
        };
    }
    try {
        const body = req.body && typeof req.body === "object" ? req.body : {};
        const name = stripHeaderControls(body.name, 100);
        const email = stripHeaderControls(body.email, 120);
        const subject = stripHeaderControls(body.subject, 150);
        const message = String(body.message || "").trim().slice(0, 4000);
        const category = stripHeaderControls(body.category || "FEEDBACK", 60) || "FEEDBACK";
        const priority = stripHeaderControls(body.priority || "MEDIA", 30) || "MEDIA";
        if (!name || !email || !subject || !message) {
            return {
                statusCode: 400,
                payload: {
                    success: false,
                    error: "Por favor, preencha todos os campos obrigatórios: nome, e-mail, assunto e descrição da mensagem.",
                },
            };
        }
        if (!SIMPLE_EMAIL_PATTERN.test(email)) {
            return {
                statusCode: 400,
                payload: {
                    success: false,
                    code: "INVALID_EMAIL",
                    error: "Informe um endereço de e-mail válido.",
                },
            };
        }
        const feedback = {
            name,
            email,
            category,
            subject,
            message,
            priority,
            clientDiagnostics: body.clientDiagnostics,
        };
        const notifyFn = deps.notifyFeedbackFn ?? ((fb) => notifyFeedback(fb, { db: deps.db }));
        const result = await notifyFn(feedback);
        const statusCode = result.success ? 200 : 503;
        return {
            statusCode,
            payload: {
                success: result.success,
                deliveryOutcome: result.deliveryOutcome,
                protocol: result.protocol,
                message: result.discordDispatched
                    ? "Relato enviado ao Discord, mas esta Cloud Function legada não possui transporte SMTP configurado."
                    : "Não foi possível enviar o relato: Cloud Function legada sem SMTP configurado e falha/ausência do webhook Discord.",
                timestamp: result.timestamp,
                destinationEmail: result.emailResult.destinationEmail,
                emailSubject: result.emailResult.emailSubject,
                smtpDispatched: false,
                smtpStatus: result.smtpStatus,
                discordDispatched: result.discordDispatched,
                ticketPersisted: Boolean(result.emailResult.ticketPersisted),
            },
        };
    }
    catch (error) {
        logger.error("[sendFeedback Cloud Function Error]", formatSafeErrorForLog(error));
        return {
            statusCode: 500,
            payload: {
                success: false,
                code: "INTERNAL_ERROR",
                error: "Erro interno ao processar feedback.",
            },
        };
    }
}
/**
 * Firebase Cloud Function: sendFeedback (Legacy HTTP endpoint hardened with auth & restricted CORS)
 */
exports.sendFeedback = (0, https_1.onRequest)({ cors: exports.TRUSTED_FUNCTION_CORS_ORIGINS }, async (req, res) => {
    const result = await handleSendFeedbackRequest(req);
    res.status(result.statusCode).json(result.payload);
});
/**
 * Helper wrappers maintaining full backward compatibility
 */
function getDiscordNovosAchadosWebhookUrl() {
    return (0, discord_1.getDiscordWebhookUrl)("novos_achados");
}
function formatNovosAchadosDiscordEmbed(item) {
    return (0, discordEmbedHelper_1.buildNovosAchadosEmbed)(item);
}
async function sendNovoAchadoToDiscord(item) {
    return (0, discord_1.dispatchFoundItemWebhook)(item);
}
function getDiscordNovasPerdasWebhookUrl() {
    return (0, discord_1.getDiscordWebhookUrl)("novas_perdas");
}
function formatNovasPerdasDiscordEmbed(item) {
    return (0, discordEmbedHelper_1.buildNovasPerdasEmbed)(item);
}
async function sendNovaPerdaToDiscord(item) {
    return (0, discord_1.dispatchLostItemWebhook)(item);
}
async function handleNotifyItemWebhookRequest(req, kind, deps = {}) {
    const isLost = kind === "PERDIDO";
    const channelLabel = isLost ? "#novas-perdas" : "#novos-achados";
    const logName = isLost ? "notifyNovaPerda" : "notifyNewFound";
    if (req.method !== "POST") {
        return {
            statusCode: 405,
            payload: { success: false, error: "Method not allowed. Use POST." },
        };
    }
    const auth = await verifyCloudFunctionCaller(req, deps);
    if (!auth.ok) {
        const failure = auth;
        return {
            statusCode: failure.statusCode,
            payload: { success: false, error: failure.error, code: failure.code },
        };
    }
    try {
        const body = req.body && typeof req.body === "object" ? req.body : {};
        const rawItem = body.item && typeof body.item === "object" ? body.item : body;
        const rawItemId = typeof rawItem?.id === "string" ? rawItem.id : typeof body.itemId === "string" ? body.itemId : "";
        const cleanItemId = rawItemId.trim();
        if (!cleanItemId || cleanItemId.length > 128) {
            return {
                statusCode: 400,
                payload: {
                    success: false,
                    code: "INVALID_ITEM_ID",
                    error: "Identificador do item (id) ausente ou inválido.",
                },
            };
        }
        const db = deps.db ?? getTargetFirestore();
        const docRef = db.collection("items").doc(cleanItemId);
        const docSnap = await docRef.get();
        if (!docSnap?.exists) {
            return {
                statusCode: 404,
                payload: {
                    success: false,
                    code: "ITEM_NOT_FOUND",
                    error: "Ocorrência não encontrada no banco de dados.",
                },
            };
        }
        const dbItem = (docSnap.data() || {});
        const isAuthor = Boolean(dbItem.registeredByUserId && dbItem.registeredByUserId === auth.caller.uid);
        const isStaffOrAdmin = auth.caller.isAdmin || auth.caller.role === "SERVIDOR";
        if (!isAuthor && !isStaffOrAdmin) {
            return {
                statusCode: 403,
                payload: {
                    success: false,
                    code: "FORBIDDEN_NOT_AUTHORIZED",
                    error: "Acesso negado. Apenas o autor do cadastro ou servidores/administradores podem notificar este item.",
                },
            };
        }
        const normalizedType = String(dbItem.type || "").toUpperCase().trim();
        const expectedMatch = isLost
            ? normalizedType === "PERDIDO" || normalizedType === "PERDA"
            : normalizedType === "ENCONTRADO" || normalizedType === "ACHADO";
        if (!expectedMatch) {
            return {
                statusCode: 400,
                payload: {
                    success: false,
                    code: "ITEM_TYPE_MISMATCH",
                    error: `Ocorrência não corresponde ao canal ${channelLabel}.`,
                },
            };
        }
        if (dbItem.discordNotified === true) {
            return {
                statusCode: 200,
                payload: {
                    success: true,
                    itemId: cleanItemId,
                    alreadyNotified: true,
                    message: `Item já notificado anteriormente no canal ${channelLabel}.`,
                },
            };
        }
        const dispatch = deps.dispatchFn ?? (isLost ? discord_1.dispatchLostItemWebhook : discord_1.dispatchFoundItemWebhook);
        const result = await dispatch({
            ...dbItem,
            id: cleanItemId,
            type: kind,
        });
        if (result.success) {
            await docRef
                .update({
                discordNotified: true,
                discordNotifiedAt: new Date().toISOString(),
            })
                .catch(() => { });
        }
        return {
            statusCode: 200,
            payload: {
                success: true,
                itemId: cleanItemId,
                dispatched: result.success,
                status: result.status,
                message: result.success
                    ? `Notificação despachada com sucesso para o canal ${channelLabel}.`
                    : "Webhook não configurado ou retorno com aviso.",
            },
        };
    }
    catch (error) {
        logger.error(`[${logName} Cloud Function Error]`, formatSafeErrorForLog(error));
        return {
            statusCode: 500,
            payload: {
                success: false,
                code: "INTERNAL_ERROR",
                error: "Erro interno ao processar notificação.",
            },
        };
    }
}
/**
 * Helper / Cloud Function HTTPS endpoint: notifyNewFound / notifyNovoAchado
 */
exports.notifyNewFound = (0, https_1.onRequest)({ cors: exports.TRUSTED_FUNCTION_CORS_ORIGINS }, async (req, res) => {
    const result = await handleNotifyItemWebhookRequest(req, "ENCONTRADO");
    res.status(result.statusCode).json(result.payload);
});
exports.notifyNovoAchado = exports.notifyNewFound;
/**
 * Cloud Function HTTPS endpoint: notifyNovaPerda
 */
exports.notifyNovaPerda = (0, https_1.onRequest)({ cors: exports.TRUSTED_FUNCTION_CORS_ORIGINS }, async (req, res) => {
    const result = await handleNotifyItemWebhookRequest(req, "PERDIDO");
    res.status(result.statusCode).json(result.payload);
});
// ============================================================================
// FIRESTORE TRIGGERS USING CENTRALIZED COMMON DISCORD DISPATCHER
// ============================================================================
/**
 * Unified Cloud Function Firestore Trigger: onItemCreated
 * Centralized trigger on 'items/{itemId}' with strict, mutually-exclusive type checking.
 * Ensures that only the corresponding Discord webhook is dispatched:
 *  - 'ENCONTRADO' or 'ACHADO' -> '#novos-achados'
 *  - 'PERDIDO' or 'PERDA'       -> '#novas-perdas'
 *  - Any other or undefined    -> Safely ignored with explicit warning log
 */
exports.onItemCreated = (0, firestore_1.onDocumentCreated)({ document: "items/{itemId}", database: exports.NAMED_FIRESTORE_DATABASE_ID }, async (event) => {
    const data = event.data?.data();
    const itemId = event.params.itemId;
    if (!data) {
        logger.warn(`[onItemCreated] Documento vazio em 'items/${itemId}'. Ignorado.`);
        return;
    }
    await (0, discord_1.executeFirestoreTriggerSafely)("onItemCreated", `items/${itemId}`, async () => {
        const rawType = String(data.type || "").toUpperCase().trim();
        if (rawType === "ENCONTRADO" || rawType === "ACHADO") {
            logger.info(`[onItemCreated] Roteando item #${itemId} com tipo "${rawType}" para #novos-achados.`);
            await (0, discord_1.dispatchFoundItemWebhook)({
                ...data,
                id: data.id || itemId,
                type: "ENCONTRADO",
            });
            return;
        }
        if (rawType === "PERDIDO" || rawType === "PERDA") {
            logger.info(`[onItemCreated] Roteando item #${itemId} com tipo "${rawType}" para #novas-perdas.`);
            await (0, discord_1.dispatchLostItemWebhook)({
                ...data,
                id: data.id || itemId,
                type: "PERDIDO",
            });
            return;
        }
        logger.warn(`[onItemCreated] Item #${itemId} possui tipo não reconhecido ("${data.type}"). Nenhum webhook foi despachado.`);
    });
});
/**
 * Backward compatibility aliases for onItemCreated
 */
exports.onNovoAchadoCreated = exports.onItemCreated;
exports.onNovaPerdaCreated = exports.onItemCreated;
/**
 * Cloud Function Firestore Trigger: onNewFoundItemCreated
 * Triggers automatically whenever a new document is created in the legacy 'found_items' collection
 */
exports.onNewFoundItemCreated = (0, firestore_1.onDocumentCreated)({ document: "found_items/{itemId}", database: exports.NAMED_FIRESTORE_DATABASE_ID }, async (event) => {
    const data = event.data?.data();
    const itemId = event.params.itemId;
    if (!data) {
        logger.warn(`[onNewFoundItemCreated] Event triggered for document 'found_items/${itemId}', but snapshot contains no data.`);
        return;
    }
    await (0, discord_1.executeFirestoreTriggerSafely)("onNewFoundItemCreated", `found_items/${itemId}`, async () => {
        logger.info(`[onNewFoundItemCreated] Novo registro detectado em 'found_items/${itemId}'.`);
        await (0, discord_1.dispatchFoundItemWebhook)({
            ...data,
            id: data.id || itemId,
            type: "ENCONTRADO",
        });
    });
});
/**
 * Cloud Function Firestore Trigger: onNewLostItemCreated
 * Triggers automatically whenever a new document is created in the legacy 'lost_items' collection
 */
exports.onNewLostItemCreated = (0, firestore_1.onDocumentCreated)({ document: "lost_items/{itemId}", database: exports.NAMED_FIRESTORE_DATABASE_ID }, async (event) => {
    const data = event.data?.data();
    const itemId = event.params.itemId;
    if (!data) {
        logger.warn(`[onNewLostItemCreated] Event triggered for document 'lost_items/${itemId}', but snapshot contains no data.`);
        return;
    }
    await (0, discord_1.executeFirestoreTriggerSafely)("onNewLostItemCreated", `lost_items/${itemId}`, async () => {
        logger.info(`[onNewLostItemCreated] Novo registro detectado em 'lost_items/${itemId}'.`);
        await (0, discord_1.dispatchLostItemWebhook)({
            ...data,
            id: data.id || itemId,
            type: "PERDIDO",
        });
    });
});
/**
 * Cloud Function Firestore Trigger: notifyNewLoss
 * Triggers automatically whenever a new document is created in the legacy 'perdas' collection
 */
exports.notifyNewLoss = (0, firestore_1.onDocumentCreated)({ document: "perdas/{lossId}", database: exports.NAMED_FIRESTORE_DATABASE_ID }, async (event) => {
    const data = event.data?.data();
    const lossId = event.params.lossId;
    if (!data) {
        logger.warn(`[notifyNewLoss] Document 'perdas/${lossId}' was created without data.`);
        return;
    }
    await (0, discord_1.executeFirestoreTriggerSafely)("notifyNewLoss", `perdas/${lossId}`, async () => {
        logger.info(`[notifyNewLoss] Novo registro de perda detectado na coleção 'perdas/${lossId}'.`);
        await (0, discord_1.dispatchLostItemWebhook)({
            ...data,
            id: data.id || data.qrCodeId || data.protocolNumber || lossId,
            type: "PERDIDO",
        });
    });
});
/**
 * Core handler for legacy item-returned audit logging without fabricating DELIVERED email status
 * and preventing duplicate records when backend API (/api/items/register-return or
 * /api/automation/notify-item-returned) has already handled the return notification.
 */
async function handleLegacyItemReturnedRecord(params) {
    const { itemId, beforeData, afterData } = params;
    if (!beforeData || !afterData) {
        return { skipped: true, reason: "EMPTY_SNAPSHOT" };
    }
    const prevStatus = String(beforeData.status || "").toUpperCase().trim();
    const nextStatus = String(afterData.status || "").toUpperCase().trim();
    if (prevStatus === "DEVOLVIDO" || nextStatus !== "DEVOLVIDO") {
        return { skipped: true, reason: "NOT_RETURN_TRANSITION" };
    }
    // Prevent duplicating notifications already managed by the authoritative Express/Vercel backend
    if (afterData.returnEmailNotified === true || afterData.devolutionNotified === true) {
        logger.info(`[onItemReturned] Item #${itemId} já notificado pelo fluxo autoritativo do backend. Registro duplicado evitado.`);
        return { skipped: true, reason: "ALREADY_HANDLED_BY_BACKEND" };
    }
    const db = params.db || getTargetFirestore();
    try {
        const authoritativeEmailSnap = await db
            .collection("email_notifications")
            .doc(`email_auto_${itemId}_ITEM_RETURNED`)
            .get();
        if (authoritativeEmailSnap?.exists) {
            logger.info(`[onItemReturned] Registro autoritativo email_auto_${itemId}_ITEM_RETURNED já existe. Registro legado duplicado evitado.`);
            return { skipped: true, reason: "AUTHORITATIVE_NOTIFICATION_EXISTS" };
        }
    }
    catch (checkErr) {
        logger.warn("[onItemReturned] Aviso ao verificar registro autoritativo existente:", {
            itemId,
            ...formatSafeErrorForLog(checkErr),
        });
    }
    const recipientEmail = afterData.registeredByUserEmail || afterData.contactInfo || "localizamais0@gmail.com";
    const recipientName = afterData.registeredByName || "Estudante / Servidor IFPR";
    const itemTitle = afterData.title || "Objeto";
    const returnDate = afterData.resolutionDate || new Date().toISOString();
    const qrCode = afterData.qrCodeId || itemId;
    const emailSubject = `🎉 Seu objeto "${itemTitle}" foi devolvido com sucesso! - IFPR Achados e Perdidos`;
    const emailBody = `Olá, ${recipientName}!\n\n` +
        `Temos uma ótima notícia! O item "${itemTitle}" (Código QR: ${qrCode}), cadastrado por você no sistema de Achados e Perdidos do IFPR Campus Ivaiporã, foi oficialmente registrado como DEVOLVIDO.\n\n` +
        `Detalhes da Tramitação:\n` +
        `- Item: ${itemTitle}\n` +
        `- Categoria: ${afterData.category || "Geral"}\n` +
        `- Local: ${afterData.location || "Campus Ivaiporã"}\n` +
        `- Data da Devolução: ${new Date(returnDate).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}\n\n` +
        `Agradecemos sua colaboração e compromisso com a comunidade acadêmica do Instituto Federal do Paraná!\n\n` +
        `Atenciosamente,\n` +
        `Equipe de Apoio ao Estudante (SEBAC) & Portaria\n` +
        `Instituto Federal do Paraná - Campus Ivaiporã`;
    const timestamp = new Date().toISOString();
    const notificationDocId = `legacy_fn_return_${itemId}`;
    // Never mark as DELIVERED because this legacy Cloud Function has no SMTP transport
    await db.collection("email_notifications").doc(notificationDocId).set({
        id: notificationDocId,
        itemId,
        itemTitle,
        recipientEmail,
        recipientName,
        subject: emailSubject,
        body: emailBody,
        type: "ITEM_RETURNED_CONFIRMATION",
        status: "PENDING_SMTP_CONFIG",
        emailSent: false,
        sentAt: null,
        deliveryNote: "Cloud Function legada onItemReturned sem transporte SMTP; nenhum e-mail foi enviado por este trigger.",
        createdAt: timestamp,
    }, { merge: true });
    logger.info(`[onItemReturned] Registro pendente (PENDING_SMTP_CONFIG, sem envio SMTP) gravado para ${sanitizeEmailForPrivacy(recipientEmail, true)}.`);
    return {
        skipped: false,
        notificationDocId,
        status: "PENDING_SMTP_CONFIG",
    };
}
/**
 * Cloud Function Firestore Trigger: onItemReturned (Legacy trigger preserved without fake DELIVERED status)
 */
exports.onItemReturned = (0, firestore_1.onDocumentUpdated)({ document: "items/{itemId}", database: exports.NAMED_FIRESTORE_DATABASE_ID }, async (event) => {
    const beforeData = event.data?.before?.data();
    const afterData = event.data?.after?.data();
    const itemId = event.params.itemId;
    if (!beforeData || !afterData) {
        logger.warn(`[onItemReturned] Snapshot vazio para 'items/${itemId}'.`);
        return;
    }
    try {
        await handleLegacyItemReturnedRecord({
            itemId,
            beforeData,
            afterData,
        });
    }
    catch (err) {
        logger.error("[onItemReturned] Erro ao gravar registro no Firestore.", {
            itemId,
            ...formatSafeErrorForLog(err),
        });
    }
});
async function handleSendItemReturnedEmailRequest(req, deps = {}) {
    if (req.method !== "POST") {
        return {
            statusCode: 405,
            payload: { success: false, error: "Method not allowed. Use POST." },
        };
    }
    const auth = await verifyCloudFunctionCaller(req, deps);
    if (!auth.ok) {
        const failure = auth;
        return {
            statusCode: failure.statusCode,
            payload: { success: false, error: failure.error, code: failure.code },
        };
    }
    if (!auth.caller.isAdmin && auth.caller.role !== "SERVIDOR") {
        return {
            statusCode: 403,
            payload: {
                success: false,
                code: "FORBIDDEN_STAFF_OR_ADMIN_REQUIRED",
                error: "Acesso negado. Apenas servidores ou administradores autorizados podem registrar notificações de devolução.",
            },
        };
    }
    try {
        const body = req.body && typeof req.body === "object" ? req.body : {};
        const itemId = typeof body.itemId === "string" ? body.itemId.trim() : "";
        const recipientEmail = stripHeaderControls(body.recipientEmail, 120);
        const recipientName = stripHeaderControls(body.recipientName, 100);
        const resolutionNotes = stripHeaderControls(body.resolutionNotes, 500);
        if (!itemId || itemId.length > 128 || !recipientEmail) {
            return {
                statusCode: 400,
                payload: {
                    success: false,
                    code: "MISSING_REQUIRED_FIELDS",
                    error: "Parâmetros obrigatórios ausentes ou inválidos (itemId, recipientEmail).",
                },
            };
        }
        if (!SIMPLE_EMAIL_PATTERN.test(recipientEmail)) {
            return {
                statusCode: 400,
                payload: {
                    success: false,
                    code: "INVALID_EMAIL",
                    error: "Endereço de e-mail do destinatário inválido.",
                },
            };
        }
        const db = deps.db ?? getTargetFirestore();
        const itemSnap = await db.collection("items").doc(itemId).get();
        if (!itemSnap?.exists) {
            return {
                statusCode: 404,
                payload: {
                    success: false,
                    code: "ITEM_NOT_FOUND",
                    error: "Item não encontrado no banco de dados.",
                },
            };
        }
        const dbItem = itemSnap.data() || {};
        const dbStatus = String(dbItem.status || "").toUpperCase().trim();
        if (dbStatus !== "DEVOLVIDO") {
            return {
                statusCode: 409,
                payload: {
                    success: false,
                    code: "ITEM_NOT_RETURNED",
                    error: "Notificação de devolução só pode ser registrada para itens oficialmente com status DEVOLVIDO.",
                },
            };
        }
        const itemTitle = stripHeaderControls(dbItem.title || "Objeto", 150) || "Objeto";
        const timestamp = new Date().toISOString();
        const emailSubject = `🎉 Seu objeto "${itemTitle}" foi devolvido com sucesso! - IFPR Achados e Perdidos`;
        const emailBody = `Olá, ${recipientName || "Estudante/Servidor"}!\n\n` +
            `Informamos que o seu pertence "${itemTitle}" (ID: ${itemId}) foi formalmente marcado como devolvido no Sistema de Achados e Perdidos do IFPR Campus Ivaiporã.\n\n` +
            (resolutionNotes ? `Observações da devolução: ${resolutionNotes}\n\n` : "") +
            `Agradecemos pela participação em nosso campus!\n\n` +
            `Atenciosamente,\n` +
            `SEBAC / Guarita - IFPR Campus Ivaiporã`;
        const docId = `legacy_manual_return_${itemId}`;
        await db.collection("email_notifications").doc(docId).set({
            id: docId,
            itemId,
            itemTitle,
            recipientEmail,
            recipientName: recipientName || "Usuário",
            subject: emailSubject,
            body: emailBody,
            type: "ITEM_RETURNED_CONFIRMATION",
            status: "PENDING_SMTP_CONFIG",
            emailSent: false,
            sentAt: null,
            requestedByUid: auth.caller.uid,
            deliveryNote: "Cloud Function legada sendItemReturnedEmail não possui transporte SMTP configurado; utilize /api/automation/notify-item-returned.",
            createdAt: timestamp,
        }, { merge: true });
        return {
            statusCode: 503,
            payload: {
                success: false,
                emailSent: false,
                status: "PENDING_SMTP_CONFIG",
                code: "LEGACY_FUNCTION_NO_SMTP",
                error: "Esta Cloud Function legada não possui transporte SMTP configurado e não envia e-mails reais. Utilize /api/automation/notify-item-returned.",
                recipientEmail,
                subject: emailSubject,
                timestamp,
            },
        };
    }
    catch (error) {
        logger.error("[sendItemReturnedEmail Error]", formatSafeErrorForLog(error));
        return {
            statusCode: 500,
            payload: {
                success: false,
                code: "INTERNAL_ERROR",
                error: "Erro interno ao processar registro.",
            },
        };
    }
}
/**
 * Cloud Function HTTPS endpoint: sendItemReturnedEmail (Legacy endpoint hardened with staff/admin auth & restricted CORS)
 */
exports.sendItemReturnedEmail = (0, https_1.onRequest)({ cors: exports.TRUSTED_FUNCTION_CORS_ORIGINS }, async (req, res) => {
    const result = await handleSendItemReturnedEmailRequest(req);
    res.status(result.statusCode).json(result.payload);
});
//# sourceMappingURL=index.js.map