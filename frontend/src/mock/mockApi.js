// ---------------------------------------------------------------------------
// DEMO MODE: a tiny "fake backend" that lives inside the browser.
// It is used only when  VITE_DEMO_MODE=true  (see src/api.js). It follows the same
// rules and returns the same JSON and error messages as the Django backend, so every
// screen, validation and workflow can be shown without running Django or MySQL.
// Data is kept in memory: refreshing the page restores the original demo data.
// ---------------------------------------------------------------------------
const DEMO_PASSWORD = "Demo@12345";
const DAY = 86400000;
const OPEN = ["DRAFT", "PENDING", "ACCEPTED", "DISPATCHED", "DELIVERED"];   // DRAFT = created by the system, waiting for the owner to confirm
const SUPPLIER_VISIBLE = ["PENDING", "ACCEPTED", "REJECTED", "DISPATCHED", "DELIVERED", "RECEIVED"];

class ApiError { constructor(status, data) { this.status = status; this.data = data; } }
const bad = (data) => new ApiError(400, data);
const r2 = (n) => Math.round(n * 100) / 100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const num = (v) => Number(v);
const ago = (days, hour = 10) => { const d = new Date(); d.setHours(hour, 0, 0, 0); return new Date(d.getTime() - days * DAY).toISOString(); };
const pad = (n, k = 3) => String(n).padStart(k, "0");
const reqNo = (id) => `REQ-${pad(id)}`;
const payNo = (id) => `PAY-${pad(id)}`;
const key = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`;   // local yyyy-mm-dd
const parseKey = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// fixed lists of allowed values (the real database has no separate table for them)
const UNITS = ["KG", "LITRE", "PACK", "PCS"];
const METHODS = ["CASH", "UPI", "BANK_TRANSFER", "CHEQUE"];
const DEFAULT_CATEGORIES = ["Grocery", "Oil", "Beverages", "Snacks"];

let db;
const nid = (k) => (db.seq[k] = (db.seq[k] || 0) + 1);

// ------------------------------------------------------------------ stock rules (same as backend services.py)
const totalStock = (p) => r3(db.bags.filter((b) => b.product === p.id && b.status !== "EMPTY").reduce((s, b) => s + num(b.current_qty), 0));
const level = (p) => { const t = totalStock(p); return t <= num(p.min_stock) / 2 ? "CRITICAL" : t <= num(p.min_stock) ? "LOW" : "OK"; };
const product = (id) => db.products.find((p) => p.id === id);
const bagProduct = (b) => product(b.product);
const log = (bag, type, qty, before, after, remarks, when) =>
  db.txns.push({ id: nid("txn"), bag: bag.id, txn_date: when || new Date().toISOString(), txn_type: type, quantity: r3(qty), qty_before: r3(before), qty_after: r3(after), remarks: remarks || "" });

function nextBagCode(p) {
  const prefix = p.product_name.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 3).padEnd(3, "X");
  const mine = db.bags.filter((b) => b.product === p.id);
  let n = mine.length + 1;
  while (mine.some((b) => b.bag_code === `${prefix}-${pad(n)}`)) n++;
  return `${prefix}-${pad(n)}`;
}
function activateNext(p, when) {
  if (db.bags.some((b) => b.product === p.id && b.status === "ACTIVE")) return;
  const nxt = db.bags.filter((b) => b.product === p.id && b.status === "AVAILABLE").sort((a, b) => a.id - b.id)[0];
  if (nxt) { nxt.status = "ACTIVE"; const t = totalStock(p); log(nxt, "BAG_ACTIVATED", 0, t, t, `${nxt.bag_code} activated`, when); }
}
function addBag(p, qty, type, remarks, when) {
  qty = num(qty);
  if (!(qty > 0)) throw bad(["Quantity must be greater than zero."]);
  const before = totalStock(p);
  const first = !db.bags.some((b) => b.product === p.id && b.status === "ACTIVE");
  const bag = { id: nid("bag"), product: p.id, bag_code: nextBagCode(p), initial_qty: qty, current_qty: qty, status: first ? "ACTIVE" : "AVAILABLE" };
  db.bags.push(bag);
  log(bag, type, qty, before, before + qty, remarks || bag.bag_code, when);
  if (first) log(bag, "BAG_ACTIVATED", 0, before + qty, before + qty, `${bag.bag_code} activated`, when);
  return bag;
}
function deduct(p, qty, remarks, when) {
  qty = num(qty);
  if (!(qty > 0)) throw bad(["Quantity must be greater than zero."]);
  if (totalStock(p) < qty) throw bad([`Stock cannot become negative. Available: ${totalStock(p)} ${p.unit}.`]);
  let rem = qty;
  while (rem > 1e-9) {
    activateNext(p, when);
    const bag = db.bags.find((b) => b.product === p.id && b.status === "ACTIVE");
    if (!bag) throw bad(["No active bag found."]);
    const take = Math.min(num(bag.current_qty), rem);
    const before = totalStock(p);
    bag.current_qty = r3(num(bag.current_qty) - take);
    rem = r3(rem - take);
    if (bag.current_qty <= 0) bag.status = "EMPTY";
    log(bag, "STOCK_ADJUSTMENT", -take, before, before - take, remarks, when);
    if (bag.status === "EMPTY") log(bag, "BAG_EMPTY", 0, before - take, before - take, `${bag.bag_code} is empty`, when);
  }
  activateNext(p, when);
  checkLow(p, when);
}
function adjust(p, qty, reason, remarks, when) {
  qty = num(qty);
  if (!qty) throw bad(["Quantity cannot be zero."]);
  if (!String(remarks || "").trim()) throw bad(["A reason is required for every stock adjustment."]);
  const note = `${reason}: ${remarks}`.slice(0, 255);
  if (qty < 0) deduct(p, -qty, note, when);
  else { addBag(p, qty, "STOCK_ADJUSTMENT", note, when); checkLow(p, when); }
}
const openReq = (p) => db.requests.some((r) => r.product === p.id && OPEN.includes(r.status));
function checkLow(p, when) {
  if (!p.is_active || level(p) === "OK") return;
  if (num(p.reorder_qty) > 0 && !openReq(p)) createReorder(p, p.reorder_qty, when);
}
function createReorder(p, qty, when) {
  // always a DRAFT: nothing reaches a supplier until the owner confirms it
  if (openReq(p)) throw bad(["An open reorder request already exists for this product."]);
  qty = num(qty);
  if (!(qty > 0)) throw bad(["Quantity must be greater than zero."]);
  const r = { id: nid("req"), product: p.id, request_date: when || new Date().toISOString(), status: "DRAFT", requested_qty: qty, supplied_qty: null, received_qty: null, unit_rate: num(p.cost_price) };
  db.requests.push(r);
  return r;
}
function confirmRequest(req, supplierId, qty) {
  if (req.status !== "DRAFT") throw bad(["Only a draft request can be confirmed and sent."]);
  if (!supplierId) throw bad({ supplier: ["Choose the supplier to send this request to."] });
  const sup = supplier(Number(supplierId));
  if (!sup) throw bad({ supplier: ["Choose a valid supplier."] });
  if (qty !== undefined && qty !== null && qty !== "") {
    if (!(num(qty) > 0)) throw bad({ quantity: ["Quantity must be greater than zero."] });
    req.requested_qty = num(qty);
  }
  const p = product(req.product);
  p.supplier = sup.id;                 // the chosen supplier becomes the product's supplier
  req.unit_rate = num(p.cost_price);
  req.status = "PENDING";
}
function cancelRequest(req) {
  if (req.status !== "DRAFT") throw bad(["Only a draft request can be cancelled."]);
  req.status = "CANCELLED";
}
function supplierAction(req, action, body) {
  const flow = { accept: ["PENDING", "ACCEPTED"], reject: ["PENDING", "REJECTED"], dispatch: ["ACCEPTED", "DISPATCHED"], deliver: ["DISPATCHED", "DELIVERED"] };
  if (!flow[action]) throw bad(["Unknown action."]);
  const [need, next] = flow[action];
  if (req.status !== need) throw bad([`The request must be ${need} to ${action} it.`]);
  if (action === "accept" && body.unit_rate !== undefined && body.unit_rate !== null && body.unit_rate !== "") {
    if (Number.isNaN(num(body.unit_rate))) throw bad(["Enter a valid number."]);
    if (num(body.unit_rate) < 0) throw bad(["Rate cannot be negative."]);
    req.unit_rate = num(body.unit_rate);
  }
  if (action === "deliver") {
    const q = num(body.supplied_qty);
    if (Number.isNaN(q) || !(q > 0)) throw bad(["Enter the supplied quantity."]);
    req.supplied_qty = q;
  }
  req.status = next;
}
function receive(req, qty, when) {
  if (req.status !== "DELIVERED") throw bad(["Only delivered requests can be confirmed as received."]);
  qty = num(qty);
  if (Number.isNaN(qty) || !(qty > 0)) throw bad(["Quantity must be greater than zero."]);
  addBag(product(req.product), qty, "STOCK_RECEIVED", reqNo(req.id), when);
  req.status = "RECEIVED";
  req.received_qty = qty;
}
const bill = (r) => r2(num(r.received_qty || 0) * num(r.unit_rate));
const paid = (r) => r2(db.payments.filter((p) => p.request === r.id).reduce((s, p) => s + num(p.amount_paid), 0));
const due = (r) => r2(bill(r) - paid(r));
const payStatus = (r) => (r.status !== "RECEIVED" || bill(r) <= 0 ? "NOT_BILLED" : paid(r) >= bill(r) ? "PAID" : paid(r) > 0 ? "PARTIAL" : "UNPAID");
function pay(req, amount, method, reference, when) {
  if (req.status !== "RECEIVED" || bill(req) <= 0) throw bad(["Only received requests that have a bill can be paid."]);
  amount = r2(num(amount));
  if (Number.isNaN(amount) || !(amount > 0)) throw bad(["Enter an amount greater than zero."]);
  const d = due(req);
  if (amount > d) throw bad([`The amount is more than the balance due (Rs. ${d.toFixed(2)}).`]);
  if (!METHODS.includes(method)) throw bad({ payment_method: [`'${method}' is not a valid payment method.`] });
  if (method !== "CASH" && !String(reference || "").trim()) throw bad(["Enter the UPI / bank / cheque reference number."]);
  const p = { id: nid("pay"), request: req.id, payment_date: when || new Date().toISOString(), payment_method: method, amount_paid: amount, reference_no: reference || "", balance_remaining: r2(d - amount), supplier_confirmed: false };
  db.payments.push(p);
  return p;
}

// ------------------------------------------------------------------ serializers (same JSON as the API)
const owner = (id) => db.owners.find((o) => o.id === id);
const supplier = (id) => db.suppliers.find((s) => s.id === id);
const prodOut = (p) => ({ id: p.id, product_name: p.product_name, category: p.category || "", selling_price: p.selling_price, cost_price: p.cost_price, unit: p.unit, min_stock: p.min_stock, reorder_qty: p.reorder_qty, supplier: p.supplier, supplier_name: p.supplier ? supplier(p.supplier).company_name : "", is_active: p.is_active, total_stock: totalStock(p), stock_status: level(p) });
const bagOut = (b) => ({ id: b.id, bag_code: b.bag_code, product: b.product, product_name: bagProduct(b).product_name, unit: bagProduct(b).unit, initial_qty: b.initial_qty, current_qty: b.current_qty, status: b.status });
const txnOut = (t) => { const b = db.bags.find((x) => x.id === t.bag); const p = bagProduct(b); return { id: t.id, txn_date: t.txn_date, txn_type: t.txn_type, bag_code: b.bag_code, product_name: p.product_name, unit: p.unit, quantity: t.quantity, qty_before: t.qty_before, qty_after: t.qty_after, remarks: t.remarks }; };
const reqOut = (r) => { const p = product(r.product); return { id: r.id, request_no: reqNo(r.id), product: r.product, product_name: p.product_name, unit: p.unit, shop_name: owner(p.owner).shop_name, supplier: p.supplier, supplier_name: p.supplier ? supplier(p.supplier).company_name : "", request_date: r.request_date, status: r.status, requested_qty: r.requested_qty, supplied_qty: r.supplied_qty, received_qty: r.received_qty, unit_rate: r.unit_rate, bill_amount: bill(r), amount_paid: paid(r), due_amount: due(r), payment_status: payStatus(r) }; };
const payOut = (x) => { const r = db.requests.find((q) => q.id === x.request); const p = product(r.product); return { id: x.id, payment_no: payNo(x.id), request: r.id, request_no: reqNo(r.id), product_name: p.product_name, shop_name: owner(p.owner).shop_name, supplier_name: supplier(p.supplier).company_name, payment_date: x.payment_date, payment_method: x.payment_method, amount_paid: x.amount_paid, reference_no: x.reference_no, balance_remaining: x.balance_remaining, supplier_confirmed: x.supplier_confirmed }; };
const profile = (role, o) => (role === "OWNER"
  ? { role, id: o.id, name: o.owner_name, email: o.email, phone: o.phone, shop_name: o.shop_name, shop_address: o.shop_address, city: o.city }
  : { role, id: o.id, name: o.company_name, email: o.email, phone: o.phone, contact_person: o.contact_person, address: o.address });

// ------------------------------------------------------------------ demo data
function seed() {
  db = { seq: {}, owners: [], suppliers: [], products: [], bags: [], requests: [], payments: [], txns: [] };
  ["ABC Wholesale", "PQR Distributors", "Maharashtra Grocery Suppliers"].forEach((n, i) =>
    db.suppliers.push({ id: nid("sup"), company_name: n, contact_person: n.split(" ")[0], email: `supplier${i + 1}@demo.com`, phone: `98000000${i + 1}`, address: "Pune", password: DEMO_PASSWORD }));
  [["Smart Mart", "Pune"], ["Shree Ganesh General Store", "Aurangabad"]].forEach(([shop, city], i) =>
    db.owners.push({ id: nid("own"), owner_name: `Owner ${i + 1}`, email: `owner${i + 1}@demo.com`, phone: `97000000${i + 1}`, password: DEMO_PASSWORD, shop_name: shop, shop_address: `Main Road, ${city}`, city }));
  const list = [["Sugar", "Grocery", 45, 36, "KG", 20, 50, 1, [30, 30, 30]], ["Rice", "Grocery", 60, 48, "KG", 20, 50, 1, [25, 25]], ["Wheat", "Grocery", 38, 30, "KG", 20, 40, 3, [25, 25]],
    ["Dal", "Grocery", 120, 96, "KG", 15, 30, 3, [20, 20]], ["Salt", "Grocery", 20, 16, "KG", 10, 25, 1, [25]], ["Cooking Oil", "Oil", 150, 120, "LITRE", 15, 30, 2, [20, 20]],
    ["Tea", "Beverages", 90, 72, "PACK", 10, 20, 2, [30]], ["Biscuits", "Snacks", 10, 8, "PACK", 20, 60, 2, [100]]];
  const P = {};
  list.forEach(([name, c, price, cost, unit, mn, ro, sup, bags]) => {
    const p = { id: nid("prod"), owner: 1, supplier: sup, category: c, product_name: name, selling_price: price, cost_price: cost, unit, min_stock: mn, reorder_qty: ro, is_active: true };
    db.products.push(p); P[name] = p;
    bags.forEach((q) => addBag(p, q, "STOCK_ADJUSTMENT", "Opening stock", ago(60)));
  });
  // finished restocks spread over the last 50 days so the dashboard has a trend to show
  const cycle = (p, qty, rate, ordered, supplied, received, recvDays) => {
    const r = createReorder(p, qty, ago(ordered));
    confirmRequest(r, p.supplier);
    supplierAction(r, "accept", { unit_rate: rate }); supplierAction(r, "dispatch", {}); supplierAction(r, "deliver", { supplied_qty: supplied });
    receive(r, received, ago(recvDays));
    return r;
  };
  const payAt = (r, amount, method, ref, days, confirmed) => { const x = pay(r, amount, method, ref, ago(days, 15)); x.supplier_confirmed = confirmed; return x; };
  let r = cycle(P.Sugar, 50, 36, 50, 50, 50, 46); payAt(r, 1800, "CHEQUE", "CHQ-004512", 44, true);
  r = cycle(P.Rice, 50, 48, 30, 50, 50, 26); payAt(r, 1000, "CASH", "", 25, true); payAt(r, 800, "UPI", "UPI-55120", 12, true);
  r = cycle(P.Wheat, 40, 30, 22, 40, 38, 18); payAt(r, 1140, "UPI", "UPI-4455667788", 17, false);
  r = cycle(P["Cooking Oil"], 30, 120, 14, 30, 30, 9); payAt(r, 2000, "BANK_TRANSFER", "NEFT-889211", 8, true);
  cycle(P.Tea, 20, 72, 8, 20, 20, 4);
  const dal = createReorder(P.Dal, 30, ago(3)); confirmRequest(dal, P.Dal.supplier); supplierAction(dal, "accept", { unit_rate: 96 }); supplierAction(dal, "dispatch", {}); supplierAction(dal, "deliver", { supplied_qty: 30 });
  adjust(P.Sugar, -122, "COUNT_DIFFERENCE", "Stock count after festival rush", ago(2));   // below minimum -> automatic DRAFT request (the owner has to confirm it)
  adjust(P.Tea, -46, "DAMAGE", "Water damage in storage", ago(1));                          // critical -> automatic DRAFT request
}
seed();

// ------------------------------------------------------------------ routes
const need = (user, role) => { if (!user) throw new ApiError(401, { detail: "Authentication credentials were not provided." }); if (user.role !== role) throw new ApiError(403, { detail: "You do not have permission to perform this action." }); };
const myProducts = (u) => db.products.filter((p) => p.owner === u.obj.id);
const myRequests = (u) => db.requests.filter((r) => { const p = product(r.product); return u.role === "OWNER" ? p.owner === u.obj.id : p.supplier === u.obj.id && SUPPLIER_VISIBLE.includes(r.status); });
const myPayments = (u) => db.payments.filter((x) => myRequests(u).some((r) => r.id === x.request));
const own = (u, id) => { const p = myProducts(u).find((q) => q.id === Number(id)); if (!p) throw new ApiError(404, { detail: "Not found." }); return p; };
const csvOf = (headers, rows) => [headers, ...rows].map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");

function checkNewAccount(d) {
  const email = String(d.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) throw bad({ email: ["Enter a valid email."] });
  if (db.owners.some((o) => o.email === email) || db.suppliers.some((s) => s.email === email)) throw bad({ email: ["This email is already registered."] });
  const pw = d.password || "";
  if (pw.length < 8 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw) || !/[^A-Za-z0-9]/.test(pw)) throw bad({ password: ["Use at least 8 characters with upper and lower case letters, digits and symbols."] });
  if (d.phone && !/^\+?\d+$/.test(d.phone)) throw bad({ phone: ["Digits only."] });
  return email;
}

function dashboard(u, q) {
  const today = parseKey(key(new Date()));
  let end = q.end ? parseKey(q.end) : today;
  let start = q.start ? parseKey(q.start) : new Date(end.getTime() - ({ 7: 6, 30: 29 }[q.days] ?? 29) * DAY);
  const group = ["day", "week", "month"].includes(q.group) ? q.group : "day";
  if (start > end) throw bad(["From date must be on or before To date."]);
  if ((end - start) / DAY > 365) throw bad(["Choose a period of 366 days or less."]);
  const bucket = (d) => (group === "week" ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)) : group === "month" ? new Date(d.getFullYear(), d.getMonth(), 1) : d);
  const label = (d) => (group === "month" ? `${MON[d.getMonth()]} ${d.getFullYear()}` : `${pad(d.getDate(), 2)} ${MON[d.getMonth()]}`);
  const order = [], seen = new Set();
  for (let d = new Date(start); d <= end; d = new Date(d.getTime() + DAY)) { const k = key(bucket(d)); if (!seen.has(k)) { seen.add(k); order.push(k); } }
  const acc = Object.fromEntries(order.map((k) => [k, { received_qty: 0, billed: 0, paid: 0 }]));
  const inRange = (iso) => { const d = parseKey(key(new Date(iso))); return d >= start && d <= end; };
  const mine = myProducts(u), reqs = myRequests(u);
  db.txns.filter((t) => t.txn_type === "STOCK_RECEIVED" && mine.some((p) => p.id === db.bags.find((b) => b.id === t.bag).product) && inRange(t.txn_date)).forEach((t) => {
    const k = key(bucket(parseKey(key(new Date(t.txn_date)))));
    acc[k].received_qty = r3(acc[k].received_qty + num(t.quantity));
    const rq = reqs.find((r) => reqNo(r.id) === t.remarks);
    if (rq) acc[k].billed = r2(acc[k].billed + bill(rq));
  });
  myPayments(u).filter((x) => inRange(x.payment_date)).forEach((x) => { const k = key(bucket(parseKey(key(new Date(x.payment_date))))); acc[k].paid = r2(acc[k].paid + num(x.amount_paid)); });
  const received = reqs.filter((r) => r.status === "RECEIVED" && bill(r) > 0);
  const billedAll = r2(received.reduce((s, r) => s + bill(r), 0)), paidAll = r2(received.reduce((s, r) => s + paid(r), 0));
  const per = {};
  received.forEach((r) => { const n = supplier(product(r.product).supplier).company_name; per[n] = per[n] || [0, 0]; per[n][0] += bill(r); per[n][1] += paid(r); });
  const active = mine.filter((p) => p.is_active), low = active.filter((p) => level(p) !== "OK");
  return {
    range: { start: key(start), end: key(end), group },
    cards: { total_products: active.length, low_stock: low.length, open_requests: reqs.filter((r) => OPEN.includes(r.status) && r.status !== "DRAFT").length, drafts: reqs.filter((r) => r.status === "DRAFT").length, awaiting_receipt: reqs.filter((r) => r.status === "DELIVERED").length, billed: billedAll, paid: paidAll, due: r2(billedAll - paidAll) },
    series: order.map((k) => ({ date: label(parseKey(k)), ...acc[k] })),
    suppliers: Object.entries(per).map(([name, [b, p]]) => ({ name, billed: r2(b), paid: r2(p) })),
    low_stock_products: low.map((p) => ({ id: p.id, name: p.product_name, stock: totalStock(p), min: p.min_stock, unit: p.unit, level: level(p) })),
  };
}

function reportRows(kind, u, start, end) {
  const within = (iso) => { const d = key(new Date(iso)); return (!start || d >= start) && (!end || d <= end); };   // yyyy-mm-dd strings compare correctly
  if (kind === "stock") return [["Product", "Category", "Stock", "Unit", "Minimum", "Level", "Active bag", "Empty bags", "Supplier"], myProducts(u).map((p) => { const a = db.bags.find((b) => b.product === p.id && b.status === "ACTIVE"); return [p.product_name, p.category, totalStock(p), p.unit, p.min_stock, level(p), a ? a.bag_code : "", db.bags.filter((b) => b.product === p.id && b.status === "EMPTY").length, prodOut(p).supplier_name]; })];
  if (kind === "movement") return [["Date", "Product", "Bag", "Type", "Quantity", "Before", "After", "Remarks"], movement(u).filter((t) => within(t.txn_date)).map((t) => [new Date(t.txn_date).toLocaleString(), t.product_name, t.bag_code, t.txn_type, t.quantity, t.qty_before, t.qty_after, t.remarks])];
  if (kind === "requests") return [["Request", "Date", "Product", "Supplier", "Requested", "Supplied", "Received", "Rate", "Bill", "Paid", "Due", "Status", "Payment"], myRequests(u).filter((r) => within(r.request_date)).map((r) => { const o = reqOut(r); return [o.request_no, key(new Date(o.request_date)), o.product_name, o.supplier_name, o.requested_qty, o.supplied_qty, o.received_qty, o.unit_rate, o.bill_amount, o.amount_paid, o.due_amount, o.status, o.payment_status]; })];
  if (kind === "payments") return [["Payment", "Date", "Supplier", "Request", "Product", "Amount", "Method", "Reference", "Balance after", "Supplier confirmed"], myPayments(u).filter((x) => within(x.payment_date)).map((x) => { const o = payOut(x); return [o.payment_no, key(new Date(o.payment_date)), o.supplier_name, o.request_no, o.product_name, o.amount_paid, o.payment_method, o.reference_no, o.balance_remaining, o.supplier_confirmed ? "Yes" : "No"]; })];
  throw bad(["Unknown report."]);
}
const movement = (u) => db.txns.filter((t) => myProducts(u).some((p) => p.id === db.bags.find((b) => b.id === t.bag).product)).map(txnOut).sort((a, b) => new Date(b.txn_date) - new Date(a.txn_date) || b.id - a.id);

function alerts(u) {
  const out = [];
  if (u.role === "OWNER") {
    myProducts(u).filter((p) => p.is_active && level(p) !== "OK").forEach((p) => out.push({ key: `low:${p.id}:${level(p)}`, type: level(p), title: level(p) === "CRITICAL" ? "CRITICAL STOCK" : "LOW STOCK", message: `${p.product_name}: ${totalStock(p)} ${p.unit} left (minimum ${p.min_stock}).` }));
    myRequests(u).forEach((r) => {
      const p = product(r.product);
      if (r.status === "DRAFT") out.push({ key: `draft:${r.id}`, type: "ACTION", title: "Reorder request ready to send", message: `${reqNo(r.id)}: confirm and send ${r.requested_qty} ${p.unit} of ${p.product_name} to a supplier.` });
      else if (r.status === "DELIVERED") out.push({ key: `deliv:${r.id}`, type: "ACTION", title: "Confirm received stock", message: `${reqNo(r.id)}: supplier delivered ${r.supplied_qty} ${p.unit} of ${p.product_name}.` });
      else if (["ACCEPTED", "DISPATCHED", "REJECTED"].includes(r.status)) out.push({ key: `st:${r.id}:${r.status}`, type: "INFO", title: `Supplier ${r.status.toLowerCase()}`, message: `${reqNo(r.id)} (${p.product_name}) is ${r.status}.` });
      else if (r.status === "RECEIVED" && due(r) > 0) out.push({ key: `due:${r.id}:${due(r)}`, type: "PAYMENT", title: "Payment due", message: `${reqNo(r.id)}: Rs. ${due(r).toFixed(2)} is still to be paid.` });
    });
  } else {
    myRequests(u).forEach((r) => {
      const p = product(r.product), shop = owner(p.owner).shop_name;
      if (r.status === "PENDING") out.push({ key: `new:${r.id}`, type: "ACTION", title: "New reorder request", message: `${reqNo(r.id)}: ${shop} needs ${r.requested_qty} ${p.unit} of ${p.product_name}.` });
      else if (r.status === "RECEIVED" && due(r) > 0) out.push({ key: `owed:${r.id}:${due(r)}`, type: "PAYMENT", title: "Payment pending", message: `${reqNo(r.id)}: ${shop} still owes Rs. ${due(r).toFixed(2)}.` });
    });
    myPayments(u).filter((x) => !x.supplier_confirmed).forEach((x) => out.push({ key: `conf:${x.id}`, type: "ACTION", title: "Confirm payment received", message: `${payNo(x.id)}: Rs. ${x.amount_paid} from ${payOut(x).shop_name}.` }));
  }
  return out;
}

const ROUTES = [
  ["post", /^\/auth\/login\/$/, ({ body }) => {
    const model = { OWNER: db.owners, SUPPLIER: db.suppliers }[body.role];
    const o = model && model.find((x) => x.email === String(body.email || "").trim().toLowerCase());
    if (!o || o.password !== body.password) throw new ApiError(401, { detail: "Invalid email, password or role." });
    return [200, { token: `mock-${body.role}-${o.id}`, user: profile(body.role, o) }];
  }],
  ["post", /^\/auth\/register\/owner\/$/, ({ body: d }) => {
    const email = checkNewAccount(d);
    if (!d.owner_name || !d.shop_name || !d.shop_address) throw bad(["Owner name, shop name and shop address are required."]);
    const o = { id: nid("own"), owner_name: d.owner_name, email, password: d.password, phone: d.phone || "", shop_name: d.shop_name, shop_address: d.shop_address, city: d.city || "" };
    db.owners.push(o); return [201, profile("OWNER", o)];
  }],
  ["post", /^\/auth\/register\/supplier\/$/, ({ body: d }) => {
    const email = checkNewAccount(d);
    if (!d.company_name) throw bad(["Company name is required."]);
    const s = { id: nid("sup"), company_name: d.company_name, email, password: d.password, phone: d.phone || "", contact_person: d.contact_person || "", address: d.address || "" };
    db.suppliers.push(s); return [201, profile("SUPPLIER", s)];
  }],
  ["get", /^\/auth\/me\/$/, ({ user }) => [200, profile(user.role, user.obj)]],
  ["get", /^\/categories\/$/, ({ user }) => { need(user, "OWNER"); const used = myProducts(user).map((p) => p.category).filter(Boolean); return [200, [...new Set([...DEFAULT_CATEGORIES, ...used])].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))]; }],
  ["get", /^\/suppliers\/$/, ({ user }) => { need(user, "OWNER"); return [200, db.suppliers.map((s) => ({ id: s.id, company_name: s.company_name })).sort((a, b) => a.company_name.localeCompare(b.company_name))]; }],
  ["get", /^\/products\/$/, ({ user, q }) => { need(user, "OWNER"); const s = (q.search || "").toLowerCase(); return [200, myProducts(user).filter((p) => !s || p.product_name.toLowerCase().includes(s) || db.bags.some((b) => b.product === p.id && b.bag_code.toLowerCase().includes(s))).sort((a, b) => a.product_name.localeCompare(b.product_name)).map(prodOut)]; }],
  ["post", /^\/products\/$/, ({ user, body: d }) => {
    need(user, "OWNER");
    const err = {};
    if (!String(d.product_name || "").trim()) err.product_name = ["This field is required."];
    else if (myProducts(user).some((p) => p.product_name.toLowerCase() === String(d.product_name).trim().toLowerCase())) err.product_name = ["You already have a product with this name."];
    if (d.selling_price === undefined || d.selling_price === "" || d.selling_price === null) err.selling_price = ["This field is required."];
    else if (!(num(d.selling_price) > 0)) err.selling_price = ["Price must be greater than zero."];
    ["cost_price", "min_stock", "reorder_qty"].forEach((f) => { if (d[f] !== undefined && d[f] !== "" && num(d[f]) < 0) err[f] = ["Cannot be negative."]; });
    const unit = d.unit || "KG";
    if (!UNITS.includes(unit)) err.unit = [`'${unit}' is not a valid unit.`];
    if (Object.keys(err).length) throw bad(err);
    const p = { id: nid("prod"), owner: user.obj.id, supplier: d.supplier ? Number(d.supplier) : null, category: String(d.category || "").trim(), product_name: String(d.product_name).trim(), selling_price: num(d.selling_price), cost_price: num(d.cost_price || 0), unit, min_stock: num(d.min_stock || 0), reorder_qty: num(d.reorder_qty || 0), is_active: true };
    db.products.push(p); return [201, prodOut(p)];
  }],
  ["patch", /^\/products\/(\d+)\/$/, ({ user, m, body: d }) => {
    need(user, "OWNER"); const p = own(user, m[1]); const err = {};
    if ("product_name" in d && !String(d.product_name || "").trim()) err.product_name = ["This field may not be blank."];
    if ("selling_price" in d && !(num(d.selling_price) > 0)) err.selling_price = ["Price must be greater than zero."];
    ["cost_price", "min_stock", "reorder_qty"].forEach((f) => { if (f in d && d[f] !== "" && num(d[f]) < 0) err[f] = ["Cannot be negative."]; });
    if ("unit" in d && !UNITS.includes(d.unit)) err.unit = [`'${d.unit}' is not a valid unit.`];
    if (Object.keys(err).length) throw bad(err);
    ["product_name", "selling_price", "cost_price", "unit", "min_stock", "reorder_qty", "is_active"].forEach((f) => { if (f in d) p[f] = ["selling_price", "cost_price", "min_stock", "reorder_qty"].includes(f) ? num(d[f]) : d[f]; });
    if ("category" in d) p.category = String(d.category || "").trim();
    if ("supplier" in d) p.supplier = d.supplier ? Number(d.supplier) : null;
    return [200, prodOut(p)];
  }],
  ["delete", /^\/products\/(\d+)\/$/, ({ user, m }) => { need(user, "OWNER"); own(user, m[1]).is_active = false; return [200, { detail: "Product deactivated." }]; }],
  ["get", /^\/bags\/$/, ({ user, q }) => { need(user, "OWNER"); return [200, db.bags.filter((b) => myProducts(user).some((p) => p.id === b.product) && (!q.status || b.status === q.status)).sort((a, b) => bagProduct(a).product_name.localeCompare(bagProduct(b).product_name) || a.id - b.id).map(bagOut)]; }],
  ["post", /^\/bags\/$/, ({ user, body }) => { need(user, "OWNER"); const p = own(user, body.product); return [201, bagOut(addBag(p, body.quantity, "STOCK_ADJUSTMENT", "Opening stock"))]; }],
  ["post", /^\/stock\/adjust\/$/, ({ user, body }) => { need(user, "OWNER"); adjust(own(user, body.product), body.quantity, body.reason || "OTHER", body.remarks); return [200, { detail: "Stock adjusted." }]; }],
  ["get", /^\/stock-history\/$/, ({ user, q }) => { need(user, "OWNER"); return [200, movement(user).filter((t) => (!q.type || t.txn_type === q.type)).slice(0, 300)]; }],
  ["get", /^\/reorders\/$/, ({ user, q }) => [200, myRequests(user).filter((r) => !q.status || r.status === q.status).filter((r) => { const s = (q.search || "").toLowerCase(); return !s || reqNo(r.id).toLowerCase().includes(s) || product(r.product).product_name.toLowerCase().includes(s); }).sort((a, b) => b.id - a.id).map(reqOut)]],
  ["post", /^\/reorders\/$/, ({ user, body }) => { need(user, "OWNER"); const p = own(user, body.product); return [201, reqOut(createReorder(p, body.quantity || p.reorder_qty))]; }],
  ["post", /^\/reorders\/(\d+)\/receive\/$/, ({ user, m, body }) => { need(user, "OWNER"); const r = myRequests(user).find((x) => x.id === Number(m[1])); if (!r) throw new ApiError(404, { detail: "Not found." }); receive(r, body.received_qty); return [200, { detail: "Stock received and added." }]; }],
  ["post", /^\/reorders\/(\d+)\/pay\/$/, ({ user, m, body }) => { need(user, "OWNER"); const r = myRequests(user).find((x) => x.id === Number(m[1])); if (!r) throw new ApiError(404, { detail: "Not found." }); return [201, payOut(pay(r, body.amount, body.payment_method || "CASH", body.reference_no))]; }],
  ["post", /^\/reorders\/(\d+)\/confirm\/$/, ({ user, m, body }) => { need(user, "OWNER"); const r = myRequests(user).find((x) => x.id === Number(m[1])); if (!r) throw new ApiError(404, { detail: "Not found." }); confirmRequest(r, body.supplier, body.quantity); return [200, reqOut(r)]; }],
  ["post", /^\/reorders\/(\d+)\/cancel\/$/, ({ user, m }) => { need(user, "OWNER"); const r = myRequests(user).find((x) => x.id === Number(m[1])); if (!r) throw new ApiError(404, { detail: "Not found." }); cancelRequest(r); return [200, { detail: "Draft cancelled." }]; }],
  ["post", /^\/reorders\/(\d+)\/(accept|reject|dispatch|deliver)\/$/, ({ user, m, body }) => { need(user, "SUPPLIER"); const r = myRequests(user).find((x) => x.id === Number(m[1])); if (!r) throw new ApiError(404, { detail: "Not found." }); supplierAction(r, m[2], body); return [200, { detail: `Request ${m[2]} done.` }]; }],
  ["get", /^\/restocked\/$/, ({ user }) => { need(user, "OWNER"); return [200, myRequests(user).filter((r) => r.status === "RECEIVED").sort((a, b) => b.id - a.id).map((r) => { const t = db.txns.find((x) => x.txn_type === "STOCK_RECEIVED" && x.remarks === reqNo(r.id)); return { ...reqOut(r), qty_before: t ? t.qty_before : null, qty_after: t ? t.qty_after : null, received_on: t ? t.txn_date : null }; })]; }],
  ["get", /^\/payments\/$/, ({ user }) => [200, myPayments(user).sort((a, b) => b.id - a.id).map(payOut)]],
  ["get", /^\/payments\/summary\/$/, ({ user }) => {
    const per = {}; let billed = 0, paidT = 0;
    myRequests(user).filter((r) => r.status === "RECEIVED" && bill(r) > 0).forEach((r) => {
      const p = product(r.product); const n = user.role === "OWNER" ? supplier(p.supplier).company_name : owner(p.owner).shop_name;
      per[n] = per[n] || [0, 0]; per[n][0] += bill(r); per[n][1] += paid(r); billed += bill(r); paidT += paid(r);
    });
    return [200, { billed: r2(billed), paid: r2(paidT), due: r2(billed - paidT), unconfirmed: myPayments(user).filter((x) => !x.supplier_confirmed).length, by_party: Object.entries(per).map(([name, [b, p]]) => ({ name, billed: r2(b), paid: r2(p), due: r2(b - p) })) }];
  }],
  ["post", /^\/payments\/(\d+)\/confirm\/$/, ({ user, m }) => { need(user, "SUPPLIER"); const x = myPayments(user).find((p) => p.id === Number(m[1])); if (!x) throw new ApiError(404, { detail: "Not found." }); if (x.supplier_confirmed) throw bad(["This payment is already confirmed."]); x.supplier_confirmed = true; return [200, { detail: "Payment confirmed." }]; }],
  ["get", /^\/alerts\/$/, ({ user }) => { const items = alerts(user); return [200, { count: items.length, results: items }]; }],
  ["get", /^\/reports\/dashboard\/$/, ({ user, q }) => { need(user, "OWNER"); return [200, dashboard(user, q)]; }],
  ["get", /^\/reports\/(stock|movement|requests|payments)\/$/, ({ user, m, q }) => { need(user, "OWNER"); if (q.start && q.end && q.start > q.end) throw bad(["From date must be on or before To date."]); const [headers, rows] = reportRows(m[1], user, q.start, q.end); return q.format === "csv" ? [200, csvOf(headers, rows), "csv"] : [200, { headers, rows }]; }],
  ["get", /^\/search\/$/, ({ user, q }) => {
    const s = String(q.q || "").trim().toLowerCase(); if (s.length < 2) return [200, {}];
    const out = { Requests: myRequests(user).filter((r) => reqNo(r.id).toLowerCase().includes(s) || product(r.product).product_name.toLowerCase().includes(s)).slice(0, 8).map((r) => `${reqNo(r.id)} · ${product(r.product).product_name} · ${r.status}`) };
    if (user.role === "OWNER") {
      out.Products = myProducts(user).filter((p) => p.product_name.toLowerCase().includes(s)).map((p) => p.product_name);
      out.Bags = db.bags.filter((b) => myProducts(user).some((p) => p.id === b.product) && b.bag_code.toLowerCase().includes(s)).map((b) => `${b.bag_code} · ${b.status} · ${b.current_qty}`);
      out.Suppliers = db.suppliers.filter((x) => x.company_name.toLowerCase().includes(s)).map((x) => x.company_name);
    }
    return [200, out];
  }],
];

// ------------------------------------------------------------------ the axios adapter
export async function mockAdapter(config) {
  await new Promise((r) => setTimeout(r, 140)); // small delay so loading spinners are visible
  const method = String(config.method || "get").toLowerCase();
  const [rawPath, rawQuery = ""] = String(config.url || "").split("?");
  let path = "/" + rawPath.replace(/^.*\/api\//, "").replace(/^\/+/, "");
  if (!path.endsWith("/")) path += "/";
  const q = { ...Object.fromEntries(new URLSearchParams(rawQuery)), ...(config.params || {}) };
  let body = config.data;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const h = config.headers || {};
  const auth = (typeof h.get === "function" ? h.get("Authorization") : h.Authorization) || "";
  let user = null;
  const mt = /^Bearer mock-(OWNER|SUPPLIER)-(\d+)$/.exec(auth);
  if (mt) { const o = (mt[1] === "OWNER" ? db.owners : db.suppliers).find((x) => x.id === Number(mt[2])); if (o) user = { role: mt[1], obj: o }; }
  const fail = (e) => Promise.reject({ isAxiosError: true, message: `Request failed with status code ${e.status}`, config, response: { status: e.status, data: e.data, headers: {}, config } });
  try {
    const open = ["/auth/login/", "/auth/register/owner/", "/auth/register/supplier/"];
    if (!user && !open.includes(path)) throw new ApiError(401, { detail: "Authentication credentials were not provided." });
    for (const [meth, re, fn] of ROUTES) {
      const m = meth === method && re.exec(path);
      if (!m) continue;
      let [status, data, kind] = fn({ user, q, body, m });
      if (kind === "csv" && config.responseType === "blob") data = new Blob([data], { type: "text/csv" });
      const out = data instanceof Blob || typeof data === "string" ? data : JSON.parse(JSON.stringify(data === undefined ? null : data));
      return { status, statusText: "OK", data: out, headers: {}, config, request: {} };
    }
    throw new ApiError(404, { detail: "Not found." });
  } catch (e) {
    if (e instanceof ApiError) return fail(e);
    throw e;
  }
}
