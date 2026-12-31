import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, download } from "../api";
import { Async, Badge, Confirm, Empty, ErrorBanner, FormField, Modal, Num, Page, Stat, Table, act, ic, money, qty, runForm, sc, useFetch, useFormState, when } from "../ui";
import { PAYMENT_METHODS, REASONS, UNITS } from "../constants";
import { first, rules } from "../validation";

const Tabs = ({ tabs, value, onChange }) => (
  <ul className="nav nav-pills mb-3 flex-nowrap overflow-auto">{tabs.map((t) => (
    <li key={t} className="nav-item"><button className={`nav-link text-nowrap ${value === t ? "active" : ""}`} onClick={() => onChange(t)}>{t}</button></li>))}</ul>
);
const Chart = ({ children, h = 240 }) => <div style={{ width: "100%", height: h }}><ResponsiveContainer>{children}</ResponsiveContainer></div>;
const n = (v) => Number(v);

// ============================================================ DASHBOARD (with date filter)
// Quick ranges. To add one more (for example "Last 14 days") add a line here and handle it in rangeFor().
const PRESETS = [
  { id: "today", label: "Today" },
  { id: "7", label: "Last 7 days" },
  { id: "30", label: "Last 30 days" },
  { id: "month", label: "This month" },
  { id: "90", label: "Last 90 days" },
  { id: "custom", label: "Between dates" },
];
const GROUPS = [["day", "Daily"], ["week", "Weekly"], ["month", "Monthly"]];   // "View by": how the trend is grouped
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmtDate = (s) => new Date(s + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

function rangeFor(preset) {
  const t = new Date();
  const end = iso(t);
  if (preset === "today") return { start: end, end };
  if (preset === "month") return { start: iso(new Date(t.getFullYear(), t.getMonth(), 1)), end };
  const days = Number(preset);                                   // "7", "30", "90"
  return { start: iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - (days - 1))), end };
}

