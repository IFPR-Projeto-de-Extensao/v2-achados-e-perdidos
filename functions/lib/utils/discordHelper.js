"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CATEGORY_MAP = exports.STATUS_LABELS = exports.STATUS_COLORS = exports.sanitizePii = exports.parseDateSafe = exports.getIsoDatabaseTimestamp = exports.formatBrtDateTime = exports.formatBrtDate = void 0;
exports.getStatusColor = getStatusColor;
exports.getStatusLabel = getStatusLabel;
exports.getCategoryMeta = getCategoryMeta;
exports.formatItemToDiscordEmbed = formatItemToDiscordEmbed;
exports.formatNovasPerdasDiscordEmbed = formatNovasPerdasDiscordEmbed;
const functions = require("firebase-functions");
const discordEmbedHelper_1 = require("../discordEmbedHelper");
Object.defineProperty(exports, "formatBrtDate", { enumerable: true, get: function () { return discordEmbedHelper_1.formatToBrtDate; } });
Object.defineProperty(exports, "formatBrtDateTime", { enumerable: true, get: function () { return discordEmbedHelper_1.formatToBrtDateTime; } });
Object.defineProperty(exports, "getIsoDatabaseTimestamp", { enumerable: true, get: function () { return discordEmbedHelper_1.getIsoDatabaseTimestamp; } });
Object.defineProperty(exports, "parseDateSafe", { enumerable: true, get: function () { return discordEmbedHelper_1.parseDateSafe; } });
Object.defineProperty(exports, "sanitizePii", { enumerable: true, get: function () { return discordEmbedHelper_1.sanitizePii; } });
/**
 * Dynamic color mapping based on item status and type
 */
exports.STATUS_COLORS = {
    // Statuses for Found/Custody items
    SOB_CUSTODIA: 0x10b981, // Emerald Green (Ativo / Sob custódia no campus)
    GUARDADO: 0x10b981, // Emerald Green
    AGUARDANDO_RETIRADA: 0x10b981, // Emerald Green
    // Statuses for Returned/Delivered items
    DEVOLVIDO: 0x3b82f6, // Blue (Entregue com sucesso ao dono)
    RETIRADO: 0x3b82f6, // Blue
    CONCLUIDO: 0x3b82f6, // Blue
    // Statuses for Lost items / Claims
    PERDIDO: 0xf59e0b, // Amber / Orange (Objeto perdido em busca)
    EM_ANALISE: 0x8b5cf6, // Purple (Reivindicação sob análise)
    AGUARDANDO_COMPROVACAO: 0x8b5cf6, // Purple
    // Cancelled or Expired
    CANCELADO: 0xef4444, // Red
    DESCARTADO: 0x6b7280, // Neutral Slate
    DOADO: 0x6366f1, // Indigo
    // Defaults
    DEFAULT_FOUND: 0x10b981, // Emerald Green
    DEFAULT_LOST: 0xf59e0b, // Amber
    DEFAULT_FALLBACK: 0x059669, // Institutional Green
};
/**
 * Human-readable status mapping with visual badge and icon
 */
exports.STATUS_LABELS = {
    SOB_CUSTODIA: { label: "Sob Custódia (Aguardando Retirada)", icon: "🟢" },
    GUARDADO: { label: "Sob Custódia (Aguardando Retirada)", icon: "🟢" },
    AGUARDANDO_RETIRADA: { label: "Aguardando Retirada", icon: "🟢" },
    DEVOLVIDO: { label: "Devolvido ao Proprietário", icon: "🔵" },
    RETIRADO: { label: "Retirado / Devolvido", icon: "🔵" },
    CONCLUIDO: { label: "Processo Concluído", icon: "🔵" },
    PERDIDO: { label: "Perdido (Procura Ativa)", icon: "🟡" },
    EM_ANALISE: { label: "Reivindicação em Análise", icon: "🟣" },
    AGUARDANDO_COMPROVACAO: { label: "Aguardando Comprovação", icon: "🟣" },
    CANCELADO: { label: "Registro Cancelado", icon: "🔴" },
    DOADO: { label: "Destinado a Doação", icon: "📦" },
    DESCARTADO: { label: "Descartado Conforme Edital", icon: "⚪" },
};
/**
 * Standardized category metadata mapping
 */
exports.CATEGORY_MAP = {
    eletronicos: { label: "Eletrônicos & Acessórios", icon: "📱", badge: "Eletrônicos" },
    documentos: { label: "Documentos & Cartões", icon: "💳", badge: "Documentos" },
    vestuario: { label: "Vestuário & Agasalhos", icon: "🧥", badge: "Vestuário" },
    acessorios: { label: "Acessórios Pessoais", icon: "👓", badge: "Acessórios" },
    chaves: { label: "Chaves & Chaveiros", icon: "🔑", badge: "Chaves" },
    material_escolar: { label: "Material Escolar & Livros", icon: "📚", badge: "Material Escolar" },
    garrafas: { label: "Garrafas & Copos Térmicos", icon: "🧴", badge: "Garrafas/Copos" },
    outros: { label: "Outros Objetos", icon: "📦", badge: "Outros" },
};
/**
 * Returns the dynamic Discord color based on item status and type
 */
