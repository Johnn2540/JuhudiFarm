import { api, displayPhone, waLink, when, type Me, type Paged } from "../api";
import { useRouter } from "../router";
import { ResetLinkButton } from "../ResetLink";
import { Loading, PageHead, Pager, useAction, useLoad } from "../ui";

type Inquiry = {
  id: number;
  kind: "request" | "password_reset";
  name: string | null;
  phone: string;
  email: string | null;
  message: string | null;
  productName: string | null;
  userId: string | null;
  customerEmail: string | null;
  accountPhone: string | null;
  handled: boolean;
  createdAt: string;
};

export function Inquiries({ me }: { me: Me }) {
  const { query, go } = useRouter();
  const handled = query.get("handled") ?? "false";
  const page = Number(query.get("page") ?? 1);
  const { data, error, reload } = useLoad(() => api.get<Paged<Inquiry>>(`/api/admin/inquiries?handled=${handled}&page=${page}`), [handled, page]);
  const { busy, run } = useAction();
  const isAdmin = me.role === "admin";
  return (
    <>
      <PageHead
        title="Requests & call-backs"
        sub="Call-backs about a product, requests sent from My account (quotes, questions, delivery) and “forgot password” requests. Call them, then mark the request done; signed-in customers see that in their account. For a forgotten password, an admin creates a reset link and sends it on WhatsApp."
      />
      <div className="toolbar"><div className="chips">
        {[["false", "To call"], ["true", "Done"], ["all", "All"]].map(([v, l]) => <button key={v} className={`chip${handled === v ? " on" : ""}`} onClick={() => go(`/inquiries?handled=${v}`)}>{l}</button>)}
      </div></div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">{handled === "false" ? "No requests waiting. 🎉" : "Nothing here."}</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Customer</th><th>Request</th><th>Received</th><th></th></tr></thead>
            <tbody>
              {data.rows.map((i) => {
                const reset = i.kind === "password_reset";
                const email = i.customerEmail ?? i.email;
                return (
                  <tr key={i.id} className={i.handled ? "dim" : ""}>
                    <td>
                      <b>{i.name || "—"}</b>
                      {reset ? <span className="tag key">Password</span> : i.customerEmail && <span className="tag web">Account</span>}
                      <div><a href={`tel:${i.phone}`}>{displayPhone(i.phone)}</a></div>
                      {email && <div className="muted small">{email}</div>}
                    </td>
                    <td>
                      {reset ? (
                        <>
                          <b>Forgot password</b>
                          <div className="small">
                            {!i.userId
                              ? "No shop account uses this email. Call them: they may have used another email, or can create a new account."
                              : i.accountPhone && i.accountPhone !== i.phone
                                ? `⚠ Account phone is ${displayPhone(i.accountPhone)}, not the number on this request. Confirm it's them before sending a link.`
                                : !i.accountPhone
                                  ? "⚠ The account has no phone saved. Confirm it's them before sending a link."
                                  : "Phone matches the account."}
                          </div>
                        </>
                      ) : (
                        <>
                          {i.productName ? <>About: <b>{i.productName}</b></> : i.message ? null : "General call-back"}
                          {i.message && <div className="pre">{i.message}</div>}
                        </>
                      )}
                    </td>
                    <td className="small">{when(i.createdAt)}</td>
                    <td className="row-actions">
                      {reset && i.userId && !i.handled && (isAdmin
                        ? <ResetLinkButton className="btn small primary" userId={i.userId} name={i.name || email || "this customer"} requestPhone={i.phone} inquiryId={i.id} onDone={reload} />
                        : <span className="muted small">Ask an admin to send a reset link</span>)}
                      <a className="btn small" href={`tel:${i.phone}`}>Call</a>
                      {(!reset || !i.userId) && <a className="btn small" href={waLink(i.phone, `Hello${i.name ? ` ${i.name}` : ""}, this is Juhudi Farm replying to your ${reset ? "password request" : "request"}${i.productName ? ` about ${i.productName}` : ""}.`)} target="_blank" rel="noreferrer">WhatsApp</a>}
                      <button className="btn small" disabled={busy} onClick={async () => { if (await run(() => api.patch(`/api/admin/inquiries/${i.id}`, { handled: !i.handled }), i.handled ? "Reopened" : "Marked done")) reload(); }}>{i.handled ? "Reopen" : "Mark done"}</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(`/inquiries?handled=${handled}&page=${p}`)} />}
    </>
  );
}
