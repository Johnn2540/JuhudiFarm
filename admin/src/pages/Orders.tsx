import { useState } from "react";
import { api, day, displayPhone, kes, STATUS_LABEL, waLink, when, type Order, type OrderDetail, type OrderStatus, type Paged } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, Pager, StatusBadge, useAction, useLoad } from "../ui";

const FILTERS: (OrderStatus | "")[] = ["", "new", "confirmed", "awaiting_payment", "paid", "dispatched", "ready_for_pickup", "completed", "cancelled"];

function ChannelTag({ source }: { source: string }) {
  return source === "whatsapp" ? <span className="tag wa">WhatsApp</span> : <span className="tag web">{source === "web" ? "Website" : source}</span>;
}

export function Orders() {
  const { query, go } = useRouter();
  const status = query.get("status") ?? "";
  const source = query.get("source") ?? "";
  const [q, setQ] = useState(query.get("q") ?? "");
  const page = Number(query.get("page") ?? 1);
  const params = (p: Record<string, string | number>) => {
    const u = new URLSearchParams({ status, source, q: query.get("q") ?? "", page: "1", ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) });
    for (const [k, v] of [...u]) if (!v || (k === "page" && v === "1")) u.delete(k);
    return u.toString();
  };
  const { data, error } = useLoad(() => api.get<Paged<Order>>(`/api/admin/orders?${params({ page })}&pageSize=25`), [status, source, query.get("q"), page]);
  return (
    <>
      <PageHead title="Orders" sub="Website orders (customer signed in with email) and WhatsApp orders (customer sent the order to your WhatsApp). Open an order to confirm it, set delivery and record payments." />
      <div className="toolbar">
        <div className="chips">{FILTERS.map((f) => <button key={f || "all"} className={`chip${status === f ? " on" : ""}`} onClick={() => go(`/orders?${params({ status: f })}`)}>{f ? STATUS_LABEL[f] : "All"}</button>)}</div>
        <div className="chips">{[["", "All channels"], ["web", "Website"], ["whatsapp", "WhatsApp"]].map(([v, l]) => <button key={v || "any"} className={`chip${source === v ? " on" : ""}`} onClick={() => go(`/orders?${params({ source: v! })}`)}>{l}</button>)}</div>
        <form onSubmit={(e) => { e.preventDefault(); go(`/orders?${params({ q })}`); }} className="search">
          <input placeholder="Search ref, name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn">Search</button>
        </form>
      </div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">No orders found.</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Channel</th><th>Fulfilment</th><th>Status</th><th className="num">Total</th></tr></thead>
            <tbody>
              {data.rows.map((o) => (
                <tr key={o.id}>
                  <td><Link to={`/orders/${o.id}`}><b>{o.ref}</b></Link><div className="muted small">{when(o.createdAt)}{o.paymentPlan === "installments" && <span className="tag lmm">Lipa Mdogo Mdogo</span>}</div></td>
                  <td>{o.customerName}<div className="muted small"><a href={`tel:${o.customerPhone}`}>{displayPhone(o.customerPhone)}</a>{o.customerEmail && <> · {o.customerEmail}</>}</div></td>
                  <td><ChannelTag source={o.source} /></td>
                  <td>{o.fulfilment === "pickup" ? "Pickup" : `${o.town}, ${o.county}`}</td>
                  <td><StatusBadge status={o.status} /></td>
                  <td className="num">{kes(o.totalKes)}{o.fulfilment === "delivery" && o.deliveryFeeKes === null && <div className="muted small">+ delivery</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={(p) => go(`/orders?${params({ page: p })}`)} />}
    </>
  );
}

export function OrderPage({ id }: { id: string }) {
  const { data: o, error, reload } = useLoad(() => api.get<OrderDetail>(`/api/admin/orders/${id}`), [id]);
  const { busy, run } = useAction();
  const [note, setNote] = useState("");
  const [fee, setFee] = useState("");
  const [pay, setPay] = useState({ method: "mpesa", amount: "", reference: "" });
  if (!o) return <Loading error={error} />;
  const paid = o.payments.filter((p) => p.status === "succeeded").reduce((s, p) => s + p.amountKes, 0);
  const canEditFee = ["new", "confirmed", "awaiting_payment"].includes(o.status) && o.fulfilment === "delivery";
  const change = async (to: OrderStatus) => {
    if (to === "cancelled" && !confirm(`Cancel order ${o.ref}?`)) return;
    if (await run(() => api.post(`/api/admin/orders/${id}/status`, { to, note: note || undefined }), `Order marked ${STATUS_LABEL[to]}`)) {
      setNote("");
      reload();
    }
  };
  return (
    <>
      <PageHead
        title={`Order ${o.ref}`}
        sub={<>Placed {when(o.createdAt)} · <StatusBadge status={o.status} /></>}
        actions={<><Link to="/orders" className="btn">← All orders</Link><a className="btn" href={`/api/admin/orders/${id}/invoice`} target="_blank" rel="noreferrer">{o.status === "paid" || o.status === "completed" ? "Print receipt" : "Print invoice"}</a></>}
      />
      <div className="grid2">
        <section className="card">
          <h2>Items</h2>
          <table className="table compact">
            <tbody>
              {o.items.map((i) => <tr key={i.id}><td>{i.productName}<div className="muted small">{kes(i.unitPriceKes)} each</div></td><td className="num">× {i.qty}</td><td className="num">{kes(i.lineTotalKes)}</td></tr>)}
            </tbody>
            <tfoot>
              <tr><td colSpan={2}>Subtotal</td><td className="num">{kes(o.subtotalKes)}</td></tr>
              <tr><td colSpan={2}>Delivery</td><td className="num">{o.fulfilment === "pickup" ? "Pickup" : o.deliveryFeeKes === null ? "Not set yet" : kes(o.deliveryFeeKes)}</td></tr>
              <tr className="total"><td colSpan={2}>Total</td><td className="num">{kes(o.totalKes)}</td></tr>
              <tr><td colSpan={2}>Paid</td><td className="num">{kes(paid)}</td></tr>
            </tfoot>
          </table>
          {canEditFee && (
            <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/api/admin/orders/${id}/delivery-fee`, { feeKes: Number(fee) }), "Delivery fee saved")) { setFee(""); reload(); } }}>
              <Field label="Delivery fee (KSh)"><input type="number" min={0} step={1} required value={fee} onChange={(e) => setFee(e.target.value)} placeholder={o.deliveryFeeKes?.toString() ?? "e.g. 1500"} /></Field>
              <button className="btn" disabled={busy}>Save fee</button>
            </form>
          )}
        </section>
        <section className="card">
          <h2>Customer</h2>
          <div className="kv"><span>Ordered via</span><b><ChannelTag source={o.source} /></b></div>
          <div className="kv"><span>Name</span><b>{o.customerName}</b></div>
          <div className="kv"><span>Phone</span><b><a href={`tel:${o.customerPhone}`}>{displayPhone(o.customerPhone)}</a></b></div>
          {o.customerEmail && <div className="kv"><span>Account email</span><b><a href={`mailto:${o.customerEmail}`}>{o.customerEmail}</a></b></div>}
          <div className="kv"><span>Fulfilment</span><b>{o.fulfilment === "pickup" ? "Pickup at showroom" : `Delivery to ${o.town}, ${o.county} County`}</b></div>
          {o.notes && <div className="kv"><span>Notes</span><b>{o.notes}</b></div>}
          <div className="row contact-acts">
            <a className="btn primary" href={`tel:${o.customerPhone}`}>📞 Call customer</a>
            <a className="btn wa" href={waLink(o.customerPhone, o.whatsappUpdate)} target="_blank" rel="noreferrer" title="Opens WhatsApp with a ready-made message about this order's current status. You can edit it before sending.">💬 Message on WhatsApp</a>
          </div>
          <p className="muted small">The WhatsApp message describes the order's current status ({STATUS_LABEL[o.status]}). Update the status first, then send it.</p>
        </section>
      </div>

      {o.plan && (
        <section className="card">
          <h2>Lipa Mdogo Mdogo plan</h2>
          <p className="muted small">{o.planDepositPercent}% deposit, then {o.planCount} {o.planFrequency} payment{o.planCount === 1 ? "" : "s"}. Payments you record are applied to the oldest instalment first. Release the machine when it is fully paid.</p>
          <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={o.totalKes} aria-valuenow={o.plan.paidKes}><span style={{ width: `${Math.min(100, (o.plan.paidKes / Math.max(1, o.totalKes)) * 100)}%` }} /></div>
          <div className="kv"><span>Paid</span><b>{kes(o.plan.paidKes)} of {kes(o.totalKes)}</b></div>
          {o.plan.next && <div className="kv"><span>Next payment</span><b>{kes(o.plan.next.amountKes)} · {day(o.plan.next.dueDate)}</b></div>}
          {o.plan.overdueKes > 0 && <div className="kv"><span>Overdue</span><b className="err-text">{kes(o.plan.overdueKes)}</b></div>}
          <table className="table compact">
            <thead><tr><th>#</th><th>Due</th><th className="num">Amount</th><th className="num">Paid</th><th>Status</th></tr></thead>
            <tbody>
              {o.plan.schedule.map((r) => (
                <tr key={r.seq}><td>{r.seq === 0 ? "Deposit" : r.seq}</td><td>{day(r.dueDate)}</td><td className="num">{kes(r.amountKes)}</td><td className="num">{kes(r.paidKes)}</td><td><span className={`pill p-${r.status}`}>{{ paid: "Paid", part: "Part paid", due: "Due today", overdue: "Overdue", upcoming: "Upcoming" }[r.status]}</span></td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="card">
        <h2>Update status</h2>
        {o.allowedTransitions.length === 0 ? <p className="muted">This order is {STATUS_LABEL[o.status].toLowerCase()}; no further changes.</p> : (
          <>
            <div className="row">
              {o.allowedTransitions.map((t) => <button key={t} className={`btn${t === "cancelled" ? " danger" : " primary"}`} disabled={busy} onClick={() => change(t)}>Mark {STATUS_LABEL[t]}</button>)}
            </div>
            <div className="row">
              <Field label="Note (optional, internal)" wide><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Confirmed by phone, customer pays on delivery" /></Field>
            </div>
          </>
        )}
      </section>

      {o.status !== "cancelled" && paid < o.totalKes && (
        <section className="card">
          <h2>Record a payment</h2>
          <p className="muted small">When payments add up to the total, the order is marked Paid automatically.</p>
          <form className="row" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api.post<{ markedPaid: boolean }>(`/api/admin/orders/${id}/payments`, { method: pay.method, amountKes: Number(pay.amount), reference: pay.reference || undefined }), "Payment recorded"); if (r) { setPay({ method: "mpesa", amount: "", reference: "" }); reload(); } }}>
            <Field label="Method"><select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}><option value="mpesa">M-Pesa</option><option value="bank">Bank</option><option value="cash">Cash</option></select></Field>
            <Field label="Amount (KSh)" hint={o.plan?.next ? `Next instalment: ${kes(o.plan.next.amountKes)}` : undefined}><input type="number" min={1} step={1} required value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} placeholder={String(o.plan?.next?.amountKes ?? o.totalKes - paid)} /></Field>
            <Field label="Reference (M-Pesa code / bank ref)"><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value.toUpperCase() })} placeholder="e.g. SL21ABC123" /></Field>
            <button className="btn primary" disabled={busy}>Record payment</button>
          </form>
          {o.mpesaEnabled && ["confirmed", "awaiting_payment"].includes(o.status) && (
            <p><button className="btn" disabled={busy} onClick={async () => { const r = await run(() => api.post<{ message: string }>(`/api/admin/orders/${id}/mpesa`)); if (r) alert(r.message); }}>Send M-Pesa payment prompt to {o.customerPhone}</button></p>
          )}
        </section>
      )}

      <div className="grid2">
        <section className="card">
          <h2>Payments</h2>
          {o.payments.length ? (
            <table className="table compact"><tbody>{o.payments.map((p) => <tr key={p.id}><td>{p.method.toUpperCase()}<div className="muted small">{p.reference ?? ""}</div></td><td>{p.status}</td><td className="num">{kes(p.amountKes)}<div className="muted small">{when(p.createdAt)}</div></td></tr>)}</tbody></table>
          ) : <p className="muted">No payments yet.</p>}
        </section>
        <section className="card">
          <h2>History</h2>
          <ol className="timeline">{o.history.map((h) => <li key={h.id}><b>{STATUS_LABEL[h.toStatus]}</b> <span className="muted small">{when(h.at)}</span>{h.note && <div className="small">{h.note}</div>}</li>)}</ol>
        </section>
      </div>
    </>
  );
}
