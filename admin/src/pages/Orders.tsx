import { useEffect, useRef, useState } from "react";
import { api, day, displayPhone, kes, STATUS_LABEL, waLink, when, type Order, type OrderDetail, type OrderStatus, type Paged } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, Pager, StatusBadge, useAction, useLoad, useToast } from "../ui";
import { Icon } from "../icons";

const FILTERS: (OrderStatus | "")[] = ["", "new", "confirmed", "awaiting_payment", "paid", "dispatched", "ready_for_pickup", "completed", "cancelled"];

const CHANNEL: Record<string, string> = { web: "Website", phone: "Phone", walk_in: "Showroom" };
function ChannelTag({ source }: { source: string }) {
  return source === "whatsapp" ? <span className="tag wa">WhatsApp</span> : <span className="tag web">{CHANNEL[source] ?? source}</span>;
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
      <PageHead title="Orders" sub="Website orders (customer signed in with email) and WhatsApp orders (customer sent the order to your WhatsApp). Open an order to confirm it, set delivery and record payments." actions={<Link to="/orders/new" className="btn primary"><Icon name="plus" size={16} />New order</Link>} />
      <div className="toolbar">
        <div className="chips">{FILTERS.map((f) => <button key={f || "all"} className={`chip${status === f ? " on" : ""}`} onClick={() => go(`/orders?${params({ status: f })}`)}>{f ? STATUS_LABEL[f] : "All"}</button>)}</div>
        <div className="chips">{[["", "All channels"], ["web", "Website"], ["whatsapp", "WhatsApp"], ["phone", "Phone"], ["walk_in", "Showroom"]].map(([v, l]) => <button key={v || "any"} className={`chip${source === v ? " on" : ""}`} onClick={() => go(`/orders?${params({ source: v! })}`)}>{l}</button>)}</div>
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

/** Statuses in which amounts (prices, delivery, plan) can still change. Same rule as the server. */
const EDITABLE: OrderStatus[] = ["new", "confirmed", "awaiting_payment"];
const intOrNull = (s: string) => (s.trim() === "" ? null : Math.round(Number(s.replace(/[,\s]/g, ""))));
const okKes = (n: number | null): n is number => n !== null && Number.isFinite(n) && n >= 0 && n <= 100_000_000;

export function OrderPage({ id, isAdmin }: { id: string; isAdmin: boolean }) {
  const { data: o, error, reload } = useLoad(() => api.get<OrderDetail>(`/api/admin/orders/${id}`), [id]);
  const { busy, run } = useAction();
  const [note, setNote] = useState("");
  const [fee, setFee] = useState("");
  const [pay, setPay] = useState({ method: "mpesa", amount: "", reference: "" });
  const [editPrices, setEditPrices] = useState(false);
  const [editPlan, setEditPlan] = useState(false);
  if (!o) return <Loading error={error} />;
  const paid = o.payments.filter((p) => p.status === "succeeded").reduce((s, p) => s + p.amountKes, 0);
  const editable = EDITABLE.includes(o.status);
  const canEditFee = editable && o.fulfilment === "delivery";
  const deposit = o.plan ? (o.plan.schedule.find((r) => r.seq === 0)?.amountKes ?? 0) : 0;
  const change = async (to: OrderStatus) => {
    if (to === "cancelled" && !confirm(`Cancel order ${o.ref}?`)) return;
    if (await run(() => api.post(`/api/admin/orders/${id}/status`, { to, note: note || undefined }), `Order marked ${STATUS_LABEL[to]}`)) {
      setNote("");
      reload();
    }
  };
  const done = () => {
    setEditPrices(false);
    setEditPlan(false);
    reload();
  };
  return (
    <>
      <PageHead
        title={`Order ${o.ref}`}
        sub={<span className="head-meta"><StatusBadge status={o.status} /><ChannelTag source={o.source} />{o.paymentPlan === "installments" && <span className="tag lmm">Lipa Mdogo Mdogo</span>}<span>Placed {when(o.createdAt)}</span></span>}
        actions={
          <>
            <Link to="/orders" className="btn"><Icon name="back" size={16} />All orders</Link>
            <a className="btn" href={`/api/admin/orders/${id}/invoice`} target="_blank" rel="noreferrer"><Icon name="printer" size={16} />{o.status === "paid" || o.status === "completed" ? "Print receipt" : "Print invoice"}</a>
            {o.whatsappInvoice && <a className="btn wa" href={waLink(o.customerPhone, o.whatsappInvoice)} target="_blank" rel="noreferrer" title="Opens WhatsApp with a message and the customer's private invoice link. Press send there."><Icon name="whatsapp" size={16} />{paid >= o.totalKes && o.totalKes > 0 ? "Send receipt" : "Send invoice"}</a>}
          </>
        }
      />
      <div className="grid-main">
        <div className="stack">
          <section className="card o-items">
            <div className="card-h">
              <h2>Items</h2>
              {isAdmin && editable && !editPrices && <button className="btn small" onClick={() => setEditPrices(true)}><Icon name="edit" size={15} />Change prices</button>}
            </div>
            {editPrices ? (
              <EditPrices o={o} paid={paid} onCancel={() => setEditPrices(false)} onDone={done} />
            ) : (
              <table className="table compact">
                <tbody>
                  {o.items.map((i) => <tr key={i.id}><td>{i.productName}<div className="muted small">{kes(i.unitPriceKes)} each</div></td><td className="num">× {i.qty}</td><td className="num">{kes(i.lineTotalKes)}</td></tr>)}
                </tbody>
                <tfoot>
                  <tr><td colSpan={2}>Subtotal</td><td className="num">{kes(o.subtotalKes)}</td></tr>
                  <tr><td colSpan={2}>Delivery</td><td className="num">{o.fulfilment === "pickup" ? "Pickup" : o.deliveryFeeKes === null ? "Not set yet" : kes(o.deliveryFeeKes)}</td></tr>
                  <tr className="total"><td colSpan={2}>Total</td><td className="num">{kes(o.totalKes)}</td></tr>
                  <tr><td colSpan={2}>Paid</td><td className="num">{kes(paid)}</td></tr>
                  {paid < o.totalKes && o.status !== "cancelled" && <tr><td colSpan={2}>Balance</td><td className="num"><b>{kes(o.totalKes - paid)}</b></td></tr>}
                </tfoot>
              </table>
            )}
            {canEditFee && !editPrices && (
              <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`/api/admin/orders/${id}/delivery-fee`, { feeKes: Number(fee) }), "Delivery fee saved")) { setFee(""); reload(); } }}>
                <Field label="Delivery fee (KSh)"><input type="number" min={0} step={1} required value={fee} onChange={(e) => setFee(e.target.value)} placeholder={o.deliveryFeeKes?.toString() ?? "e.g. 1500"} /></Field>
                <button className="btn" disabled={busy}>Save fee</button>
              </form>
            )}
          </section>

          {(o.plan || (isAdmin && editable)) && (
            <section className="card o-plan">
              <div className="card-h">
                <h2>{o.plan ? "Lipa Mdogo Mdogo plan" : "Payment plan"}</h2>
                {isAdmin && editable && !editPlan && <button className="btn small" onClick={() => setEditPlan(true)}><Icon name="edit" size={15} />{o.plan ? "Change deposit / plan" : "Set up Lipa Mdogo Mdogo"}</button>}
              </div>
              {editPlan ? (
                <EditPlan o={o} paid={paid} deposit={deposit} onCancel={() => setEditPlan(false)} onDone={done} />
              ) : o.plan ? (
                <>
                  <p className="muted small card-note">{kes(deposit)} deposit, then {o.planCount} {o.planFrequency} payment{o.planCount === 1 ? "" : "s"}. Payments you record are applied to the oldest instalment first. Release the machine when it is fully paid.</p>
                  <div className="progress" role="progressbar" aria-label="Paid so far" aria-valuemin={0} aria-valuemax={o.totalKes} aria-valuenow={o.plan.paidKes}><span style={{ width: `${Math.min(100, (o.plan.paidKes / Math.max(1, o.totalKes)) * 100)}%` }} /></div>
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
                </>
              ) : (
                <p className="muted">Pay in full. If the customer agrees to pay a deposit and the rest in instalments, set up a Lipa Mdogo Mdogo plan.</p>
              )}
            </section>
          )}

          {o.status !== "cancelled" && paid < o.totalKes && (
            <section className="card o-pay">
              <h2>Record a payment</h2>
              <p className="muted small card-note">When payments add up to the total, the order is marked Paid automatically.</p>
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

          <section className="card o-payments">
            <h2>Payments</h2>
            {o.payments.length ? (
              <table className="table compact"><tbody>{o.payments.map((p) => <tr key={p.id}><td>{p.method === "mpesa" ? "M-Pesa" : p.method === "bank" ? "Bank" : p.method === "cash" ? "Cash" : p.method.toUpperCase()}<div className="muted small">{p.reference ?? ""}</div></td><td>{p.status === "succeeded" ? <span className="pill p-received">Received</span> : <span className="pill">{p.status}</span>}</td><td className="num">{kes(p.amountKes)}<div className="muted small">{when(p.createdAt)}</div></td></tr>)}</tbody></table>
            ) : <p className="muted">No payments yet.</p>}
          </section>
        </div>

        <div className="stack">
          <section className="card o-customer">
            <h2>Customer</h2>
            <div className="kv"><span>Name</span><b>{o.customerName}</b></div>
            <div className="kv"><span>Phone</span><b><a href={`tel:${o.customerPhone}`}>{displayPhone(o.customerPhone)}</a></b></div>
            {o.customerEmail && <div className="kv"><span>Account email</span><b><a href={`mailto:${o.customerEmail}`}>{o.customerEmail}</a></b></div>}
            <div className="kv"><span>Ordered via</span><b><ChannelTag source={o.source} /></b></div>
            <div className="kv"><span>Fulfilment</span><b>{o.fulfilment === "pickup" ? "Pickup at showroom" : `Delivery to ${o.town}, ${o.county} County`}</b></div>
            {o.notes && <div className="kv"><span>Notes</span><b>{o.notes}</b></div>}
            <div className="row contact-acts">
              <a className="btn primary" href={`tel:${o.customerPhone}`}><Icon name="phone" size={16} />Call</a>
              <a className="btn wa" href={waLink(o.customerPhone, o.whatsappUpdate)} target="_blank" rel="noreferrer" title="Opens WhatsApp with a ready-made message about this order's current status. You can edit it before sending."><Icon name="whatsapp" size={16} />WhatsApp</a>
            </div>
            <p className="muted small">The WhatsApp message describes the order's current status ({STATUS_LABEL[o.status]}). Update the status first, then send it.</p>
          </section>

          <section className="card o-status">
            <h2>Status</h2>
            {o.allowedTransitions.length === 0 ? <p className="muted">This order is {STATUS_LABEL[o.status].toLowerCase()}; no further changes.</p> : (
              <>
                <div className="row">
                  {o.allowedTransitions.map((t) => <button key={t} className={`btn${t === "cancelled" ? " danger" : " primary"}`} disabled={busy} onClick={() => change(t)}>Mark {STATUS_LABEL[t]}</button>)}
                </div>
                <Field label="Note (optional, internal)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Confirmed by phone" /></Field>
              </>
            )}
          </section>

          <section className="card o-history">
            <h2>History</h2>
            <ol className="timeline">
              {o.history.map((h) => {
                const edit = h.fromStatus !== null && h.fromStatus === h.toStatus;
                return <li key={h.id} className={edit ? "edit" : ""}><b>{edit ? "Order changed" : STATUS_LABEL[h.toStatus]}</b> <span className="muted small">{when(h.at)}</span>{h.note && <div className="small">{h.note}</div>}</li>;
              })}
            </ol>
          </section>
        </div>
      </div>

      {isAdmin && <DeleteOrder o={o} paid={paid} />}
    </>
  );
}

