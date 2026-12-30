import { kes } from "../api";
import { Field } from "../ui";

export type ProductOption = { id: string; name: string; priceKes: number | null };
/** `saved`: a line already on the order; its product and name stay as the customer ordered them. */
export type Line = { key: number; id: string; qty: string; price: string; saved?: { lineId: number; name: string }; hint?: string };

/** Product, quantity and agreed price rows, used to enter a new order and to edit a saved one. */
export function OrderLines({ products, lines, onChange }: { products: ProductOption[]; lines: Line[]; onChange: (lines: Line[]) => void }) {
  const setLine = (key: number, p: Partial<Line>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));
  return (
    <>
      {lines.map((l) => (
        <div className="row" key={l.key}>
          <Field label="Product" hint={l.hint}>
            {l.saved ? <input value={l.saved.name} readOnly /> : (
              <select required value={l.id} onChange={(e) => setLine(l.key, { id: e.target.value, price: products.find((p) => p.id === e.target.value)?.priceKes?.toString() ?? "" })}>
                <option value="">Choose a product…</option>
                {products.map((p) => <option key={p.id} value={p.id} disabled={lines.some((x) => x.key !== l.key && x.id === p.id)}>{p.name} ({p.priceKes === null ? "no set price" : kes(p.priceKes)})</option>)}
              </select>
            )}
          </Field>
          <Field label="Quantity"><input required type="number" min={1} max={100} step={1} value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} /></Field>
          <Field label="Agreed price each (KSh)"><input required type="number" min={1} step={1} value={l.price} onChange={(e) => setLine(l.key, { price: e.target.value })} /></Field>
          {lines.length > 1 && <button type="button" className="btn danger" onClick={() => onChange(lines.filter((y) => y.key !== l.key))}>Remove</button>}
        </div>
      ))}
      <button type="button" className="btn" disabled={lines.length >= 50} onClick={() => onChange([...lines, { key: Math.max(0, ...lines.map((y) => y.key)) + 1, id: "", qty: "1", price: "" }])}>+ Add another item</button>
    </>
  );
}

export const linesTotal = (lines: Line[]) => lines.reduce((s, l) => s + (Number(l.price) || 0) * (Number(l.qty) || 0), 0);
