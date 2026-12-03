import { D, LAST, series, dishUnits, isMarketBuy, forecastUse, stockPath } from "../lib/model.js";
import { peso, qty, sum } from "../lib/format.js";
import { dateLabel, planDates } from "../lib/operations.js";
import { cleanName } from "../lib/upload.js";

// whole pieces, and grams in steps of 5 (under 100 g), 10 (under 1 kg) or 100 g; up for an amount to prepare, down for stock counted
export function nice(v, uom, up) {
  if (!(v > 0)) return 0;
  if (uom === "pc") return up ? Math.ceil(v - 1e-9) : Math.floor(v + 1e-9);
  const step = v < 100 ? 5 : v < 1000 ? 10 : 100;
  return (up ? Math.ceil(v / step - 1e-9) : Math.floor(v / step + 1e-9)) * step;
}

export function prepRows(F) {
  const recent = dishUnits(Math.max(0, LAST - 27), LAST);
  return F.map((i) => {
    const { total, staff } = forecastUse(i.id, 0), dishNeed = total - staff;
    const path = stockPath(i.id);
    const on = Math.max(0, series(i.id).close[LAST]), usable = path.usable[0] ?? 0;
    const fresh = isMarketBuy(i.id);
    const buyNeed = fresh ? (path.mkt[0] || 0) : (path.short[0] || 0);
    const packs = buyNeed > 1e-6 && i.pack > 0 ? Math.max(i.minpacks || 1, Math.ceil(buyNeed / i.pack - 1e-9)) : 0;
    const dish = (D.dishes[i.id] || []).filter((d) => recent.get(d.id) > 0)
      .sort((a, b) => recent.get(b.id) * b.q - recent.get(a.id) * a.q)[0];
    return { i, total, dishNeed, staff, on, usable, arrival: path.del[0] || 0,
      expired: path.waste[0] || 0, short: buyNeed > 1e-6, packs, buyNeed,
      buyQty: packs * i.pack, buyCost: packs * i.pack * i.cost, dish: dish && cleanName(dish.name) };
  }).filter((r) => r.total > 0).sort((a, b) => Number(b.short) - Number(a.short) || b.total * b.i.cost - a.total * a.i.cost);
}

export function prepAction(r, historical) {
  if (r.short) return historical ? "Projected top-up" : r.fresh ? "Buy fresh" : "Top up";
  if (r.i.store === "frozen") return historical ? "Planned thaw" : "Thaw";
  return historical ? "Planned prep" : "Prep";
}

export function PrepTable({ F }) {
  const rows = prepRows(F), demandDate = D.fdates[0], dates = planDates();
  const historical = dates.historical || demandDate < dates.todayISO;
  return <section className="panel workflow-card">
    <h2>Prep for {dateLabel(demandDate)}</h2>
    <p className="note">Usable stock subtracts batches that expire before the forecast date and includes deliveries planned for that date. Confirm the delivery and allow enough time to thaw frozen items before service.</p>
    <div className="tablewrap">
      <table>
        <thead><tr><th>Ingredient</th><th>Forecast need</th><th>Snapshot stock</th><th>Available on {dateLabel(demandDate)}</th><th>Action by {dateLabel(demandDate)}</th><th>Main dish</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.i.id}>
          <td><strong>{r.i.name}</strong></td>
          <td>{qty(r.total, r.i.uom)}{r.staff > 0 && <small>{qty(r.staff, r.i.uom)} for staff meals</small>}</td>
          <td>{qty(r.on, r.i.uom)}</td>
          <td>{qty(r.usable, r.i.uom)}
            {r.expired > 0 && <small>{qty(r.expired, r.i.uom)} expires before use</small>}
            {r.arrival > 0 && <small>{qty(r.arrival, r.i.uom)} expected arrival</small>}
          </td>
          <td><strong>{prepAction(r, historical)}</strong> {qty(r.short ? r.buyNeed : r.total, r.i.uom)}
            {r.short && r.packs > 0 && <small>{r.packs} {r.packs === 1 ? "pack" : "packs"} · {peso(r.buyCost, 2)}</small>}</td>
          <td>{r.dish || "—"}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <p className="note">No ingredient use forecast for this date.</p>}
  </section>;
}
