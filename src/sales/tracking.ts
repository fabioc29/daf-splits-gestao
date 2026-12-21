/**
 * Código de rastreio manual da venda.
 *
 * O código fica em sale.mandaBem.tracking: é o campo que o feed do CRM
 * (daf_crm_feed, contrato daf-crm-feed-v2) devolve como data.sales[].trackingCode.
 * Não mude o nome nem o lugar do campo sem combinar com o CRM.
 */

export type TrackingSale = {
  channel?: string;
  marketplace?: string;
  shippingMethod?: string;
  mandaBem?: {
    envioId?: string;
    service?: string;
    status?: string;
    tracking?: string;
    createdAt?: string;
  };
};

export const TRACKING_MAX_LENGTH = 40;

export type TrackingParse =
  | { ok: true; code: string | null }
  | { ok: false; error: string };

/**
 * Tira os espaços, passa para maiúsculas e aceita só letras, números e hífen,
 * de 1 a 40 caracteres. Texto vazio quer dizer "sem rastreio" (code null).
 */
export function normalizeTrackingCode(raw: unknown): TrackingParse {
  const code = String(raw ?? "").replace(/\s+/g, "").toUpperCase();
  if (!code) return { ok: true, code: null };
  if (code.length > TRACKING_MAX_LENGTH) {
    return { ok: false, error: `O código de rastreio pode ter no máximo ${TRACKING_MAX_LENGTH} caracteres.` };
  }
  if (!/^[A-Z0-9-]+$/.test(code)) {
    return { ok: false, error: "Use só letras, números e hífen no código de rastreio." };
  }
  return { ok: true, code };
}

/** Rastreio não se aplica a marketplace (TikTok Shop, Shopee) nem a entrega Uber/Pessoalmente. */
export function trackingAllowed(sale: TrackingSale) {
  if (sale.channel === "marketplace" || Boolean(sale.marketplace)) return false;
  const method = String(sale.shippingMethod || "").trim();
  if (method === "Uber/Pessoalmente" || method === "TikTok Shop" || method === "Shopee") return false;
  return true;
}

/**
 * Devolve a venda com o código gravado em sale.mandaBem.tracking. Cria
 * sale.mandaBem se não existir e preserva envioId, service, status e createdAt.
 * Com code null, apaga só o tracking (e o objeto mandaBem, se ficar vazio).
 */
export function withTrackingCode<T extends TrackingSale>(sale: T, code: string | null): T {
  const current = { ...(sale.mandaBem || {}) };
  if (code) {
    return { ...sale, mandaBem: { ...current, tracking: code } };
  }
  delete current.tracking;
  const next = { ...sale };
  if (Object.values(current).some((value) => value !== undefined && value !== "")) {
    next.mandaBem = current;
  } else {
    delete next.mandaBem;
  }
  return next;
}
