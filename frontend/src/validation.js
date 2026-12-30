// ---------------------------------------------------------------------------
// Client-side validation rules (run in the browser BEFORE the request is sent).
// Each rule returns "" when the value is fine, or the error message to show.
// The backend repeats the important checks, so the messages are kept the same.
// ---------------------------------------------------------------------------
const str = (v) => String(v ?? "").trim();
const num = (v) => (str(v) === "" ? NaN : Number(v));

// The password rule is a list of small checks. The registration form shows them as a live tick list.
export const PASSWORD_CHECKS = [
  ["At least 8 characters", (v) => v.length >= 8],
  ["An upper case letter (A-Z)", (v) => /[A-Z]/.test(v)],
  ["A lower case letter (a-z)", (v) => /[a-z]/.test(v)],
  ["A digit (0-9)", (v) => /\d/.test(v)],
  ["A symbol (for example @ # $ !)", (v) => /[^A-Za-z0-9]/.test(v)],
];
export const passwordOk = (v) => PASSWORD_CHECKS.every(([, test]) => test(v || ""));

export const rules = {
  required: (v, label = "This field") => (str(v) ? "" : `${label} is required.`),

  email: (v) => {
    if (!str(v)) return "Email is required.";
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(str(v)) ? "" : "Enter a valid email address, for example name@example.com.";
  },

  // optional field: digits only, 7 to 15 digits, a leading + is allowed
  phone: (v) => {
    if (!str(v)) return "";
    return /^\+?\d{7,15}$/.test(str(v).replace(/\s/g, "")) ? "" : "Phone must contain digits only (7 to 15 digits).";
  },

  // same rule as the backend: see PASSWORD_CHECKS above
  password: (v) => {
    if (!v) return "Password is required.";
    return passwordOk(v) ? "" : "Use at least 8 characters with upper and lower case letters, digits and symbols.";
  },

  // number must be greater than zero
  positive: (v, label = "Value") => {
    if (str(v) === "") return `${label} is required.`;
    const n = num(v);
    if (Number.isNaN(n)) return `${label} must be a number.`;
    return n > 0 ? "" : `${label} must be greater than zero.`;
  },

  // number must be zero or more (blank is allowed when optional = true)
  nonNegative: (v, label = "Value", optional = false) => {
    if (str(v) === "") return optional ? "" : `${label} is required.`;
    const n = num(v);
    if (Number.isNaN(n)) return `${label} must be a number.`;
    return n >= 0 ? "" : "Cannot be negative.";
  },

  // number must not be more than a limit
  atMost: (v, max, message) => (num(v) > Number(max) ? message : ""),

  // at most N decimal places
  decimals: (v, places, label = "Value") => {
    const s = str(v);
    if (s.includes(".") && s.split(".")[1].length > places) return `${label} can have at most ${places} decimal places.`;
    return "";
  },
};

// returns the first non-empty message from a list of checks
export const first = (...msgs) => msgs.find((m) => m) || "";

export const hasErrors = (errors) => Object.values(errors).some(Boolean);

// Turns an API error into { field: message } plus _banner for messages that belong to the whole form.
// Backend shapes: ["message"]  |  {"field": ["message"]}  |  {"detail": "message"}
export function serverErrors(e) {
  const d = e?.response?.data;
  if (!e?.response) return { _banner: "Cannot reach the server. Check that the backend is running." };
  if (!d) return { _banner: e.message };
  if (typeof d === "string") return { _banner: "Server error. Please try again." };
  if (Array.isArray(d)) return { _banner: d.join(" ") };
  if (d.detail) return { _banner: d.detail };
  const out = {};
  Object.entries(d).forEach(([k, v]) => { out[k] = Array.isArray(v) ? v.join(" ") : String(v); });
  return out;
}
