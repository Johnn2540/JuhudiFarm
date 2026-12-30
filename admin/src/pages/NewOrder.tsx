import { useEffect, useState } from "react";
import { api, kes, STATUS_LABEL, when, type Order } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";
import { linesTotal, OrderLines, type Line, type ProductOption } from "./OrderLines";

type FormData = {
  products: ProductOption[];
  counties: string[];
  installments: { enabled: boolean; minDepositPercent: number; allowWeekly: boolean; allowMonthly: boolean };
};
type Terms = "full" | "deposit" | "installments";
type OpenOrder = Pick<Order, "id" | "ref" | "status" | "totalKes" | "createdAt">;
type Parsed = {
  ref: string | null; name: string; phone: string; fulfilment: "delivery" | "pickup" | null; county: string; town: string; notes: string;
  plan: { depositPercent: number; frequency: "weekly" | "monthly"; count: number } | null;
  items: { name: string; qty: number; productId: string | null; priceKes: number | null; messagePriceKes: number }[];
  existing: { id: string; ref: string } | null;
};

/** Staff enter an order received on WhatsApp, by phone or at the showroom. It then works like a website order. */
export function NewOrder() {
  const { go } = useRouter();
  const { busy, run } = useAction();
  const { data, error } = useLoad(() => api.get<FormData>("/api/admin/order-form"), []);
  const [f, setF] = useState({ source: "whatsapp", name: "", phone: "", fulfilment: "delivery", county: "", town: "", fee: "", notes: "", notify: false });
  const [lines, setLines] = useState<Line[]>([{ key: 1, id: "", qty: "1", price: "" }]);
  const [terms, setTerms] = useState<Terms>("full");
  const [deposit, setDeposit] = useState("50");
  const [plan, setPlan] = useState({ frequency: "monthly", count: "3" });
  const [message, setMessage] = useState("");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [open, setOpen] = useState<OpenOrder[]>([]);
  // Warn before the same order is entered twice. A failed check never blocks the form.
  useEffect(() => {
    setOpen([]);
    if (f.phone.replace(/\D/g, "").length < 9) return;
    let live = true;
    const t = setTimeout(() => api.get<OpenOrder[]>(`/api/admin/orders/open?phone=${encodeURIComponent(f.phone)}`).then((r) => live && setOpen(r), () => {}), 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [f.phone]);
  if (!data) return <Loading error={error} />;

  const delivery = f.fulfilment === "delivery";
  const subtotal = linesTotal(lines);
  const total = subtotal + (delivery ? Number(f.fee) || 0 : 0);
  const depositKes = Math.ceil((total * (Number(deposit) || 0)) / 100);

  const readMessage = async () => {
    setParsed(null);
    const m = await run(() => api.post<Parsed>("/api/admin/orders/parse", { text: message }));
    if (!m) return;
    setParsed(m);
    if (m.existing) return;
    setF((x) => ({ ...x, source: "whatsapp", name: m.name, phone: m.phone, fulfilment: m.fulfilment ?? x.fulfilment, county: m.county, town: m.town, fee: "", notes: m.notes }));
    setLines(m.items.map((i, n) => ({
      key: n + 1, id: i.productId ?? "", qty: String(i.qty), price: i.priceKes?.toString() ?? "",
      hint: !i.productId ? `Not found in the shop: “${i.name}”. Choose the product.` : i.priceKes !== i.messagePriceKes ? `The message says ${kes(i.messagePriceKes)} each. Check the price.` : undefined,
    })));
    if (m.plan && data.installments.enabled) {
      setTerms("installments");
      setDeposit(String(m.plan.depositPercent));
      setPlan({ frequency: m.plan.frequency, count: String(m.plan.count) });
    } else setTerms("full");
  };
  const ref = parsed && !parsed.existing ? parsed.ref : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const o = await run(
      () =>
        api.post<Order>("/api/admin/orders", {
          source: f.source,
          ref: ref ?? undefined,
          customer: { name: f.name, phone: f.phone },
          items: lines.map((l) => ({ id: l.id, qty: Number(l.qty), unitPriceKes: Number(l.price) })),
          fulfilment: f.fulfilment,
          ...(delivery ? { county: f.county, town: f.town, deliveryFeeKes: f.fee === "" ? undefined : Number(f.fee) } : {}),
          notes: f.notes || undefined,
          paymentPlan: terms === "installments" ? { type: "installments", depositPercent: Number(deposit), frequency: plan.frequency, count: Number(plan.count) } : { type: "full" },
          depositPercent: terms === "deposit" ? Number(deposit) : undefined,
          notifyCustomer: f.notify,
        }),
      "Order created",
    );
    if (o) go(`/orders/${o.id}`);
  };

  return (
    <form onSubmit={submit} className="stack">
      <PageHead title="New order" sub="Enter an order you received on WhatsApp, by phone or at the showroom. You can print its invoice as soon as it is saved." actions={<Link to="/orders" className="btn">← All orders</Link>} />
      <section className="card">
        <h2>Fill from a WhatsApp message</h2>
        <p className="muted small">If the customer sent an order from the shop, paste the whole message here. Check the details before you save.</p>
        <Field label="WhatsApp message" wide><textarea rows={4} maxLength={20000} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
        <p><button type="button" className="btn" disabled={busy || !message.trim()} onClick={readMessage}>Fill the form</button></p>
        {parsed?.existing && <div className="notice" role="status">This order is already saved. Do not enter it again: <Link to={`/orders/${parsed.existing.id}`}>open order {parsed.existing.ref}</Link>.</div>}
        {parsed && !parsed.existing && <div className="notice ok" role="status">Form filled{ref ? <>. The order will be saved as <b>{ref}</b>, the number the customer has. <button type="button" className="btn small" onClick={() => setParsed({ ...parsed, ref: null })}>Use a new number</button></> : "."}</div>}
      </section>
      <section className="card">
        <h2>Customer</h2>
        <div className="row">
          <Field label="Order received by"><select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="whatsapp">WhatsApp</option><option value="phone">Phone call</option><option value="walk_in">Walk-in</option></select></Field>
          <Field label="Customer name"><input required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Customer phone"><input required type="tel" maxLength={20} placeholder="e.g. 0712 345 678" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
        {open.length > 0 && (
          <div className="notice" role="status">
            This customer already has {open.length === 1 ? "an open order" : "open orders"}. Check that you are not entering the same one again:
            <ul>{open.map((o) => <li key={o.id}><a href={`/admin/orders/${o.id}`} target="_blank" rel="noreferrer">{o.ref}</a> · {kes(o.totalKes)} · {STATUS_LABEL[o.status]} · {when(o.createdAt)}</li>)}</ul>
          </div>
        )}
      </section>
      <section className="card">
        <h2>Items</h2>
        <OrderLines products={data.products} lines={lines} onChange={setLines} />
      </section>
      <section className="card">
        <h2>Delivery</h2>
        <div className="row">
          <Field label="Delivery or pickup"><select value={f.fulfilment} onChange={(e) => setF({ ...f, fulfilment: e.target.value })}><option value="delivery">Delivery</option><option value="pickup">Pickup at showroom</option></select></Field>
          {delivery && (
            <>
              <Field label="County"><select required value={f.county} onChange={(e) => setF({ ...f, county: e.target.value })}><option value="">Choose a county…</option>{data.counties.map((c) => <option key={c}>{c}</option>)}</select></Field>
              <Field label="Town or place"><input required minLength={2} maxLength={80} value={f.town} onChange={(e) => setF({ ...f, town: e.target.value })} /></Field>
              <Field label="Delivery fee (KSh)" hint="0 = free. Leave empty if not agreed yet."><input type="number" min={0} max={1000000} step={1} value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></Field>
            </>
          )}
        </div>
        <Field label="Notes (printed on the invoice)" wide><textarea rows={2} maxLength={500} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      </section>
      <section className="card">
        <h2>Payment</h2>
        <div className="row">
          <Field label="Payment terms">
            <select value={terms} onChange={(e) => setTerms(e.target.value as Terms)}>
              <option value="full">Full amount</option>
              <option value="deposit">Deposit now, balance on {delivery ? "delivery" : "pickup"}</option>
              {data.installments.enabled && <option value="installments">Lipa Mdogo Mdogo (instalments)</option>}
            </select>
          </Field>
          {terms !== "full" && <Field label="Deposit (%)"><input required type="number" min={terms === "installments" ? data.installments.minDepositPercent : 1} max={terms === "installments" ? 90 : 99} step={1} value={deposit} onChange={(e) => setDeposit(e.target.value)} /></Field>}
          {terms === "installments" && (
            <>
              <Field label="Payments"><select value={plan.frequency} onChange={(e) => setPlan({ ...plan, frequency: e.target.value })}>{data.installments.allowMonthly && <option value="monthly">Monthly</option>}{data.installments.allowWeekly && <option value="weekly">Weekly</option>}</select></Field>
              <Field label="Number of payments"><input required type="number" min={1} step={1} value={plan.count} onChange={(e) => setPlan({ ...plan, count: e.target.value })} /></Field>
            </>
          )}
        </div>
        <div className="kv"><span>Total{delivery && f.fee === "" ? " (before delivery)" : ""}</span><b>{kes(total)}</b></div>
        {terms !== "full" && <div className="kv"><span>Deposit</span><b>{kes(depositKes)}</b></div>}
        {terms !== "full" && <div className="kv"><span>Balance</span><b>{kes(total - depositKes)}</b></div>}
        <p><label className="check"><input type="checkbox" checked={f.notify} onChange={(e) => setF({ ...f, notify: e.target.checked })} /> Send the customer an SMS that the order was received</label></p>
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Create order"}</button>
      </section>
    </form>
  );
}
