import { useState } from "react";
import { D, M, LAST, BYID, win, fd, series, wasteIn, firstArrival, stockPath } from "../lib/model.js";
import { num, qty, sum } from "../lib/format.js";
import { useApp } from "../AppContext.js";
import { downloadCsv } from "../lib/actions.js";
import { addDays, dateLabel, inventoryExceptions, planDates } from "../lib/operations.js";
import { prepAction, prepRows } from "./PrepPanel.jsx";

const REPORTS = [
  ["Operational", [["orders", "Purchasing plan"], ["prep", "Daily prep list"], ["stock", "Stock status"],
    ["forecast", "Forecast, next 14 days"], ["prices", "Supplier price list"]]],
  ["Historical", [["waste", "Waste and expiry"], ["sales", "Sales summary"], ["use", "Ingredient use and staff meals"]]],
];

function buildReport(id, F, S) {
  const dates = planDates(), w = win(S);
  const period = `${fd(w.a, true)} to ${fd(w.b, true)}`;
  const planScope = `${dates.label} · ${dates.scope} · Plan ${dates.version}`;
  const scope = (text) => `${text} · All ingredients`;
  switch (id) {
    case "orders":
      return [scope(planScope), ["Supplier", "Ingredient", "Packs", "Order date", "Expected arrival", "Estimated cost (PHP)"],
        D.plan.filter((p) => p.qty > 0).sort((a, b) => a.week - b.week || BYID[a.ing].supname.localeCompare(BYID[b.ing].supname)).map((p) => [
          BYID[p.ing].supname, BYID[p.ing].name, p.rule === "daily market buy" ? "Daily market buy" : p.packs,
          addDays(dates.start, (p.week - 1) * 7), firstArrival(p.ing, p.week) || "", p.cost])];
    case "prep": {
      const deadline = D.fdates[0], historical = dates.historical || deadline < dates.todayISO;
      return [scope(`${planScope} · Prep deadline ${dateLabel(deadline)}`), ["Deadline", "Action", "Ingredient", "Quantity", "Unit"],
        prepRows(F).map((r) => [deadline, prepAction(r, historical), r.i.name, Math.round((r.short ? r.buyNeed : r.total) * 100) / 100, r.i.uom])];
    }
    case "waste": {
      const records = wasteIn(new Set(F.map((i) => i.id)), w.a, w.b);
      const groups = new Map();
      for (const rec of records) {
        const i = BYID[rec[1]], reason = D.reasons[rec[4]] || "";
        const type = /expir/i.test(reason) ? "Expiry" : /spoil/i.test(reason) ? "Spoilage" : reason.replace(/_/g, " ") || "Unspecified";
        const key = i.id + "/" + type;
        const item = groups.get(key) || { i, type, amount: 0, cost: 0 };
        item.amount += rec[3]; item.cost += rec[2];
        groups.set(key, item);
      }
      return [scope(period), ["Ingredient", "Type", "Quantity", "Unit", "Cost (PHP)"],
        [...groups.values()].sort((a, b) => b.cost - a.cost).map(({ i, type, amount, cost }) => [i.name, type, +amount.toFixed(2), i.uom, +cost.toFixed(2)])];
    }
    case "stock": {
      const exceptions = inventoryExceptions(F);
      return [scope(planScope), ["Ingredient", "Usable stock on first forecast day", "Unit", "Risk", "Projected risk date"],
        F.map((i) => {
          const risk = exceptions.find((r) => r.i.id === i.id);
          return [i.name, +(stockPath(i.id).usable[0] || 0).toFixed(2), i.uom, risk?.type || "No projected exception", risk?.date || ""];
        })];
    }
    case "sales": {
      const categories = new Map();
      for (const [day, cat, , net, , lines] of D.sales) {
        if (day < w.a || day > w.b) continue;
        const summary = categories.get(cat) || { net: 0, lines: 0 };
        summary.net += net; summary.lines += lines || 0;
        categories.set(cat, summary);
      }
      return [`${period} · All menu categories and channels`, ["Category", "Net sales (PHP)", "Order lines"],
        [...categories].sort((a, b) => b[1].net - a[1].net).map(([cat, s]) => [D.cats[cat], +s.net.toFixed(2), s.lines])];
    }
    case "forecast": {
      const days = D.fdates.slice(0, 14), window = `${dateLabel(days[0])} to ${dateLabel(days.at(-1))}`;
      return [scope(`${planScope} · Forecast ${window}`), ["Ingredient", "Expected use", "Unit", "Forecast period"],
        F.map((i) => [i.name, +sum(D.fcRaw[i.id].y.slice(0, days.length)).toFixed(2), i.uom, window])];
    }
    case "use":
      return [scope(period), ["Ingredient", "Menu use", "Staff meals or other use", "Unit"], F.map((i) => {
        const use = series(i.id), total = sum(use.use.slice(w.a, w.b + 1)), other = sum(use.off.slice(w.a, w.b + 1));
        return [i.name, +Math.max(0, total - other).toFixed(2), +other.toFixed(2), i.uom];
      })];
    default:
      return [scope(`Supplier catalogue · Inventory ${dateLabel(M.asof)}`), ["Supplier", "Ingredient", "Pack size", "Price per pack (PHP)"],
        [...F].sort((a, b) => a.supname.localeCompare(b.supname) || a.name.localeCompare(b.name))
          .map((i) => [i.supname, i.name, qty(i.pack, i.uom), +(i.pack * i.cost).toFixed(2)])];
  }
}

