// La página habla con tu propia API en /api/*, que internamente habla con Turso.
const API_BASE = "/api";

async function api(path, opts = {}) {
  const res = await fetch(`${API_BASE}/${path}`, {
    method: opts.method || "GET",
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const err = new Error((data && data.error) || "Network error");
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------- Datos del negocio (edita esto) ----------
const BUSINESS = {
  name: "NOIR Barber Studio",
  address: "123 Main St, Miami, FL 33101",
  phone: "",            // ej: "+13055551234" (si está vacío se oculta el enlace "Text us")
  autoApprove: false,   // el backend guarda las reservas como 'pending'
  hours: {
    en: "Mon–Sat · 8:00 AM – 8:00 PM",
    es: "Lun–Sáb · 8:00 AM – 8:00 PM",
  },
};

// El backend usa UTC-5 fijo (hora de Bogotá). Si cambias de zona, cambia también el backend.
const TZ = "America/Bogota";
const TZ_OFFSET = "-05:00";

const loadBusiness = async () => {};

const money = (n) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 }).format(n);

// "YYYY-MM-DD" del día actual (o de un instante) en la zona del negocio
const dayInTZ = (ms) => new Date(ms).toLocaleDateString("en-CA", { timeZone: TZ });
// día + "HH:MM" -> ISO con offset de la zona del negocio
const zonedISO = (day, hm) => `${day}T${hm}:00${TZ_OFFSET}`;
// día de la semana (0 = domingo) de un "YYYY-MM-DD"
const dowOf = (day) => new Date(day + "T00:00:00Z").getUTCDay();

const fmt12 = (hm) => {
  const [h, m] = hm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};
const locale = () => (typeof LANG !== "undefined" && LANG === "es" ? "es-CO" : "en-US");
const fmtDate = (iso) =>
  new Date(iso).toLocaleDateString(locale(), { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });
const fmtTime = (iso) =>
  new Date(iso).toLocaleTimeString(locale(), { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });

const fmtPhone = (v) => {
  const d = String(v).replace(/\D/g, "");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : v;
};

// Enlace "Agregar al calendario" (.ics)
const icsLink = (title, startISO, min) => {
  const f = (d) => new Date(d).toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
  const end = +new Date(startISO) + min * 60000;
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT",
    `DTSTART:${f(startISO)}`, `DTEND:${f(end)}`, `SUMMARY:${title}`,
    "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n");
  return "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
};
