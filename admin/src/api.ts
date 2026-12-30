/** Small typed client for the admin API (cookies carry the session). */
export class ApiError extends Error {
  constructor(public status: number, message: string, public issues?: { path: string; message: string }[]) {
    super(message);
  }
}

/** Window event fired when an admin API call says the user is no longer signed in. */
export const SIGNED_OUT = "juhudi-admin:signed-out";

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: {} };
  if (body instanceof FormData) init.body = body;
  else if (typeof body === "string") {
    init.body = body;
    (init.headers as Record<string, string>)["Content-Type"] = "text/csv";
  } else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  const res = await fetch(url, init);
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    // The session ended (expired, signed out elsewhere, password reset or blocked): back to the login screen.
    if (res.status === 401 && url.startsWith("/api/admin/")) dispatchEvent(new Event(SIGNED_OUT));
    const msg = (data && typeof data === "object" && (data.error || data.message)) || `Request failed (${res.status})`;
    throw new ApiError(res.status, String(msg), data?.issues);
  }
  return data as T;
}

export const api = {
  get: <T>(url: string) => request<T>("GET", url),
  post: <T>(url: string, body?: unknown) => request<T>("POST", url, body),
  patch: <T>(url: string, body?: unknown) => request<T>("PATCH", url, body),
  put: <T>(url: string, body?: unknown) => request<T>("PUT", url, body),
  del: <T>(url: string) => request<T>("DELETE", url),
};

export const kes = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `KSh ${n.toLocaleString("en-KE")}`);
export const when = (d: string | Date) =>
  new Date(d).toLocaleString("en-KE", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/* ----------------------------------------------------------------- types */
export type Role = "customer" | "staff" | "admin";
export type Me = { id: string; name: string; email: string; role: Role };
export type OrderStatus = "new" | "confirmed" | "awaiting_payment" | "paid" | "dispatched" | "ready_for_pickup" | "completed" | "cancelled";
export const STATUS_LABEL: Record<OrderStatus, string> = {
  new: "New",
  confirmed: "Confirmed",
  awaiting_payment: "Awaiting payment",
  paid: "Paid",
  dispatched: "Dispatched",
  ready_for_pickup: "Ready for pickup",
  completed: "Completed",
  cancelled: "Cancelled",
};
export type Order = {
  id: string; ref: string; status: OrderStatus; customerName: string; customerPhone: string; fulfilment: "delivery" | "pickup";
  county: string | null; town: string | null; notes: string | null; subtotalKes: number; deliveryFeeKes: number | null; totalKes: number; createdAt: string; source: string;
  /** Email of the customer account that placed it (website orders), or null. */
  customerEmail: string | null;
  paymentPlan: "full" | "installments"; planDepositPercent: number | null; planFrequency: "weekly" | "monthly" | null; planCount: number | null;
  /** Exact deposit agreed by an admin (KSh), or null when the deposit is planDepositPercent of the total. */
  planDepositKes: number | null;
};
export type PlanSummary = {
  schedule: { seq: number; dueDate: string; amountKes: number; paidKes: number; status: "paid" | "part" | "due" | "overdue" | "upcoming" }[];
  paidKes: number; balanceKes: number; next: { dueDate: string; amountKes: number } | null; overdueKes: number;
};
export const day = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString("en-KE", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
export type OrderDetail = Order & {
  items: { id: number; productName: string; unitPriceKes: number; qty: number; lineTotalKes: number }[];
  history: { id: number; fromStatus: OrderStatus | null; toStatus: OrderStatus; note: string | null; at: string }[];
  payments: { id: number; method: string; status: string; amountKes: number; reference: string | null; createdAt: string }[];
  allowedTransitions: OrderStatus[];
  plan: PlanSummary | null;
  mpesaEnabled: boolean;
  /** Ready-made WhatsApp message about the current status, for the customer. */
  whatsappUpdate: string;
  /** WhatsApp message with the private invoice link; null when the order is cancelled. */
  whatsappInvoice: string | null;
};
/** "+254712345678" -> "https://wa.me/254712345678?text=..." */
export const waLink = (e164: string, text?: string) => `https://wa.me/${e164.replace(/\D/g, "")}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
export const displayPhone = (e164: string) => (/^\+254\d{9}$/.test(e164) ? `0${e164.slice(4, 7)} ${e164.slice(7, 10)} ${e164.slice(10)}` : e164);
export type Category = { id: number; name: string; slug: string; icon: string | null; sortOrder: number; isActive: boolean; productCount?: number };
export type ProductImage = { id: number; url: string; thumbUrl: string | null; alt: string | null; sortOrder: number };
export type Product = {
  id: string; slug: string; sku: string | null; name: string; description: string | null; categoryId: number; priceKes: number | null; compareAtPriceKes: number | null;
  /** The shop shows "Ask for price" instead of the price (the price is kept for staff). */
  hidePrice: boolean;
  stockStatus: "in_stock" | "low" | "out" | "on_request"; stockQty: number | null; isNew: boolean; isFeatured: boolean; isActive: boolean; specs: Record<string, string>;
  images: ProductImage[]; category?: { name: string };
};
export type Paged<T> = { rows: T[]; total: number; page: number; pageSize: number };
