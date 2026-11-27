const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const STEP = 30; // minutos entre horarios
const KEY = "noir_my_bookings";
let services = [], barbersList = [];

const msg = (x, state = "info") => { $("booking-message").textContent = x; $("booking-message").dataset.state = state; };
const myMsg = (x, state = "info") => { $("my-message").textContent = x; $("my-message").dataset.state = state; };
const hint = (x) => { $("availability-hint").textContent = x; };
const fill = (id, items, placeholder, label) => {
  const el = $(id);
  el.innerHTML = "";
  el.add(new Option(placeholder, ""));
  items.forEach((i) => el.add(new Option(label(i), i.id)));
  el.disabled = false;
};
const mine = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveMine = (id) => { try { localStorage.setItem(KEY, JSON.stringify([...new Set([id, ...mine()])].slice(0, 20))); } catch {} };
const calHtml = (name, start, min, cls = "button button-outline") =>
  `<a class="${cls}" download="appointment.ics" href="${icsLink(`${name} - ${BUSINESS.name}`, start, min)}">${t("add_cal")}</a>`;

// Textos que dependen del modo (confirmación inmediata o manual) y del idioma
function paint() {
  const a = BUSINESS.autoApprove ? "auto" : "manual";
  $("book-desc").dataset.i18n = "book_desc_" + a;
  $("note-title").dataset.i18n = "note_title_" + a;
  $("note-text").dataset.i18n = "note_text_" + a;
  $("submit-button").dataset.i18n = "submit_" + a;
  applyI18n();
  $("addr-text").textContent = BUSINESS.address;
  $("addr-text-2").textContent = BUSINESS.address;
  $("hours-text").textContent = BUSINESS.hours[LANG] || BUSINESS.hours.en;
  $("maps-link").href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(BUSINESS.address);
  const p = String(BUSINESS.phone || "");
  $("sms-link").href = "sms:" + p;
  $("sms-item").hidden = !p;
  $("current-year").textContent = new Date().getFullYear();
}

function updateSummary() {
  const s = services.find((x) => x.id == $("service").value);
  $("summary-service").textContent = s ? s.name : t("not_selected");
  $("summary-duration").textContent = s ? `${s.duration_min} ${t("min")}` : "—";
  $("summary-price").textContent = s ? money(s.price) : "—";
  $("service-details").textContent = s ? s.description || "" : "";
}

async function loadSlots() {
  updateSummary();
  const s = services.find((x) => x.id == $("service").value);
  const barber = $("barber").value, day = $("date").value, sel = $("time"), prev = sel.value;
  sel.innerHTML = ""; sel.disabled = true;
  if (!s || !barber || !day) {
    sel.add(new Option(t("opt_pick_first"), ""));
    return hint(t("hint_pick"));
  }
  const daySchedule = barbersList.find((x) => x.id == barber)?.schedule?.[String(dowOf(day))];
  if (!daySchedule) {
    sel.add(new Option(t("opt_none"), ""));
    return hint(t("hint_closed_day"));
  }
  const [oh, om] = daySchedule.open.split(":").map(Number), [ch, cm] = daySchedule.close.split(":").map(Number);
  const OPEN = oh * 60 + om, CLOSE = ch * 60 + cm;

  hint(t("hint_checking"));
  let data;
  try {
    data = await api(`slots?${new URLSearchParams({ barber, day })}`);
  } catch {
    sel.add(new Option(t("opt_err"), ""));
    return hint(t("hint_err"));
  }
  const taken = data.map((r) => [+new Date(r.starts_at), +new Date(r.starts_at) + r.duration_min * 60000]);
  const free = [];
  for (let m = OPEN; m + s.duration_min <= CLOSE; m += STEP) {
    const hm = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const start = +new Date(zonedISO(day, hm)), end = start + s.duration_min * 60000;
    if (start > Date.now() && !taken.some(([a, b]) => start < b && end > a)) free.push(hm);
  }
  sel.add(new Option(free.length ? t("sel_time") : t("opt_none"), ""));
  free.forEach((h) => sel.add(new Option(fmt12(h), h)));
  sel.disabled = !free.length;
  if (free.includes(prev)) sel.value = prev;
  hint(free.length ? t("hint_n", { n: free.length }) : t("hint_none"));
}

