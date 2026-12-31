/**
 * Helpers compartilhados de privacidade para webhooks públicos do Discord
 * (#novos-achados e #novas-perdas) — Etapa 1.3 (VULN-07).
 *
 * Mantém zero dependências externas para uso seguro tanto em Express (server.ts)
 * quanto em funções serverless Vercel (api/items/*.ts).
 */

const EMAIL_PATTERN = /[^\s@]+@[^\s@]+\.[^\s@]+/gi;
const PHONE_PATTERN =
  /(?:\+?55[\s().-]*)?(?:\(?[1-9]\d\)?[\s.-]*)(?:9\d{4}[\s.-]?\d{4}|[2-9]\d{3}[\s.-]+\d{4})|(?:^|[^\d])(?:[1-9]\d9\d{8}|[1-9]\d[2-9]\d{7}|[2-9]\d{3}[\s.-]\d{4}|9\d{4}[\s.-]?\d{4})(?=$|[^\d])/g;
const CPF_PATTERN = /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g;
const RG_PATTERN = /\b(?:rg[:\s#-]*[\d.xX-]{5,14}|\d{1,2}\.\d{3}\.\d{3}-[\dXx])\b/gi;

/**
 * Deriva exclusivamente um rótulo institucional seguro a partir do papel do perfil,
 * impedindo que nomes civis completos (inclusive em registros legados) sejam enviados
 * para canais externos do Discord.
 */
export function resolveDiscordInstitutionalRegistrar(role?: unknown): string {
  const normalizedRole = typeof role === "string" ? role.trim().toUpperCase() : "";
  if (normalizedRole === "ADMIN") return "Administração IFPR";
  if (normalizedRole === "SERVIDOR") return "Servidor IFPR";
  if (normalizedRole === "ALUNO") return "Comunidade Acadêmica IFPR";
  if (normalizedRole === "INTRUSO") return "Comunidade Externa";
  return "Comunidade IFPR";
}

/**
 * Redige e-mails, telefones brasileiros (formatados ou não), CPF e RG eventualmente
 * presentes em textos enviados aos embeds públicos do Discord.
 */
export function sanitizeDiscordPublicText(raw: unknown, maxLength: number): string {
  const text = typeof raw === "string" ? raw.trim() : raw == null ? "" : String(raw).trim();
  if (!text) return "";
  EMAIL_PATTERN.lastIndex = 0;
  PHONE_PATTERN.lastIndex = 0;
  CPF_PATTERN.lastIndex = 0;
  RG_PATTERN.lastIndex = 0;
  return text
    .replace(EMAIL_PATTERN, "[contato privado]")
    .replace(PHONE_PATTERN, (match) => {
      const leadingBoundary = /^[^\d+]/.test(match) ? match[0] : "";
      return `${leadingBoundary}[telefone privado]`;
    })
    .replace(CPF_PATTERN, "[documento privado]")
    .replace(RG_PATTERN, "[documento privado]")
    .slice(0, maxLength);
}

export type DiscordItemChannelKind = "ENCONTRADO" | "PERDIDO";

export interface DiscordItemPayloadInput {
  id: string;
  title?: string;
  category?: string;
  type?: string;
  status?: string;
  description?: string;
  color?: string;
  brand?: string;
  location?: string;
  date?: string;
  imageUrl?: string;
  qrCodeId?: string;
  protocolNumber?: string;
  protocol?: string;
  registeredByRole?: string;
  createdAt?: string;
  updatedAt?: string;
  [key: string]: any;
}

const DISCORD_EXTERNAL_ICON_BLOCKLIST = /raw\.githubusercontent\.com\/lucide-icons|lucide-icons\/lucide/i;

export function isSafeDiscordMediaUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (DISCORD_EXTERNAL_ICON_BLOCKLIST.test(trimmed)) return false;
  return true;
}

export function sanitizeDiscordProtocol(rawProtocol: unknown): string | null {
  if (typeof rawProtocol !== "string") return null;
  const trimmed = rawProtocol.replace(/[`\r\n\0]/g, "").trim();
  if (!trimmed || trimmed.toUpperCase() === "N/A") return null;
  return sanitizeDiscordPublicText(trimmed, 80) || null;
}

export function parseDiscordDateSafe(dateInput?: any): Date | null {
  if (!dateInput) return null;
  if (dateInput instanceof Date) return isNaN(dateInput.getTime()) ? null : dateInput;
  if (typeof dateInput === "object") {
    if (typeof dateInput.toDate === "function") {
      try {
        const d = dateInput.toDate();
        if (d instanceof Date && !isNaN(d.getTime())) return d;
      } catch {
        // Fall through
      }
    }
    const secs = typeof dateInput.seconds === "number" ? dateInput.seconds : dateInput._seconds;
    if (typeof secs === "number") {
      const d = new Date(secs * 1000);
      if (!isNaN(d.getTime())) return d;
    }
  }
  if (typeof dateInput === "number") {
    const d = new Date(dateInput > 1e11 ? dateInput : dateInput * 1000);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof dateInput === "string") {
    const trimmed = dateInput.trim();
    if (!trimmed) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [year, month, day] = trimmed.split("-").map((v) => parseInt(v, 10));
      const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
      return isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(trimmed);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function formatDiscordBrtDate(dateInput?: any): string {
  const parsed = parseDiscordDateSafe(dateInput);
  if (!parsed) return typeof dateInput === "string" && dateInput ? sanitizeDiscordPublicText(dateInput, 40) : "Data não informada";
  try {
    return parsed.toLocaleDateString("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "Data não informada";
  }
}

export function formatDiscordBrtDateTime(dateInput?: any): string {
  const parsed = parseDiscordDateSafe(dateInput);
  if (!parsed) return typeof dateInput === "string" && dateInput ? sanitizeDiscordPublicText(dateInput, 60) : "Momento do registro";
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
  } catch {
    return "Momento do registro";
  }
}

export function getDiscordIsoTimestamp(createdAt?: any, updatedAt?: any): string {
  const parsed = parseDiscordDateSafe(createdAt) || parseDiscordDateSafe(updatedAt);
  return parsed ? parsed.toISOString() : new Date().toISOString();
}

/**
 * Constrói o payload padronizado de webhook do Discord para #novos-achados e #novas-perdas:
 * - Zero dados pessoais do registrador (usa apenas rótulo institucional por papel).
 * - Sanitização inline de e-mail, telefone, CPF e RG em todos os campos textuais.
 * - Zero URLs externas de avatar/icon (usa avatar nativo do Discord e rodapé textual limpo).
 * - Preserva foto do objeto apenas quando URL HTTP/HTTPS válida fora da lista de ícones externos.
 */
export function buildDiscordItemWebhookPayload(
  item: DiscordItemPayloadInput,
  channel: DiscordItemChannelKind
) {
  const isLost = channel === "PERDIDO";
  const sanitizedTitle =
    sanitizeDiscordPublicText(item.title || (isLost ? "Objeto Perdido" : "Objeto Encontrado"), 200) ||
    (isLost ? "Objeto Perdido" : "Objeto Encontrado");
  const sanitizedDesc =
    sanitizeDiscordPublicText(
      item.description ||
        (isLost ? "Nenhuma descrição detalhada fornecida." : "Nenhuma descrição fornecida."),
      3900
    ) ||
    (isLost ? "Nenhuma descrição detalhada fornecida." : "Nenhuma descrição fornecida.");
  const sanitizedLocation =
    sanitizeDiscordPublicText(
      item.location || (isLost ? "Campus Ivaiporã (Local não especificado)" : "Campus Ivaiporã"),
      100
    ) || (isLost ? "Campus Ivaiporã (Local não especificado)" : "Campus Ivaiporã");
  const sanitizedCategory = sanitizeDiscordPublicText(item.category || "Outros", 80) || "Outros";
  const sanitizedColor = item.color && String(item.color).trim() ? sanitizeDiscordPublicText(item.color, 50) : null;
  const sanitizedBrand = item.brand && String(item.brand).trim() ? sanitizeDiscordPublicText(item.brand, 60) : null;

  const dateFormatted = formatDiscordBrtDate(item.date);
  const createdAtFormatted = formatDiscordBrtDateTime(item.createdAt || item.updatedAt || new Date().toISOString());
  const databaseIsoTimestamp = getDiscordIsoTimestamp(item.createdAt, item.updatedAt);

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: "🏷️ Categoria", value: `**${sanitizedCategory}**`, inline: true },
    {
      name: isLost ? "📍 Último Local Onde Foi Visto" : "📍 Local onde foi Encontrado",
      value: sanitizedLocation,
      inline: true,
    },
    {
      name: isLost ? "📅 Data da Perda" : "📅 Data do Achado",
      value: `**${dateFormatted}**`,
      inline: true,
    },
    {
      name: "📊 Status do Item",
      value: isLost
        ? "🟡 **Perdido** *(Procura Ativa no Campus)*"
        : "🟢 **Sob Custódia** *(Aguardando Retirada)*",
      inline: true,
    },
    {
      name: isLost ? "👤 Usuário Responsável pelo Cadastro" : "👤 Registrado Por",
      value: resolveDiscordInstitutionalRegistrar(item.registeredByRole),
      inline: true,
    },
  ];

  const cleanProtocol = sanitizeDiscordProtocol(
    item.qrCodeId || item.protocolNumber || item.protocol || item.id
  );
  if (cleanProtocol) {
    fields.push({
      name: "📋 Número / Protocolo",
      value: `\`${cleanProtocol}\``,
      inline: true,
    });
  }

  if (sanitizedColor || sanitizedBrand) {
    const visualParts = [
      sanitizedColor ? `Cor: **${sanitizedColor}**` : null,
      sanitizedBrand ? `Marca: **${sanitizedBrand}**` : null,
    ].filter(Boolean);
    if (visualParts.length > 0) {
      fields.push({
        name: "🎨 Características Visuais",
        value: visualParts.join(" • ").substring(0, 1024),
        inline: false,
      });
    }
  }

  fields.push({
    name: "🕐 Registro no Banco de Dados",
    value: createdAtFormatted,
    inline: false,
  });

  const embed: Record<string, any> = {
    title: (isLost
      ? `🔎 Novo Objeto Perdido Cadastrado: ${sanitizedTitle}`
      : `📦 Novo Achado Cadastrado: ${sanitizedTitle}`
    ).substring(0, 256),
    description: sanitizedDesc,
    color: isLost ? 0xf59e0b : 0x10b981,
    fields,
    footer: {
      text: "IFPR Campus Ivaiporã • Central de Achados e Perdidos • Evento Registrado",
    },
    timestamp: databaseIsoTimestamp,
  };

  if (isSafeDiscordMediaUrl(item.imageUrl)) {
    embed.image = { url: item.imageUrl.trim() };
  }

  return {
    username: isLost
      ? "IFPR Achados e Perdidos • #novas-perdas"
      : "IFPR Achados e Perdidos • #novos-achados",
    embeds: [embed],
  };
}

export interface DiscordWebhookDispatchOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  logLabel?: string;
  redactError?: (msg: unknown) => string;
}

export interface DiscordWebhookDispatchOutcome {
  sent: boolean;
  status?: number;
  reason?: "NOT_CONFIGURED" | "HTTP_ERROR" | "TIMEOUT" | "NETWORK_ERROR";
}

/**
 * Dispatcher padronizado para webhooks do Discord com:
 * - Timeout explícito via AbortController (padrão 8s).
 * - Omissão do corpo bruto de resposta HTTP de erro (registra apenas status e tamanho em bytes).
 * - Zero exposição de webhook URL ou PII nos logs.
 */
export async function dispatchDiscordWebhookSafely(
  webhookUrl: string,
  payload: unknown,
  options: DiscordWebhookDispatchOptions = {}
): Promise<DiscordWebhookDispatchOutcome> {
  const cleanUrl = String(webhookUrl || "").trim();
  const label = options.logLabel || "Discord Webhook";
  const redact = options.redactError || ((m: unknown) => String(m || "").replace(/https?:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/\S+/gi, "https://discord.com/api/webhooks/[REDACTED]"));

  if (!cleanUrl || cleanUrl.length <= 10) {
    return { sent: false, reason: "NOT_CONFIGURED" };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(cleanUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      console.warn(
        `[${label} Warning] Resposta HTTP ${response.status} do Webhook (body omitido por privacidade; ${errText.length} bytes).`
      );
      return { sent: false, status: response.status, reason: "HTTP_ERROR" };
    }

    return { sent: true, status: response.status };
  } catch (err: any) {
    const isAbort =
      err?.name === "AbortError" ||
      String(err?.message || "").toLowerCase().includes("abort");
    console.error(
      `[${label} Error] ${isAbort ? "Timeout" : "Falha de conexão"} ao enviar para o Discord:`,
      redact(err?.message || err)
    );
    return { sent: false, reason: isAbort ? "TIMEOUT" : "NETWORK_ERROR" };
  } finally {
    clearTimeout(timeoutHandle);
  }
}

