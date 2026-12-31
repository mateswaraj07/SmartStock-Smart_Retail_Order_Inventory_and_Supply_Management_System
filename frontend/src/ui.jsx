import { Children, cloneElement, isValidElement, useCallback, useEffect, useState } from "react";
import { api, errMsg } from "./api";
import { hasErrors, serverErrors } from "./validation";

// ---------- toast (call toast("msg") or toast("msg","danger") from anywhere)
export const toast = (msg, type = "success") => window.dispatchEvent(new CustomEvent("toast", { detail: { msg, type } }));
export function ToastHost() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const h = (e) => {
      const id = Math.random();
      setItems((x) => [...x, { id, ...e.detail }]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4000);
    };
    window.addEventListener("toast", h);
    return () => window.removeEventListener("toast", h);
  }, []);
  return (
    <div className="toast-container position-fixed top-0 end-0 p-3" style={{ zIndex: 2000 }}>
      {items.map((i) => (
        <div key={i.id} className={`toast show text-bg-${i.type} mb-2`}><div className="toast-body">{i.msg}</div></div>
      ))}
    </div>
  );
}

// run an API call, show a toast with the result, then refresh
export async function act(fn, ok = "Done", after) {
  try {
    await fn();
    toast(ok);
    after && after();
  } catch (e) {
    toast(errMsg(e), "danger");
  }
}

// ---------- data hook
export function useFetch(url, deps = []) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => {
    api.get(url).then((r) => { setData(r.data); setError(null); }).catch((e) => setError(errMsg(e)));
  }, [url]);
  useEffect(load, [load, ...deps]);
  return { data, error, reload: load };
}

export const Loading = () => <div className="text-center p-5"><div className="spinner-border text-primary" /></div>;
export const Empty = ({ text = "Nothing here yet." }) => <div className="text-center text-muted p-4"><i className="bi bi-inbox fs-1 d-block" />{text}</div>;
export const ErrorBox = ({ msg }) => <div className="alert alert-danger">{msg}</div>;
export function Async({ res, children }) {
  if (res.error) return <ErrorBox msg={res.error} />;
  if (!res.data) return <Loading />;
  return children(res.data);
}

const COLORS = {
  DRAFT: "dark", PENDING: "warning text-dark", ACCEPTED: "info text-dark", REJECTED: "danger", PREPARING: "info text-dark", READY: "primary",
  OUT_FOR_DELIVERY: "primary", DELIVERED: "success", CANCELLED: "secondary", FAILED: "danger", ASSIGNED: "info text-dark",
  ACTIVE: "success", AVAILABLE: "secondary", EMPTY: "dark", INACTIVE: "secondary", LOW: "warning text-dark", CRITICAL: "danger",
  OK: "success", DISPATCHED: "primary", RECEIVED: "success", PAID: "success", UNPAID: "warning text-dark",
  PARTIAL: "info text-dark", NOT_BILLED: "secondary", ACTION: "warning text-dark", INFO: "info text-dark", PAYMENT: "primary", SALE: "primary", STOCK_RECEIVED: "success", STOCK_ADJUSTMENT: "warning text-dark", BAG_ACTIVATED: "info text-dark", BAG_EMPTY: "dark",
};
export const Badge = ({ s }) => <span className={`badge bg-${COLORS[s] || "secondary"}`}>{String(s).replace(/_/g, " ")}</span>;
export const money = (n) => "₹" + Number(n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });   // always 2 decimals so amounts line up
export const qty = (n) => Number(n).toString();
// A number for tables. The whole part is right aligned, the decimal part and the unit sit in fixed-width boxes,
// so the units digits (and the decimal points) of every row are exactly below each other.
export function Num({ v, unit, plus }) {
  if (v === null || v === undefined || v === "") return <span className="text-muted">-</span>;
  const x = Number(v);
  const [whole, frac = ""] = String(Math.round(Math.abs(x) * 1000) / 1000).split(".");
  return (
    <span className="numv">
      <span className="ni">{x < 0 ? "-" : plus && x > 0 ? "+" : ""}{Number(whole).toLocaleString("en-IN")}</span>
      <span className="nf">{frac ? "." + frac : ""}</span>
      {unit !== undefined && <span className="nu">{unit}</span>}
    </span>
  );
}

export const when = (d) => (d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "-");

export const Stat = ({ label, value, icon = "bi-graph-up", tone = "primary" }) => (
  <div className="col-6 col-md-4 col-xl-3"><div className="card stat h-100"><div className="card-body d-flex justify-content-between align-items-center">
    <div><div className="text-muted small">{label}</div><div className="num">{value}</div></div>
    <i className={`bi ${icon} fs-2 text-${tone}`} />
  </div></div></div>
);

