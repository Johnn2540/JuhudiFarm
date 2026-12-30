/**
 * M-Pesa Daraja STK Push ("Lipa na M-Pesa Online"): sends a payment prompt to the customer's phone.
 * Safaricom then POSTs the result to our callback URL. Enabled only when configured (see config.ts).
 */
import type { Config } from "./config.ts";

type Fetch = typeof fetch;

export type StkResult = { merchantRequestId: string; checkoutRequestId: string; customerMessage: string };
export type StkCallback = {
  checkoutRequestId: string;
  resultCode: number;
  resultDesc: string;
  amount?: number;
  receipt?: string;
  phone?: string;
};

export function mpesaConfigured(cfg: Config) {
  return Boolean(cfg.MPESA_ENABLED && cfg.MPESA_CONSUMER_KEY && cfg.MPESA_CONSUMER_SECRET && cfg.MPESA_SHORTCODE && cfg.MPESA_PASSKEY && cfg.MPESA_CALLBACK_SECRET);
}

/** Safaricom timestamp: yyyyMMddHHmmss in Kenyan time (UTC+3). */
export function mpesaTimestamp(now = new Date()) {
  return new Date(now.getTime() + 3 * 3600_000).toISOString().replace(/[-:T]/g, "").slice(0, 14);
}

export function createMpesa(cfg: Config, fetchImpl: Fetch = fetch) {
  const host = cfg.MPESA_ENV === "production" ? "https://api.safaricom.co.ke" : "https://sandbox.safaricom.co.ke";
  let token: { value: string; expires: number } | null = null;

  async function accessToken() {
    if (token && token.expires > Date.now() + 30_000) return token.value;
    const basic = Buffer.from(`${cfg.MPESA_CONSUMER_KEY}:${cfg.MPESA_CONSUMER_SECRET}`).toString("base64");
    const res = await fetchImpl(`${host}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${basic}` } });
    if (!res.ok) throw new Error(`M-Pesa auth failed (HTTP ${res.status})`);
    const j = (await res.json()) as { access_token: string; expires_in: string | number };
    token = { value: j.access_token, expires: Date.now() + Number(j.expires_in) * 1000 };
    return token.value;
  }

  return {
    callbackUrl: `${cfg.BASE_URL.replace(/\/$/, "")}/api/mpesa/callback/${cfg.MPESA_CALLBACK_SECRET}`,
    async stkPush(opts: { phoneE164: string; amountKes: number; accountRef: string; description: string }): Promise<StkResult> {
      const ts = mpesaTimestamp();
      const password = Buffer.from(`${cfg.MPESA_SHORTCODE}${cfg.MPESA_PASSKEY}${ts}`).toString("base64");
      const phone = opts.phoneE164.replace(/^\+/, "");
      const res = await fetchImpl(`${host}/mpesa/stkpush/v1/processrequest`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          BusinessShortCode: cfg.MPESA_SHORTCODE,
          Password: password,
          Timestamp: ts,
          TransactionType: cfg.MPESA_TRANSACTION_TYPE,
          Amount: Math.round(opts.amountKes),
          PartyA: phone,
          PartyB: cfg.MPESA_PARTY_B ?? cfg.MPESA_SHORTCODE,
          PhoneNumber: phone,
          CallBackURL: this.callbackUrl,
          AccountReference: opts.accountRef.slice(0, 12),
          TransactionDesc: opts.description.slice(0, 13),
        }),
      });
      const j = (await res.json().catch(() => ({}))) as Record<string, string>;
      if (!res.ok || j.ResponseCode !== "0") throw new Error(`M-Pesa STK push failed: ${j.errorMessage ?? j.ResponseDescription ?? res.status}`);
      return { merchantRequestId: j.MerchantRequestID!, checkoutRequestId: j.CheckoutRequestID!, customerMessage: j.CustomerMessage ?? "" };
    },
  };
}

/** Parses Safaricom's STK callback body. Returns null if it isn't a valid callback. */
export function parseStkCallback(body: unknown): StkCallback | null {
  const cb = (body as { Body?: { stkCallback?: Record<string, unknown> } })?.Body?.stkCallback;
  if (!cb || typeof cb.CheckoutRequestID !== "string") return null;
  const items = ((cb.CallbackMetadata as { Item?: { Name: string; Value?: string | number }[] })?.Item ?? []).reduce<Record<string, string | number | undefined>>(
    (acc, i) => ((acc[i.Name] = i.Value), acc),
    {},
  );
  return {
    checkoutRequestId: cb.CheckoutRequestID,
    resultCode: Number(cb.ResultCode),
    resultDesc: String(cb.ResultDesc ?? ""),
    amount: items.Amount !== undefined ? Number(items.Amount) : undefined,
    receipt: items.MpesaReceiptNumber !== undefined ? String(items.MpesaReceiptNumber) : undefined,
    phone: items.PhoneNumber !== undefined ? `+${items.PhoneNumber}` : undefined,
  };
}
