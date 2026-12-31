import type React from "react";

export const LOCAL_AVATAR_FALLBACK = "/avatar-placeholder.svg";

export const INLINE_AVATAR_SVG_DATA_URI =
  "data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Crect width='128' height='128' rx='24' fill='%2300843D' fill-opacity='0.12'/%3E%3Ccircle cx='64' cy='48' r='22' fill='%2300843D' fill-opacity='0.75'/%3E%3Cpath d='M26 106c0-21 17-38 38-38s38 17 38 38z' fill='%2300843D' fill-opacity='0.75'/%3E%3C/svg%3E";

/**
 * Verifica se uma URL de avatar é considerada genérica, inexistente, amostra ou fallback automático.
 * Retorna true se a URL for nula, vazia, indefinida, DiceBear, Unsplash sample, SVG data-uri placeholder ou asset local.
 * Retorna false se for uma foto real (ex: Google OAuth, Cloud Storage, Base64 WebP ou URL customizada).
 */
export function isGenericAvatar(url?: string | null): boolean {
  if (!url || typeof url !== "string" || url.trim().length === 0) return true;
  const trimmed = url.trim().toLowerCase();
  if (trimmed === "undefined" || trimmed === "null") return true;
  if (trimmed.includes("dicebear.com")) return true;
  if (trimmed.includes("avatar-placeholder.svg")) return true;
  if (trimmed.startsWith("data:image/svg+xml")) return true;
  return false;
}

/**
 * Verifica se a URL do avatar foi manualmente enviada pelo usuário (ex: foto de perfil personalizada).
 * Retorna true se for um data URI de imagem (base64 WebP/PNG/JPG compressed) ou upload no Firebase Storage.
 */
export function isCustomUploadedAvatar(url?: string | null): boolean {
  if (!url || typeof url !== "string" || url.trim().length === 0) return false;
  if (isGenericAvatar(url)) return false;
  const trimmed = url.trim().toLowerCase();
  if (trimmed.includes("images.unsplash.com")) return false;
  if (trimmed.includes("googleusercontent.com")) return false;
  if (trimmed.startsWith("data:image/")) return true;
  if (trimmed.includes("firebasestorage.googleapis.com") || trimmed.includes("storage.googleapis.com")) return true;
  return false;
}

/**
 * Extrai a foto do provedor Google OAuth do objeto FirebaseUser com resiliência.
 * Verifica fbUser.photoURL e também os provedores em fbUser.providerData (providerId: 'google.com').
 */
export function getGoogleProviderPhoto(fbUser?: any): string | null {
  if (!fbUser) return null;

  // 1. Tenta foto explícita no campo photoURL do objeto FirebaseUser
  if (
    fbUser.photoURL &&
    typeof fbUser.photoURL === "string" &&
    !isGenericAvatar(fbUser.photoURL)
  ) {
    return fbUser.photoURL.trim();
  }

  // 2. Tenta foto no array de provedores (ex: google.com)
  if (Array.isArray(fbUser.providerData)) {
    const googleProv = fbUser.providerData.find(
      (p: any) => p && (p.providerId === "google.com" || p.providerId === "google")
    );
    if (googleProv?.photoURL && !isGenericAvatar(googleProv.photoURL)) {
      return googleProv.photoURL.trim();
    }
  }

  return null;
}

const AVATAR_INSTITUTIONAL_PALETTES: ReadonlyArray<{ bg: string; fg: string; ring: string }> = [
  { bg: "#E6F4EC", fg: "#006B31", ring: "#B7E1C8" },
  { bg: "#E8F2FC", fg: "#1D4ED8", ring: "#BFDBFE" },
  { bg: "#EEF2FF", fg: "#3730A3", ring: "#C7D2FE" },
  { bg: "#ECFDF5", fg: "#047857", ring: "#A7F3D0" },
  { bg: "#F0FDFA", fg: "#0F766E", ring: "#99F6E4" },
  { bg: "#FEF3C7", fg: "#92400E", ring: "#FDE68A" },
  { bg: "#F3E8FF", fg: "#6B21A8", ring: "#DDD6FE" },
  { bg: "#F1F5F9", fg: "#334155", ring: "#CBD5E1" },
];

