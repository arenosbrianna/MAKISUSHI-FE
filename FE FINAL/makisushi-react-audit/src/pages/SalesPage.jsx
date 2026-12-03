// Sales and ingredient use: net sales over time and by category, the top-selling dishes, and (under the same tab bar)
// the kitchen's ingredient use: busy weekdays and months, and the few ingredients that carry most of the value.
import { D, MON, fd, dateOf, D0, win, IS, IT, LAST, PAL, bucketsFor, partNote, bucketUnit } from "../lib/model.js";
import { YCOL, tabOf, chanName, chanColor } from "../lib/constants.js";
import { peso, kpeso, num, pct, sum } from "../lib/format.js";
import { cleanName } from "../lib/upload.js";
import { ComboChart, HBars, StackCols, GroupCols } from "../components/Charts.jsx";
import { Info, AggSeg } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";
import { UploadSalesPanel } from "./UploadPanels.jsx";
import { UsePage } from "./UsePage.jsx";

// dish totals in the window: quantity and net sales (one menu category and one channel when chosen; -1 is all)
function itemTotals(a, b, ci, chi = -1) {
  const m = new Map();
  for (let k = 0; k < IS.length; k++) {
    const r = IS[k];
    if (r[0] < a || r[0] > b || (chi >= 0 && r[4] !== chi)) continue;
    const it = IT[r[1]];
    if (!it || (ci >= 0 && it[1] !== ci)) continue;
    const o = m.get(r[1]);
    if (o) { o.q += r[2]; o.n += r[3]; } else m.set(r[1], { q: r[2], n: r[3] });
  }
  return m;
}

