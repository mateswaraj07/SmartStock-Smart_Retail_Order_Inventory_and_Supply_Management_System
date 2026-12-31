import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { HOME, useAuth } from "../auth";
import { ErrorBanner, FormField, ic, runForm, useFormState } from "../ui";
import { PASSWORD_CHECKS, passwordOk, rules, serverErrors } from "../validation";

const ROLES = [["OWNER", "Shop Owner"], ["SUPPLIER", "Supplier"]];

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [role, setRole] = useState("OWNER");
  const [f, setF] = useState({ email: "", password: "" });
  const [busy, setBusy] = useState(false);
  // validation rules for this form: each line is  field: "error message or empty"
  const form = useFormState(() => ({ email: rules.email(f.email), password: rules.required(f.password, "Password") }));

  const submit = (e) => {
    e.preventDefault();
    form.submit(async () => {                       // runs only when there are no validation errors
      setBusy(true);
      try {
        const u = await login(f.email.trim(), f.password, role);
        nav(HOME[u.role]);
      } catch (err) {
        form.setServer(err.response?.status === 401 ? { _banner: "Invalid email, password or role." } : serverErrors(err));
      }
      setBusy(false);
    });
  };
  return (
    <div className="container py-5" style={{ maxWidth: 440 }}>
      <div className="text-center mb-4"><i className="bi bi-box-seam fs-1 text-primary" /><h3>SmartStock</h3><div className="text-muted">Supplier and Shop Owner: Inventory, Reorder and Payment</div></div>
      <div className="btn-group w-100 mb-3">{ROLES.map(([r, l]) => <button key={r} type="button" className={`btn btn-${role === r ? "primary" : "outline-primary"}`} onClick={() => setRole(r)}>{l}</button>)}</div>
      <form className="card card-body" onSubmit={submit} noValidate>
        <ErrorBanner msg={form.banner} />
        <FormField label="Email" required error={form.err("email")}>
          <input type="email" className={ic(form.err("email"))} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></FormField>
        <FormField label="Password" required error={form.err("password")}>
          <input type="password" className={ic(form.err("password"))} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></FormField>
        <button className="btn btn-primary w-100" disabled={busy}>{busy ? "Signing in..." : "Login"}</button>
        <div className="text-center mt-3 small">New here? <Link to="/register">Create an account</Link></div>
      </form>
    </div>
  );
}

// Live checklist under the password box. It is the only password feedback: nothing says "invalid password" after Register is clicked.
// Grey = not typed yet, green = rule met, red = rule not met (after typing or after clicking Register).
function PasswordRules({ value, active }) {
  return (
    <div className="small mb-3">
      {PASSWORD_CHECKS.map(([text, test]) => {
        const ok = test(value);
        return <div key={text} className={ok ? "text-success" : active ? "text-danger" : "text-muted"}><i className={`bi ${ok ? "bi-check-circle-fill" : "bi-circle"} me-1`} />{text}</div>;
      })}
    </div>
  );
}

function RegisterForm({ role }) {
  const nav = useNavigate();
  const [f, setF] = useState({});
  const v = (k) => f[k] ?? "";
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const owner = role === "OWNER";
  const form = useFormState(() => ({
    name: owner ? rules.required(v("owner_name"), "Owner name") : rules.required(v("company_name"), "Company name"),
    email: rules.email(v("email")),
    phone: rules.phone(v("phone")),
    shop_name: owner ? rules.required(v("shop_name"), "Shop name") : "",
    shop_address: owner ? rules.required(v("shop_address"), "Shop address") : "",
  }));
  const [pwActive, setPwActive] = useState(false);   // true once the user types a password or clicks Register
  const submit = (e) => {
    e.preventDefault();
    setPwActive(true);
    form.submit(() => {
      if (!passwordOk(v("password"))) return;        // the checklist shows what is missing; no extra error message
      runForm(() => api.post(`/auth/register/${role.toLowerCase()}/`, f), "Registered! Please login.", () => nav("/login"), form.setServer);
    });
  };
  const nameKey = owner ? "owner_name" : "company_name";
  const text = (k, label, opts = {}) => (
    <FormField label={label} required={opts.req} error={form.err(opts.errKey || k)} hint={opts.hint}>
      <input type={opts.type || "text"} className={ic(form.err(opts.errKey || k))} value={v(k)} onChange={set(k)} /></FormField>);
  return (
    <form className="card card-body" onSubmit={submit} noValidate>
      <ErrorBanner msg={form.banner} />
      {text(nameKey, owner ? "Owner name" : "Company name", { req: true, errKey: "name" })}
      {!owner && text("contact_person", "Contact person")}
      {text("email", "Email", { req: true, type: "email" })}
      {text("phone", "Phone", { hint: "Digits only, for example 9876543210." })}
      <FormField label="Password" required>
        <input type="password" className="form-control" value={v("password")} onChange={(e) => { setPwActive(true); set("password")(e); }} /></FormField>
      <PasswordRules value={v("password")} active={pwActive} />
      {owner ? <>{text("shop_name", "Shop name", { req: true })}{text("shop_address", "Shop address", { req: true })}{text("city", "City")}</> : text("address", "Address")}
      <button className="btn btn-primary">Register</button>
      <div className="text-center mt-3 small"><Link to="/login">Back to login</Link></div>
    </form>
  );
}

export function Register() {
  const [role, setRole] = useState("OWNER");
  return (
    <div className="container py-4" style={{ maxWidth: 560 }}>
      <h4 className="text-center mb-3">Create account</h4>
      <div className="btn-group w-100 mb-3">{ROLES.map(([r, l]) => <button key={r} type="button" className={`btn btn-${role === r ? "primary" : "outline-primary"}`} onClick={() => setRole(r)}>{l}</button>)}</div>
      <RegisterForm key={role} role={role} />
    </div>
  );
}
