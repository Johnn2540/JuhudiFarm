import { api, day, kes, when, type Order, type OrderStatus } from "../api";
import { Link } from "../router";
import { Loading, PageHead, StatusBadge, useLoad } from "../ui";
import { Icon, type IconName } from "../icons";

type Stats = {
  ordersByStatus: Partial<Record<OrderStatus, number>>;
  ordersToday: number;
  revenueWeekKes: number;
  revenueMonthKes: number;
  topProducts: { name: string; qty: number; revenue: number }[];
  openInquiries: number;
  activeProducts: number;
  recentOrders: Order[];
  integrations: { sms: boolean; email: boolean; mpesa: boolean; storage: string };
  installments: { dueThisWeekKes: number; overdueKes: number; overdueCount: number; list: { orderId: string; ref: string; customerName: string; customerPhone: string; dueDate: string; dueKes: number; overdue: boolean }[] };
};

export function Dashboard() {
  const { data, error } = useLoad(() => api.get<Stats>("/api/admin/stats"), []);
  if (!data) return <Loading error={error} />;
  const s = data.ordersByStatus;
  const cards: { label: string; value: string | number; to: string; icon: IconName; hot?: boolean; bad?: boolean }[] = [
    { label: "New orders", value: s.new ?? 0, to: "/orders?status=new", icon: "inbox", hot: (s.new ?? 0) > 0 },
    { label: "Orders today", value: data.ordersToday, to: "/orders", icon: "sun" },
    { label: "Awaiting payment", value: (s.confirmed ?? 0) + (s.awaiting_payment ?? 0), to: "/orders?status=awaiting_payment", icon: "wallet" },
    { label: "To deliver / collect", value: (s.paid ?? 0) + (s.dispatched ?? 0) + (s.ready_for_pickup ?? 0), to: "/orders?status=paid", icon: "truck" },
    { label: "Requests to call back", value: data.openInquiries, to: "/inquiries", icon: "requests", hot: data.openInquiries > 0 },
    { label: "Products in shop", value: data.activeProducts, to: "/products", icon: "products" },
    { label: "Lipa Mdogo Mdogo due (7 days)", value: kes(data.installments.dueThisWeekKes), to: "/orders?status=confirmed", icon: "calendar" },
    { label: "Lipa Mdogo Mdogo overdue", value: kes(data.installments.overdueKes), to: "/orders?status=confirmed", icon: "alert", bad: data.installments.overdueKes > 0 },
  ];
  const integ = data.integrations;
  return (
    <>
      <PageHead title="Dashboard" sub="What needs your attention today" />
      <div className="cards">
        {cards.map((c) => (
          <Link key={c.label} to={c.to} className={`card stat${c.hot ? " hot" : ""}${c.bad ? " hot bad" : ""}`}><span>{c.label}</span><b>{c.value}</b><span className="stat-i"><Icon name={c.icon} size={20} /></span></Link>
        ))}
      </div>
      <div className="grid2">
        <section className="card">
          <h2>Sales</h2>
          <div className="kv"><span>Last 7 days</span><b>{kes(data.revenueWeekKes)}</b></div>
          <div className="kv"><span>Last 30 days</span><b>{kes(data.revenueMonthKes)}</b></div>
          <p className="muted small">Counts paid, dispatched, ready and completed orders.</p>
          <h3>Top products (30 days)</h3>
          {data.topProducts.length ? (
            <table className="table compact"><tbody>{data.topProducts.map((t) => <tr key={t.name}><td>{t.name}</td><td className="num">{t.qty} sold</td><td className="num">{kes(t.revenue)}</td></tr>)}</tbody></table>
          ) : <p className="muted">No sales yet.</p>}
        </section>
        <section className="card">
          <h2>Recent orders</h2>
          {data.recentOrders.length ? (
            <table className="table compact">
              <tbody>
                {data.recentOrders.map((o) => (
                  <tr key={o.id}><td><Link to={`/orders/${o.id}`}>{o.ref}</Link><div className="muted small">{o.customerName}</div></td><td><StatusBadge status={o.status} /></td><td className="num">{kes(o.totalKes)}<div className="muted small">{when(o.createdAt)}</div></td></tr>
                ))}
              </tbody>
            </table>
          ) : <p className="muted">No orders yet. Orders placed on the website appear here.</p>}
        </section>
      </div>
      {data.installments.list.length > 0 && (
        <section className="card">
          <h2>Lipa Mdogo Mdogo payments to follow up</h2>
          <table className="table compact">
            <tbody>
              {data.installments.list.map((r) => (
                <tr key={r.ref + r.dueDate}>
                  <td><Link to={`/orders/${r.orderId}`}>{r.ref}</Link><div className="muted small">{r.customerName}</div></td>
                  <td>{day(r.dueDate)}{r.overdue && <span className="pill p-overdue">Overdue</span>}</td>
                  <td className="num">{kes(r.dueKes)}</td>
                  <td className="num"><a className="btn small" href={`tel:${r.customerPhone}`}>Call</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <section className="card">
        <h2>Connections</h2>
        <div className="integ">
          <span className={integ.storage === "cloudinary" ? "on" : "off"}>Images: {integ.storage === "cloudinary" ? "Cloudinary" : "local disk (add Cloudinary keys)"}</span>
          <span className={integ.sms ? "on" : "off"}>SMS: {integ.sms ? "Africa's Talking" : "not connected (messages are only logged)"}</span>
          <span className={integ.email ? "on" : "off"}>Email: {integ.email ? "Resend" : "not connected"}</span>
          <span className={integ.mpesa ? "on" : "neutral"}>Online payments: {integ.mpesa ? "M-Pesa connected" : "off (orders are paid after you confirm them)"}</span>
        </div>
      </section>
    </>
  );
}
