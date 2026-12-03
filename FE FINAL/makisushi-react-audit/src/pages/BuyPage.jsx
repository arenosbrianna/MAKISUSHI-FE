// Purchasing: the supplier order sheet for this week and next (with the budget and the owner priority),
// and the suppliers and prices behind it.
import { useState } from "react";
import { D, M, BYID, fiso, fd, idxOf, wk, isWalkin, levelLabel, levelBacktest } from "../lib/model.js";
import { peso, kpeso, num, pct, qty, sum, packQty } from "../lib/format.js";
import { BulletBar, Chip, Info, NoteTip } from "../components/ui.jsx";
import { ComboChart, HBars } from "../components/Charts.jsx";
import { PrepTable } from "./PrepPanel.jsx";
import { addDays, dateLabel, planDates, supplierOrders } from "../lib/operations.js";
import { OrderSummary } from "./TodayPage.jsx";
import { tabOf, PRIORITIES } from "../lib/constants.js";
import { useApp } from "../AppContext.js";
import { copyText } from "../lib/actions.js";
import { supplierMessages } from "../lib/messages.js";

// "Done x of y": which orders have been placed, remembered in this browser (the Tracking page records what was really ordered)
const orderKey = (p) => `makisushi.ordered.${D.opt.run_id}.${M.plan_start}.${p.ing}.${p.week}`;
export function readDone(p) {
  try {
    const saved = localStorage.getItem(orderKey(p));
    if (saved !== null) return saved === "1";
    return D.opt.run_id === D.defaultRun && localStorage.getItem(`makisushi.ordered.${M.plan_start}.${p.ing}.${p.week}`) === "1";
  } catch (e) { return false; }
}
const monthName = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7) - 1, 1)).toLocaleString("en", { month: "long", timeZone: "UTC" });
// a supplier that was late on more than 1 order in 10 over the past year
const lateNote = (sup) => {
  const r = (D.suppliers || []).find((s) => String(s.sup) === String(sup));
  return r && r.onTime < 0.9 ? ` · ${Math.round(r.onTime * 100)}% on time` : "";
};

// the price list, grouped by supplier
export function PriceList({ F, exp }) {
  const per = (i) => (i.uom === "g" ? [i.cost * 1000, "kg"] : i.uom === "ml" ? [i.cost * 1000, "litre"] : [i.cost, i.uom === "pc" ? "piece" : i.uom]);
  const groups = {};
  F.forEach((i) => { (groups[i.sup] || (groups[i.sup] = { s: i, rows: [] })).rows.push(i); });
  const expRows = [["Supplier", "Contact", "Ingredient", "Pack", "Price per pack (PHP)", "Price per unit (PHP)", "Unit", "Minimum order (packs)", "Delivery"]];
  const sorted = Object.values(groups).sort((a, b) => (a.s.supname < b.s.supname ? -1 : 1));
  const body = sorted.map((g) => {
    const walk = isWalkin(g.s), wait = (i) => (walk ? "Walk-in" : i.lead === 0 ? "Same day" : i.lead + (i.lead === 1 ? " day" : " days") + " after ordering");
    const rows = g.rows.sort((a, b) => (a.name < b.name ? -1 : 1));
    return (
      <tbody key={g.s.sup}>
        <tr className="sup"><td colSpan={6}><div className="suphead"><span><b>{g.s.supname}</b> · {walk ? "walk-in grocery" : g.s.contact}
          <small>{g.rows.length} {g.rows.length === 1 ? "item" : "items"}{walk ? "" : " · delivers " + (g.s.interval === 1 ? "every day" : "every " + g.s.interval + " days")}</small></span></div></td></tr>
        {rows.map((i) => {
          const [pu, un] = per(i), pp = i.cost * i.pack;
          expRows.push([g.s.supname, g.s.contact, i.name, packQty(i.pack, i.uom), Math.round(pp * 100) / 100, Math.round(pu * 100) / 100, un, i.minpacks, wait(i)]);
          return (
            <tr key={i.id}>
              <td><b>{i.name}</b><small>{i.store}</small></td>
              <td>{packQty(i.pack, i.uom)}</td>
              <td className="n"><b>{peso(pp, pp < 100 ? 2 : 0)}</b></td>
              <td className="n">{peso(pu, pu < 100 ? 2 : 0)} <small>per {un}</small></td>
              <td className="n">{i.minpacks} {i.minpacks === 1 ? "pack" : "packs"}</td>
              <td>{wait(i)}</td>
            </tr>
          );
        })}
      </tbody>
    );
  });
  exp.current.prices = expRows;
  return (
    <div className="panel c12">
      <div className="ph">
        <h2>Price list</h2>
        <Info t="The price of each ingredient and how it is sold. The plan costs every order with it." />
        <button className="linkbtn noprint" style={{ margin: 0 }} onClick={() => exp.current.onExport("prices")}>Export</button>
      </div>
      <div className="tablewrap">
        <table>
          <thead><tr><th>Ingredient</th><th>Sold as</th><th className="n">Price per pack</th><th className="n">Price per unit</th><th className="n">Minimum order</th><th>Delivery</th></tr></thead>
          {body.length ? body : <tbody><tr><td colSpan={6} className="empty">No ingredients match these filters.</td></tr></tbody>}
        </table>
      </div>
      <NoteTip t="If a supplier changes a price, update it so the plan and the budget stay correct." />
    </div>
  );
}

