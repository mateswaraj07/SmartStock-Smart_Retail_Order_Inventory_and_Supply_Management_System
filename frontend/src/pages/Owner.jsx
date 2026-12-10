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

