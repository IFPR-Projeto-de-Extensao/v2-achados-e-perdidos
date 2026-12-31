"use strict";
/**
 * Discord Embed Formatter & Sanitizer Helper Module
 * Standardizes Discord Embed creation for IFPR Achados e Perdidos system.
 * Includes category color mapping, timestamp localization (BRT), status labels,
 * and PII sanitization for user privacy.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.ITEM_CATEGORY_MAP = exports.DISCORD_THEME_COLORS = void 0;
exports.resolveInstitutionalRegistrar = resolveInstitutionalRegistrar;
exports.isSafeDiscordMediaUrl = isSafeDiscordMediaUrl;
exports.sanitizePii = sanitizePii;
exports.sanitizeProtocolField = sanitizeProtocolField;
exports.parseDateSafe = parseDateSafe;
exports.formatToBrtDate = formatToBrtDate;
exports.formatToBrtDateTime = formatToBrtDateTime;
exports.getIsoDatabaseTimestamp = getIsoDatabaseTimestamp;
exports.buildNovosAchadosEmbed = buildNovosAchadosEmbed;
exports.buildNovasPerdasEmbed = buildNovasPerdasEmbed;
/**
 * Palette mapping for categories, status, and urgency
 */
exports.DISCORD_THEME_COLORS = {
    NEW_FOUND_ITEM: 0x10b981, // Emerald Green (default for newly registered found items)
    LOST_ITEM: 0xf59e0b, // Amber / Warning
    RETURNED_ITEM: 0x3b82f6, // Blue / Success resolved
    UNDER_ANALYSIS: 0x8b5cf6, // Purple
    TECH_BUG: 0xef4444, // Red
    FEEDBACK: 0xf59e0b, // Amber
    DEFAULT_ACCENT: 0x059669, // Darker Emerald (IFPR institutional green)
};
/**
 * Category metadata mapping with visual icons and labels
 */
