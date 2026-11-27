const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// money y TZ vienen de config.js
const LABELS = { pending: "Pending", approved: "Approved", completed: "Completed", rejected: "Rejected", cancelled: "Cancelled" };
const ACTIONS = {
  pending: [["approved", "Approve", "action-approve"], ["rejected", "Reject", "action-reject"]],
  approved: [["completed", "Complete", "action-approve"], ["cancelled", "Cancel", "action-reject"]],
};
const OVERDUE_ACTIONS = {
  pending: [["completed", "Complete", "action-approve"], ["rejected", "Reject", "action-reject"]],
  approved: ACTIONS.approved,
};
let me = null, bookings = [];

// ---------- pestañas ----------
const TABS = ["resumen", "citas", "disponibilidad", "finanzas", "horarios"];
function setTab(tab) {
  TABS.forEach((t) => {
    const btn = document.querySelector(`.tab-button[data-tab="${t}"]`);
    const panel = document.querySelector(`.tab-panel[data-tab-panel="${t}"]`);
    const active = t === tab;
    if (btn) btn.setAttribute("aria-selected", String(active));
    if (panel) panel.hidden = !active;
  });
}
document.querySelector(".admin-tabs").addEventListener("click", (e) => {
  const btn = e.target.closest(".tab-button");
  if (btn) setTab(btn.dataset.tab);
});

const dayOf = (d) => new Date(d).toLocaleDateString("en-CA", { timeZone: TZ });
// Cita abierta (pendiente/aprobada) cuya hora de fin ya pasó
const isOverdue = (b) => ["pending", "approved"].includes(b.status) && +new Date(b.starts_at) + b.duration_min * 60000 < Date.now();

function inRange(b, f) {
  if (f === "all") return true;
  const d = dayOf(b.starts_at), today = dayOf(Date.now());
  if (f === "today") return d === today;
  if (f === "tomorrow") return d === dayOf(Date.now() + 864e5);
  const t = new Date(today + "T00:00:00Z"), mon = new Date(t - ((t.getUTCDay() + 6) % 7) * 864e5);
  return d >= mon.toISOString().slice(0, 10) && d <= new Date(+mon + 6 * 864e5).toISOString().slice(0, 10);
}

function toast(t) {
  const el = $("toast");
  el.textContent = t; el.hidden = false;
  clearTimeout(toast.id);
  toast.id = setTimeout(() => (el.hidden = true), 3000);
}
const setMsg = (el, t, state = "info") => { el.textContent = t; el.dataset.state = state; };

// ---------- horario semanal (se reutiliza semana a semana) ----------
const SCHEDULE_DAYS = [[1, "Monday"], [2, "Tuesday"], [3, "Wednesday"], [4, "Thursday"], [5, "Friday"], [6, "Saturday"], [0, "Sunday"]];

function scheduleRow(dow, label, day) {
  const open = day ? day.open : "08:00", close = day ? day.close : "20:00";
  return `<div class="schedule-row" data-dow="${dow}">
    <label class="schedule-day-toggle">
      <input type="checkbox" class="schedule-enabled" ${day ? "checked" : ""}>
      <span>${label}</span>
    </label>
    <div class="schedule-times">
      <input type="time" class="schedule-open" value="${open}" ${day ? "" : "disabled"}>
      <span class="schedule-sep">to</span>
      <input type="time" class="schedule-close" value="${close}" ${day ? "" : "disabled"}>
    </div>
  </div>`;
}

function renderSchedule(schedule) {
  $("schedule-days").innerHTML = SCHEDULE_DAYS.map(([dow, label]) => scheduleRow(dow, label, schedule[String(dow)])).join("");
}

async function loadSchedule() {
  setMsg($("schedule-message"), "Loading schedule...");
  try {
    const { schedule } = await api("admin/schedule");
    renderSchedule(schedule);
    setMsg($("schedule-message"), "");
  } catch {
    setMsg($("schedule-message"), "Couldn't load your schedule.", "error");
  }
}

$("schedule-days").addEventListener("change", (e) => {
  if (!e.target.classList.contains("schedule-enabled")) return;
  const row = e.target.closest(".schedule-row"), on = e.target.checked;
  row.querySelector(".schedule-open").disabled = !on;
  row.querySelector(".schedule-close").disabled = !on;
});

$("schedule-save-button").addEventListener("click", async () => {
  const schedule = {};
  let valid = true;
  document.querySelectorAll(".schedule-row").forEach((row) => {
    const dow = row.dataset.dow, on = row.querySelector(".schedule-enabled").checked;
    if (!on) { schedule[dow] = null; return; }
    const open = row.querySelector(".schedule-open").value, close = row.querySelector(".schedule-close").value;
    if (!open || !close || open >= close) valid = false;
    schedule[dow] = { open, close };
  });
  if (!valid) return setMsg($("schedule-message"), "Make sure the opening time is before the closing time on each day.", "error");
  const btn = $("schedule-save-button");
  btn.disabled = true;
  try {
    await api("admin/schedule", { method: "PATCH", body: { schedule } });
    setMsg($("schedule-message"), "Schedule saved. It will repeat every week.", "success");
    toast("Schedule updated.");
  } catch {
    setMsg($("schedule-message"), "Couldn't save the schedule.", "error");
  }
  btn.disabled = false;
});

