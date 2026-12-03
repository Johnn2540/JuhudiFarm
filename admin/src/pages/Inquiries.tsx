import { api, displayPhone, waLink, when, type Paged } from "../api";
import { useRouter } from "../router";
import { Loading, PageHead, Pager, useAction, useLoad } from "../ui";

type Inquiry = { id: number; name: string | null; phone: string; message: string | null; productName: string | null; customerEmail: string | null; handled: boolean; createdAt: string };

export function Inquiries() {
  const { query, go } = useRouter();
  const handled = query.get("handled") ?? "false";
  const page = Number(query.get("page") ?? 1);
  const { data, error, reload } = useLoad(() => api.get<Paged<Inquiry>>(`/api/admin/inquiries?handled=${handled}&page=${page}`), [handled, page]);
  const { busy, run } = useAction();
  return (
    <>
      <PageHead title="Requests & call-backs" sub="Customers who asked for a call back about a product, and requests sent from My account on the website (quotes, questions, delivery). Call them, then mark the request done; signed-in customers see that in their account." />
      <div className="toolbar"><div className="chips">
        {[["false", "To call"], ["true", "Done"], ["all", "All"]].map(([v, l]) => <button key={v} className={`chip${handled === v ? " on" : ""}`} onClick={() => go(`/inquiries?handled=${v}`)}>{l}</button>)}
      </div></div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">{handled === "false" ? "No requests waiting. 🎉" : "Nothing here."}</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Customer</th><th>Request</th><th>Received</th><th></th></tr></thead>
            <tbody>
              {data.rows.map((i) => (
                <tr key={i.id} className={i.handled ? "dim" : ""}>
                  <td>
                    <b>{i.name || "—"}</b>{i.customerEmail && <span className="tag web">Account</span>}
                    <div><a href={`tel:${i.phone}`}>{displayPhone(i.phone)}</a></div>
                    {i.customerEmail && <div className="muted small"><a href={`mailto:${i.customerEmail}`}>{i.customerEmail}</a></div>}
                  </td>
                  <td>
                    {i.productName ? <>About: <b>{i.productName}</b></> : i.message ? null : "General call-back"}
                    {i.message && <div className="pre">{i.message}</div>}
                  </td>
                  <td className="small">{when(i.createdAt)}</td>
                  <td className="row-actions">
                    <a className="btn small" href={`tel:${i.phone}`}>Call</a>
                    <a className="btn small" href={waLink(i.phone, `Hello${i.name ? ` ${i.name}` : ""}, this is Juhudi Farm replying to your request${i.productName ? ` about ${i.productName}` : ""}.`)} target="_blank" rel="noreferrer">WhatsApp</a>
                    <button className="btn small" disabled={busy} onClick={async () => { if (await run(() => api.patch(`/api/admin/inquiries/${i.id}`, { handled: !i.handled }), i.handled ? "Reopened" : "Marked done")) reload(); }}>{i.handled ? "Reopen" : "Mark done"}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(`/inquiries?handled=${handled}&page=${p}`)} />}
    </>
  );
}