exports.ITEM_CATEGORY_MAP = {
    eletronicos: { label: "Eletrônicos & Acessórios", icon: "📱", badge: "Eletrônicos" },
    documentos: { label: "Documentos & Cartões", icon: "💳", badge: "Documentos" },
    vestuario: { label: "Vestuário & Agasalhos", icon: "🧥", badge: "Vestuário" },
    acessorios: { label: "Acessórios Pessoais", icon: "👓", badge: "Acessórios" },
    chaves: { label: "Chaves & Chaveiros", icon: "🔑", badge: "Chaves" },
    material_escolar: { label: "Material Escolar & Livros", icon: "📚", badge: "Material Escolar" },
    garrafas: { label: "Garrafas & Copos Térmicos", icon: "🧴", badge: "Garrafas/Copos" },
    outros: { label: "Outros Objetos", icon: "📦", badge: "Outros" },
};
const EMAIL_PII_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/gi;
const PHONE_PII_PATTERN = /(?:\+?55[\s().-]*)?(?:\(?[1-9]\d\)?[\s.-]*)(?:9\d{4}[\s.-]?\d{4}|[2-9]\d{3}[\s.-]+\d{4})|(?:^|[^\d])(?:[1-9]\d9\d{8}|[1-9]\d[2-9]\d{7}|[2-9]\d{3}[\s.-]\d{4}|9\d{4}[\s.-]?\d{4})(?=$|[^\d])/g;
const CPF_PII_PATTERN = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const RG_PII_PATTERN = /\b(?:rg[:\s#-]*[\d.xX-]{5,14}|\d{1,2}\.\d{3}\.\d{3}-[\dXx])\b/gi;
const EXTERNAL_LUCIDE_ICON_BLOCKLIST = /raw\.githubusercontent\.com\/lucide-icons|lucide-icons\/lucide/i;
/**
 * Deriva exclusivamente um rótulo institucional seguro a partir do papel do perfil,
 * impedindo que nomes civis completos (inclusive em registros legados) sejam enviados
 * para canais externos do Discord.
 */
function resolveInstitutionalRegistrar(role) {
    const normalizedRole = typeof role === "string" ? role.trim().toUpperCase() : "";
    if (normalizedRole === "ADMIN")
        return "Administração IFPR";
    if (normalizedRole === "SERVIDOR")
        return "Servidor IFPR";
    if (normalizedRole === "ALUNO")
        return "Comunidade Acadêmica IFPR";
    if (normalizedRole === "INTRUSO")
        return "Comunidade Externa";
    return "Comunidade IFPR";
}
/**
 * Rejeita URLs não-HTTP(S) e ícones externos bloqueados (ex.: raw.githubusercontent.com/lucide-icons).
 */
function isSafeDiscordMediaUrl(rawUrl) {
    if (typeof rawUrl !== "string")
        return false;
    const trimmed = rawUrl.trim();
    if (!/^https?:\/\//i.test(trimmed))
        return false;
    if (EXTERNAL_LUCIDE_ICON_BLOCKLIST.test(trimmed))
        return false;
    return true;
}
/**
 * Sanitizes and redacts personal identifiable information (PII):
 * emails, Brazilian phones, CPF, and RG.
 */
function sanitizePii(text) {
    if (!text)
        return "";
    const clean = String(text).trim();
    if (!clean)
        return "";
    EMAIL_PII_PATTERN.lastIndex = 0;
    PHONE_PII_PATTERN.lastIndex = 0;
    CPF_PII_PATTERN.lastIndex = 0;
    RG_PII_PATTERN.lastIndex = 0;
    return clean
        .replace(EMAIL_PII_PATTERN, "[contato privado]")
        .replace(PHONE_PII_PATTERN, (match) => {
        const leadingBoundary = /^[^\d+]/.test(match) ? match[0] : "";
        return `${leadingBoundary}[telefone privado]`;
    })
        .replace(CPF_PII_PATTERN, "[documento privado]")
        .replace(RG_PII_PATTERN, "[documento privado]");
}
function sanitizeProtocolField(rawProtocol) {
    if (typeof rawProtocol !== "string")
        return null;
    const cleaned = rawProtocol.replace(/[`\r\n\0]/g, "").trim();
    if (!cleaned || cleaned.toUpperCase() === "N/A")
        return null;
    return sanitizePii(cleaned).substring(0, 80) || null;
}
/**
 * Safely parses any date input (string, ISO, YYYY-MM-DD, timestamp, Firestore Timestamp) to a Date object.
 */
function parseDateSafe(dateInput) {
    if (!dateInput)
        return null;
    if (dateInput instanceof Date) {
        return isNaN(dateInput.getTime()) ? null : dateInput;
    }
    // Handle Firestore Timestamp objects ({ seconds, nanoseconds } or { _seconds, _nanoseconds })
    if (typeof dateInput === "object") {
        if (typeof dateInput.toDate === "function") {
            try {
                const d = dateInput.toDate();
                if (d instanceof Date && !isNaN(d.getTime()))
                    return d;
            }
            catch {
                // Fall through
            }
        }
        const secs = typeof dateInput.seconds === "number" ? dateInput.seconds : dateInput._seconds;
        if (typeof secs === "number") {
            const d = new Date(secs * 1000);
            if (!isNaN(d.getTime()))
                return d;
        }
    }
    // Handle numeric epoch timestamps
    if (typeof dateInput === "number") {
        const d = new Date(dateInput > 1e11 ? dateInput : dateInput * 1000);
        return isNaN(d.getTime()) ? null : d;
    }
    // Handle strings
    if (typeof dateInput === "string") {
        const trimmed = dateInput.trim();
        if (!trimmed)
            return null;
        // YYYY-MM-DD format: treat as noon UTC to avoid local timezone off-by-one shifts
        if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
            const parts = trimmed.split("-");
            const year = parseInt(parts[0], 10);
            const month = parseInt(parts[1], 10) - 1;
            const day = parseInt(parts[2], 10);
            const d = new Date(Date.UTC(year, month, day, 12, 0, 0));
            return isNaN(d.getTime()) ? null : d;
        }
        const d = new Date(trimmed);
        return isNaN(d.getTime()) ? null : d;
    }
    return null;
}
/**
 * Formats ISO or date strings into Brazilian Standard Time (BRT - America/Sao_Paulo)
 */
function formatToBrtDate(dateInput) {
    const parsed = parseDateSafe(dateInput);
    if (!parsed)
        return typeof dateInput === "string" && dateInput ? dateInput : "Data não informada";
    try {
        return parsed.toLocaleDateString("pt-BR", {
            timeZone: "America/Sao_Paulo",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
        });
    }
    catch {
        return String(dateInput);
    }
}
/**
 * Formats full timestamp into Brazilian Standard Time with hours and minutes
 */
function formatToBrtDateTime(dateInput) {
    const parsed = parseDateSafe(dateInput);
    if (!parsed)
        return typeof dateInput === "string" && dateInput ? dateInput : "Momento do registro";
    try {
        const datePart = parsed.toLocaleDateString("pt-BR", {
            timeZone: "America/Sao_Paulo",
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
        });
        const timePart = parsed.toLocaleTimeString("pt-BR", {
            timeZone: "America/Sao_Paulo",
            hour: "2-digit",
            minute: "2-digit",
        });
        return `${datePart} às ${timePart} (BRT)`;
    }
    catch {
        return String(dateInput);
    }
}
/**
 * Returns a valid ISO 8601 string for the Discord embed timestamp from database event time
 */
function getIsoDatabaseTimestamp(createdAt, updatedAt) {
    const parsed = parseDateSafe(createdAt) || parseDateSafe(updatedAt);
    if (parsed) {
        return parsed.toISOString();
    }
    return new Date().toISOString();
}
/**
 * Formats a newly created found item into a sanitized, professional Discord Webhook Payload
 */
function buildNovosAchadosEmbed(item) {
    const sanitizedTitle = sanitizePii(item.title || "Objeto Encontrado").substring(0, 200);
    const rawDesc = item.description || "Nenhuma descrição fornecida.";
    const sanitizedDesc = sanitizePii(rawDesc).substring(0, 3800);
    const sanitizedLocation = sanitizePii(item.location || "Campus Ivaiporã").substring(0, 100);
    const categoryKey = (item.category || "outros").toLowerCase().trim();
    const categoryInfo = exports.ITEM_CATEGORY_MAP[categoryKey] || {
        label: item.category || "Outros",
        icon: "📦",
        badge: item.category || "Achado",
    };
    const eventDateFormatted = formatToBrtDate(item.date);
    const createdAtFormatted = formatToBrtDateTime(item.createdAt || item.updatedAt || new Date().toISOString());
    const databaseIsoTimestamp = getIsoDatabaseTimestamp(item.createdAt, item.updatedAt);
    // Mandatory structured fields: Category, Location, Date, Status
    const fields = [
        {
            name: "🏷️ Categoria",
            value: `${categoryInfo.icon} **${categoryInfo.label}**`,
            inline: true,
        },
        {
            name: "📍 Local onde foi Encontrado",
            value: sanitizedLocation,
            inline: true,
        },
        {
            name: "📅 Data do Achado",
            value: `**${eventDateFormatted}**`,
            inline: true,
        },
        {
            name: "📊 Status do Item",
            value: "🟢 **Sob Custódia** *(Aguardando Retirada)*",
            inline: true,
        },
    ];
    // Usa exclusivamente rótulo institucional por papel (nunca nome civil)
    fields.push({
        name: "👤 Registrado Por",
        value: resolveInstitutionalRegistrar(item.registeredByRole),
        inline: true,
    });
    // Extrai e sanitiza o número do protocolo SOMENTE se estiver presente no registro
    const cleanProtocol = sanitizeProtocolField(item.qrCodeId || item.protocolNumber || item.protocol || item.id);
    if (cleanProtocol) {
        fields.push({
            name: "📋 Número / Protocolo",
            value: `\`${cleanProtocol}\``,
            inline: true,
        });
    }
    // Optional visual characteristics
    const visualDetails = [];
    if (item.color && typeof item.color === "string" && item.color.trim()) {
        visualDetails.push(`Cor: **${sanitizePii(item.color.trim())}**`);
    }
    if (item.brand && typeof item.brand === "string" && item.brand.trim()) {
        visualDetails.push(`Marca/Modelo: **${sanitizePii(item.brand.trim())}**`);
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
        title: `📦 Novo Achado Registrado: ${sanitizedTitle}`.substring(0, 256),
        description: sanitizedDesc,
        color: exports.DISCORD_THEME_COLORS.NEW_FOUND_ITEM,
        fields,
        footer: {
            text: "IFPR Campus Ivaiporã • Central de Achados e Perdidos • Evento Registrado",
        },
        timestamp: databaseIsoTimestamp,
    };
    // Safe HTTP/HTTPS image URL inclusion (excludes external Lucide icon URLs)
    if (isSafeDiscordMediaUrl(item.imageUrl)) {
        embed.image = { url: item.imageUrl.trim() };
    }
    return {
        username: "IFPR Achados e Perdidos • #novos-achados",
        embeds: [embed],
    };
}
/**
 * Formats a newly created lost item report (Perda) into a sanitized, professional Discord Webhook Payload for #novas-perdas
 */
function buildNovasPerdasEmbed(item) {
    const sanitizedTitle = sanitizePii(item.title || "Objeto Perdido").substring(0, 200);
    const rawDesc = item.description || "Nenhuma descrição fornecida.";
    const sanitizedDesc = sanitizePii(rawDesc).substring(0, 3800);
    const sanitizedLocation = sanitizePii(item.location || "Campus Ivaiporã (Local não especificado)").substring(0, 100);
    const categoryKey = (item.category || "outros").toLowerCase().trim();
    const categoryInfo = exports.ITEM_CATEGORY_MAP[categoryKey] || {
        label: item.category || "Outros",
        icon: "📦",
        badge: item.category || "Perda",
    };
    const eventDateFormatted = formatToBrtDate(item.date);
    const createdAtFormatted = formatToBrtDateTime(item.createdAt || item.updatedAt || new Date().toISOString());
    const databaseIsoTimestamp = getIsoDatabaseTimestamp(item.createdAt, item.updatedAt);
    // Mandatory structured fields: Category, Location, Date, Status
    const fields = [
        {
            name: "🏷️ Categoria",
            value: `${categoryInfo.icon} **${categoryInfo.label}**`,
            inline: true,
        },
        {
            name: "📍 Último Local Onde Foi Visto",
            value: sanitizedLocation,
            inline: true,
        },
        {
            name: "📅 Data da Perda",
            value: `**${eventDateFormatted}**`,
            inline: true,
        },
        {
            name: "📊 Status do Item",
            value: "🟡 **Perdido** *(Procura Ativa no Campus)*",
            inline: true,
        },
    ];
    // Usa exclusivamente rótulo institucional por papel (nunca nome civil)
    fields.push({
        name: "👤 Usuário Responsável pelo Cadastro",
        value: resolveInstitutionalRegistrar(item.registeredByRole),
        inline: true,
    });
    // Extrai e sanitiza o número do protocolo SOMENTE se estiver presente no registro
    const cleanProtocol = sanitizeProtocolField(item.qrCodeId || item.protocolNumber || item.protocol || item.id);
    if (cleanProtocol) {
        fields.push({
            name: "📋 Número / Protocolo",
            value: `\`${cleanProtocol}\``,
            inline: true,
        });
    }
    // Optional visual characteristics
    const visualDetails = [];
    if (item.color && typeof item.color === "string" && item.color.trim()) {
        visualDetails.push(`Cor: **${sanitizePii(item.color.trim())}**`);
    }
    if (item.brand && typeof item.brand === "string" && item.brand.trim()) {
        visualDetails.push(`Marca/Modelo: **${sanitizePii(item.brand.trim())}**`);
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
        title: `🔎 Novo Objeto Perdido Registrado: ${sanitizedTitle}`.substring(0, 256),
        description: sanitizedDesc,
        color: exports.DISCORD_THEME_COLORS.LOST_ITEM, // Amber 0xf59e0b
        fields,
        footer: {
            text: "IFPR Campus Ivaiporã • Central de Achados e Perdidos • Evento Registrado",
        },
        timestamp: databaseIsoTimestamp,
    };
    // Safe HTTP/HTTPS image URL inclusion (excludes external Lucide icon URLs)
    if (isSafeDiscordMediaUrl(item.imageUrl)) {
        embed.image = { url: item.imageUrl.trim() };
    }
    return {
        username: "IFPR Achados e Perdidos • #novas-perdas",
        embeds: [embed],
    };
}
//# sourceMappingURL=discordEmbedHelper.js.map