export function SalesPage({ F }) {
  const { S, set, up } = useApp();
  const tab = tabOf("sales", S);
  if (tab === "time") {
    if (!F.length) return <div className="panel empty">No ingredients match these filters. Press Clear filters.</div>;
    return <UsePage F={F} />;
  }

  const w = win(S), cats = D.cats, ci = S.cat ? cats.indexOf(S.cat) : -1;
  const chans = D.chans || [], chi = S.chan ? chans.indexOf(S.chan) : -1;
  // a sales row is in the filters when it is of the chosen menu category and channel
  const inCat = (r) => (ci < 0 || r[1] === ci) && (chi < 0 || r[2] === chi);
  const rows = D.sales.filter((r) => r[0] >= w.a && r[0] <= w.b && inCat(r));
  const prev = D.sales.filter((r) => r[0] >= w.pa && r[0] <= w.pb && inCat(r));
  const net = sum(rows.map((r) => r[3])), lines = sum(rows.map((r) => r[5]));
  const netP = sum(prev.map((r) => r[3]));
  const hasPrev = w.pb >= 0 && w.pa <= w.pb;

  // categories: share in the period
  const catNow = {};
  rows.forEach((r) => { catNow[r[1]] = (catNow[r[1]] || 0) + r[3]; });

  // dishes in the period, by number sold, and how each moved against the period before
  const named = new Map();
  itemTotals(w.a, w.b, ci, chi).forEach((o, id) => {
    const nm = cleanName(IT[id][0]), k = nm.toLowerCase(), c = named.get(k);
    if (c) { c.q += o.q; c.n += o.n; } else named.set(k, { name: nm, q: o.q, n: o.n });
  });
  const allD = [...named.values()].filter((x) => x.q > 0);
  const byNet = allD.slice().sort((x, y) => y.n - x.n), byQty = allD.slice().sort((x, y) => y.q - x.q);
  const mostSold = byQty.slice(0, 10);
  // the least sold: only regular dishes (sold in at least 80% of the full months of the data), so occasional and
  // discontinued dishes do not fill the list; a regular dish that sold nothing in the period shows as 0
  const monthOf = (d) => { const x = dateOf(d); return x.getUTCFullYear() * 12 + x.getUTCMonth(); };
  const lastM = monthOf(LAST) - 1, seen = new Map();
  for (let k = 0; k < IS.length; k++) {
    const r = IS[k], m = monthOf(r[0]);
    if (m > lastM || (chi >= 0 && r[4] !== chi)) continue;
    let st = seen.get(r[1]); if (!st) { st = new Set(); seen.set(r[1], st); }
    st.add(m);
  }
  const monthsAll = lastM - monthOf(0) + 1, regular = new Map();
  seen.forEach((st, id) => {
    const it = IT[id];
    if (!it || !it[2] || (ci >= 0 && it[1] !== ci) || st.size < 0.8 * monthsAll) return;
    const nm = cleanName(it[0]), k = nm.toLowerCase();
    if (!regular.has(k)) regular.set(k, nm);
  });
  const topNames = new Set(mostSold.map((x) => x.name.toLowerCase()));
  const leastSold = [...regular.entries()].filter(([k]) => !topNames.has(k)).map(([k, nm]) => ({ name: nm, q: (named.get(k) || { q: 0 }).q })).sort((x, y) => x.q - y.q).slice(0, 8);
  // Everything below follows the Period and Menu category filters. The period is set against the same days of every earlier year
  // back to 2021 (year over year); for "All data" each calendar year is shown as recorded (2021 starts in September, 2026 ends on 8 September).
  const dayOf = (ms) => Math.round((ms - D0) / 864e5);
  const shiftY = (i, k) => { const d = dateOf(i); return dayOf(Date.UTC(d.getUTCFullYear() - k, d.getUTCMonth(), d.getUTCDate())); };
  const yrOf = (i) => dateOf(i).getUTCFullYear();
  const yLab = (x, y) => { const ya = yrOf(x), yb = yrOf(y); return ya === yb ? String(yb) : ya + "-" + String(yb).slice(2); };
  const multi = w.n > 366;
  const firstY = yrOf(w.a), lastY = yrOf(w.b);
  let yoyW = [];
  if (multi) {
    for (let y = firstY; y <= lastY; y++) {
      const j0 = dayOf(Date.UTC(y, 0, 1)), j1 = dayOf(Date.UTC(y, 11, 31)), a = Math.max(j0, w.a), b = Math.min(j1, w.b);
      yoyW.push({ a, b, year: y, label: String(y) + (a > j0 || b < j1 ? "*" : "") });
    }
  } else {
    // every year back to 2021: a year the data only partly covers (2021 starts on 1 September) is shown with * for the days it has
    yoyW = [5, 4, 3, 2, 1, 0].map((k) => ({ a0: shiftY(w.a, k), b0: shiftY(w.b, k) })).filter((c) => c.b0 >= 0 && c.a0 <= LAST)
      .map((c) => ({ a: Math.max(0, c.a0), b: c.b0, part: c.a0 < 0, year: yrOf(c.b0), label: yLab(c.a0, c.b0) + (c.a0 < 0 ? "*" : "") }));
  }
  const yearCol = (c) => YCOL[c.year] || "var(--accent)";
  // net sales per day for the chosen menu category, so each window is a quick sum
  const dayNet = new Float64Array(LAST + 1);
  D.sales.forEach((r) => { if (inCat(r)) dayNet[r[0]] += r[3]; });
  const netIn = (x, y) => { let t = 0; for (let i = Math.max(0, x); i <= Math.min(LAST, y); i++) t += dayNet[i]; return t; };
  const winCats = (c) => { const o = {}; D.sales.forEach((r) => { if (r[0] >= c.a && r[0] <= c.b && inCat(r)) o[r[1]] = (o[r[1]] || 0) + r[3]; }); return o; };
  const winDishes = (c) => {
    const o = {};
    itemTotals(c.a, c.b, ci, chi).forEach((v, id) => { const nm = cleanName(IT[id][0]); o[nm] = (o[nm] || 0) + v.n; });
    return o;
  };

  const by = S.yoyBy === "cat" ? "cat" : "total";
  const yoyBy = ci >= 0 ? "dish" : "category";
  const totals = yoyW.map((c) => netIn(c.a, c.b));
  const yoyData = by === "cat" ? yoyW.map((c) => (ci >= 0 ? winDishes(c) : winCats(c))) : [];
  const nowData = yoyData[yoyData.length - 1] || {};
  const yoyKeys = Object.keys(nowData).sort((x, y) => nowData[y] - nowData[x]).slice(0, 5);
  const yoyName = (k) => (ci >= 0 ? k : cats[k]);

  // sales by category over the period (the four biggest categories, the rest together), one column per day, week, month or quarter
  const stk = bucketsFor(w.a, w.b, 31, S.agg), stkUnit = bucketUnit(w.n, 31, S.agg);
  const totW = winCats({ a: w.a, b: w.b });
  const top4 = Object.keys(totW).map(Number).sort((x, y) => totW[y] - totW[x]).slice(0, 4);
  const stackSeries = [...top4.map((c, j) => ({ name: cats[c], color: PAL[j], vals: new Array(stk.length).fill(0), c })), { name: "Other", color: "#94A3B8", vals: new Array(stk.length).fill(0), c: -1 }];
  stk.forEach((bk, k) => {
    D.sales.forEach((r) => {
      if (r[0] < bk.a || r[0] > bk.b || !inCat(r)) return;
      (stackSeries.find((x) => x.c === r[1]) || stackSeries[4]).vals[k] += r[3];
    });
  });
  const byChan = S.mixBy === "chan" && chans.length > 1;
  const chanSeries = chans.map((c, j) => ({ name: chanName(c), color: chanColor(c, j), vals: new Array(stk.length).fill(0), j }));
  if (byChan) stk.forEach((bk, k) => { D.sales.forEach((r) => { if (r[0] >= bk.a && r[0] <= bk.b && inCat(r)) chanSeries[r[2]].vals[k] += r[3]; }); });
  const chanTot = chanSeries.map((x) => sum(x.vals)), chanAll = sum(chanTot);
  const stackUsed = byChan ? chanSeries.filter((x, j) => chanTot[j] > 0).map((x) => ({ ...x, name: x.name + " · " + (chanTot[x.j] / chanAll * 100).toFixed(1) + "%" }))
    : stackSeries.filter((x) => sum(x.vals) > 0);
  // the five biggest categories, and every other category together as Other (the shares add up to all of the net sales)
  const catRank = Object.keys(catNow).map(Number).sort((x, y) => catNow[y] - catNow[x]);
  const donutTop = catRank.slice(0, 5).map((k) => [cats[k], catNow[k]]);
  const donutRest = sum(catRank.slice(5).map((k) => catNow[k]));
  if (donutRest > 0) donutTop.push(["Other", donutRest]);

  const dishRanking = S.dishRankBy === "value" ? byNet : byQty;
  const dishTable = (entries) => <div className="tablewrap"><table>
    <thead><tr><th>Dish</th><th>Units sold</th><th>Net sales</th></tr></thead>
    <tbody>{entries.map((d) => <tr key={d.name}><td>{d.name}</td><td>{num(d.q)}</td><td>{peso(d.n, 2)}</td></tr>)}</tbody>
  </table></div>;
  return (
    <>
      <div className="workflow">
        {up && <UploadSalesPanel up={up} />}
            <section className="panel workflow-card">
              <div className="ph"><h2>{peso(net, 2)} net sales</h2>
                <button className="btn" type="button" disabled={!hasPrev} aria-pressed={!!S.compareSales && hasPrev} onClick={() => set({ compareSales: !S.compareSales })}>Compare with prior period</button>
              </div>
              {S.compareSales && hasPrev && <p className="note">Prior period · {fd(w.pa, true)} to {fd(w.pb, true)} · {peso(netP, 2)} net sales</p>}
              <ComboChart x={stk.map((bucket) => bucket.label)} h={280} yfmt={kpeso}
                lines={[
                  { vals: stk.map((bucket) => netIn(bucket.a, bucket.b)), color: "var(--accent)", name: "Net sales", fmt: peso },
                  ...(S.compareSales && hasPrev ? [{ vals: stk.map((bucket) => {
                    const start = w.pa + bucket.a - w.a, end = w.pa + bucket.b - w.a;
                    return end <= w.pb ? netIn(start, end) : null;
                  }), color: "var(--warn)", name: "Prior period", fmt: peso, dash: true }] : []),
                ]} />
            </section>
            <section className="panel workflow-card">
              <div className="ph"><h2>Top dishes</h2></div>
              <label className="workflow-field">Rank by <select aria-label="Rank by" value={S.dishRankBy || "units"} onChange={(e) => set({ dishRankBy: e.target.value })}>
                <option value="units">Units sold</option><option value="value">Net sales</option>
              </select></label>
              {dishRanking.length ? dishTable(dishRanking.slice(0, 5)) : <p className="note">No recorded dish sales in this period.</p>}
              {dishRanking.length > 5 && <details className="workflow-detail"><summary>Full ranking</summary>{dishTable(dishRanking)}</details>}
              {leastSold.length > 0 && <details className="workflow-detail"><summary>Least-sold regular dishes</summary>{dishTable(leastSold.map((d) => ({ ...d, n: named.get(d.name.toLowerCase())?.n || 0 })))}</details>}
            </section>
            <details className="panel workflow-detail">
              <summary>Sales breakdowns</summary>
              <p className="note">{num(lines)} order lines · {peso(lines ? net / lines : 0, 2)} average per order line</p>
              <div className="grid">
            <div className="panel c4">
              <div className="ph"><h2>Sales by category</h2></div>
              {donutTop.length ? <HBars fill items={donutTop.map(([n, v]) => [n, v])} fmt={(v) => kpeso(v) + " · " + (net ? (v / net * 100).toFixed(1) : 0) + "%"} axis={kpeso} labelWidth={120} label="Sales by category" /> : <div className="empty">No sales in this period.</div>}
            </div>
            <div className="panel c7">
              <div className="ph"><h2>Sales by {byChan ? "channel" : "category"} per {stkUnit}</h2>{w.n > 800 && <AggSeg S={S} set={set} />}
                {chans.length > 1 && <div className="seg noprint" id="mixseg" role="group" aria-label="Split the sales by">
                  <button aria-pressed={!byChan} onClick={() => set({ mixBy: "cat" })}>Category</button>
                  <button aria-pressed={byChan} onClick={() => set({ mixBy: "chan" })}>Channel</button>
                </div>}
                <Info t={byChan ? "Dine-in: eaten at the restaurant. GrabFood: delivered through the Grab app." : "The four biggest categories; the rest are grouped as Other."} /></div>
              {stackUsed.length ? <StackCols keys={stk.map((x) => x.label)} series={stackUsed} fmt={peso} axis={kpeso} label={"Sales by " + (byChan ? "channel" : "category") + " over time"} w={900} /> : <div className="empty">No sales in this period.</div>}
              {stackUsed.length > 0 && partNote(stk) && <div className="legend"><span>{partNote(stk)}</span></div>}
            </div>
            <div className="panel c5">
              <div className="ph"><h2>Year over year</h2>
                <div className="seg noprint" id="yoyseg">
                  <button aria-pressed={by === "total"} onClick={() => set({ yoyBy: "total" })}>Total</button>
                  <button aria-pressed={by === "cat"} onClick={() => set({ yoyBy: "cat" })}>By {yoyBy}</button>
                </div>
                <Info t={multi ? "Calendar years; 2021* starts in September and 2026* ends on 8 September." : "The same days in each year, so years compare fairly."} />
              </div>
              {yoyW.length && sum(totals) > 0 ? (by === "total" ? (
                <>
                  <ComboChart x={yoyW.map((c) => c.label)} h={200} yfmt={kpeso}
                    bars={[{ vals: totals, colors: yoyW.map(yearCol), labels: true, lfmt: kpeso, name: "Net sales", fmt: peso }]} />
                  <div className="legend"><span>* part year</span></div>
                  <div className="yoy-chips">{yoyW.map((c, j) => (j && totals[j - 1] > 0 && !c.label.endsWith("*") && !yoyW[j - 1].label.endsWith("*") ? <span key={c.label}>{c.label} <b className={totals[j] >= totals[j - 1] ? "t-good" : "t-bad"}>{totals[j] >= totals[j - 1] ? "+" : "−"}{Math.min(100, Math.abs((totals[j] / totals[j - 1] - 1) * 100)).toFixed(1)}%</b></span> : null))}</div>
                </>
              ) : (
                <GroupCols keys={yoyKeys.map(yoyName)} fmt={peso} axis={kpeso} label={"Year over year sales by " + yoyBy}
                  series={yoyW.map((c, j) => ({ name: c.label, color: yearCol(c), vals: yoyKeys.map((k) => yoyData[j][k] || 0) }))} />
              )) : <div className="empty">No sales in this period.</div>}
            </div>
              </div>
            </details>

      </div>
    </>
  );
}
