import { getAdminAuth, getAdminFirestore, verifyServerlessCallerAccess } from "../_lib/firebaseAdmin.js";
import { applyEndpointCorsPolicy } from "../_lib/corsPolicy.js";
import { redactLogMessage } from "../_lib/logRedaction.js";
import {
  buildDiscordItemWebhookPayload,
  dispatchDiscordWebhookSafely,
  resolveDiscordInstitutionalRegistrar,
} from "../_lib/discordPrivacy.js";

function getDiscordNovosAchadosWebhookUrl(): string {
  return (
    process.env.DISCORD_NOVOS_ACHADOS_WEBHOOK_URL ||
    process.env.DISCORD_WEBHOOK_URL_NOVOS_ACHADOS ||
    process.env.DISCORD_ACHADOS_WEBHOOK_URL ||
    process.env.DISCORD_ACHADOS_URL ||
    process.env.DISCORD_WEBHOOK_ACHADOS ||
    ""
  ).trim();
}

async function sendNovoAchadoToDiscord(item: any): Promise<boolean> {
  const webhookUrl = getDiscordNovosAchadosWebhookUrl();
  if (!webhookUrl) {
    console.info("[Discord Novos Achados] Webhook não configurado nas variáveis de ambiente.");
    return false;
  }

  const discordPayload = buildDiscordItemWebhookPayload(item, "ENCONTRADO");
  const outcome = await dispatchDiscordWebhookSafely(webhookUrl, discordPayload, {
    logLabel: "Discord Novos Achados",
    redactError: redactLogMessage,
  });
  return outcome.sent;
}

async function parseBody(req: any): Promise<any> {
  if (req.body) {
    if (typeof req.body === "string") {
      try { return JSON.parse(req.body); } catch { return {}; }
    }
    if (typeof req.body === "object") return req.body;
  }
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk: any) => { raw += chunk; });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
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

  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ success: false, error: "Method not allowed. Use POST." });

  // 1. Mandatory Token Verification
  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (!authHeader || typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      success: false,
      error: "Autenticação obrigatória. Forneça o token Bearer.",
      code: "UNAUTHENTICATED",
    });
  }

  const token = authHeader.split(" ")[1]?.trim();
  if (!token) {
    return res.status(401).json({
      success: false,
      error: "Token de autenticação não informado.",
      code: "TOKEN_MISSING",
    });
  }

  const adminAuth = getAdminAuth();
  const adminDb = getAdminFirestore();
  if (!adminAuth || !adminDb) {
    return res.status(503).json({ success: false, error: "Serviço de autenticação ou banco indisponível." });
  }

  let decodedToken: any;
  try {
    decodedToken = await adminAuth.verifyIdToken(token);
  } catch (err: any) {
    return res.status(401).json({
      success: false,
      error: "Token de autenticação inválido ou expirado.",
      code: "INVALID_TOKEN",
    });
  }

  const callerUid = decodedToken.uid;
  const callerAccess = await verifyServerlessCallerAccess(adminDb, decodedToken);
  if (callerAccess.isBlocked) {
    return res.status(403).json({
      success: false,
      error: "Conta suspensa ou desativada.",
      code: "ACCOUNT_BLOCKED",
    });
  }
  const isAdmin = callerAccess.isAdmin;
  const callerRole = callerAccess.role;

  try {
    const body = await parseBody(req);
    const rawItem = body?.item || body;
    const itemId = rawItem?.id || body?.itemId;
    if (!itemId || typeof itemId !== "string" || !itemId.trim()) {
      return res.status(400).json({ success: false, error: "Identificador do item (id) ausente ou inválido." });
    }

    const cleanItemId = itemId.trim();

    // 2. Query Firestore Admin to confirm real existence of item
    const docSnap = await adminDb.collection("items").doc(cleanItemId).get();
    if (!docSnap.exists) {
      return res.status(404).json({ success: false, error: `Ocorrência #${cleanItemId} não encontrada no banco de dados.` });
    }

    const dbItem: any = docSnap.data();

    // 3. Authorization check
    const isAuthor = dbItem.registeredByUserId === callerUid;
    const isStaffOrAdmin = isAdmin || callerRole === "SERVIDOR";

    if (!isAuthor && !isStaffOrAdmin) {
      return res.status(403).json({
        success: false,
        error: "Acesso negado. Apenas o autor do cadastro ou servidores/administradores do IFPR podem notificar este item.",
      });
    }

    const normalizedType = String(dbItem.type || "").toUpperCase().trim();
    if (normalizedType !== "ENCONTRADO" && normalizedType !== "ACHADO") {
      return res.status(400).json({
        success: false,
        error: `Ocorrência #${cleanItemId} possui tipo '${dbItem.type}' e não é um item ENCONTRADO/ACHADO.`,
      });
    }

    if (dbItem.discordNotified === true) {
      return res.status(200).json({
        success: true,
        message: "Item já notificado anteriormente no canal #novos-achados.",
        itemId: cleanItemId,
        alreadyNotified: true,
      });
    }

    const sanitizedItem = {
      id: cleanItemId,
      title: String(dbItem.title || "").trim().substring(0, 100),
      description: String(dbItem.description || "").trim().substring(0, 1000),
      category: String(dbItem.category || "Outros").trim().substring(0, 60),
      location: String(dbItem.location || "Campus IFPR").trim().substring(0, 120),
      status: String(dbItem.status || "DISPONIVEL").trim(),
      date: String(dbItem.date || new Date().toISOString().split("T")[0]).trim(),
      color: dbItem.color ? String(dbItem.color).trim().substring(0, 50) : undefined,
      brand: dbItem.brand ? String(dbItem.brand).trim().substring(0, 60) : undefined,
      imageUrl: (dbItem.imageUrl && (dbItem.imageUrl.startsWith("http://") || dbItem.imageUrl.startsWith("https://"))) ? dbItem.imageUrl : undefined,
      qrCodeId: dbItem.qrCodeId ? String(dbItem.qrCodeId).trim() : undefined,
      registeredByName: resolveDiscordInstitutionalRegistrar(dbItem.registeredByRole),
      registeredByRole: dbItem.registeredByRole ? String(dbItem.registeredByRole).trim() : undefined,
      createdAt: dbItem.createdAt || new Date().toISOString(),
      updatedAt: dbItem.updatedAt || undefined,
      type: "ENCONTRADO",
    };

    docSnap.ref.update({
      discordNotified: true,
      discordNotifiedAt: new Date().toISOString(),
    }).catch(() => {});

    const dispatched = await sendNovoAchadoToDiscord(sanitizedItem);
    return res.status(200).json({
      success: true,
      message: "Notificação de novo achado processada.",
      itemId: cleanItemId,
      discordDispatched: dispatched,
    });
  } catch (error: any) {
    console.error("[notify-novos-achados API Error]:", redactLogMessage(error?.message || error));
    const isProd = process.env.NODE_ENV === "production";
    return res.status(500).json({
      success: false,
      error: isProd ? "Erro interno ao processar notificação." : (error?.message || "Erro ao processar notificação."),
      code: "NOTIFICATION_ERROR",
    });
  }
}