export function OwnerDashboard() {
  const [preset, setPreset] = useState("30");
  const [group, setGroup] = useState("day");
  const [custom, setCustom] = useState({ start: "", end: "" });
  const [applied, setApplied] = useState(rangeFor("30"));     // the range actually used for the report
  const [filterErr, setFilterErr] = useState("");
  const res = useFetch(`/reports/dashboard/?start=${applied.start}&end=${applied.end}&group=${group}`, [applied.start, applied.end, group]);

  const pick = (id) => { setPreset(id); setFilterErr(""); if (id !== "custom") setApplied(rangeFor(id)); };
  const applyCustom = () => {
    let e = "";
    if (!custom.start || !custom.end) e = "Choose both the From and To dates.";
    else if (custom.start > custom.end) e = "From date must be on or before To date.";
    else if ((new Date(custom.end) - new Date(custom.start)) / 86400000 > 365) e = "Choose a period of 366 days or less.";
    setFilterErr(e);
    if (!e) setApplied({ ...custom });
  };

  return (
    <Page title="Dashboard">
      <div className="card card-body mb-3">
        <div className="d-flex flex-wrap gap-2 mb-3">
          {PRESETS.map((p) => <button key={p.id} className={`btn btn-sm ${preset === p.id ? "btn-primary" : "btn-outline-primary"}`} onClick={() => pick(p.id)}>{p.label}</button>)}
        </div>
        <div className="d-flex flex-wrap gap-3 align-items-end">
          <div>
            <label className="form-label small fw-semibold mb-1">View trend by</label>
            <select className="form-select form-select-sm" value={group} onChange={(e) => setGroup(e.target.value)}>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </div>
          {preset === "custom" && (<>
            <div><label className="form-label small fw-semibold mb-1">From <span className="text-danger">*</span></label>
              <input type="date" className={ic(filterErr) + " form-control-sm"} value={custom.start} onChange={(e) => setCustom({ ...custom, start: e.target.value })} /></div>
            <div><label className="form-label small fw-semibold mb-1">To <span className="text-danger">*</span></label>
              <input type="date" className={ic(filterErr) + " form-control-sm"} value={custom.end} onChange={(e) => setCustom({ ...custom, end: e.target.value })} /></div>
            <button className="btn btn-sm btn-primary" onClick={applyCustom}>Apply</button>
          </>)}
          <div className="text-muted small ms-auto">Showing {fmtDate(applied.start)} to {fmtDate(applied.end)}</div>
        </div>
        {filterErr && <div className="text-danger small mt-2" role="alert"><i className="bi bi-exclamation-circle me-1" />{filterErr}</div>}
      </div>

      <Async res={res}>{(d) => {
        const total = (k) => d.series.reduce((s, x) => s + n(x[k]), 0);
        const groupName = GROUPS.find((g) => g[0] === group)[1].toLowerCase();
        return (
          <>
            <div className="row g-3 mb-3">
              <Stat label="Stock received (this period)" value={qty(total("received_qty"))} icon="bi-box-seam" tone="success" />
              <Stat label="Billed by suppliers (this period)" value={money(total("billed"))} icon="bi-receipt" />
              <Stat label="Paid to suppliers (this period)" value={money(total("paid"))} icon="bi-cash-coin" tone="success" />
              <Stat label="Low / critical stock (now)" value={d.cards.low_stock} icon="bi-exclamation-triangle" tone="danger" />
              <Stat label="Reorder drafts to confirm (now)" value={d.cards.drafts} icon="bi-send-check" tone="warning" />
              <Stat label="Open supplier requests (now)" value={d.cards.open_requests} icon="bi-arrow-repeat" />
              <Stat label="Waiting for your receipt (now)" value={d.cards.awaiting_receipt} icon="bi-hourglass" tone="warning" />
              <Stat label="Total balance due (all time)" value={money(d.cards.due)} icon="bi-exclamation-circle" tone="danger" />
            </div>
            <div className="row g-3">
              <div className="col-12 col-lg-6"><div className="card card-body"><h6>Stock received, {groupName}</h6>
                <Chart><BarChart data={d.series.map((x) => ({ ...x, received_qty: n(x.received_qty) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis /><Tooltip /><Bar dataKey="received_qty" name="Quantity" fill="#198754" /></BarChart></Chart></div></div>
              <div className="col-12 col-lg-6"><div className="card card-body"><h6>Billed vs paid to suppliers (₹), {groupName}</h6>
                <Chart><LineChart data={d.series.map((x) => ({ ...x, billed: n(x.billed), paid: n(x.paid) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis /><Tooltip /><Legend />
                  <Line dataKey="billed" name="Billed" stroke="#6c757d" strokeWidth={2} /><Line dataKey="paid" name="Paid" stroke="#0d6efd" strokeWidth={2} /></LineChart></Chart></div></div>
              <div className="col-12 col-lg-6"><div className="card card-body"><h6>Billed vs paid by supplier, all time (₹)</h6>
                {d.suppliers.length ? <Chart><BarChart data={d.suppliers.map((s) => ({ ...s, billed: n(s.billed), paid: n(s.paid) }))}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" /><YAxis /><Tooltip /><Legend /><Bar dataKey="billed" fill="#6c757d" /><Bar dataKey="paid" fill="#198754" /></BarChart></Chart> : <Empty text="No supplier bills yet." />}</div></div>
              <div className="col-12 col-lg-6"><div className="card"><div className="card-header bg-white fw-semibold">Low / critical stock</div>
                {d.low_stock_products.length ? <Table head={["Product", "Stock", "Minimum", "Level"]}>{d.low_stock_products.map((p) => <tr key={p.id}><td>{p.name}</td><td><Num v={p.stock} unit={p.unit} /></td><td><Num v={p.min} /></td><td><Badge s={p.level} /></td></tr>)}</Table> : <Empty text="All products are sufficiently stocked." />}</div></div>
              <div className="col-12"><div className="card"><div className="card-header bg-white fw-semibold">Trend table ({groupName})</div>
                <Table head={["Period", "Stock received", "Billed (₹)", "Paid (₹)"]}>{d.series.map((x, i) => <tr key={i}><td>{x.date}</td><td><Num v={x.received_qty} /></td><td>{money(x.billed)}</td><td>{money(x.paid)}</td></tr>)}</Table></div></div>
            </div>
          </>);
      }}</Async>
    </Page>
  );
}

// ============================================================ PRODUCTS
const OTHERS = "__others__";   // value of the "Others" option in the category list

const productRules = (f) => ({
  product_name: rules.required(f.product_name, "Product name"),
  new_category: f.category === OTHERS ? rules.required(f.new_category, "Category name") : "",
  selling_price: first(rules.positive(f.selling_price, "Selling price"), rules.decimals(f.selling_price, 2, "Selling price")),
  cost_price: first(rules.nonNegative(f.cost_price, "Cost price"), rules.decimals(f.cost_price, 2, "Cost price")),
  unit: rules.required(f.unit, "Unit"),
  min_stock: rules.nonNegative(f.min_stock, "Minimum stock"),
  reorder_qty: rules.nonNegative(f.reorder_qty, "Reorder quantity"),
});

function ProductForm({ product, onClose, onSaved }) {
  const cats = useFetch("/categories/");   // default categories + the ones already used
  const sups = useFetch("/suppliers/");
  const [f, setF] = useState({
    product_name: product?.product_name ?? "", category: product?.category ?? "", new_category: "",
    selling_price: product?.selling_price ?? "", cost_price: product?.cost_price ?? "0", unit: product?.unit ?? "KG",
    min_stock: product?.min_stock ?? "0", reorder_qty: product?.reorder_qty ?? "0", supplier: product?.supplier ? String(product.supplier) : "",
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const form = useFormState(() => productRules(f));

  const save = () => form.submit(() => runForm(async () => {
    // "Others": the typed name becomes the product's category (it appears in the list next time)
    const category = f.category === OTHERS ? f.new_category.trim() : f.category;
    const body = { product_name: f.product_name.trim(), category, selling_price: f.selling_price, cost_price: f.cost_price, unit: f.unit,
      min_stock: f.min_stock, reorder_qty: f.reorder_qty, supplier: f.supplier || null };
    await (product ? api.patch(`/products/${product.id}/`, body) : api.post("/products/", body));
  }, "Product saved", onSaved, form.setServer));

  return (
    <Modal title={product ? "Edit product" : "Add product"} onClose={onClose}>
      <ErrorBanner msg={form.banner} />
      <div className="row">
        <div className="col-12"><FormField label="Product name" required error={form.err("product_name")}>
          <input className={ic(form.err("product_name"))} value={f.product_name} onChange={set("product_name")} /></FormField></div>
        <div className={f.category === OTHERS ? "col-6" : "col-12"}><FormField label="Category" error={form.err("category")}>
          <select className={sc(form.err("category"))} value={f.category} onChange={set("category")}>
            <option value="">- Select category -</option>
            {cats.data?.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value={OTHERS}>Others (add a new category)</option>
          </select></FormField></div>
        {f.category === OTHERS && <div className="col-6"><FormField label="New category name" required error={form.err("new_category")} hint="It is saved and appears in the list next time.">
          <input className={ic(form.err("new_category"))} placeholder="e.g. Dairy" value={f.new_category} onChange={set("new_category")} autoFocus /></FormField></div>}
        <div className="col-6"><FormField label="Selling price (₹)" required error={form.err("selling_price")}>
          <input type="number" step="0.01" className={ic(form.err("selling_price"))} value={f.selling_price} onChange={set("selling_price")} /></FormField></div>
        <div className="col-6"><FormField label="Supplier cost price (₹ per unit)" error={form.err("cost_price")}>
          <input type="number" step="0.01" className={ic(form.err("cost_price"))} value={f.cost_price} onChange={set("cost_price")} /></FormField></div>
        <div className="col-4"><FormField label="Unit" required error={form.err("unit")}>
          <select className={sc(form.err("unit"))} value={f.unit} onChange={set("unit")}>{UNITS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></FormField></div>
        <div className="col-4"><FormField label="Minimum stock" error={form.err("min_stock")}>
          <input type="number" step="0.001" className={ic(form.err("min_stock"))} value={f.min_stock} onChange={set("min_stock")} /></FormField></div>
        <div className="col-4"><FormField label="Reorder quantity" error={form.err("reorder_qty")}>
          <input type="number" step="0.001" className={ic(form.err("reorder_qty"))} value={f.reorder_qty} onChange={set("reorder_qty")} /></FormField></div>
        <div className="col-12"><FormField label="Supplier" error={form.err("supplier")} hint="Choose a supplier so a low-stock reorder request can be created automatically.">
          <select className={sc(form.err("supplier"))} value={f.supplier} onChange={set("supplier")}><option value="">- None -</option>{sups.data?.map((s) => <option key={s.id} value={s.id}>{s.company_name}</option>)}</select></FormField></div>
      </div>
      <div className="d-flex justify-content-end gap-2"><button className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save product</button></div>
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
        <Table head={["Product", "Category", "Price", "Cost", "Stock", "Min", "Level", "Supplier", "Status", ""]}>
          {list.map((p) => (
            <tr key={p.id}><td><b>{p.product_name}</b></td><td>{p.category}</td><td>{money(p.selling_price)}</td><td>{money(p.cost_price)}</td>
              <td><Num v={p.total_stock} unit={p.unit} /></td><td><Num v={p.min_stock} /></td><td><Badge s={p.stock_status} /></td><td>{p.supplier_name}</td><td><Badge s={p.is_active ? "ACTIVE" : "INACTIVE"} /></td>
              <td className="text-nowrap"><button className="btn btn-sm btn-outline-primary me-1" onClick={() => setEdit(p)}>Edit</button>
                {p.is_active ? <button className="btn btn-sm btn-outline-danger" onClick={() => setDel(p)}>Deactivate</button>
                  : <button className="btn btn-sm btn-outline-success" onClick={() => act(() => api.patch(`/products/${p.id}/`, { is_active: true }), "Activated", res.reload)}>Activate</button>}</td></tr>))}
        </Table>) : <Empty text="No products yet." />}</Async></div>
      {edit && <ProductForm product={edit.id ? edit : null} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); res.reload(); }} />}
      {del && <Confirm text={`Deactivate ${del.product_name}? Its history is kept.`} onClose={() => setDel(null)} onYes={() => act(() => api.delete(`/products/${del.id}/`), "Deactivated", res.reload)} />}
    </Page>
  );
}

// ============================================================ STOCK

// mode: "bag" = opening bag, "remove" = reduce stock, "add" = increase stock
function StockDialog({ mode: first_mode, products, onClose, onDone }) {
  const [mode, setMode] = useState(first_mode);
  const [f, setF] = useState({ product: "", quantity: "", reason: "DAMAGE", remarks: "" });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const chosen = products.find((p) => String(p.id) === f.product);
  const form = useFormState(() => ({
    product: f.product ? "" : "Select a product.",
    quantity: first(rules.positive(f.quantity, "Quantity"), rules.decimals(f.quantity, 3, "Quantity"),
      mode === "remove" && chosen ? rules.atMost(f.quantity, chosen.total_stock, `Quantity is more than the stock available (${qty(chosen.total_stock)} ${chosen.unit}).`) : ""),
    remarks: mode === "bag" || f.remarks.trim() ? "" : "A reason is required for every stock adjustment.",
  }));
  const save = () => form.submit(() => runForm(
    () => (mode === "bag" ? api.post("/bags/", { product: f.product, quantity: f.quantity })
      : api.post("/stock/adjust/", { product: f.product, reason: f.reason, remarks: f.remarks, quantity: mode === "remove" ? -Math.abs(f.quantity) : Math.abs(f.quantity) })),
    "Saved", onDone, form.setServer));
  return (
    <Modal title={mode === "bag" ? "Add opening bag" : "Stock adjustment"} onClose={onClose}>
      <ErrorBanner msg={form.banner} />
      <FormField label="Product" required error={form.err("product")}>
        <select className={sc(form.err("product"))} value={f.product} onChange={set("product")}><option value="">Select...</option>{products.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.product_name} ({qty(p.total_stock)} {p.unit} in stock)</option>)}</select></FormField>
      {mode !== "bag" && <div className="btn-group mb-3 w-100"><button className={`btn btn-${mode === "remove" ? "danger" : "outline-danger"}`} onClick={() => setMode("remove")}>Reduce</button>
        <button className={`btn btn-${mode === "add" ? "success" : "outline-success"}`} onClick={() => setMode("add")}>Increase</button></div>}
      <FormField label="Quantity" required error={form.err("quantity")}>
        <input type="number" step="0.001" className={ic(form.err("quantity"))} value={f.quantity} onChange={set("quantity")} /></FormField>
      {mode !== "bag" && <>
        <FormField label="Reason" required error={form.err("reason")}><select className={sc(form.err("reason"))} value={f.reason} onChange={set("reason")}>{REASONS.map((r) => <option key={r}>{r}</option>)}</select></FormField>
        <FormField label="Remarks" required error={form.err("remarks")}><input className={ic(form.err("remarks"))} value={f.remarks} onChange={set("remarks")} /></FormField></>}
      <div className="small text-muted mb-3">Stock goes up through supplier deliveries you confirm. Use this form only for opening stock and corrections.</div>
      <div className="d-flex justify-content-end gap-2"><button className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save</button></div>
    </Modal>
  );
}

export function OwnerStock() {
  const [tab, setTab] = useState("Bags");
  const bags = useFetch("/bags/");
  const hist = useFetch("/stock-history/");
  const prods = useFetch("/products/");
  const [dlg, setDlg] = useState(null);
  const reload = () => { bags.reload(); hist.reload(); prods.reload(); setDlg(null); };
  return (
    <Page title="Stock" actions={<div className="d-flex gap-2">
      <button className="btn btn-outline-primary btn-sm" onClick={() => setDlg("bag")}>+ Opening bag</button>
      <button className="btn btn-outline-danger btn-sm" onClick={() => setDlg("remove")}>Adjust stock</button></div>}>
      <Tabs tabs={["Bags", "Stock history", "Products"]} value={tab} onChange={setTab} />
      <div className="card">
        {tab === "Bags" && <Async res={bags}>{(l) => l.length ? <Table head={["Bag ID", "Product", "Initial", "Current", "Status"]}>
          {l.map((b) => <tr key={b.id}><td><b>{b.bag_code}</b></td><td>{b.product_name}</td><td><Num v={b.initial_qty} unit={b.unit} /></td><td><Num v={b.current_qty} unit={b.unit} /></td><td><Badge s={b.status} /></td></tr>)}</Table> : <Empty />}</Async>}
        {tab === "Stock history" && <Async res={hist}>{(l) => l.length ? <Table head={["Date", "Product", "Bag", "Type", "Quantity", "Before", "After", "Remarks"]}>
          {l.map((t) => <tr key={t.id}><td className="text-nowrap">{when(t.txn_date)}</td><td>{t.product_name}</td><td>{t.bag_code}</td><td><Badge s={t.txn_type} /></td>
            <td className={n(t.quantity) < 0 ? "text-danger" : "text-success"}><Num v={t.quantity} plus /></td><td><Num v={t.qty_before} /></td><td><Num v={t.qty_after} /></td><td>{t.remarks}</td></tr>)}</Table> : <Empty />}</Async>}
        {tab === "Products" && <Async res={prods}>{(l) => <Table head={["Product", "Stock", "Minimum", "Level"]}>
          {l.filter((p) => p.is_active).map((p) => <tr key={p.id}><td>{p.product_name}</td><td><Num v={p.total_stock} unit={p.unit} /></td><td><Num v={p.min_stock} /></td><td><Badge s={p.stock_status} /></td></tr>)}</Table>}</Async>}
      </div>
      {dlg && prods.data && <StockDialog mode={dlg} products={prods.data} onClose={() => setDlg(null)} onDone={reload} />}
    </Page>
  );
}

// ============================================================ REORDERS, RESTOCKED, PAYMENTS
function CreateDialog({ products, requests, onClose, onDone }) {
  const [f, setF] = useState({ product: "", quantity: "" });
  const chosen = products.find((p) => String(p.id) === f.product);
  const open = chosen && requests.some((r) => r.product === chosen.id && ["DRAFT", "PENDING", "ACCEPTED", "DISPATCHED", "DELIVERED"].includes(r.status));
  const form = useFormState(() => ({
    product: first(f.product ? "" : "Select a product.", open ? "An open reorder request already exists for this product." : ""),
    quantity: f.quantity === "" ? "" : first(rules.positive(f.quantity, "Quantity"), rules.decimals(f.quantity, 3, "Quantity")),
  }));
  const save = () => form.submit(() => runForm(() => api.post("/reorders/", { product: f.product, quantity: f.quantity }), "Draft created. Confirm it to send it to a supplier.", onDone, form.setServer));
  return (
    <Modal title="Create reorder request (draft)" onClose={onClose}>
      <ErrorBanner msg={form.banner} />
      <FormField label="Product" required error={form.err("product")} hint="The request is saved as a draft. You choose the supplier when you confirm it.">
        <select className={sc(form.err("product"))} value={f.product} onChange={(e) => setF({ ...f, product: e.target.value })}><option value="">Select...</option>
          {products.filter((p) => p.is_active).map((p) => <option key={p.id} value={p.id}>{p.product_name}</option>)}</select></FormField>
      <FormField label="Quantity" error={form.err("quantity")} hint={chosen ? `Leave blank to use the default reorder quantity (${qty(chosen.reorder_qty)} ${chosen.unit}).` : "Leave blank to use the default reorder quantity."}>
        <input type="number" step="0.001" className={ic(form.err("quantity"))} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></FormField>
      <div className="d-flex justify-content-end gap-2"><button className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Create draft</button></div>
    </Modal>
  );
}

// The system creates a DRAFT reorder request when stock is low. The owner reviews it, chooses the supplier and confirms: only then the supplier sees it.
function SendDialog({ req, suppliers, onClose, onDone }) {
  const [f, setF] = useState({ supplier: req.supplier ? String(req.supplier) : "", quantity: String(Number(req.requested_qty)) });
  const form = useFormState(() => ({
    supplier: f.supplier ? "" : "Choose the supplier to send this request to.",
    quantity: first(rules.positive(f.quantity, "Quantity"), rules.decimals(f.quantity, 3, "Quantity")),
  }));
  const chosen = suppliers.find((s) => String(s.id) === f.supplier);
  const save = () => form.submit(() => runForm(() => api.post(`/reorders/${req.id}/confirm/`, f), `Request sent to ${chosen?.company_name}`, onDone, form.setServer));
  return (
    <Modal title={`Confirm and send · ${req.request_no}`} onClose={onClose}>
      <ErrorBanner msg={form.banner} />
      <p>This request for <b>{req.product_name}</b> was created automatically because stock is low. Check the quantity, choose the supplier and confirm. The supplier sees the request only after you confirm.</p>
      <FormField label="Send to supplier" required error={form.err("supplier")}>
        <select className={sc(form.err("supplier"))} value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })}><option value="">Select supplier...</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.company_name}</option>)}</select></FormField>
      <FormField label={`Quantity (${req.unit})`} required error={form.err("quantity")}>
        <input type="number" step="0.001" className={ic(form.err("quantity"))} value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} /></FormField>
      <div className="d-flex justify-content-end gap-2"><button className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Confirm &amp; send</button></div>
    </Modal>
  );
}

