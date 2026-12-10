import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, download } from "../api";
import { act, Async, Badge, Confirm, Empty, Field, Modal, money, Page, qty, Stat, Table, useFetch, when } from "../ui";

const Tabs = ({ tabs, value, onChange }) => (
  <ul className="nav nav-pills mb-3 flex-nowrap overflow-auto">{tabs.map((t) => (
    <li key={t} className="nav-item"><button className={`nav-link text-nowrap ${value === t ? "active" : ""}`} onClick={() => onChange(t)}>{t}</button></li>))}</ul>
);
const Chart = ({ children, h = 240 }) => <div style={{ width: "100%", height: h }}><ResponsiveContainer>{children}</ResponsiveContainer></div>;
const n = (v) => Number(v);

// ============================================================ DASHBOARD
export function OwnerDashboard() {
  const [days, setDays] = useState("30");
  const res = useFetch(`/reports/dashboard/?days=${days}`, [days]);
  return (
    <Page title="Dashboard" actions={<select className="form-select form-select-sm" value={days} onChange={(e) => setDays(e.target.value)}><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select>}>
      <Async res={res}>{(d) => (
        <>
          <div className="row g-3 mb-3">
            <Stat label="Products" value={d.cards.total_products} icon="bi-boxes" />
            <Stat label="Low / critical stock" value={d.cards.low_stock} icon="bi-exclamation-triangle" tone="danger" />
            <Stat label="Open supplier requests" value={d.cards.open_requests} icon="bi-arrow-repeat" />
            <Stat label="Waiting for your receipt" value={d.cards.awaiting_receipt} icon="bi-box-seam" tone="warning" />
            <Stat label="Billed by suppliers" value={money(d.cards.billed)} icon="bi-receipt" />
            <Stat label="Paid" value={money(d.cards.paid)} icon="bi-check2-circle" tone="success" />
            <Stat label="Balance due" value={money(d.cards.due)} icon="bi-cash-coin" tone="danger" />
          </div>
          <div className="row g-3">
            <div className="col-12 col-lg-6"><div className="card card-body"><h6>Stock received per day</h6>
              <Chart><BarChart data={d.series.map((x) => ({ ...x, received_qty: n(x.received_qty) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis /><Tooltip /><Bar dataKey="received_qty" name="Quantity" fill="#198754" /></BarChart></Chart></div></div>
            <div className="col-12 col-lg-6"><div className="card card-body"><h6>Payments to suppliers per day (₹)</h6>
              <Chart><LineChart data={d.series.map((x) => ({ ...x, paid: n(x.paid) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis /><Tooltip /><Line dataKey="paid" name="Paid" stroke="#0d6efd" strokeWidth={2} /></LineChart></Chart></div></div>
            <div className="col-12 col-lg-6"><div className="card card-body"><h6>Billed vs paid by supplier (₹)</h6>
              {d.suppliers.length ? <Chart><BarChart data={d.suppliers.map((s) => ({ ...s, billed: n(s.billed), paid: n(s.paid) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis /><Tooltip /><Legend /><Bar dataKey="billed" fill="#6c757d" /><Bar dataKey="paid" fill="#198754" /></BarChart></Chart> : <Empty text="No supplier bills yet." />}</div></div>
            <div className="col-12 col-lg-6"><div className="card"><div className="card-header bg-white fw-semibold">Low / critical stock</div>
              {d.low_stock_products.length ? <Table head={["Product", "Stock", "Minimum", "Level"]}>{d.low_stock_products.map((p) => <tr key={p.id}><td>{p.name}</td><td>{qty(p.stock)} {p.unit}</td><td>{qty(p.min)}</td><td><Badge s={p.level} /></td></tr>)}</Table> : <Empty text="All products are sufficiently stocked." />}</div></div>
          </div>
        </>)}</Async>
    </Page>
  );
}

// ============================================================ PRODUCTS
function ProductForm({ product, onClose, onSaved }) {
  const cats = useFetch("/masters/?type=PRODUCT_CATEGORY");
  const units = useFetch("/masters/?type=UNIT");
  const sups = useFetch("/suppliers/");
  const [f, setF] = useState({ product_name: "", category: "", selling_price: "", cost_price: 0, unit: "KG", min_stock: 0, reorder_qty: 0, supplier: "", ...(product || {}) });
  const [newCat, setNewCat] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = () => {
    const body = { product_name: f.product_name, category: f.category || null, selling_price: f.selling_price, cost_price: f.cost_price, unit: f.unit, min_stock: f.min_stock, reorder_qty: f.reorder_qty, supplier: f.supplier || null };
    act(() => (product ? api.patch(`/products/${product.id}/`, body) : api.post("/products/", body)), "Product saved", onSaved);
  };
  const addCat = () => act(async () => { const r = await api.post("/masters/", { master_value: newCat }); setF({ ...f, category: r.data.id }); setNewCat(""); cats.reload(); }, "Category added");
  return (
    <Modal title={product ? "Edit product" : "Add product"} onClose={onClose}>
      <div className="row">
        <div className="col-12"><Field label="Product name"><input className="form-control" value={f.product_name} onChange={set("product_name")} /></Field></div>
        <div className="col-6"><Field label="Category"><select className="form-select" value={f.category || ""} onChange={set("category")}><option value="">-</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.master_value}</option>)}</select></Field></div>
        <div className="col-6"><Field label="New category"><div className="input-group"><input className="form-control" value={newCat} onChange={(e) => setNewCat(e.target.value)} /><button className="btn btn-outline-secondary" disabled={!newCat} onClick={addCat}>Add</button></div></Field></div>
        <div className="col-6"><Field label="Selling price (₹)"><input type="number" step="0.01" className="form-control" value={f.selling_price} onChange={set("selling_price")} /></Field></div>
        <div className="col-6"><Field label="Supplier cost price (₹ per unit)"><input type="number" step="0.01" className="form-control" value={f.cost_price} onChange={set("cost_price")} /></Field></div>
        <div className="col-4"><Field label="Unit"><select className="form-select" value={f.unit} onChange={set("unit")}>{units.data?.map((u) => <option key={u.id} value={u.master_code}>{u.master_value}</option>)}</select></Field></div>
        <div className="col-4"><Field label="Minimum stock"><input type="number" step="0.001" className="form-control" value={f.min_stock} onChange={set("min_stock")} /></Field></div>
        <div className="col-4"><Field label="Reorder quantity"><input type="number" step="0.001" className="form-control" value={f.reorder_qty} onChange={set("reorder_qty")} /></Field></div>
        <div className="col-12"><Field label="Supplier"><select className="form-select" value={f.supplier || ""} onChange={set("supplier")}><option value="">-</option>{sups.data?.map((s) => <option key={s.id} value={s.id}>{s.company_name}</option>)}</select></Field></div>
      </div>
      <button className="btn btn-primary" onClick={save}>Save</button>
    </Modal>
  );
}

export function OwnerProducts() {
  const [q, setQ] = useState("");
  const res = useFetch("/products/?search=" + encodeURIComponent(q), [q]);
  const [edit, setEdit] = useState(null);
  const [del, setDel] = useState(null);
  return (
    <Page title="Products" actions={<button className="btn btn-primary" onClick={() => setEdit({})}><i className="bi bi-plus-lg" /> Add product</button>}>
      <input className="form-control mb-3" placeholder="Search product or Bag ID" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="card"><Async res={res}>{(list) => list.length ? (
        <Table head={["Product", "Category", "Price", "Cost", "Stock", "Min", "Supplier", "Status", ""]}>
          {list.map((p) => (
            <tr key={p.id}><td><b>{p.product_name}</b></td><td>{p.category_name}</td><td>{money(p.selling_price)}/{p.unit}</td><td>{money(p.cost_price)}</td>
              <td>{qty(p.total_stock)} {p.unit} <Badge s={p.stock_status} /></td><td>{qty(p.min_stock)}</td><td>{p.supplier_name}</td><td><Badge s={p.is_active ? "ACTIVE" : "INACTIVE"} /></td>
              <td className="text-nowrap"><button className="btn btn-sm btn-outline-primary me-1" onClick={() => setEdit(p)}>Edit</button>
                {p.is_active ? <button className="btn btn-sm btn-outline-danger" onClick={() => setDel(p)}>Deactivate</button>
                  : <button className="btn btn-sm btn-outline-success" onClick={() => act(() => api.patch(`/products/${p.id}/`, { is_active: true }), "Activated", res.reload)}>Activate</button>}</td></tr>))}
        </Table>) : <Empty text="No products yet." />}</Async></div>
      {edit && <ProductForm product={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); res.reload(); }} />}
      {del && <Confirm text={`Deactivate ${del.product_name}? Its history is kept.`} onClose={() => setDel(null)} onYes={() => act(() => api.delete(`/products/${del.id}/`), "Deactivated", res.reload)} />}
    </Page>
  );
}