// the budget the spend is compared against: Low, Base (the plan's own) or High
function BudgetSeg({ S, set }) {
  return (
    <div className="seg noprint" id="budseg">
      {Object.keys(M.budget).map((k) => <button key={k} aria-pressed={S.scen === k} title={k + " budget " + peso(M.budget[k]) + " a month"} onClick={() => set({ scen: k })}>{k}</button>)}
    </div>
  );
}

// the 14 days the purchase plan covers (the plan looks two weeks ahead and is re-solved every week)
const planEnd = () => idxOf(M.plan_start) + 13;
function WeekSeg({ S, set }) {
  return (
    <div className="seg noprint" id="weekseg">
      <button aria-pressed={S.week === 0} onClick={() => set({ week: 0 })}>14 days · {fiso(M.plan_start)} to {fd(planEnd())}</button>
      <button aria-pressed={S.week === 1} onClick={() => set({ week: 1 })}>Week of {dateLabel(M.plan_start)}</button>
      <button aria-pressed={S.week === 2} onClick={() => set({ week: 2 })}>Week of {dateLabel(addDays(M.plan_start, 7))}</button>
    </div>
  );
}

// The whole 14-day plan in one table: packs for each week, the quantity and the cost.
// Orders are placed and ticked off week by week, in the "This week" and "Next week" views.
// the value of the orders by supplier, as a ring with each supplier's share
function SupplierDonut({ F, weeks, title }) {
  const ids = new Set(F.map((i) => i.id)), by = {};
  D.plan.filter((p) => weeks.includes(p.week) && ids.has(p.ing) && p.cost > 0 && BYID[p.ing]).forEach((p) => { const n = BYID[p.ing].supname || "Other"; by[n] = (by[n] || 0) + p.cost; });
  const e = Object.entries(by).sort((x, y) => y[1] - x[1]), top = e.slice(0, 5), rest = sum(e.slice(5).map((x) => x[1]));
  if (rest > 0) top.push(["Other", rest]);
  if (!top.length) return null;
  const tot = sum(e.map((x) => x[1])) || 1;
  return <><div className="sub" style={{ marginTop: 10 }}>{title} · {kpeso(tot)}</div><HBars fill items={top.map(([n, v]) => [n, v])} fmt={(v) => kpeso(v) + " · " + (v / tot * 100).toFixed(0) + "%"} axis={kpeso} labelWidth={110} label={title} /></>;
}