function ReceiveDialog({ req, onClose, onDone }) {
  const [v, setV] = useState(req.supplied_qty ? String(Number(req.supplied_qty)) : "");
  const form = useFormState(() => ({ received_qty: first(rules.positive(v, "Received quantity"), rules.decimals(v, 3, "Received quantity")) }));
  const more = Number(v) > Number(req.supplied_qty);
  const save = () => form.submit(() => runForm(() => api.post(`/reorders/${req.id}/receive/`, { received_qty: v }), "Stock added and bill created", onDone, form.setServer));
  return (
    <Modal title={`Confirm received · ${req.request_no}`} onClose={onClose}>
      <ErrorBanner msg={form.banner} />
      <p>Supplier says <b>{qty(req.supplied_qty)} {req.unit}</b> of {req.product_name} was delivered at <b>{money(req.unit_rate)}</b> per {req.unit}. Enter what you actually received. Stock increases and the bill is created only after you confirm.</p>
      <FormField label="Actual received quantity" required error={form.err("received_qty")}>
        <input type="number" step="0.001" className={ic(form.err("received_qty"))} value={v} onChange={(e) => setV(e.target.value)} /></FormField>
      {more && <div className="alert alert-warning py-2">You entered more than the supplier delivered ({qty(req.supplied_qty)} {req.unit}). Check the delivery before confirming.</div>}
      <div className="alert alert-info py-2">Bill = {v || 0} × {money(req.unit_rate)} = <b>{money((Number(v) || 0) * req.unit_rate)}</b></div>
      <div className="d-flex justify-content-end gap-2"><button className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-success" onClick={save}>Confirm &amp; add to stock</button></div>
    </Modal>
  );
}

