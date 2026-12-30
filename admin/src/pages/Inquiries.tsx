import { api, when, type Paged } from "../api";
import { useRouter } from "../router";
import { Loading, PageHead, Pager, useAction, useLoad } from "../ui";

type Inquiry = { id: number; name: string | null; phone: string; message: string | null; productName: string | null; handled: boolean; createdAt: string };

export function Inquiries() {
  const { query, go } = useRouter();
  const handled = query.get("handled") ?? "false";
  const page = Number(query.get("page") ?? 1);
  const { data, error, reload } = useLoad(() => api.get<Paged<Inquiry>>(`/api/admin/inquiries?handled=${handled}&page=${page}`), [handled, page]);
  const { busy, run } = useAction();
  return (
    <>
      <PageHead title="Call-back requests" sub="Customers who asked to be called back about a product or price." />
      <div className="toolbar"><div className="chips">
        {[["false", "To call"], ["true", "Done"], ["all", "All"]].map(([v, l]) => <button key={v} className={`chip${handled === v ? " on" : ""}`} onClick={() => go(`/inquiries?handled=${v}`)}>{l}</button>)}
      </div></div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">Nothing here.</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Customer</th><th>About</th><th>Received</th><th></th></tr></thead>
            <tbody>
              {data.rows.map((i) => (
                <tr key={i.id} className={i.handled ? "dim" : ""}>
                  <td><b>{i.name || "—"}</b><div><a href={`tel:${i.phone}`}>{i.phone}</a></div></td>
                  <td>{i.productName ?? "General"}{i.message && <div className="muted small">“{i.message}”</div>}</td>
                  <td className="small">{when(i.createdAt)}</td>
                  <td className="row-actions">
                    <a className="btn small" href={`tel:${i.phone}`}>Call</a>
                    <button className="btn small" disabled={busy} onClick={async () => { if (await run(() => api.patch(`/api/admin/inquiries/${i.id}`, { handled: !i.handled }))) reload(); }}>{i.handled ? "Reopen" : "Mark done"}</button>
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