function FourteenDayPlan({ F, S, set, exp }) {
  const idset = new Set(F.map((i) => i.id)), cmpBud = M.budget[S.scen], bc = D.opt.budget_check;
  const lines = {};
  D.plan.filter((p) => idset.has(p.ing) && BYID[p.ing]).forEach((p) => { (lines[p.ing] || (lines[p.ing] = { i: BYID[p.ing], w: {} })).w[p.week] = p; });
  const all = Object.values(lines);
  const cost = (l) => sum([1, 2].map((k) => (l.w[k] ? l.w[k].cost : 0))), qtyOf = (l) => sum([1, 2].map((k) => (l.w[k] ? l.w[k].qty : 0)));
  const packsOf = (l) => sum([1, 2].map((k) => (l.w[k] ? l.w[k].packs : 0)));
  const isDaily = (l) => !!(l.w[1] && l.w[1].rule === "daily market buy");
  const groups = {};
  all.forEach((l) => { (groups[l.i.sup] || (groups[l.i.sup] = { sup: l.i, rows: [] })).rows.push(l); });
  const total = sum(all.map(cost)), nPacks = sum(all.filter((l) => !isDaily(l)).map(packsOf));
  const ordered = all.filter((l) => qtyOf(l) > 0), hiddenN = all.length - ordered.length;
  const expRows = [["Supplier", "Ingredient", "Packs, week 1", "Packs, week 2", "Quantity", "Unit", "Cost (PHP)"]];
  const body = Object.values(groups).sort((a, b) => sum(b.rows.map(cost)) - sum(a.rows.map(cost))).map((g) => {
    const rows = (S.allrows ? g.rows : g.rows.filter((l) => qtyOf(l) > 0)).sort((a, b) => cost(b) - cost(a));
    if (!rows.length) return null;
    const walk = isWalkin(g.sup);
    return (
      <tbody key={g.sup.sup}>
        <tr className="sup"><td colSpan={5}><div className="suphead"><span><b>{g.sup.supname}</b> · {walk ? "walk-in grocery" : g.sup.contact}
          <small>{peso(sum(g.rows.map(cost)))} · {g.sup.lead === 0 || walk ? "same day" : g.sup.lead + " d lead"}{lateNote(g.sup.sup)}</small></span></div></td></tr>
        {rows.map((l) => {
          const i = l.i, daily = isDaily(l), q = qtyOf(l);
          expRows.push([g.sup.supname, i.name, daily ? "" : (l.w[1] ? l.w[1].packs : 0), daily ? "" : (l.w[2] ? l.w[2].packs : 0), Math.round(q), i.uom, Math.round(cost(l))]);
          return (
            <tr key={i.id} className={q > 0 ? "" : "mute"}>
              <td><b>{i.name}</b><small>{i.store}</small></td>
              <td className="n">{daily ? <span className="chip good">Buy fresh each day</span> : q > 0 ? (l.w[1] ? l.w[1].packs : 0) : "–"}</td>
              <td className="n">{daily ? "" : q > 0 ? (l.w[2] ? l.w[2].packs : 0) : "–"}</td>
              <td className="n">{q > 0 ? qty(q, i.uom) : <span className="chip flat">No order needed</span>}{q > 0 && !daily ? <small>{packQty(i.pack, i.uom)} per pack</small> : null}</td>
              <td className="n"><b>{q > 0 ? peso(cost(l)) : "–"}</b></td>
            </tr>
          );
        })}
      </tbody>
    );
  }).filter(Boolean);
  exp.current.plan14 = [...expRows, ["Total", "", "", "", "", "", Math.round(total)]];
  const bud14 = 2 * wk(cmpBud);   // two weeks of the weekly budget (the monthly budget x 12 / 52, to the nearest ₱100), as on the Overview
  return (
    <div className="grid canvas">
      <div className="panel c8" id="p-order14">
        <div className="ph">
          <h2>Purchase plan · 14 days</h2>
          <WeekSeg S={S} set={set} />
        </div>
        <div className="tablewrap">
          <table>
            <thead><tr><th>Ingredient</th><th className="n">Packs, week 1</th><th className="n">Packs, week 2</th><th className="n">Quantity</th><th className="n">Purchase value</th></tr></thead>
            {body.length ? <>{body}<tbody><tr className="hl"><td><b>Total</b></td><td className="n" colSpan={2}><b>{num(nPacks)} packs</b></td><td className="n">{ordered.length} ingredients</td><td className="n"><b>{peso(total)}</b></td></tr></tbody></> : <tbody><tr><td colSpan={5} className="empty">No ingredients match these filters.</td></tr></tbody>}
          </table>
        </div>
        {hiddenN || S.allrows ? <button className="linkbtn noprint" onClick={() => set({ allrows: !S.allrows })}>{S.allrows ? "Show only ingredients to order" : "Show " + hiddenN + " with no order needed"}</button> : null}
        <NoteTip t={'The plan covers 14 days. Select a dated week to see its supplier order sheet.'} />
      </div>
      <div className="panel c4">
        <div className="ph"><h2>Budget</h2><BudgetSeg S={S} set={set} /><Info t="The switch changes the budget the bars compare against, not the orders." /></div>
        <BulletBar value={total} target={bud14} big={peso(total)} sub={"14-day plan vs 14-day budget " + peso(bud14)} fmt={kpeso} />
        {bc && <BulletBar value={bc.month_total_php} target={cmpBud} big={peso(bc.month_total_php)} sub={monthName(bc.month) + " spend and plan week 1 vs monthly budget " + peso(cmpBud)} fmt={kpeso} />}
        <SupplierDonut F={F} weeks={[1, 2]} title="Spend by supplier, 14 days" />
        {bc && <div className="note">{peso(cmpBud - bc.month_total_php) + " left in " + monthName(bc.month)}</div>}
        <NoteTip t="This month's purchases, market buys and planned orders all count." />
      </div>
    </div>
  );
}