async function loadMine() {
  const ids = mine(), sec = $("mis-citas");
  if (!ids.length) { sec.hidden = true; return; }
  let data;
  try { data = await api(`my-bookings?ids=${ids.join(",")}`); } catch { sec.hidden = true; return; }
  if (!data.length) { sec.hidden = true; return; }
  sec.hidden = false;
  $("my-bookings-list").innerHTML = data.map((b) => {
    const upcoming = ["pending", "approved"].includes(b.status) && new Date(b.starts_at) > new Date();
    return `<div class="my-booking">
      <div>
        <strong>${esc(b.service_name)}</strong> ${t("with")} ${esc(b.barber_name)}
        <span>${fmtDate(b.starts_at)} · ${fmtTime(b.starts_at)}</span>
      </div>
      <span class="my-status status-${esc(b.status)}">${esc(t("status_" + b.status))}</span>
      ${upcoming ? calHtml(b.service_name, b.starts_at, b.duration_min) : ""}
      ${upcoming ? `<button class="button button-outline" type="button" data-cancel="${esc(b.id)}">${t("cancel")}</button>` : ""}
    </div>`;
  }).join("");
}

function renderServices() {
  $("services-list").innerHTML = services.map((x) => `
    <article class="service-card">
      <h3>${esc(x.name)}</h3>
      <p class="service-description">${esc(x.description)}</p>
      <div class="service-meta">
        <span class="service-price">${money(x.price)}</span>
        <span class="service-duration">${x.duration_min} ${t("min")}</span>
      </div>
      <button class="service-action" type="button" data-id="${x.id}">${t("svc_book")}</button>
    </article>`).join("");
}
function renderSelects() {
  const sv = $("service").value, bv = $("barber").value;
  fill("service", services, t("sel_service"), (x) => `${x.name} — ${money(x.price)}`);
  fill("barber", barbersList, t("sel_barber"), (x) => x.name);
  $("service").value = sv; $("barber").value = bv;
}

async function init() {
  await loadBusiness();
  paint();
  $("date").min = dayInTZ(Date.now());
  try {
    [services, barbersList] = await Promise.all([api("services"), api("barbers")]);
  } catch {
    $("services-list").innerHTML = "";
    $("services-error").textContent = t("services_err");
    return;
  }
  renderServices();
  renderSelects();
  loadMine();
}

$("services-list").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-id]");
  if (!btn) return;
  $("service").value = btn.dataset.id;
  loadSlots().then(syncButton);
  $("reservar").scrollIntoView();
});

$("my-bookings-list").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-cancel]");
  if (!btn || !confirm(t("confirm_cancel"))) return;
  btn.disabled = true;
  try {
    await api(`bookings/${btn.dataset.cancel}/cancel`, { method: "POST" });
    myMsg(t("cancel_ok"), "success");
  } catch {
    myMsg(t("cancel_err"), "error");
  }
  await loadMine();
  await loadSlots();
});

["service", "barber", "date"].forEach((id) => $(id).addEventListener("change", loadSlots));
const form = $("booking-form");
const syncButton = () => { $("submit-button").disabled = !form.checkValidity(); };
form.addEventListener("input", syncButton);
form.addEventListener("change", syncButton);
$("customer-phone").addEventListener("blur", (e) => { e.target.value = fmtPhone(e.target.value); syncButton(); });

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  $("submit-button").disabled = true;
  $("cal-link").innerHTML = "";
  msg(t("sending"));
  const start = zonedISO($("date").value, $("time").value), s = services.find((x) => x.id == $("service").value);
  try {
    const data = await api("bookings", {
      method: "POST",
      body: {
        barber: $("barber").value,
        service: Number($("service").value),
        start,
        name: $("customer-name").value,
        phone: $("customer-phone").value,
        sms: $("sms-consent").checked,
      },
    });
    saveMine(data.id);
    form.reset();
    await loadSlots();
    await loadMine();
    msg(t(data.status === "approved" ? "ok_auto" : "ok_manual"), "success");
    $("cal-link").innerHTML = calHtml(s.name, start, s.duration_min);
  } catch (err) {
    msg(err.message?.includes("taken") ? t("err_taken") : err.message?.includes("closed") ? t("err_closed") : t("err_generic"), "error");
    await loadSlots();
  }
  syncButton();
});

document.addEventListener("langchange", () => {
  paint();
  renderServices();
  renderSelects();
  loadSlots().then(syncButton);
  loadMine();
});

applyI18n();
init();
