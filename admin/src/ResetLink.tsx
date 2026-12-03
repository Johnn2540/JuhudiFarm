/**
 * "Create reset link": an admin makes a one-time password reset link and sends it to the customer on WhatsApp
 * (the shop sends no email). Shared by Users and Requests.
 */
import { useEffect, useRef, useState } from "react";
import { api, displayPhone, waLink } from "./api";
import { useAction, useToast } from "./ui";

type Link = { url: string; expiresAt: string; name: string; phone: string | null; whatsappText: string };

/** Button that creates the link and opens the dialog. `requestPhone` is the number a "forgot password" request came from. */
export function ResetLinkButton({ userId, name, requestPhone, inquiryId, onDone, className = "btn small" }: { userId: string; name: string; requestPhone?: string; inquiryId?: number; onDone?: () => void; className?: string }) {
  const { busy, run } = useAction();
  const [link, setLink] = useState<Link | null>(null);
  const create = async () => {
    if (!confirm(`Create a password reset link for ${name}? Any earlier link for this account stops working.`)) return;
    const r = await run(() => api.post<Link>(`/api/admin/users/${userId}/reset-link`, inquiryId ? { inquiryId } : {}));
    if (r) setLink(r);
  };
  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={create}>{busy ? "Creating…" : "Create reset link"}</button>
      {link && <ResetLinkDialog link={link} requestPhone={requestPhone} onClose={() => { setLink(null); onDone?.(); }} />}
    </>
  );
}

function ResetLinkDialog({ link, requestPhone, onClose }: { link: Link; requestPhone?: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link.url);
    } catch {
      const i = ref.current!.querySelector<HTMLInputElement>("input.rl-url")!;
      i.select();
      document.execCommand("copy");
    }
    setCopied(true);
    toast("Link copied");
  };
  const acct = link.phone;
  const other = requestPhone && requestPhone !== acct ? requestPhone : null;
  const until = new Date(link.expiresAt).toLocaleString("en-KE", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <dialog ref={ref} className="dialog" aria-labelledby="rl-t" onClose={onClose} onCancel={onClose}>
      <h2 id="rl-t">Reset link for {link.name}</h2>
      <p className="muted small">Works once, until {until}. When they open it they choose a new password and are signed out on other devices.</p>
      {(other || !acct) && (
        <div className="warn" role="note">
          <b>Check it's really them first.</b>{" "}
          {!acct
            ? "This account has no phone number saved, so we can't be sure who asked."
            : `The request came from ${displayPhone(other!)}, but the account's phone is ${displayPhone(acct)}.`}{" "}
          Anyone with this link can take over the account: call the customer and confirm (for example an order number) before sending it.
        </div>
      )}
      <label className="field">
        <span className="field-l">Reset link</span>
        <span className="rl-row">
          <input className="rl-url" readOnly value={link.url} onFocus={(e) => e.target.select()} />
          <button type="button" className="btn" onClick={copy}>{copied ? "Copied ✓" : "Copy"}</button>
        </span>
      </label>
      <div className="rl-send">
        {acct && <a className="btn wa" href={waLink(acct, link.whatsappText)} target="_blank" rel="noreferrer">Send on WhatsApp to {displayPhone(acct)}</a>}
        {other && <a className="btn" href={waLink(other, link.whatsappText)} target="_blank" rel="noreferrer">Send to {displayPhone(other)} (request)</a>}
      </div>
      <div className="form-actions"><button type="button" className="btn primary" onClick={() => ref.current!.close()}>Done</button></div>
    </dialog>
  );
}