function getStatusColor(status, type) {
    if (!status && type === "PERDIDO")
        return exports.STATUS_COLORS.PERDIDO;
    if (!status)
        return exports.STATUS_COLORS.DEFAULT_FOUND;
    const normalized = status.toUpperCase().trim().replace(/[\s-]/g, "_");
    if (normalized in exports.STATUS_COLORS) {
        return exports.STATUS_COLORS[normalized];
    }
    if (type === "PERDIDO") {
        return exports.STATUS_COLORS.DEFAULT_LOST;
    }
    return exports.STATUS_COLORS.DEFAULT_FOUND;
}
/**
 * Returns human-readable label with emoji icon for status
 */
function getStatusLabel(status, type) {
    if (!status && type === "PERDIDO")
        return "🟡 Perdido (Procura Ativa)";
    if (!status)
        return "🟢 Sob Custódia (Aguardando Retirada)";
    const normalized = status.toUpperCase().trim().replace(/[\s-]/g, "_");
    const found = exports.STATUS_LABELS[normalized];
    if (found) {
        return `${found.icon} ${found.label}`;
    }
    return `🔹 ${status}`;
}
/**
 * Returns category info with label and icon
 */
function getCategoryMeta(category) {
    if (!category) {
        return { label: "Outros Objetos", icon: "📦", badge: "Outros" };
    }
    const key = category.toLowerCase().trim().replace(/[\s-]/g, "_");
    return exports.CATEGORY_MAP[key] || {
        label: category,
        icon: "📦",
        badge: category,
    };
}
// Shared privacy, protocol, and date helpers are imported and re-exported from ../discordEmbedHelper.
/**
 * Formats item data into a professional, color-coded, sanitized Discord Embed.
 * Encapsulated in safe error handling with functions.logger.error.
 */