function escapeSvgText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function extractSafeInitials(name?: string | null): string {
  if (!name || typeof name !== "string") return "U";
  // Remove marcações HTML/XML e caracteres de controle antes de extrair iniciais
  const cleaned = name
    .replace(/<[^>]*>/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "U";

  const parts = cleaned.split(" ").filter(Boolean);
  if (parts.length === 1) {
    const chars = Array.from(parts[0]).slice(0, 2).join("");
    return (chars || "U").toUpperCase();
  }

  const first = Array.from(parts[0])[0] || "";
  const last = Array.from(parts[parts.length - 1])[0] || "";
  return ((first + last) || "U").toUpperCase();
}

function computeDeterministicPaletteIndex(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % AVATAR_INSTITUTIONAL_PALETTES.length;
}

/**
 * Gera localmente um avatar SVG determinístico com iniciais (sem chamadas a APIs externas).
 * Protegido contra injeção XML/SVG/XSS via sanitização e escape estrito.
 */
export function generateLocalInitialsAvatar(name?: string | null): string {
  const safeSeed =
    name && typeof name === "string" && name.trim().length > 0
      ? name.trim().toLowerCase()
      : "user";
  const initials = escapeSvgText(extractSafeInitials(name));
  const palette = AVATAR_INSTITUTIONAL_PALETTES[computeDeterministicPaletteIndex(safeSeed)];

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" role="img" aria-label="Avatar">` +
    `<rect width="128" height="128" rx="28" fill="${palette.bg}"/>` +
    `<rect x="3" y="3" width="122" height="122" rx="25" fill="none" stroke="${palette.ring}" stroke-width="4"/>` +
    `<text x="64" y="75" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="46" font-weight="700" letter-spacing="1" fill="${palette.fg}">${initials}</text>` +
    `</svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * Retorna a URL segura de avatar com fallback determinístico 100% local.
 * Preserva fotos reais (Google OAuth, Storage, Base64 customizado) e intercepta
 * URLs legadas do api.dicebear.com para evitar envio de nomes a terceiros.
 */
export function getSafeAvatarUrl(avatarUrl?: string | null, name?: string | null): string {
  if (
    avatarUrl &&
    typeof avatarUrl === "string" &&
    avatarUrl.trim().length > 0 &&
    avatarUrl.trim() !== "undefined" &&
    avatarUrl.trim() !== "null" &&
    !avatarUrl.trim().toLowerCase().includes("dicebear.com")
  ) {
    return avatarUrl.trim();
  }
  return generateLocalInitialsAvatar(name);
}

/**
 * Manipulador à prova de falhas para o evento onError de avatares (100% local, sem chamadas externas).
 * Elimina completamente qualquer possibilidade de loop recursivo infinito:
 *
 * 1. Falha na foto primária (Google, Custom, URL legada) -> Aplica SVG local determinístico com iniciais
 * 2. Falha subsequente no SVG com iniciais -> Aplica asset local /avatar-placeholder.svg
 * 3. Falha no asset local (servidor estático 404/offline) -> Aplica inline SVG data URI imutável
 * 4. Qualquer erro subsequente -> Desliga incondicionalmente (target.onerror = null) e não altera src
 */
export function handleAvatarError(
  e: React.SyntheticEvent<HTMLImageElement, Event> | { currentTarget: HTMLImageElement },
  name?: string | null
): void {
  const target = e.currentTarget;
  if (!target) return;

  const currentSrc = target.src || "";

  // Se já está no fallback final imutável, encerra incondicionalmente sem loop
  if (
    target.dataset?.fallbackApplied === "final" ||
    currentSrc === INLINE_AVATAR_SVG_DATA_URI
  ) {
    target.onerror = null;
    if (target.dataset) {
      target.dataset.fallbackApplied = "final";
    }
    return;
  }

  // Se o asset local também falhou (ex: servidor estático offline ou 404), usa data URI inline imutável
  if (target.dataset?.fallbackApplied === "local" || currentSrc.includes("avatar-placeholder.svg")) {
    if (target.dataset) {
      target.dataset.fallbackApplied = "final";
    }
    target.onerror = null;
    target.src = INLINE_AVATAR_SVG_DATA_URI;
    return;
  }

  // Se a falha ocorreu no SVG com iniciais, aplica o asset estático local /avatar-placeholder.svg
  if (
    target.dataset?.fallbackApplied === "initials" ||
    (currentSrc.startsWith("data:image/svg+xml") && currentSrc !== INLINE_AVATAR_SVG_DATA_URI)
  ) {
    if (target.dataset) {
      target.dataset.fallbackApplied = "local";
    }
    target.onerror = null;
    target.src = LOCAL_AVATAR_FALLBACK;
    return;
  }

  // Se a falha ocorreu na URL primária (Google, foto customizada, URL externa/legada), aplica iniciais locais
  if (target.dataset) {
    target.dataset.fallbackApplied = "initials";
  }
  target.onerror = null;
  target.src = generateLocalInitialsAvatar(name);
}
