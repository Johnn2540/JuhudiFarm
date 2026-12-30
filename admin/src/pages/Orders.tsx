import { useState } from "react";
import { api, day, kes, STATUS_LABEL, when, type Order, type OrderDetail, type OrderStatus, type Paged } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, Pager, StatusBadge, useAction, useLoad } from "../ui";
import { linesTotal, OrderLines, type Line, type ProductOption } from "./OrderLines";

const FILTERS: (OrderStatus | "")[] = ["", "new", "confirmed", "awaiting_payment", "paid", "dispatched", "ready_for_pickup", "completed", "cancelled"];

export function Orders() {
  const { query, go } = useRouter();
  const status = query.get("status") ?? "";
  const [q, setQ] = useState(query.get("q") ?? "");
  const page = Number(query.get("page") ?? 1);
  const params = (p: Record<string, string | number>) => {
    const u = new URLSearchParams({ status, q: query.get("q") ?? "", page: "1", ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, String(v)])) });
    for (const [k, v] of [...u]) if (!v || (k === "page" && v === "1")) u.delete(k);
    return u.toString();
  };
  const { data, error } = useLoad(() => api.get<Paged<Order>>(`/api/admin/orders?${params({ page })}&pageSize=25`), [status, query.get("q"), page]);
  return (
    <>
      <PageHead title="Orders" sub="Orders from the website, WhatsApp, phone and showroom. Click an order to confirm, set delivery, record payment and print its invoice." actions={<Link to="/orders/new" className="btn primary">+ New order</Link>} />
      <div className="toolbar">
        <div className="chips">{FILTERS.map((f) => <button key={f || "all"} className={`chip${status === f ? " on" : ""}`} onClick={() => go(`/orders?${params({ status: f })}`)}>{f ? STATUS_LABEL[f] : "All"}</button>)}</div>
        <form onSubmit={(e) => { e.preventDefault(); go(`/orders?${params({ q })}`); }} className="search">
          <input placeholder="Search ref, name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn">Search</button>
        </form>
      </div>
      {!data ? <Loading error={error} /> : data.rows.length === 0 ? <div className="state">No orders found.</div> : (
        <div className="card flush">
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Fulfilment</th><th>Status</th><th className="num">Total</th></tr></thead>
            <tbody>
              {data.rows.map((o) => (
                <tr key={o.id}>
                  <td><Link to={`/orders/${o.id}`}><b>{o.ref}</b></Link><div className="muted small">{when(o.createdAt)}{o.source === "whatsapp" && <span className="tag wa">WhatsApp</span>}{o.source === "phone" && <span className="tag gray">Phone</span>}{o.source === "walk_in" && <span className="tag gray">Walk-in</span>}{o.paymentPlan === "installments" && <span className="tag lmm">Lipa Mdogo Mdogo</span>}</div></td>
                  <td>{o.customerName}<div className="muted small"><a href={`tel:${o.customerPhone}`}>{o.customerPhone}</a></div></td>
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

/** Change products, quantities and agreed prices before the customer has paid anything. */
function EditItems({ order, onDone }: { order: OrderDetail; onDone: (saved: boolean) => void }) {
  const { busy, run } = useAction();
  const { data, error } = useLoad(() => api.get<{ products: ProductOption[] }>("/api/admin/order-form"), []);
  const [lines, setLines] = useState<Line[]>(order.items.map((i, n) => ({ key: n + 1, id: i.productId ?? "", qty: String(i.qty), price: String(i.unitPriceKes), saved: { lineId: i.id, name: i.productName } })));
  if (!data) return <Loading error={error} />;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = lines.map((l) => ({ ...(l.saved ? { lineId: l.saved.lineId } : { productId: l.id }), qty: Number(l.qty), unitPriceKes: Number(l.price) }));
    if (await run(() => api.put(`/api/admin/orders/${order.id}/items`, { items }), "Items updated")) onDone(true);
  };
  return (
    <form onSubmit={save}>
      <OrderLines products={data.products} lines={lines} onChange={setLines} />
      <div className="kv"><span>New subtotal</span><b>{kes(linesTotal(lines))}</b></div>
      <div className="row"><button className="btn primary" disabled={busy}>Save items</button><button type="button" className="btn" onClick={() => onDone(false)}>Cancel</button></div>
    </form>
  );
}

export function OrderPage({ id }: { id: string }) {
  const { data: o, error, reload } = useLoad(() => api.get<OrderDetail>(`/api/admin/orders/${id}`), [id]);
  const { busy, run } = useAction();
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const [fee, setFee] = useState("");
  const [editing, setEditing] = useState(false);
  const [pay, setPay] = useState({ method: "mpesa", amount: "", reference: "" });
  if (!o) return <Loading error={error} />;
  const paid = o.payments.filter((p) => p.status === "succeeded").reduce((s, p) => s + p.amountKes, 0);
  const canEditFee = ["new", "confirmed", "awaiting_payment"].includes(o.status) && o.fulfilment === "delivery";
  const change = async (to: OrderStatus) => {
    if (to === "cancelled" && !confirm(`Cancel order ${o.ref}?`)) return;
    if (await run(() => api.post(`/api/admin/orders/${id}/status`, { to, note: note || undefined, notifyCustomer: notify }), `Order marked ${STATUS_LABEL[to]}`)) {
      setNote("");
      reload();
    }
  };
  return (
    <>
      <PageHead
        title={`Order ${o.ref}`}
        sub={<>Placed {when(o.createdAt)} · <StatusBadge status={o.status} /></>}
        actions={<><Link to="/orders" className="btn">← All orders</Link><a className="btn" href={`/api/admin/orders/${id}/invoice`} target="_blank" rel="noreferrer">{o.status === "paid" || o.status === "completed" ? "Print receipt" : "Print invoice"}</a>{o.whatsappInvoiceUrl && <a className="btn primary" href={o.whatsappInvoiceUrl} target="_blank" rel="noreferrer">Send {paid >= o.totalKes ? "receipt" : "invoice"} on WhatsApp</a>}</>}
      />
      <div className="grid2">
        <section className="card">
          <h2>Items</h2>
          {editing && o.canEditItems ? <EditItems order={o} onDone={(saved) => { setEditing(false); if (saved) reload(); }} /> : <>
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
          {o.canEditItems && <p><button type="button" className="btn" onClick={() => setEditing(true)}>Edit items and prices</button></p>}
          {canEditFee && (
            <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/api/admin/orders/${id}/delivery-fee`, { feeKes: Number(fee) }), "Delivery fee saved")) { setFee(""); reload(); } }}>
              <Field label="Delivery fee (KSh)"><input type="number" min={0} step={1} required value={fee} onChange={(e) => setFee(e.target.value)} placeholder={o.deliveryFeeKes?.toString() ?? "e.g. 1500"} /></Field>
              <button className="btn" disabled={busy}>Save fee</button>
            </form>
          )}
          </>}
        </section>
        <section className="card">
          <h2>Customer</h2>
          <div className="kv"><span>Name</span><b>{o.customerName}</b></div>
          <div className="kv"><span>Phone</span><b><a href={`tel:${o.customerPhone}`}>{o.customerPhone}</a></b></div>
          <div className="kv"><span>Fulfilment</span><b>{o.fulfilment === "pickup" ? "Pickup at showroom" : `Delivery to ${o.town}, ${o.county} County`}</b></div>
          {o.paymentPlan === "full" && o.planDepositPercent && <div className="kv"><span>Payment terms</span><b>{o.planDepositPercent}% deposit ({kes(Math.ceil((o.totalKes * o.planDepositPercent) / 100))}), balance on {o.fulfilment === "pickup" ? "pickup" : "delivery"}</b></div>}
          {o.notes && <div className="kv"><span>Notes</span><b>{o.notes}</b></div>}
          <a className="btn primary" href={`tel:${o.customerPhone}`}>📞 Call customer</a>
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
              <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Send the customer an SMS update</label>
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
            <Field label="Amount (KSh)" hint={o.plan?.next ? `Next instalment: ${kes(o.plan.next.amountKes)}` : undefined}><input type="number" min={1} step={1} required value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} placeholder={String(o.dueNowKes)} /></Field>
            <Field label="Reference (M-Pesa code / bank ref)"><input value={pay.reference} onChange={(e) => setPay({ ...pay, reference: e.target.value.toUpperCase() })} placeholder="e.g. SL21ABC123" /></Field>
            <button className="btn primary" disabled={busy}>Record payment</button>
          </form>
          {o.mpesaEnabled && o.dueNowKes > 0 && ["confirmed", "awaiting_payment", "dispatched", "ready_for_pickup"].includes(o.status) && (
            <p><button className="btn" disabled={busy} onClick={async () => { const r = await run(() => api.post<{ message: string }>(`/api/admin/orders/${id}/mpesa`)); if (r) alert(r.message); }}>Send M-Pesa payment prompt for {kes(o.dueNowKes)} to {o.customerPhone}</button></p>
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