function formatItemToDiscordEmbed(item) {
    try {
        const isLost = item.type === "PERDIDO";
        const titlePrefix = isLost ? "🔍 Objeto Perdido Cadastrado" : "📦 Novo Achado Registrado";
        const sanitizedTitle = (0, discordEmbedHelper_1.sanitizePii)(item.title || (isLost ? "Objeto Perdido" : "Objeto Encontrado")).substring(0, 200);
        const rawDesc = item.description || "Nenhuma descrição detalhada informada.";
        const sanitizedDesc = (0, discordEmbedHelper_1.sanitizePii)(rawDesc).substring(0, 3800);
        const sanitizedLocation = (0, discordEmbedHelper_1.sanitizePii)(item.location || (isLost ? "Local não especificado (Campus Ivaiporã)" : "Campus Ivaiporã")).substring(0, 100);
        const categoryInfo = getCategoryMeta(item.category);
        const eventDateFormatted = (0, discordEmbedHelper_1.formatToBrtDate)(item.date);
        const createdAtFormatted = (0, discordEmbedHelper_1.formatToBrtDateTime)(item.createdAt || item.updatedAt || new Date().toISOString());
        const embedColor = getStatusColor(item.status, item.type);
        const statusDisplay = getStatusLabel(item.status, item.type);
        const databaseIsoTimestamp = (0, discordEmbedHelper_1.getIsoDatabaseTimestamp)(item.createdAt, item.updatedAt);
        // Primary structured fields: Category, Last Seen / Found Location, Date Lost / Found, Item Status
        const fields = [
            {
                name: "🏷️ Categoria",
                value: `${categoryInfo.icon} **${categoryInfo.label}**`,
                inline: true,
            },
            {
                name: isLost ? "📍 Último Local Onde Foi Visto" : "📍 Local Encontrado",
                value: sanitizedLocation,
                inline: true,
            },
            {
                name: isLost ? "📅 Data da Perda" : "📅 Data do Achado",
                value: `**${eventDateFormatted}**`,
                inline: true,
            },
            {
                name: "📊 Status do Item",
                value: `**${statusDisplay}**`,
                inline: true,
            },
        ];
        // Usa exclusivamente rótulo institucional por papel (nunca nome civil)
        fields.push({
            name: isLost ? "👤 Usuário Responsável pelo Cadastro" : "👤 Registrado Por",
            value: (0, discordEmbedHelper_1.resolveInstitutionalRegistrar)(item.registeredByRole),
            inline: true,
        });
        // Safely extract and sanitize Protocol number ONLY if present in the document
        const cleanProtocol = (0, discordEmbedHelper_1.sanitizeProtocolField)(item.qrCodeId || item.protocolNumber || item.protocol || item.id);
        if (cleanProtocol) {
            fields.push({
                name: "📋 Número / Protocolo",
                value: `\`${cleanProtocol}\``,
                inline: true,
            });
        }
        // Optional visual characteristics
        const visualDetails = [];
        if (item.color && item.color.trim()) {
            visualDetails.push(`Cor: **${(0, discordEmbedHelper_1.sanitizePii)(item.color.trim())}**`);
        }
        if (item.brand && item.brand.trim()) {
            visualDetails.push(`Marca/Modelo: **${(0, discordEmbedHelper_1.sanitizePii)(item.brand.trim())}**`);
        }
        if (visualDetails.length > 0) {
            fields.push({
                name: "🎨 Características Visuais",
                value: visualDetails.join(" • ").substring(0, 1024),
                inline: false,
            });
        }
        fields.push({
            name: "🕐 Registro no Banco de Dados",
            value: createdAtFormatted,
            inline: false,
        });
        const embed = {
            title: `${titlePrefix}: ${sanitizedTitle}`.substring(0, 256),
            description: sanitizedDesc,
            color: embedColor,
            fields,
            footer: {
                text: "IFPR Campus Ivaiporã • Central de Achados e Perdidos • Evento Registrado",
            },
            timestamp: databaseIsoTimestamp,
        };
        // Include image URL only if valid HTTP/HTTPS URL (excluding external Lucide icons)
        if ((0, discordEmbedHelper_1.isSafeDiscordMediaUrl)(item.imageUrl)) {
            embed.image = { url: item.imageUrl.trim() };
        }
        return {
            username: isLost
                ? "IFPR Achados e Perdidos • #novas-perdas"
                : "IFPR Achados e Perdidos • #novos-achados",
            embeds: [embed],
        };
    }
    catch (error) {
        const sanitizedError = (0, discordEmbedHelper_1.sanitizePii)(String(error?.message || error || "Erro desconhecido")
            .replace(/https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, "https://discord.com/api/webhooks/[REDACTED]")
            .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
            .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[JWT_REDACTED]")
            .replace(/([?&](?:token|key|api[_-]?key|secret|password|sig|signature|access_token|id_token)=)[^&\s]+/gi, "$1[REDACTED]"))
            .replace(/[\r\n]+/g, " ")
            .trim()
            .slice(0, 200);
        functions.logger.error("[discordHelper Error] Falha ao formatar Discord Embed para o item:", {
            itemId: item?.id,
            errorName: error?.name || "UnknownError",
            errorMessage: sanitizedError,
        });
        // Fallback safe embed with PII redaction so notification payload is never broken or leaking PII
        const fallbackIso = (0, discordEmbedHelper_1.getIsoDatabaseTimestamp)(item?.createdAt, item?.updatedAt);
        const fallbackProtocol = (0, discordEmbedHelper_1.sanitizeProtocolField)(item?.qrCodeId || item?.id) || "N/A";
        return {
            username: item?.type === "PERDIDO" ? "IFPR Achados e Perdidos • #novas-perdas" : "IFPR Achados e Perdidos",
            embeds: [
                {
                    title: `📦 Objeto Registrado: ${(0, discordEmbedHelper_1.sanitizePii)(String(item?.title || "Item")).substring(0, 200)}`,
                    description: (0, discordEmbedHelper_1.sanitizePii)(String(item?.description || "Registro no sistema IFPR.")).substring(0, 1000),
                    color: item?.type === "PERDIDO" ? exports.STATUS_COLORS.PERDIDO : exports.STATUS_COLORS.DEFAULT_FOUND,
                    fields: [
                        {
                            name: "🏷️ Categoria",
                            value: (0, discordEmbedHelper_1.sanitizePii)(String(item?.category || "Outros")),
                            inline: true,
                        },
                        {
                            name: "📍 Local",
                            value: (0, discordEmbedHelper_1.sanitizePii)(String(item?.location || "Campus Ivaiporã")),
                            inline: true,
                        },
                        {
                            name: "📅 Data",
                            value: (0, discordEmbedHelper_1.formatToBrtDate)(item?.date),
                            inline: true,
                        },
                        {
                            name: "📊 Status",
                            value: getStatusLabel(item?.status, item?.type),
                            inline: true,
                        },
                        {
                            name: "📋 Protocolo",
                            value: `\`${fallbackProtocol}\``,
                            inline: true,
                        },
                    ],
                    footer: {
                        text: "IFPR Campus Ivaiporã • Central de Achados e Perdidos • Evento Registrado",
                    },
                    timestamp: fallbackIso,
                },
            ],
        };
    }
}
/**
 * Dedicated function to format new lost items for the #novas-perdas channel
 */
function formatNovasPerdasDiscordEmbed(item) {
    return formatItemToDiscordEmbed({
        ...item,
        type: "PERDIDO",
    });
}
//# sourceMappingURL=discordHelper.js.map