/** Admin: change the agreed unit prices; shows the new total before saving. */
function EditPrices({ o, paid, onCancel, onDone }: { o: OrderDetail; paid: number; onCancel: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [vals, setVals] = useState<Record<number, string>>(() => Object.fromEntries(o.items.map((i) => [i.id, String(i.unitPriceKes)])));
  const rows = o.items.map((i) => ({ i, v: intOrNull(vals[i.id] ?? "") }));
  const bad = rows.some((r) => !okKes(r.v));
  const subtotal = bad ? null : rows.reduce((s, r) => s + r.v! * r.i.qty, 0);
  const total = subtotal === null ? null : subtotal + (o.deliveryFeeKes ?? 0);
  const changed = rows.filter((r) => okKes(r.v) && r.v !== r.i.unitPriceKes).length;
  const tooLow = total !== null && total < paid;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (bad || !changed || tooLow) return;
    if (await run(() => api.post(`/api/admin/orders/${o.id}/prices`, { items: rows.map((r) => ({ itemId: r.i.id, unitPriceKes: r.v! })) }), "Prices updated")) onDone();
  };
  return (
    <form onSubmit={save}>
      <table className="table compact edit-table">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Price each (KSh)</th><th className="num">Line total</th></tr></thead>
        <tbody>
          {rows.map(({ i, v }) => (
            <tr key={i.id}>
              <td>{i.productName}{okKes(v) && v !== i.unitPriceKes && <div className={`diff ${v > i.unitPriceKes ? "up" : "down"}`}>was {kes(i.unitPriceKes)}</div>}</td>
              <td className="num">{i.qty}</td>
              <td className="num"><input inputMode="numeric" aria-label={`Price each for ${i.productName}`} value={vals[i.id] ?? ""} onChange={(e) => setVals({ ...vals, [i.id]: e.target.value })} aria-invalid={!okKes(v)} /></td>
              <td className="num">{okKes(v) ? kes(v * i.qty) : "—"}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={3}>New subtotal</td><td className="num">{kes(subtotal)}</td></tr>
          <tr><td colSpan={3}>Delivery</td><td className="num">{o.fulfilment === "pickup" ? "Pickup" : o.deliveryFeeKes === null ? "Not set yet" : kes(o.deliveryFeeKes)}</td></tr>
          <tr className="total"><td colSpan={3}>New total</td><td className="num">{kes(total)}</td></tr>
        </tfoot>
      </table>
      {bad && <p className="small err-text">Enter each price as a whole number of shillings.</p>}
      {tooLow && <p className="callout warn"><Icon name="alert" size={16} />The new total would be less than the {kes(paid)} already paid.</p>}
      {o.paymentPlan === "installments" && <p className="muted small">The Lipa Mdogo Mdogo schedule is updated to the new total{paid > 0 ? " (the difference goes on the last payment)" : ""}.</p>}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={busy || bad || !changed || tooLow}>{busy ? "Saving…" : changed ? `Save ${changed} new price${changed === 1 ? "" : "s"}` : "No changes"}</button>
      </div>
    </form>
  );
}

/** Admin: pay in full, or Lipa Mdogo Mdogo with an exact deposit and number of payments (previewed before saving). */
function EditPlan({ o, paid, deposit, onCancel, onDone }: { o: OrderDetail; paid: number; deposit: number; onCancel: () => void; onDone: () => void }) {
  const { busy, run } = useAction();
  const [type, setType] = useState<"full" | "installments">(o.paymentPlan === "installments" ? "installments" : "full");
  const [dep, setDep] = useState(String(o.paymentPlan === "installments" ? deposit : Math.ceil(o.totalKes * 0.3)));
  const [freq, setFreq] = useState<"weekly" | "monthly">(o.planFrequency ?? "monthly");
  const [count, setCount] = useState(String(o.planCount ?? 3));
  const d = intOrNull(dep);
  const n = Number(count);
  const total = o.totalKes;
  let problem = "";
  if (type === "installments") {
    if (!okKes(d)) problem = "Enter the deposit as a whole number of shillings (0 for no deposit).";
    else if (!Number.isInteger(n) || n < 1 || n > 104) problem = "Choose between 1 and 104 payments.";
    else if (total <= 0) problem = "Set the item prices first.";
    else if (d >= total) problem = `The deposit must be less than the order total (${kes(total)}).`;
    else if (total - d < n) problem = "The balance is too small for that many payments.";
  }
  const balance = okKes(d) ? total - d : 0;
  const each = !problem && type === "installments" ? Math.floor(balance / n) : 0;
  const last = !problem && type === "installments" ? balance - each * (n - 1) : 0;
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problem) return;
    const body = type === "full" ? { type } : { type, depositKes: d, frequency: freq, count: n };
    if (await run(() => api.post(`/api/admin/orders/${o.id}/plan`, body), "Payment plan saved")) onDone();
  };
  return (
    <form onSubmit={save} className="stack" style={{ gap: 14 }}>
      <div className="seg" role="group" aria-label="Payment plan">
        <button type="button" className={type === "full" ? "on" : ""} aria-pressed={type === "full"} onClick={() => setType("full")}>Pay in full</button>
        <button type="button" className={type === "installments" ? "on" : ""} aria-pressed={type === "installments"} onClick={() => setType("installments")}>Lipa Mdogo Mdogo</button>
      </div>
      {type === "installments" ? (
        <>
          <div className="form-grid">
            <Field label="Deposit (KSh)" hint={okKes(d) && total > 0 ? `${Math.round((d * 100) / total)}% of ${kes(total)}` : undefined}><input inputMode="numeric" value={dep} onChange={(e) => setDep(e.target.value)} aria-invalid={type === "installments" && !okKes(d)} /></Field>
            <Field label="How often"><select value={freq} onChange={(e) => setFreq(e.target.value as "weekly" | "monthly")}><option value="monthly">Monthly</option><option value="weekly">Weekly</option></select></Field>
            <Field label="Number of payments after the deposit"><input type="number" min={1} max={104} step={1} value={count} onChange={(e) => setCount(e.target.value)} /></Field>
          </div>
          {problem ? <p className="small err-text">{problem}</p> : (
            <div className="plan-prev">
              <span>Deposit <b>{kes(d)}</b></span>
              <span>then <b>{n} × {kes(each)}</b>{last !== each && <> (last {kes(last)})</>} {freq}</span>
              <span>Total <b>{kes(total)}</b></span>
            </div>
          )}
          <p className="muted small">The schedule starts from the order date. You can agree terms outside the shop's usual rules (for example a smaller deposit).{paid > 0 && ` The ${kes(paid)} already paid is applied to the new schedule, oldest payment first.`}{o.fulfilment === "delivery" && o.deliveryFeeKes === null && " The delivery fee isn't set yet: when you set it, the schedule is updated."}</p>
        </>
      ) : (
        <p className="muted">The customer pays the whole {kes(total)}{paid > 0 ? ` (${kes(paid)} already paid)` : ""}. {o.plan ? "The instalment schedule will be removed." : ""}</p>
      )}
      <div className="form-actions">
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={busy || Boolean(problem)}>{busy ? "Saving…" : "Save plan"}</button>
      </div>
    </form>
  );
}

/** Admin: permanently delete the order. The admin must type the order number; the server checks it too. */
function DeleteOrder({ o, paid }: { o: OrderDetail; paid: number }) {
  const { go } = useRouter();
  const toast = useToast();
  const { busy, run } = useAction();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  const match = typed.trim().toUpperCase() === o.ref.toUpperCase();
  const del = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!match) return;
    const r = await run(() => api.del<{ ref: string }>(`/api/admin/orders/${o.id}?confirm=${encodeURIComponent(o.ref)}`));
    if (r) {
      setOpen(false);
      toast(`Order ${r.ref} deleted`);
      go("/orders");
    }
  };
  return (
    <section className="card danger-zone">
      <h2>Delete order</h2>
      <div className="dz-row">
        <p className="muted">Removes this order for good: items, payment plan, history{o.payments.length ? " and recorded payments" : ""}. For a real order that won't go ahead, use <b>Mark Cancelled</b> instead so you keep the record.</p>
        <button className="btn danger" onClick={() => { setTyped(""); setOpen(true); }}><Icon name="trash" size={16} />Delete order</button>
      </div>
      <dialog ref={ref} className="dialog" onClose={() => setOpen(false)} aria-labelledby="del-h">
        <form onSubmit={del}>
          <h2 id="del-h">Delete order {o.ref}?</h2>
          <p className="muted">This can't be undone. The order disappears from Orders, the dashboard and the customer's account. A summary is kept in the Activity log.</p>
          {o.payments.length > 0 && <p className="callout warn"><Icon name="alert" size={16} /><span>{o.payments.length} payment{o.payments.length === 1 ? "" : "s"} ({kes(paid)}) recorded on this order will be deleted too.</span></p>}
          <Field label={`Type ${o.ref} to confirm`}><input autoFocus autoComplete="off" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={o.ref} /></Field>
          <div className="dialog-acts">
            <button type="button" className="btn" onClick={() => setOpen(false)}>Keep order</button>
            <button className="btn danger-solid" disabled={!match || busy}><Icon name="trash" size={16} />{busy ? "Deleting…" : "Delete for good"}</button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