const PRIO_RUN = (key) => key === "bal" ? D.defaultRun : key === "min" ? "min_spoilage" : "max_availability";

// What each service level from 80% to 99% would have changed over the past year, and the switch that loads that level's
// 14-day plan from the warehouse. A higher level runs out less but wastes more; up to 88% it wastes less than before.
function ServiceLevelPanel({ set }) {
  const [preview, setPreview] = useState(null);
  const SL = D.serviceLevels, runs = (D.planRuns || []).filter((r) => !r.owner);
  if (!SL || runs.length < 2) return null;
  const H = SL.historical, cur = D.opt.run_id, owner = D.opt.owner;
  const rows = runs.map((r) => ({ run: r, bt: levelBacktest(r.level) })).filter((r) => r.bt);
  if (!rows.length) return null;
  const previewId = preview ?? cur;
  const selIdx = Math.max(0, rows.findIndex((r) => r.run.id === previewId));
  const now = rows[selIdx], showOwner = owner && preview === null && D.opt.bt;
  const bt = showOwner ? D.opt.bt : now.bt, lbl = levelLabel(showOwner ? D.opt.service : now.run.level);
  const within = bt.expiry <= H.expiry;
  const x = rows.map((r) => levelLabel(r.run.level));
  const shown = rows.filter((r, k) => k === selIdx || [0.8, 0.84, 0.88, 0.9, 0.94, 0.98, 0.99].some((l) => Math.abs(r.run.level - l) < 1e-9));
  const barCol = (v, k, over) => (k === selIdx && !owner ? "var(--accent)" : over ? "#CC7A2E" : "#6B85C9");
  const firstOver = rows.find((r) => r.bt.expiry > H.expiry);
  return (
    <>
      <div className="panel c5">
        <div className="ph"><h2>What each service level changes</h2>
          <Info t={"Each level replayed on the past year (" + SL.period + "), against historical ordering. Select a level to preview the trade-offs."} /></div>
        <div className="tablewrap fitc">
          <table>
            <thead><tr><th>Level</th><th className="n">Stockouts</th><th className="n">Waste in a year</th><th className="n">Net cost</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.run.id} className={"click" + (r.run.id === cur ? " sel" : "")} >
                  <td><button className="linkbtn" onClick={() => setPreview(r.run.id)}>{levelLabel(r.run.level)}</button></td>
                  <td className="n">{num(r.bt.episodes)}</td>
                  <td className={"n " + (r.bt.expiry <= H.expiry ? "" : "t-bad")}>{peso(r.bt.expiry)}</td>
                  <td className="n">{peso(r.bt.net_cost)}</td>
                </tr>
              ))}
              <tr><td><b>Before</b></td><td className="n">{num(H.episodes)}</td><td className="n">{peso(H.expiry)}</td><td className="n">{peso(H.net_cost)}</td></tr>
            </tbody>
          </table>
        </div>
      </div>
      <div className="panel c7 whatif">
        <div className="ph"><h2>Service level</h2></div>
        <label className="wi-l"><b>{lbl}</b>{preview !== null && <small> · Scenario preview</small>}{owner ? <small> · owner priority loaded</small> : null}</label>
        <input id="selLevel" className="wi-range" type="range" min={0} max={rows.length - 1} step={1} value={selIdx}
          onChange={(e) => setPreview(rows[+e.target.value].run.id)} aria-label="Service level to preview" />
        {preview != null && <button className="btn pri" onClick={() => { set({ planRun: now.run.id }); setPreview(null); }}>Use {levelLabel(now.run.level)} plan</button>}
        <div className="wi-ends"><span>{levelLabel(rows[0].run.level)}</span><span>{levelLabel(rows[rows.length - 1].run.level)}</span></div>
        <div className="wi-verdict"><Chip cls={within ? "good" : "warn"}>{within ? "Less waste than before" : "More waste than before"}</Chip></div>
        <dl className="facts">
          <dt>Stockouts</dt><dd><b>{num(bt.episodes)}</b> <small>before {num(H.episodes)}</small></dd>
          <dt>Waste in a year</dt><dd><b>{peso(bt.expiry)}</b> <small>before {peso(H.expiry)}</small></dd>
          <dt>Fill rate</dt><dd><b>{pct(bt.fill, 1)}</b> <small>before {pct(H.fill, 1)}</small></dd>
          <dt>14-day order value</dt><dd><b>{peso(showOwner ? D.opt.purchase_php : now.run.purchase_php)}</b> <small>{num(sum((showOwner ? D.plan : now.run.plan).map((p) => p.packs)))} packs</small></dd>
        </dl>
      </div>
      <div className="panel c6">
        <div className="ph"><h2>Stockout episodes</h2><Info t="Stockouts each level would have had over the past year. The dark bar is loaded." /></div>
        <ComboChart x={x} h={200} yfmt={num} bars={[{ vals: rows.map((r) => r.bt.episodes), colors: rows.map((r, k) => barCol(r.bt.episodes, k, false)), name: "Stockout episodes", fmt: num }]}
          refs={[{ y: H.episodes, label: "", color: "var(--bad)" }]} />
        <div className="legend"><span><i style={{ background: "var(--bad)" }} />Before: {num(H.episodes)} episodes</span></div>
      </div>
      <div className="panel c6">
        <div className="ph"><h2>Waste in a year</h2>{firstOver && <Chip cls="warn">More waste than before from {levelLabel(firstOver.run.level)}</Chip>}<Info t="Waste each level would have had over the past year. Orange bars waste more than before." /></div>
        <ComboChart x={x} h={200} yfmt={kpeso} bars={[{ vals: rows.map((r) => r.bt.expiry), colors: rows.map((r, k) => barCol(r.bt.expiry, k, r.bt.expiry > H.expiry)), name: "Waste in a year", fmt: peso }]}
          refs={[{ y: H.expiry, label: "", color: "var(--bad)" }]} />
        <div className="legend"><span><i style={{ background: "var(--bad)" }} />Before: {peso(H.expiry)}</span><span><i style={{ background: "#CC7A2E" }} />More waste than before</span></div>
      </div>
    </>
  );
}

