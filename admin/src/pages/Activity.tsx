import { api, when, type Paged } from "../api";
import { useRouter } from "../router";
import { Loading, PageHead, Pager, useLoad } from "../ui";

type Entry = { id: number; actor: string | null; action: string; entity: string; entityId: string | null; diff: unknown; at: string };
type Msg = { channel: string; to: string[]; subject?: string; text: string; at: string; sent: boolean; error?: string };

export function Activity() {
  const { query, go } = useRouter();
  const page = Number(query.get("page") ?? 1);
  const log = useLoad(() => api.get<Paged<Entry>>(`/api/admin/audit?page=${page}&pageSize=40`), [page]);
  const msgs = useLoad(() => api.get<Msg[]>("/api/admin/notifications"), []);
  return (
    <>
      <PageHead title="Activity" sub="Who changed what, and the SMS / emails the system sent since it last started." />
      <section className="card">
        <h2>Messages</h2>
        {!msgs.data ? <Loading error={msgs.error} /> : msgs.data.length === 0 ? <p className="muted">No messages yet.</p> : (
          <table className="table compact"><tbody>{msgs.data.slice(0, 30).map((m, i) => (
            <tr key={i}><td className="small">{when(m.at)}</td><td>{m.channel.toUpperCase()} → {m.to.join(", ")}<div className="muted small">{m.subject ? `${m.subject}: ` : ""}{m.text}</div></td><td>{m.sent ? <span className="tag">Sent</span> : <span className="tag gray">{m.error ? "Failed" : "Not sent (no provider)"}</span>}</td></tr>
          ))}</tbody></table>
        )}
      </section>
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