export function Modal({ title, onClose, children, size = "" }) {
  return (
    <div className="modal-backdrop-lite" onClick={onClose}>
      <div className={`modal-dialog modal-dialog-centered ${size}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-content">
          <div className="modal-header"><h5 className="modal-title">{title}</h5><button className="btn-close" onClick={onClose} /></div>
          <div className="modal-body">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function Confirm({ text, onYes, onClose }) {
  return (
    <Modal title="Please confirm" onClose={onClose}>
      <p>{text}</p>
      <div className="text-end"><button className="btn btn-light me-2" onClick={onClose}>No</button>
        <button className="btn btn-danger" onClick={() => { onYes(); onClose(); }}>Yes</button></div>
    </Modal>
  );
}

export const Field = ({ label, children }) => <div className="mb-3"><label className="form-label small fw-semibold">{label}</label>{children}</div>;
// Columns whose header is in this list are right aligned (header and cells). Add a header name here to align another column.
const NUMERIC_HEADERS = new Set(["stock", "min", "minimum", "price", "cost", "quantity", "qty", "requested", "supplied", "received", "rate", "bill", "paid",
  "initial", "current", "before", "after", "amount", "amount paid", "balance", "balance remaining", "billed", "billed (₹)", "paid (₹)",
  "stock received", "stock before", "stock after", "empty bags", "total", "orders"]);

export function Table({ head, children, numeric }) {
  const isNum = head.map((h, i) => (numeric ? numeric.includes(i) : NUMERIC_HEADERS.has(String(h).trim().toLowerCase())));
  const rows = Children.map(children, (row) => {
    if (!isValidElement(row) || row.type !== "tr") return row;
    return cloneElement(row, {}, Children.map(row.props.children, (cell, i) =>
      isValidElement(cell) && cell.type === "td" && isNum[i] ? cloneElement(cell, { className: `${cell.props.className || ""} text-end`.trim() }) : cell));
  });
  return (
    <div className="table-responsive"><table className="table table-hover align-middle mb-0">
      <thead className="table-light"><tr>{head.map((h, i) => <th key={i} className={`text-nowrap${isNum[i] ? " text-end" : ""}`}>{h}</th>)}</tr></thead>
      <tbody>{rows}</tbody></table></div>
  );
}
export const Page = ({ title, actions, children }) => (
  <div><div className="d-flex flex-wrap justify-content-between align-items-center mb-3 gap-2"><h4 className="mb-0">{title}</h4><div>{actions}</div></div>{children}</div>
);

// ---------- form helpers used by every form (validation display) ----------
// <FormField label="Email" required error={errors.email}> <input .../> </FormField>
export function FormField({ label, required, error, hint, children }) {
  return (
    <div className="mb-3">
      <label className="form-label small fw-semibold">{label}{required && <span className="text-danger ms-1">*</span>}</label>
      {children}
      {error ? <div className="text-danger small mt-1" role="alert"><i className="bi bi-exclamation-circle me-1" />{error}</div>
        : hint ? <div className="form-text">{hint}</div> : null}
    </div>
  );
}
// adds Bootstrap's red border when the field has an error
export const ic = (error) => `form-control${error ? " is-invalid" : ""}`;
export const sc = (error) => `form-select${error ? " is-invalid" : ""}`;

// red box at the top of a form for errors that belong to the whole form
export function ErrorBanner({ msg }) {
  if (!msg) return null;
  return <div className="alert alert-danger py-2 d-flex gap-2 align-items-start" role="alert"><i className="bi bi-exclamation-triangle" /><span>{msg}</span></div>;
}

// Hook used by every form with validation.
//   const form = useFormState(() => ({ email: rules.email(f.email), ... }));
//   form.err("email")   -> message to show under the field ("" until the user clicks Save once)
//   form.banner         -> text for the red box at the top of the form
//   form.submit(fn)     -> runs fn only when there are no errors
export function useFormState(validate) {
  const [submitted, setSubmitted] = useState(false);
  const [server, setServer] = useState({});
  const errors = validate();
  const err = (k) => (submitted ? errors[k] : "") || server[k] || "";
  const banner = server._banner || (submitted && hasErrors(errors) ? "Please correct the highlighted fields." : "");
  const submit = (fn) => { setSubmitted(true); setServer({}); if (!hasErrors(errors)) fn(); };
  return { err, banner, submit, setServer };
}

// sends the request; on success shows a toast and calls "after"; on failure puts the server's message on the form
export async function runForm(call, okMsg, after, setServer) {
  try { await call(); toast(okMsg); after && after(); } catch (e) { setServer(serverErrors(e)); }
}