function paintAccepting() {
  const on = me.accepting;
  $("accepting-title").textContent = on ? "Accepting bookings" : "Bookings paused";
  $("accepting-text").textContent = on
    ? "Clients can book with you."
    : "Clients can't see you when booking. Your current appointments don't change.";
  $("accepting-button").textContent = on ? "Pause bookings" : "Resume bookings";
  $("availability-panel").dataset.state = on ? "on" : "off";
}

// barber = { id, name, accepting }, ya viene completo desde /api/login o /api/session
async function enter(barber) {
  me = barber;
  $("login-view").hidden = true;
  $("dashboard-view").hidden = false;
  $("earnings-section").hidden = false;
  $("welcome-name").innerHTML = `Hello, ${esc(me.name)}<span>.</span>`;
  $("user-role-label").textContent = "BARBER";
  paintAccepting();
  setTab("resumen");
  await load();
  await loadSchedule();
}

async function load() {
  $("loading-state").hidden = false;
  $("bookings-table-wrap").hidden = true;
  $("empty-state").hidden = true;
  try {
    bookings = await api("admin/bookings");
  } catch {
    $("loading-state").hidden = true;
    return setMsg($("dashboard-message"), "Couldn't load appointments.", "error");
  }
  setMsg($("dashboard-message"), "");
  $("last-updated").textContent = "Updated " + new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  render();
}

// Ganancias de las citas completadas: semana (desde el lunes), quincena (1-15 / 16-fin), mes y año
function completedInPeriod() {
  const p = $("earnings-filter").value, n = new Date(), y = n.getFullYear(), m = n.getMonth(), d = n.getDate();
  const from =
    p === "week" ? new Date(y, m, d - ((n.getDay() + 6) % 7)) :
    p === "biweekly" ? new Date(y, m, d <= 15 ? 1 : 16) :
    p === "month" ? new Date(y, m, 1) : new Date(y, 0, 1);
  return bookings.filter((b) => b.status === "completed" && new Date(b.starts_at) >= from);
}

function earnings() {
  const list = completedInPeriod();
  const total = list.reduce((t, b) => t + b.price, 0);
  $("total-earnings").textContent = money(total);
  $("earnings-count").textContent = list.length;
  $("earnings-avg").textContent = money(list.length ? Math.round(total / list.length) : 0);
  const by = {};
  list.forEach((b) => {
    const k = b.service_name || "Other";
    by[k] = by[k] || { c: 0, t: 0 };
    by[k].c++; by[k].t += b.price;
  });
  $("earnings-services").innerHTML = Object.entries(by).sort((a, b) => b[1].t - a[1].t)
    .map(([k, v]) => `<li><span>${esc(k)}</span><span>${v.c} ${v.c === 1 ? "appointment" : "appointments"} · ${money(v.t)}</span></li>`).join("")
    || `<li><span>No completed appointments in this period.</span></li>`;
}

// ---------- exportar informe (CSV) ----------
// Evita que Excel/Sheets interpreten texto del cliente como fórmula (=, +, -, @)
function csvCell(v, kind = "text") {
  if (typeof v === "number") return String(v);
  let s = String(v ?? "");
  if (kind === "phone") s = s.replace(/[^\d+() .\-]/g, "");
  else if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

$("export-button").addEventListener("click", () => {
  const list = completedInPeriod().sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));
  if (!list.length) return toast("No completed appointments to export in this period.");
  const head = ["Date", "Time", "Client", "Phone", "Service", "Duration (min)", "Price (USD)"];
  const rows = list.map((b) => {
    const d = new Date(b.starts_at);
    return [
      [d.toLocaleDateString("en-CA", { timeZone: TZ })],
      [d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true })],
      [b.customer_name], [b.customer_phone, "phone"], [b.service_name], [b.duration_min], [b.price],
    ];
  });
  const total = list.reduce((t, b) => t + b.price, 0);
  const lines = [head.map((h) => csvCell(h)), ...rows.map((r) => r.map(([v, k]) => csvCell(v, k)))];
  lines.push(["", "", "", "", "", "Total", total].map((v) => csvCell(v)));
  const csv = "\ufeff" + lines.map((l) => l.join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `earnings-${$("earnings-filter").value}-${dayOf(Date.now())}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast("Report downloaded.");
});

function smsLink(b) {
  let p = String(b.customer_phone).replace(/\D/g, "");
  if (p.length === 10) p = "1" + p;
  const d = new Date(b.starts_at);
  const when = `${d.toLocaleDateString("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" })} at ${d.toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true })}`;
  const svc = b.service_name || "your service", n = String(b.customer_name).split(" ")[0], biz = BUSINESS.name;
  const t = {
    pending: `Hi ${n}, we received your request for ${svc} on ${when}. We'll confirm shortly. — ${biz}`,
    approved: `Hi ${n}, your ${svc} on ${when} is confirmed. See you at ${biz}!`,
    rejected: `Hi ${n}, unfortunately we can't take your ${svc} on ${when}. Want help picking another time? — ${biz}`,
    cancelled: `Hi ${n}, your ${svc} on ${when} was cancelled. Text us if you'd like to reschedule. — ${biz}`,
    completed: `Hi ${n}, thanks for visiting ${biz}. See you soon!`,
  }[b.status];
  return `sms:+${p}?&body=${encodeURIComponent(t)}`;
}

