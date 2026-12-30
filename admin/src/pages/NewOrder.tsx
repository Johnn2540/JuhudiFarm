import { useState } from "react";
import { api, kes, type Order } from "../api";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

type FormData = {
  products: { id: string; name: string; priceKes: number | null }[];
  counties: string[];
  installments: { enabled: boolean; minDepositPercent: number; allowWeekly: boolean; allowMonthly: boolean };
};
type Line = { key: number; id: string; qty: string; price: string };
type Terms = "full" | "deposit" | "installments";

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
  if (!data) return <Loading error={error} />;

  const setLine = (key: number, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const delivery = f.fulfilment === "delivery";
  const subtotal = lines.reduce((s, l) => s + (Number(l.price) || 0) * (Number(l.qty) || 0), 0);
  const total = subtotal + (delivery ? Number(f.fee) || 0 : 0);
  const depositKes = Math.ceil((total * (Number(deposit) || 0)) / 100);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const o = await run(
      () =>
        api.post<Order>("/api/admin/orders", {
          source: f.source,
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
        <h2>Customer</h2>
        <div className="row">
          <Field label="Order received by"><select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="whatsapp">WhatsApp</option><option value="phone">Phone call</option><option value="walk_in">Walk-in</option></select></Field>
          <Field label="Customer name"><input required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Customer phone"><input required type="tel" maxLength={20} placeholder="e.g. 0712 345 678" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
      </section>
      <section className="card">
        <h2>Items</h2>
        {lines.map((l) => (
          <div className="row" key={l.key}>
            <Field label="Product">
              <select required value={l.id} onChange={(e) => setLine(l.key, { id: e.target.value, price: data.products.find((p) => p.id === e.target.value)?.priceKes?.toString() ?? "" })}>
                <option value="">Choose a product…</option>
                {data.products.map((p) => <option key={p.id} value={p.id} disabled={lines.some((x) => x.key !== l.key && x.id === p.id)}>{p.name} ({p.priceKes === null ? "no set price" : kes(p.priceKes)})</option>)}
              </select>
            </Field>
            <Field label="Quantity"><input required type="number" min={1} max={100} step={1} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></Field>
            <Field label="Agreed price each (KSh)"><input required type="number" min={1} step={1} value={l.price} onChange={(e) => setLine(l.key, { price: e.target.value })} /></Field>
            {lines.length > 1 && <button type="button" className="btn danger" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}>Remove</button>}
          </div>
        ))}
        <button type="button" className="btn" disabled={lines.length >= 50} onClick={() => setLines((x) => [...x, { key: Math.max(...x.map((y) => y.key)) + 1, id: "", qty: "1", price: "" }])}>+ Add another item</button>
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