function printReport(title, headers, rows, scope, toast) {
  const area = document.getElementById("printarea");
  if (!area) return;
  const esc = (v) => String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  area.innerHTML = `<h2>${esc(title)}</h2><p>${esc(scope)}</p><table><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${esc(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
  document.body.classList.add("printmode");
  const done = () => document.body.classList.remove("printmode");
  window.addEventListener("afterprint", done, { once: true });
  try { window.print(); } catch { window.removeEventListener("afterprint", done); done(); toast("Printing is not available here."); }
}

export function ReportsPage({ F }) {
  const { S, set, toast } = useApp();
  const [showAll, setShowAll] = useState(false);
  const [id, title] = REPORTS.flatMap(([, options]) => options).find(([key]) => key === S.report) || REPORTS[0][1][0];
  const [scope, headers, rows] = buildReport(id, F, S);
  const reportScope = `${scope} · ${num(rows.length)} rows`;
  return <section className="panel workflow-card">
    <label className="workflow-field">Report <select aria-label="Report" value={id} onChange={(e) => { set({ report: e.target.value }); setShowAll(false); }}>
      {REPORTS.map(([group, reports]) => <optgroup key={group} label={group}>
        {reports.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
      </optgroup>)}
    </select></label>
    <h2>{title}</h2>
    <p className="note">{reportScope}</p>
    <div className="tablewrap"><table>
      <thead><tr>{headers.map((header) => <th key={header}>{header}</th>)}</tr></thead>
      <tbody>{(showAll ? rows : rows.slice(0, 12)).map((row, index) => <tr key={index}>{row.map((value, column) => <td key={column}>{value}</td>)}</tr>)}</tbody>
    </table></div>
    {!rows.length && <p className="note">No records match this period.</p>}
    {rows.length > 12 && <button className="linkbtn" onClick={() => setShowAll(!showAll)}>{showAll ? "Show first 12 rows" : `Show all ${num(rows.length)} rows`}</button>}
    <div className="workflow-field noprint">
      <button className="btn pri" onClick={() => downloadCsv(`makisushi_${id}.csv`, [[...headers, "Report scope"], ...rows.map((row) => [...row, reportScope])], toast)}>Download CSV</button>
      <button className="btn" onClick={() => printReport(title, headers, rows, reportScope, toast)}>Print / Save as PDF</button>
    </div>
  </section>;
}