function PayDialog({ req, onClose, onDone }) {
  const [f, setF] = useState({ amount: String(req.due_amount), payment_method: "CASH", reference_no: "" });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const due = Number(req.due_amount);
  const form = useFormState(() => ({
    amount: first(rules.positive(f.amount, "Amount"), rules.decimals(f.amount, 2, "Amount"), rules.atMost(f.amount, due, `The amount is more than the balance due (Rs. ${due.toFixed(2)}).`)),
    payment_method: rules.required(f.payment_method, "Payment method"),
    reference_no: f.payment_method !== "CASH" && !f.reference_no.trim() ? "Enter the UPI / bank / cheque reference number." : "",
  }));
  const after = Math.max(0, due - (Number(f.amount) || 0));
  const save = () => form.submit(() => runForm(() => api.post(`/reorders/${req.id}/pay/`, f), "Payment recorded", onDone, form.setServer));
  return (
    <Modal title={`Pay supplier · ${req.request_no}`} onClose={onClose}>
      <ErrorBanner msg={form.banner} />
      <p>{req.supplier_name} · {req.product_name} · Bill {money(req.bill_amount)}, paid {money(req.amount_paid)}, <b className="text-danger">balance {money(req.due_amount)}</b></p>
      <FormField label="Amount (₹), part payment allowed" required error={form.err("amount")}>
        <input type="number" step="0.01" className={ic(form.err("amount"))} value={f.amount} onChange={set("amount")} /></FormField>
      <div className="alert alert-secondary py-2">Balance remaining after this payment: <b>{money(after)}</b></div>
      <FormField label="Payment method" required error={form.err("payment_method")}>
        <select className={sc(form.err("payment_method"))} value={f.payment_method} onChange={set("payment_method")}>{PAYMENT_METHODS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></FormField>
      {f.payment_method !== "CASH" && <FormField label="UPI id / transaction no. / cheque no." required error={form.err("reference_no")}>
        <input className={ic(form.err("reference_no"))} value={f.reference_no} onChange={set("reference_no")} /></FormField>}
      <div className="d-flex justify-content-end gap-2"><button className="btn btn-light" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Record payment</button></div>
    </Modal>
  );
}

export function OwnerReorders() {
  const [tab, setTab] = useState("Reorder requests");
  const res = useFetch("/reorders/");
  const rest = useFetch("/restocked/");
  const pays = useFetch("/payments/");
  const sum = useFetch("/payments/summary/");
  const prods = useFetch("/products/");
  const sups = useFetch("/suppliers/");
  const [recv, setRecv] = useState(null);
  const [pay, setPay] = useState(null);
  const [create, setCreate] = useState(false);
  const [send, setSend] = useState(null);
  const reload = () => { setSend(null); res.reload(); rest.reload(); pays.reload(); sum.reload(); prods.reload(); setRecv(null); setPay(null); setCreate(false); };
  return (
    <Page title="Supplier reorders & payments" actions={<button className="btn btn-outline-primary btn-sm" onClick={() => setCreate(true)}>+ Create reorder request</button>}>
      <Async res={sum}>{(s) => (
        <div className="row g-3 mb-3">
          <Stat label="Billed by suppliers" value={money(s.billed)} icon="bi-receipt" />
          <Stat label="Paid" value={money(s.paid)} icon="bi-check2-circle" tone="success" />
          <Stat label="Balance remaining" value={money(s.due)} icon="bi-exclamation-circle" tone="danger" />
          <Stat label="Awaiting supplier confirmation" value={s.unconfirmed} icon="bi-hourglass" tone="warning" />
        </div>)}</Async>
      <Async res={res}>{(l) => { const nd = l.filter((r) => r.status === "DRAFT").length; return nd > 0 && (
        <div className="alert alert-warning d-flex align-items-center gap-2 py-2"><i className="bi bi-send-check" /><span>{nd} reorder request{nd > 1 ? "s were" : " was"} created automatically because stock is low. Confirm and send {nd > 1 ? "them" : "it"} to a supplier.</span></div>); }}</Async>
      <Tabs tabs={["Reorder requests", "Restocked items", "Payments"]} value={tab} onChange={setTab} />
      <div className="card">
        {tab === "Reorder requests" && <Async res={res}>{(l) => l.length ? <Table head={["Request", "Product", "Supplier", "Requested", "Supplied", "Received", "Rate", "Status", "Bill", "Paid", "Payment", ""]}>
          {l.map((r) => <tr key={r.id}><td>{r.request_no}</td><td>{r.product_name}</td><td>{r.supplier_name || <span className="text-muted">Not chosen yet</span>}</td><td><Num v={r.requested_qty} unit={r.unit} /></td>
            <td><Num v={r.supplied_qty} unit={r.unit} /></td><td><Num v={r.received_qty} unit={r.unit} /></td><td>{money(r.unit_rate)}</td><td><Badge s={r.status} /></td>
            <td>{r.status === "RECEIVED" ? money(r.bill_amount) : "-"}</td><td>{r.status === "RECEIVED" ? money(r.amount_paid) : "-"}</td>
            <td>{r.payment_status !== "NOT_BILLED" ? <Badge s={r.payment_status} /> : "-"}</td>
            <td className="text-nowrap">
              {r.status === "DRAFT" && <><button className="btn btn-sm btn-primary me-1" onClick={() => setSend(r)}>Confirm &amp; send</button>
                <button className="btn btn-sm btn-outline-secondary" onClick={() => act(() => api.post(`/reorders/${r.id}/cancel/`), "Draft cancelled", reload)}>Discard</button></>}
              {r.status === "DELIVERED" && <button className="btn btn-sm btn-success" onClick={() => setRecv(r)}>Confirm received</button>}
              {r.status === "RECEIVED" && n(r.due_amount) > 0 && <button className="btn btn-sm btn-primary" onClick={() => setPay(r)}>Pay supplier</button>}
            </td></tr>)}</Table> : <Empty text="No reorder requests. A draft is created automatically when stock is low." />}</Async>}
        {tab === "Restocked items" && <Async res={rest}>{(l) => l.length ? <Table head={["Product", "Supplier", "Requested", "Received", "Stock before", "Stock after", "Received on", "Status"]}>
          {l.map((r) => <tr key={r.id}><td>{r.product_name}</td><td>{r.supplier_name}</td><td><Num v={r.requested_qty} unit={r.unit} /></td><td className="text-success"><Num v={r.received_qty} unit={r.unit} plus /></td>
            <td><Num v={r.qty_before} /></td><td><Num v={r.qty_after} /></td><td>{when(r.received_on)}</td><td><Badge s={r.status} /></td></tr>)}</Table> : <Empty text="Nothing restocked yet." />}</Async>}
        {tab === "Payments" && <Async res={pays}>{(l) => l.length ? <Table head={["Payment", "Date", "Supplier", "Request", "Product", "Amount paid", "Balance remaining", "Method", "Reference", "Supplier confirmed"]}>
          {l.map((p) => <tr key={p.id}><td><b>{p.payment_no}</b></td><td>{when(p.payment_date)}</td><td>{p.supplier_name}</td><td>{p.request_no}</td><td>{p.product_name}</td>
            <td>{money(p.amount_paid)}</td><td className={n(p.balance_remaining) > 0 ? "text-danger" : "text-success"}>{money(p.balance_remaining)}</td>
            <td>{p.payment_method.replace("_", " ")}</td><td>{p.reference_no || "-"}</td><td><Badge s={p.supplier_confirmed ? "PAID" : "PENDING"} /></td></tr>)}</Table> : <Empty text="No payments made yet." />}</Async>}
      </div>
      {tab === "Payments" && <Async res={sum}>{(s) => s.by_party.length > 0 && (
        <div className="card mt-3"><div className="card-header bg-white fw-semibold">Balance by supplier</div>
          <Table head={["Supplier", "Billed", "Paid", "Balance remaining"]}>{s.by_party.map((x) => <tr key={x.name}><td>{x.name}</td><td>{money(x.billed)}</td><td>{money(x.paid)}</td><td className={n(x.due) > 0 ? "text-danger fw-bold" : ""}>{money(x.due)}</td></tr>)}</Table></div>)}</Async>}
      {recv && <ReceiveDialog req={recv} onClose={() => setRecv(null)} onDone={reload} />}
      {pay && <PayDialog req={pay} onClose={() => setPay(null)} onDone={reload} />}
      {send && sups.data && <SendDialog req={send} suppliers={sups.data} onClose={() => setSend(null)} onDone={reload} />}
      {create && prods.data && res.data && <CreateDialog products={prods.data} requests={res.data} onClose={() => setCreate(false)} onDone={reload} />}
    </Page>
  );
}

// ============================================================ REPORTS (view or download for a period)
const REPORT_KINDS = [["stock", "Stock"], ["movement", "Stock movement"], ["requests", "Reorder requests"], ["payments", "Supplier payments"]];
const REPORT_RANGES = [["all", "All dates"], ["today", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["month", "This month"], ["custom", "Between dates"]];
const isNumber = (c) => c !== null && c !== "" && /^-?\d+(\.\d+)?$/.test(String(c));

export function OwnerReports() {
  const [kind, setKind] = useState("stock");
  const [preset, setPreset] = useState("all");
  const [custom, setCustom] = useState({ start: "", end: "" });
  const [applied, setApplied] = useState({ start: "", end: "" });     // "" = no limit
  const [err, setErr] = useState("");
  const qs = (extra = "") => `?${applied.start ? `start=${applied.start}&` : ""}${applied.end ? `end=${applied.end}&` : ""}${extra}`;
  const res = useFetch(`/reports/${kind}/${qs()}`, [kind, applied.start, applied.end]);

  const pick = (id) => { setPreset(id); setErr(""); if (id === "all") setApplied({ start: "", end: "" }); else if (id !== "custom") setApplied(rangeFor(id)); };
  const applyCustom = () => {
    let e = "";
    if (!custom.start || !custom.end) e = "Choose both the From and To dates.";
    else if (custom.start > custom.end) e = "From date must be on or before To date.";
    setErr(e);
    if (!e) setApplied({ ...custom });
  };
  const dated = kind !== "stock";   // the stock report is a snapshot of today, so dates do not apply to it
  return (
    <Page title="Reports" actions={<button className="btn btn-outline-success btn-sm" onClick={() => download(`/reports/${kind}/${qs("format=csv")}`, `${kind}-report${applied.start ? `-${applied.start}_to_${applied.end}` : ""}.csv`)}><i className="bi bi-filetype-csv" /> Download CSV</button>}>
      <Tabs tabs={REPORT_KINDS.map((k) => k[1])} value={REPORT_KINDS.find((k) => k[0] === kind)[1]} onChange={(l) => setKind(REPORT_KINDS.find((k) => k[1] === l)[0])} />
      <div className="card card-body mb-3">
        {dated ? (<>
          <div className="d-flex flex-wrap gap-2 mb-2">{REPORT_RANGES.map(([id, label]) => <button key={id} className={`btn btn-sm ${preset === id ? "btn-primary" : "btn-outline-primary"}`} onClick={() => pick(id)}>{label}</button>)}</div>
          <div className="d-flex flex-wrap gap-3 align-items-end">
            {preset === "custom" && (<>
              <div><label className="form-label small fw-semibold mb-1">From <span className="text-danger">*</span></label>
                <input type="date" className={ic(err) + " form-control-sm"} value={custom.start} onChange={(e) => setCustom({ ...custom, start: e.target.value })} /></div>
              <div><label className="form-label small fw-semibold mb-1">To <span className="text-danger">*</span></label>
                <input type="date" className={ic(err) + " form-control-sm"} value={custom.end} onChange={(e) => setCustom({ ...custom, end: e.target.value })} /></div>
              <button className="btn btn-sm btn-primary" onClick={applyCustom}>Show report</button></>)}
            <div className="text-muted small ms-auto">{applied.start ? `Showing ${fmtDate(applied.start)} to ${fmtDate(applied.end)}` : "Showing all dates"}. The CSV download uses the same period.</div>
          </div>
          {err && <div className="text-danger small mt-2" role="alert"><i className="bi bi-exclamation-circle me-1" />{err}</div>}
        </>) : <div className="text-muted small">The stock report shows the stock as it is today, so it has no date filter.</div>}
      </div>
      <div className="card"><Async res={res}>{(d) => {
        const numCols = d.headers.map((h, i) => (d.rows.length && d.rows.some((r) => isNumber(r[i])) && d.rows.every((r) => (!r[i] && r[i] !== 0) || isNumber(r[i])) ? i : -1)).filter((i) => i >= 0);
        return d.rows.length ? <Table head={d.headers} numeric={numCols}>{d.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{numCols.includes(j) ? <Num v={c === "" ? null : c} /> : (c ?? "-")}</td>)}</tr>)}</Table> : <Empty text="No data for this period." />;
      }}</Async></div>
    </Page>
  );
}
