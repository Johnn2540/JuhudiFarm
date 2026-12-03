import { api, when, type Paged } from "../api";
import { useRouter } from "../router";
import { Loading, PageHead, Pager, useLoad } from "../ui";

type Entry = { id: number; actor: string | null; action: string; entity: string; entityId: string | null; diff: unknown; at: string };

export function Activity() {
  const { query, go } = useRouter();
  const page = Number(query.get("page") ?? 1);
  const log = useLoad(() => api.get<Paged<Entry>>(`/api/admin/audit?page=${page}&pageSize=40`), [page]);
  return (
    <>
      <PageHead title="Activity" sub="Who changed what in the admin panel: orders, payments, products, users and settings." />
      <section className="card">
        <h2>Changes</h2>
        {!log.data ? <Loading error={log.error} /> : (
          <table className="table compact"><tbody>{log.data.rows.map((e) => (
            <tr key={e.id}><td className="small">{when(e.at)}</td><td><b>{e.actor ?? "System"}</b> {e.action.replace(/[._]/g, " ")}<div className="muted small code">{e.entity} {e.entityId ?? ""} {e.diff ? JSON.stringify(e.diff).slice(0, 160) : ""}</div></td></tr>
          ))}</tbody></table>
        )}
        {log.data && <Pager page={log.data.page} pageSize={log.data.pageSize} total={log.data.total} onPage={(p) => go(`/activity?page=${p}`)} />}
      </section>
    </>
  );
}