// Supplier delivery record over the past year: each purchase order against the first delivery after it
function SupplierRecord() {
  const S = D.suppliers || [];
  if (!S.length) return null;
  const advice = (s) => (s.onTime < 0.9 ? "Order a day early for items that must not run out" : s.qtyRatio < 0.98 ? "Check quantities on delivery" : "Reliable");
  return (
    <div className="panel c12">
      <div className="ph"><h2>Supplier delivery record</h2><Info t="Each order over the past year matched with the first delivery after it." /></div>
      <div className="tablewrap fitc">
        <table>
          <thead><tr><th>Supplier</th><th className="n">Orders</th><th className="n">Promised</th><th className="n">Average wait</th><th className="n">On time</th><th className="n">Longest wait</th><th className="n">Delivered vs ordered</th><th>What to do</th></tr></thead>
          <tbody>
            {S.map((s) => (
              <tr key={s.sup}>
                <td><b>{s.name}</b></td>
                <td className="n">{num(s.orders)}</td>
                <td className="n">{s.lead} {s.lead === 1 ? "day" : "days"}</td>
                <td className="n">{s.avgDays.toFixed(1)} days</td>
                <td className={`n ${s.onTime < 0.9 ? "t-bad" : "t-good"}`}>{pct(s.onTime, 0)}</td>
                <td className="n">{s.maxDays} days</td>
                <td className="n">{pct(s.qtyRatio, 1)}</td>
                <td>{advice(s)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <NoteTip t={"On time: delivered within the promised lead time." + (D.pricesChanged ? "" : " Prices did not change, so there is no price trend.")} />
    </div>
  );
}

function PolicyComparison({ set }) {
  const [preview, setPreview] = useState("");
  const { goto } = useApp();
  const current = D.planRuns.find((run) => run.id === D.opt.run_id);
  const label = (run) => PRIORITIES.find((policy) => PRIO_RUN(policy.key) === run?.id)?.label || levelLabel(run?.level || 0);
  const alternative = D.planRuns.find((run) => String(run.id) === preview && run.id !== current?.id)
    || D.planRuns.find((run) => run.id === PRIO_RUN("min") && run.id !== current?.id)
    || D.planRuns.find((run) => run.id !== current?.id);
  const rows = [[current, "Current order plan"], [alternative, "Scenario preview"]];
  return <div className="workflow">
    <section className="panel workflow-card">
      <button className="linkbtn" onClick={() => goto("buy", { btab: "next" })}>Back to order plan</button>
      {alternative && <label className="workflow-field">Alternative policy
        <select aria-label="Alternative policy" value={String(alternative.id)} onChange={(e) => setPreview(e.target.value)}>
          {D.planRuns.filter((run) => run.id !== current?.id && (run.owner || run.id === D.defaultRun || run.id === alternative.id)).map((run) => <option key={run.id} value={String(run.id)}>{label(run)}</option>)}
        </select>
      </label>}
      <div className="tablewrap"><table>
        <thead><tr><th>Policy</th><th>Modeled shortage episodes</th><th>Estimated expiry cost</th><th>Estimated net cost</th></tr></thead>
        <tbody>{rows.filter(([run]) => run).map(([run, role]) => {
          const metrics = run.bt || levelBacktest(run.level);
          const value = (key, formatter) => metrics?.[key] == null ? "Unavailable" : formatter(metrics[key]);
          return <tr key={run.id}><th>{label(run)}<small>{role}</small></th>
            <td>{value("episodes", num)}</td><td>{value("expiry", peso)}</td><td>{value("net_cost", peso)}</td></tr>;
        })}</tbody>
      </table></div>
      {alternative && <button className="btn pri" onClick={() => { set({ planRun: alternative.id, orderWeek: 0, orderSupplier: 0 }); setPreview(""); goto("buy", { btab: "next" }); }}>Use {label(alternative)} policy</button>}
    </section>
    <details className="panel workflow-detail"><summary>Advanced comparison</summary>
      <p className="note">Comparisons replay each policy over the same historical period. A higher service level can trade lower shortage costs for higher expiry costs.</p>
      <div className="grid forecast-detail"><ServiceLevelPanel set={set} /></div>
    </details>
  </div>;
}

function SupplierOrder({ group }) {
  const { toast } = useApp();
  const { historical, todayISO } = planDates();
  const message = !historical && group.order >= todayISO
    && supplierMessages(group.rows.map(({ i }) => i), group.week).find((m) => m.sup === group.supplier.sup);
  return <>
    <OrderSummary group={group} />
    <div className="tablewrap"><table>
      <thead><tr><th>Ingredient</th><th className="n">Packs</th><th className="n">Estimated cost</th></tr></thead>
      <tbody>{group.rows.map(({ i, p }) => <tr key={i.id}><td>{i.name}</td><td className="n">{p.packs}</td><td className="n">{peso(p.cost, 2)}</td></tr>)}</tbody>
    </table></div>
    {message && <button className="btn pri" onClick={() => copyText(message.text, message.walk, toast)}>Copy order</button>}
  </>;
}

function NextOrder({ F }) {
  const { S, set, exp, goto } = useApp();
  const groups = supplierOrders(F);
  const first = S.orderWeek ? groups.find((g) => g.week === S.orderWeek && (!S.orderSupplier || g.supplier.sup === S.orderSupplier)) : groups[0];
  const run = D.planRuns.find((r) => r.id === D.opt.run_id);
  return <div className="workflow">
    <section className="panel workflow-card">
      <div className="ph"><h2>{first ? first.supplier.supname : "Supplier order"}</h2>
        <button className="linkbtn" onClick={() => goto("buy", { btab: "level" })}>Compare policies</button>
      </div>
      {first ? <SupplierOrder group={first} /> : <p className="note">No supplier orders in {S.orderWeek ? "the selected week" : "this plan"}.</p>}
    </section>
    {groups.filter((g) => g !== first).map((g) => (
      <details className="panel workflow-detail" key={g.supplier.sup + "-" + g.week}>
        <summary>{g.supplier.supname} · {dateLabel(g.order)} · {g.packs} packs</summary>
        <SupplierOrder group={g} />
      </details>
    ))}
    <details className="panel workflow-detail">
      <summary>Plan details</summary>
      <p className="note">Plan {run?.stored_id ?? run?.id} · Generated {planDates().generated}</p>
      <FourteenDayPlan F={F} S={{ ...S, week: 0 }} set={(patch) => {
        if (patch.week) goto("buy", { btab: "next", orderWeek: patch.week, orderSupplier: 0 });
        else set(patch);
      }} exp={exp} />
      <PriceList F={F} exp={exp} />
      <SupplierRecord />
      {run?.solver_purchase_php != null && <p>Saved solver plan: {run.solver_packs} packs · {peso(run.solver_purchase_php, 2)}. Order sheet: {sum(run.plan.map((p) => p.packs))} packs · {peso(run.purchase_php, 2)}.</p>}
      <p className="note">The order sheet uses supplier pack sizes and minimum orders. Smaller rounded packs may cover as little as 95% of the solver quantity. Estimated arrival dates use lead times and supplier schedules.</p>
    </details>
  </div>;
}

export function BuyPage({ F }) {
  const { S, set } = useApp();
  const tab = tabOf("buy", S);
  return <>
    {tab === "next" && <NextOrder F={F} />}
    {tab === "prep" && <PrepTable F={F} />}
    {tab === "level" && <PolicyComparison set={set} />}
  </>;
}
