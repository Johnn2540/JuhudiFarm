/** My account: any staff member or admin changes their own name, phone, sign-in email and password. */
import { useEffect, useState } from "react";
import { api, displayPhone, type Me, type Role } from "../api";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

type Account = { name: string; email: string; phone: string | null; role: Role; hasPassword: boolean; google: boolean };

export function Account({ onSaved }: { onSaved: (me: Me) => void }) {
  const { data, error, reload } = useLoad(() => api.get<Account>("/api/admin/account"), []);
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: "", email: "", phone: "", currentPassword: "" });
  const [pw, setPw] = useState({ current: "", next: "", again: "" });
  useEffect(() => {
    if (data) setF({ name: data.name, email: data.email, phone: data.phone ? displayPhone(data.phone) : "", currentPassword: "" });
  }, [data]);
  if (!data) return <Loading error={error} />;
  const emailChanged = f.email.trim().toLowerCase() !== data.email.toLowerCase();

  const saveDetails = async () => {
    if (emailChanged && !confirm(`Sign in with ${f.email.trim().toLowerCase()} from now on?`)) return;
    const body = { name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim() || null, ...(emailChanged ? { currentPassword: f.currentPassword } : {}) };
    const me = await run(() => api.patch<Me>("/api/admin/account", body), emailChanged ? "Saved. Use your new email the next time you sign in." : "Saved");
    if (me) {
      onSaved(me);
      reload();
    }
  };
  const savePassword = async () => {
    if (pw.next !== pw.again) return alert("The two new passwords are not the same.");
    if (await run(() => api.post("/api/admin/account/password", { currentPassword: pw.current, newPassword: pw.next }), "Password changed. Other devices were signed out.")) setPw({ current: "", next: "", again: "" });
  };

  return (
    <>
      <PageHead title="My account" sub={`Your own ${data.role === "admin" ? "admin" : "staff"} account. Change your details at any time.`} />
      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void saveDetails(); }}>
        <h2 className="wide">Your details</h2>
        <Field label="Name"><input required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></Field>
        <Field label="Phone (optional)" hint="Kenyan mobile, e.g. 0712 345 678. Admins use it to send you a reset link on WhatsApp if you forget your password."><input type="tel" maxLength={20} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="tel" /></Field>
        <Field label="Sign-in email" wide hint={data.google ? "You also sign in with Google: use the same address as your Google account." : "Use an address you own: Google sign-in with this address opens your account."}>
          <input type="email" required maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" />
        </Field>
        {emailChanged && (
          data.hasPassword
            ? <Field label="Current password" wide hint="Needed to change your sign-in email."><input type="password" required value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} autoComplete="current-password" /></Field>
            : <p className="wide err-text small">Your account signs in with Google only. Ask another admin to set a password for you before changing your email.</p>
        )}
        <div className="form-actions wide"><button className="btn primary" disabled={busy || (emailChanged && !data.hasPassword)}>Save details</button></div>
      </form>

      <form className="card form-grid" onSubmit={(e) => { e.preventDefault(); void savePassword(); }}>
        <h2 className="wide">Password</h2>
        {data.hasPassword ? (
          <>
            <Field label="Current password" wide><input type="password" required value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></Field>
            <Field label="New password" hint="At least 10 characters."><input type="password" required minLength={10} maxLength={128} value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></Field>
            <Field label="New password again"><input type="password" required minLength={10} maxLength={128} value={pw.again} onChange={(e) => setPw({ ...pw, again: e.target.value })} autoComplete="new-password" /></Field>
            <p className="muted small wide">Changing your password signs you out on every other phone or computer.</p>
            <div className="form-actions wide"><button className="btn primary" disabled={busy}>Change password</button></div>
          </>
        ) : (
          <p className="muted wide">You sign in with Google, so there is no password to change. If you'd like a password too, ask another admin to set one for you in Users.</p>
        )}
      </form>
    </>
  );
}