function row(b) {
  const d = new Date(b.starts_at), tz = { timeZone: TZ }, late = isOverdue(b);
  const buttons = ((late ? OVERDUE_ACTIONS : ACTIONS)[b.status] || []).map(([s, l, c]) => `<button class="action-button ${c}" data-id="${b.id}" data-status="${s}">${l}</button>`).join("");
  const wa = `<a class="action-button action-whatsapp" href="${smsLink(b)}">Text</a>`;
  return `<tr${late ? ' class="row-overdue"' : ""}>
    <td class="booking-date"><strong>${d.toLocaleDateString("en-US", { ...tz, day: "2-digit", month: "short", year: "numeric" })}</strong><span>${d.toLocaleTimeString("en-US", { ...tz, hour: "numeric", minute: "2-digit", hour12: true })}</span></td>
    <td class="customer-cell"><strong>${esc(b.customer_name)}</strong><span>${esc(b.customer_phone)}</span></td>
    <td class="service-cell"><strong>${esc(b.service_name)}</strong><span>${money(b.price)} · ${b.duration_min} min</span></td>
    <td class="barber-cell hide-mobile">${esc(me.name)}</td>
    <td><span class="status-badge status-${b.status}">${LABELS[b.status]}</span>${late ? '<span class="overdue-tag">Overdue</span>' : ""}</td>
    <td class="actions-cell"><div class="action-group">${buttons}${wa}</div></td>
  </tr>`;
}

function render() {
  const count = (s) => bookings.filter((b) => b.status === s).length;
  $("stat-total").textContent = bookings.length;
  $("stat-pending").textContent = count("pending");
  $("stat-approved").textContent = count("approved");
  $("stat-closed").textContent = count("rejected") + count("cancelled");
  earnings();

  const pending = count("pending"), badge = $("tab-citas-badge");
  badge.hidden = !pending;
  badge.textContent = pending;

  const od = bookings.filter(isOverdue).length;
  $("overdue-alert").hidden = !od;
  $("overdue-text").textContent = `⚠ ${od} ${od === 1 ? "appointment has passed and is still open" : "appointments have passed and are still open"}. Close them as completed, rejected or cancelled.`;

  const q = $("search-bookings").value.trim().toLowerCase(), st = $("status-filter").value, df = $("date-filter").value;
  const rows = bookings.filter((b) =>
    (st === "all" || (st === "overdue" ? isOverdue(b) : b.status === st)) &&
    inRange(b, df) &&
    (!q || [b.customer_name, b.customer_phone, b.service_name].join(" ").toLowerCase().includes(q)));
  $("loading-state").hidden = true;
  $("empty-state").hidden = rows.length > 0;
  $("bookings-table-wrap").hidden = !rows.length;
  $("bookings-body").innerHTML = rows.map(row).join("");
}

$("bookings-body").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-id]");
  if (!btn) return;
  btn.disabled = true;
  try {
    await api(`admin/bookings/${btn.dataset.id}`, { method: "PATCH", body: { status: btn.dataset.status } });
    toast("Appointment updated.");
    load();
  } catch {
    toast("Couldn't update the appointment.");
    btn.disabled = false;
  }
});

$("accepting-button").addEventListener("click", async () => {
  const btn = $("accepting-button"), next = !me.accepting;
  btn.disabled = true;
  try {
    const data = await api("admin/accepting", { method: "PATCH", body: { accepting: next } });
    me.accepting = data.accepting;
    paintAccepting();
    toast(next ? "Bookings resumed." : "Bookings paused.");
  } catch {
    toast("Couldn't change availability.");
  }
  btn.disabled = false;
});

$("overdue-view").addEventListener("click", () => {
  $("status-filter").value = "overdue";
  $("date-filter").value = "all";
  setTab("citas");
  render();
});

$("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("login-button"), m = $("login-message");
  btn.disabled = true;
  setMsg(m, "Verifying...");
  try {
    const barber = await api("login", {
      method: "POST",
      body: { username: $("username").value.trim().toLowerCase(), password: $("password").value },
    });
    await enter(barber);
    $("password").value = "";
    setMsg(m, "");
  } catch (err) {
    setMsg(m, err.message || "Couldn't sign in.", "error");
  }
  btn.disabled = false;
});

$("logout-button").addEventListener("click", async () => {
  try { await api("logout", { method: "POST" }); } catch {}
  location.reload();
});
$("refresh-button").addEventListener("click", load);
$("search-bookings").addEventListener("input", render);
$("status-filter").addEventListener("change", render);
$("date-filter").addEventListener("change", render);
$("earnings-filter").addEventListener("change", earnings);

api("session").then(enter).catch(() => {});
