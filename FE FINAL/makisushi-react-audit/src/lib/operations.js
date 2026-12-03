import { BYID, D, M, LAST, fd, dateOf, idxOf, stockPath } from "./model.js";

const DAY = 864e5;
export const addDays = (date, days) => new Date(Date.parse(date) + days * DAY).toISOString().slice(0, 10);
export const dateLabel = (date) => date ? fd(idxOf(date), true) : "Unavailable";

export function planDates(now = new Date()) {
  const local = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const localPart = (name) => local.find(({ type }) => type === name).value;
  const todayISO = [localPart("year"), localPart("month"), localPart("day")].join("-");
  const snapshot = M.asof, start = D.opt.plan_start || M.plan_start;
  const end = addDays(start, (D.opt.horizon || M.horizon_weeks || 2) * 7 - 1);
  const age = idxOf(todayISO) - LAST;
  const snapshotStale = age > 2 || age < 0;
  const historical = snapshotStale || todayISO > end || start !== D.fdates[0] || D.fdates[0] !== addDays(snapshot, 1);
  const generated = D.opt.generated_at ? new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", dateStyle: "medium" }).format(new Date(D.opt.generated_at)) : "Unavailable";
  const version = D.planRuns.find((run) => run.id === D.opt.run_id)?.stored_id ?? D.opt.run_id;
  return {
    todayISO, snapshotStale, historical, start, end, version,
    label: historical ? "Historical plan" : "Inventory and purchasing plan",
    scope: `Inventory ${dateLabel(snapshot)} · Plan ${version} · Generated ${generated} · ${dateLabel(start)} to ${dateLabel(end)}`,
  };
}

export function supplierOrders(F) {
  const ids = new Set(F.map((i) => i.id));
  const { start, todayISO } = planDates(), groups = new Map();
  const arrivals = new Map();
  for (const [id, week, , arrival] of D.deliveries) {
    const key = `${id}-${week}`, existing = arrivals.get(key);
    if (!existing || arrival < existing) arrivals.set(key, arrival);
  }
  for (const p of D.plan) {
    if (!ids.has(p.ing) || p.qty <= 0 || p.rule === "daily market buy") continue;
    const i = BYID[p.ing], order = addDays(start, (p.week - 1) * 7);
    const key = `${i.sup}-${p.week}`, arrival = arrivals.get(`${p.ing}-${p.week}`);
    const g = groups.get(key) || { supplier: i, week: p.week, order, arrival, rows: [], cost: 0, packs: 0 };
    g.rows.push({ i, p });
    g.cost += p.cost;
    g.packs += p.packs;
    if (arrival && (!g.arrival || arrival < g.arrival)) g.arrival = arrival;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) =>
    (a.order < todayISO) - (b.order < todayISO) || a.order.localeCompare(b.order)
    || (a.arrival || a.order).localeCompare(b.arrival || b.order) || b.cost - a.cost);
}

export function inventoryExceptions(F) {
  return F.flatMap((i) => {
    const path = stockPath(i.id);
    const shortage = path.short.findIndex((amount) => amount > 1e-6);
    const arrival = path.del.findIndex((amount) => amount > 0);
    const expiry = path.waste.findIndex((amount) => amount > 1e-6);
    const expired = expiry >= 0 ? path.expired[expiry] : [];
    const items = [];
    if (shortage >= 0) items.push({ i, date: D.fdates[shortage], amount: path.short[shortage], type: "Projected shortage", arrival: D.fdates[arrival] });
    if (expired.length) {
      const firstExpiry = Math.min(...expired.map((b) => b.exp));
      const date = dateOf(firstExpiry).toISOString().slice(0, 10);
      const amount = expired.reduce((total, b) => total + (b.exp === firstExpiry ? b.q : 0), 0);
      items.push({ i, date, amount, type: "Projected expiry", arrival: D.fdates[arrival] });
    }
    return items;
  }).sort((a, b) => a.date.localeCompare(b.date) || Number(b.type === "Projected shortage") - Number(a.type === "Projected shortage") || b.amount * b.i.cost - a.amount * a.i.cost);
}
