import { useEffect, useState } from "react";
import { api, kes, STATUS_LABEL, when, type Order } from "../api";
import { Icon } from "../icons";
import { Link, useRouter } from "../router";
import { Field, Loading, PageHead, useAction, useLoad } from "../ui";

type FormInfo = {
  products: { id: string; name: string; priceKes: number | null }[];
  counties: string[];
  installments: { enabled: boolean; minDepositPercent: number; allowWeekly: boolean; allowMonthly: boolean };
};
type Line = { key: number; id: string; qty: string; price: string; hint?: string };
type OpenOrder = Pick<Order, "id" | "ref" | "status" | "totalKes" | "createdAt">;
type Parsed = {
  ref: string | null; name: string; phone: string; fulfilment: "delivery" | "pickup" | null; county: string; town: string; notes: string;
  plan: { depositPercent: number; frequency: "weekly" | "monthly"; count: number } | null;
  items: { name: string; qty: number; productId: string | null; priceKes: number | null; messagePriceKes: number }[];
  existing: { id: string; ref: string } | null;
};

/** Staff enter an order received on WhatsApp, by phone or at the showroom. It then works like a website order. */
export function NewOrder({ isAdmin }: { isAdmin: boolean }) {
  const { go } = useRouter();
  const { busy, run } = useAction();
  const { data, error } = useLoad(() => api.get<FormInfo>("/api/admin/order-form"), []);
  const [f, setF] = useState({ source: "whatsapp", name: "", phone: "", fulfilment: "delivery", county: "", town: "", fee: "", notes: "" });
  const [lines, setLines] = useState<Line[]>([{ key: 1, id: "", qty: "1", price: "" }]);
  const [plan, setPlan] = useState({ on: false, deposit: "", frequency: "monthly", count: "3" });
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

  const setLine = (key: number, p: Partial<Line>) => setLines((x) => x.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const product = (id: string) => data.products.find((p) => p.id === id);
  const delivery = f.fulfilment === "delivery";
  const total = lines.reduce((s, l) => s + (Number(l.price) || 0) * (Number(l.qty) || 0), 0) + (delivery ? Number(f.fee) || 0 : 0);
  const deposit = plan.deposit || String(data.installments.minDepositPercent);
  /** The customer's order number, from a message whose order never reached the shop. */
  const ref = parsed && !parsed.existing ? parsed.ref : null;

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
    setPlan((x) => (m.plan && data.installments.enabled ? { on: true, deposit: String(m.plan.depositPercent), frequency: m.plan.frequency, count: String(m.plan.count) } : { ...x, on: false }));
  };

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
          paymentPlan: plan.on ? { type: "installments", depositPercent: Number(deposit), frequency: plan.frequency, count: Number(plan.count) } : { type: "full" },
        }),
      "Order created",
    );
    if (o) go(`/orders/${o.id}`);
  };

  return (
    <>
      <PageHead title="New order" sub="Enter an order you received on WhatsApp, by phone or at the showroom. You can print or send its invoice as soon as it is saved." actions={<Link to="/orders" className="btn"><Icon name="back" size={16} />All orders</Link>} />
      <form className="stack" onSubmit={submit}>
        <section className="card">
          <h2>Fill from a WhatsApp message</h2>
          <p className="muted small card-note">Orders sent with the shop's WhatsApp button are normally saved already. If one is missing, paste the whole message here, then check the details.</p>
          <Field label="WhatsApp message" wide><textarea rows={4} maxLength={20000} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <p><button type="button" className="btn" disabled={busy || !message.trim()} onClick={readMessage}>Fill the form</button></p>
          {parsed?.existing && <div className="notice" role="status"><span>This order is already saved. Do not enter it again: <Link to={`/orders/${parsed.existing.id}`}>open order {parsed.existing.ref}</Link></span></div>}
          {parsed && !parsed.existing && (
            <div className="callout" role="status">
              <Icon name="check" size={16} />
              <span>Form filled.{ref && <> The order will be saved as <b>{ref}</b>, the number the customer has. <button type="button" className="btn small" onClick={() => setParsed({ ...parsed, ref: null })}>Use a new number</button></>}</span>
            </div>
          )}
        </section>

        <section className="card">
          <h2>Customer</h2>
          <div className="row">
            <Field label="Order received by"><select value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}><option value="whatsapp">WhatsApp</option><option value="phone">Phone call</option><option value="walk_in">Showroom visit</option></select></Field>
            <Field label="Customer name"><input required minLength={2} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Customer phone"><input required type="tel" maxLength={20} placeholder="e.g. 0712 345 678" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          </div>
          {open.length > 0 && (
            <div className="notice" role="status">
              <span>This customer already has {open.length === 1 ? "an open order" : "open orders"}. Check that you are not entering the same one again:</span>
              {open.map((o) => <span key={o.id}><a href={`/admin/orders/${o.id}`} target="_blank" rel="noreferrer">{o.ref}</a> · {kes(o.totalKes)} · {STATUS_LABEL[o.status]} · {when(o.createdAt)}</span>)}
            </div>
          )}
        </section>

        <section className="card">
          <h2>Items</h2>
          {lines.map((l) => {
            const shopPrice = product(l.id)?.priceKes ?? null;
            return (
              <div className="row" key={l.key}>
                <Field label="Product" hint={l.hint}>
                  <select required value={l.id} onChange={(e) => setLine(l.key, { id: e.target.value, price: product(e.target.value)?.priceKes?.toString() ?? "", hint: undefined })}>
                    <option value="">Choose a product…</option>
                    {data.products.map((p) => <option key={p.id} value={p.id} disabled={lines.some((x) => x.key !== l.key && x.id === p.id)}>{p.name} ({p.priceKes === null ? "no set price" : kes(p.priceKes)})</option>)}
                  </select>
                </Field>
                <Field label="Quantity"><input required type="number" min={1} max={100} step={1} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></Field>
                <Field label="Price each (KSh)" hint={!isAdmin && shopPrice !== null ? "Shop price. Only an admin can change it." : undefined}><input required type="number" min={1} step={1} readOnly={!isAdmin && shopPrice !== null} value={l.price} onChange={(e) => setLine(l.key, { price: e.target.value })} /></Field>
                {lines.length > 1 && <button type="button" className="btn danger" onClick={() => setLines((x) => x.filter((y) => y.key !== l.key))}>Remove</button>}
              </div>
            );
          })}
          <button type="button" className="btn" disabled={lines.length >= 50} onClick={() => setLines((x) => [...x, { key: Math.max(...x.map((y) => y.key)) + 1, id: "", qty: "1", price: "" }])}><Icon name="plus" size={16} />Add another item</button>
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
            <Field label="Payment plan"><select value={plan.on ? "installments" : "full"} onChange={(e) => setPlan({ ...plan, on: e.target.value === "installments" })}><option value="full">Pay in full</option>{data.installments.enabled && <option value="installments">Lipa Mdogo Mdogo</option>}</select></Field>
            {plan.on && (
              <>
                <Field label="Deposit (%)"><input required type="number" min={data.installments.minDepositPercent} max={90} step={1} value={deposit} onChange={(e) => setPlan({ ...plan, deposit: e.target.value })} /></Field>
                <Field label="How often"><select value={plan.frequency} onChange={(e) => setPlan({ ...plan, frequency: e.target.value })}>{data.installments.allowMonthly && <option value="monthly">Monthly</option>}{data.installments.allowWeekly && <option value="weekly">Weekly</option>}</select></Field>
                <Field label="Payments after the deposit"><input required type="number" min={1} step={1} value={plan.count} onChange={(e) => setPlan({ ...plan, count: e.target.value })} /></Field>
              </>
            )}
          </div>
          <div className="kv"><span>Total{delivery && f.fee === "" ? " (before delivery)" : ""}</span><b>{kes(total)}</b></div>
          <div className="form-actions"><button className="btn primary" disabled={busy}>{busy ? "Saving…" : "Create order"}</button></div>
        </section>
      </form>
    </>
  );
}
