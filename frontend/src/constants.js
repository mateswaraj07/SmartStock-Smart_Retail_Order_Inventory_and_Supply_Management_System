// Fixed lists of allowed values. The database has no separate table for them, so they live here and in the backend (services.py).
export const UNITS = [["KG", "KG"], ["LITRE", "Litre"], ["PACK", "Pack"], ["PCS", "Pieces"]];
export const PAYMENT_METHODS = [["CASH", "Cash"], ["UPI", "UPI"], ["BANK_TRANSFER", "Bank transfer"], ["CHEQUE", "Cheque"]];
export const REASONS = ["DAMAGE", "WASTAGE", "EXPIRED", "COUNT_DIFFERENCE", "CORRECTION", "OTHER"];

// The order in which a supplier should look at the requests (the dropdown and the table follow this order).
export const REQUEST_PRIORITY = [
  { status: "PENDING", label: "Pending", hint: "respond first" },
  { status: "ACCEPTED", label: "Accepted", hint: "dispatch next" },
  { status: "DISPATCHED", label: "Dispatched", hint: "deliver" },
  { status: "DELIVERED", label: "Delivered", hint: "waiting for the shop" },
  { status: "RECEIVED", label: "Received", hint: "check payment" },
  { status: "REJECTED", label: "Rejected", hint: "" },
];
