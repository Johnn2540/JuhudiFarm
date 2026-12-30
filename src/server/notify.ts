/**
 * Outbound notifications (SMS via Africa's Talking, email via Resend).
 * Without credentials every message is logged and kept in `outbox` (useful in development and tests).
 * Sending never throws: a failed SMS must not fail an order.
 */
import type { Config } from "./config.ts";

export type Message = { channel: "sms" | "email"; to: string[]; subject?: string; text: string; at: Date; sent: boolean; error?: string };

export interface Notifier {
  sms(to: string[], text: string): Promise<void>;
  email(to: string[], subject: string, text: string): Promise<void>;
  /** Last messages (most recent last). Always populated, also when providers are configured. */
  outbox: Message[];
}

type Fetch = typeof fetch;

export function createNotifier(cfg: Config, fetchImpl: Fetch = fetch, log: (m: string) => void = console.log): Notifier {
  const outbox: Message[] = [];
  const record = (m: Message) => {
    outbox.push(m);
    if (outbox.length > 200) outbox.shift();
  };
  const smsLive = Boolean(cfg.AT_USERNAME && cfg.AT_API_KEY);
  const emailLive = Boolean(cfg.RESEND_API_KEY);

  return {
    outbox,
    async sms(to, text) {
      const recipients = to.filter(Boolean);
      if (!recipients.length) return;
      if (!smsLive) {
        log(`[sms:dev] to ${recipients.join(", ")}: ${text}`);
        record({ channel: "sms", to: recipients, text, at: new Date(), sent: false });
        return;
      }
      try {
        const host = cfg.AT_USERNAME === "sandbox" ? "api.sandbox.africastalking.com" : "api.africastalking.com";
        const body = new URLSearchParams({ username: cfg.AT_USERNAME!, to: recipients.join(","), message: text });
        if (cfg.AT_SENDER_ID) body.set("from", cfg.AT_SENDER_ID);
        const res = await fetchImpl(`https://${host}/version1/messaging`, {
          method: "POST",
          headers: { apiKey: cfg.AT_API_KEY!, Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
          body,
        });
        if (!res.ok) throw new Error(`Africa's Talking HTTP ${res.status}: ${await res.text()}`);
        record({ channel: "sms", to: recipients, text, at: new Date(), sent: true });
      } catch (e) {
        log(`[sms:error] ${(e as Error).message}`);
        record({ channel: "sms", to: recipients, text, at: new Date(), sent: false, error: (e as Error).message });
      }
    },
    async email(to, subject, text) {
      const recipients = to.filter(Boolean);
      if (!recipients.length) return;
      if (!emailLive) {
        log(`[email:dev] to ${recipients.join(", ")}: ${subject}`);
        record({ channel: "email", to: recipients, subject, text, at: new Date(), sent: false });
        return;
      }
      try {
        const res = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: { Authorization: `Bearer ${cfg.RESEND_API_KEY}`, "Content-Type": "application/json" },
          body: JSON.stringify({ from: cfg.EMAIL_FROM, to: recipients, subject, text }),
        });
        if (!res.ok) throw new Error(`Resend HTTP ${res.status}: ${await res.text()}`);
        record({ channel: "email", to: recipients, subject, text, at: new Date(), sent: true });
      } catch (e) {
        log(`[email:error] ${(e as Error).message}`);
        record({ channel: "email", to: recipients, subject, text, at: new Date(), sent: false, error: (e as Error).message });
      }
    },
  };
}
