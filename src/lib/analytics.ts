/**
 * Universal Analytics & Monitoring Service
 * Integrates Google Analytics (gtag.js), Firebase Analytics, and Backend Monitoring
 */

import { logFirebaseEvent } from './firebase';

declare global {
  interface Window {
    dataLayer: any[];
    gtag: (...args: any[]) => void;
  }
}

const defaultMeasurementId =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_GA_MEASUREMENT_ID) ||
  (typeof process !== 'undefined' && process.env?.VITE_GA_MEASUREMENT_ID) ||
  '';

let gtagLoadFailed = false;

export function resetGoogleAnalyticsStateForTesting() {
  gtagLoadFailed = false;
}

// Helper to check whether Google Analytics / GTM script is already present in DOM
export function isGoogleAnalyticsScriptPresent(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    (typeof document.getElementById === 'function' && document.getElementById('ga-gtag-script')) ||
    (typeof document.querySelector === 'function' && document.querySelector('script[src*="googletagmanager.com/gtag/js"]'))
  );
}

// Initialize Google Analytics Global Tracking
export function initGoogleAnalytics(measurementId = defaultMeasurementId) {
  if (
    typeof window === 'undefined' ||
    !measurementId ||
    typeof measurementId !== 'string' ||
    !measurementId.trim() ||
    measurementId.trim() === 'undefined' ||
    measurementId.trim() === 'null' ||
    measurementId.trim() === 'G-'
  ) {
    return;
  }

  // Do not attempt external GTM injection when offline or after a prior load failure (no infinite retries)
  if (gtagLoadFailed) {
    return;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    console.debug('[Analytics Notice] Navegador offline: carregamento do Google Analytics adiado sem erro.');
    return;
  }

  const cleanId = measurementId.trim();

  // Deduplication check: prevent multiple injections if gtag.js is already in DOM (e.g. injected by Firebase SDK)
  if (isGoogleAnalyticsScriptPresent()) {
    console.debug(`[Analytics Notice] Script do Google Analytics já presente no DOM. Evitando injeção duplicada para ${cleanId}.`);
    return;
  }

  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    try {
      window.dataLayer.push(arguments);
    } catch (_) {}
  };
  window.gtag('js', new Date());
  window.gtag('config', cleanId, { send_page_view: true });

  const script = document.createElement('script');
  script.id = 'ga-gtag-script';
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${cleanId}`;
  script.onerror = () => {
    gtagLoadFailed = true;
    console.warn(`[Analytics Notice] Não foi possível carregar o script do Google Analytics (${cleanId}). O aplicativo continuará funcionando normalmente.`);
  };
  document.head.appendChild(script);

  console.log(`Google Analytics (${cleanId}) inicializado.`);
}

const BLOCKED_CLIENT_ANALYTICS_KEYS = new Set([
  'email',
  'useremail',
  'targetemail',
  'recipientemail',
  'uid',
  'userid',
  'targetuserid',
  'phone',
  'telefone',
  'whatsapp',
  'contact',
  'contactinfo',
  'privatecontactinfo',
  'privatecontactphone',
  'cpf',
  'rg',
  'matricula',
  'registrationnumber',
  'name',
  'fullname',
  'username',
  'password',
  'token',
  'idtoken',
  'oobcode',
  'apikey',
  'authorization',
  'ip',
  'ipaddress',
  'useragent',
  'page_location',
  'url',
  'href',
  'search',
  'query',
]);

export function sanitizeClientAnalyticsPath(rawPathOrUrl?: string | null): string {
  if (!rawPathOrUrl || typeof rawPathOrUrl !== 'string') return '/';
  const trimmed = rawPathOrUrl.trim();
  if (!trimmed) return '/';

  let pathname = trimmed;
  if (/^https?:\/\//i.test(pathname)) {
    try {
      pathname = new URL(pathname).pathname;
    } catch {
      return '/';
    }
  }

  pathname = pathname.split('?')[0].split('#')[0];
  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }
  pathname = pathname.replace(/\/{2,}/g, '/').replace(/[^\w\-/.]/g, '').slice(0, 120);
  return pathname || '/';
}

export function getClientDeviceCategory(userAgentOverride?: string): 'mobile' | 'tablet' | 'desktop' | 'unknown' {
  const ua = (
    typeof userAgentOverride === 'string'
      ? userAgentOverride
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : ''
  ).toLowerCase();
  if (!ua) return 'unknown';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android.*mobile|windows phone|blackberry/i.test(ua)) return 'mobile';
  if (/mozilla|chrome|safari|firefox|edg|opera|linux|macintosh|windows nt/i.test(ua)) return 'desktop';
  return 'unknown';
}

export function sanitizeClientAnalyticsParams(
  params: Record<string, any> = {}
): Record<string, string | number | boolean> {
  if (!params || typeof params !== 'object' || Array.isArray(params)) return {};
  const sanitized: Record<string, string | number | boolean> = {};
  const entries = Object.entries(params).slice(0, 12);

  for (const [rawKey, rawVal] of entries) {
    const key = String(rawKey || '').trim().slice(0, 40);
    if (!key || !/^[a-zA-Z0-9_.-]+$/.test(key)) continue;
    if (BLOCKED_CLIENT_ANALYTICS_KEYS.has(key.toLowerCase())) continue;

    if (typeof rawVal === 'boolean') {
      sanitized[key] = rawVal;
    } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      sanitized[key] = rawVal;
    } else if (typeof rawVal === 'string') {
      const cleaned = rawVal.trim().slice(0, 120);
      if (!cleaned) continue;
      if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(cleaned)) continue;
      if (/[?&](oobcode|token|key|secret|email|uid)=/i.test(cleaned)) continue;
      sanitized[key] = /^https?:\/\//i.test(cleaned)
        ? sanitizeClientAnalyticsPath(cleaned)
        : cleaned;
    }
  }

  return sanitized;
}

// Track Custom Event across Google Analytics, Firebase, and Backend API
export function trackCustomEvent(eventName: string, params: Record<string, any> = {}) {
  const safeEventName = typeof eventName === 'string' ? eventName.trim().slice(0, 64) : '';
  if (!safeEventName) return;

  const timestamp = new Date().toISOString();
  const safeParams = sanitizeClientAnalyticsParams(params);
  const safePath = sanitizeClientAnalyticsPath(
    typeof window !== 'undefined' ? window.location?.pathname : '/'
  );
  const deviceCategory = getClientDeviceCategory();

  // 1. Google Analytics Event (somente se opt-in habilitado)
  if (!gtagLoadFailed && typeof window !== 'undefined' && typeof window.gtag === 'function') {
    try {
      window.gtag('event', safeEventName, safeParams);
    } catch (e) {
      console.warn("Erro ao registrar evento no Google Analytics:", e);
    }
  }

  // 2. Firebase Analytics Event (somente se opt-in habilitado)
  try {
    logFirebaseEvent(safeEventName, safeParams);
  } catch (e) {
    console.warn("Erro ao registrar evento no Firebase Analytics:", e);
  }

  // 3. Backend Express/Serverless Analytics Endpoint (dados estritamente minimizados: sem IP/UA bruto/query/PII)
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (!isOffline && typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      fetch('/api/analytics/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventName: safeEventName,
          params: safeParams,
          timestamp,
          path: safePath,
          deviceCategory,
        }),
      })
        .then((res) => {
          if (!res.ok) {
            // Endpoint indisponível ou rate-limited — não interrompe o fluxo do usuário
          }
        })
        .catch(() => {
          // Non-blocking background analytics ping failure
        });
    } catch (_) {}
  }
}

// Track Pageview (somente título e pathname sem query string ou hash)
export function trackPageView(pageName: string) {
  const safePath = sanitizeClientAnalyticsPath(
    typeof window !== 'undefined' ? window.location?.pathname : '/'
  );
  trackCustomEvent('page_view', {
    page_title: String(pageName || '').trim().slice(0, 80),
    page_path: safePath,
  });
}
