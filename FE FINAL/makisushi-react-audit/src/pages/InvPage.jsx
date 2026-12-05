// Stock risk: which ingredients may run out before the next delivery, which are overstocked, and which ran out most.
import { useState } from "react";
import {
  D, M, LAST, BYID, win, series, consumedValue, D0, lostMargin, stockoutSplit, emergencyBuy, soIn, stockValue, monthsFrom, weeksFrom, bucketsFor, partNote, bucketUnit, idxOf, fiso,
  stockLevels, planRow, firstArrival, runOutDay, emergencyValue, avgStockValue, fd, batchesOf, stockPath,
} from "../lib/model.js";
import { peso, kpeso, num, pct, qty, daysTxt, daysWord, sum } from "../lib/format.js";
import { HBars, StackCols, Donut, StackH } from "../components/Charts.jsx";
import { Kpi, Kpis, deltaEl, TabBar, Chip, Legend, Info, NoteTip, AggSeg } from "../components/ui.jsx";
import { useApp } from "../AppContext.js";
import { RiskPanels, TrimPanel, CoverPanel } from "./StockPanels.jsx";
import { tabOf } from "../lib/constants.js";
import { nice } from "./PrepPanel.jsx";

// One ingredient: days of cover at the forecast use, the reorder level and target (the same forecast and
// service level as the purchase plan), and whether it runs out before its next planned delivery.
export function stockStatus(i) {
  const close = series(i.id).close[LAST], lv = stockLevels(i);
  // how long the stock lasts: from the same day-by-day count (batches oldest first, expired stock taken out), so stock that
  // expires today does not count as days of use
  const pth = stockPath(i.id, false), k = pth.short.findIndex((u) => u > 1e-6);
  const d = k >= 0 ? k + (pth.use[k] > 0 ? Math.max(0, (k ? pth.stock[k - 1] : pth.start) - pth.waste[k]) / pth.use[k] : 0) : lv.mu > 0 ? close / lv.mu : 99;
  const ds = D.deliveries.filter((x) => x[0] === i.id).map((x) => idxOf(x[3])).filter((x) => x > LAST);
  const wait = ds.length ? Math.min(...ds) - LAST : 99;
  const out = runOutDay(i.id, false);
  const r = close <= 0 ? "bad" : out >= 0 && out + 1 < wait ? "warn" : "good";
  // overstock: stock the forecast will not use before it spoils (at most the next 2 weeks) is 40% or more of the stock and ₱300 or more
  const fdays = D.fdates.length, keep = sum(D.fc[i.id].y.slice(0, Math.min(Math.min(i.shelf, 14), fdays)));
  const excessVal = Math.max(0, close - keep) * i.cost;
  const over = r === "good" && close > 0 && excessVal >= 300 && excessVal >= 0.4 * close * i.cost;
  return { close, d, u: lv.mu, below: lv.reorder, par: lv.target, r, over, excessVal, lv };
}

// what this week's purchase plan does for the ingredient
export function planAction(i) {
  const p1 = planRow(i.id, 1), p2 = planRow(i.id, 2);
  if (p1 && p1.rule === "daily market buy") return `Buy fresh each day: about ${qty(p1.demand / 7, i.uom)} a day`;
  if (p1 && p1.qty > 0) {
    if (p1.rule === "daily market buy") return `Buy fresh each day: ${qty(p1.qty, i.uom)} this week`;
    const a = firstArrival(i.id, 1);
    return `Order ${qty(p1.qty, i.uom)}${a ? " · arrives " + fiso(a) : ""}`;
  }
  if (p2 && p2.qty > 0) return `No order this week; ${qty(p2.qty, i.uom)} next week`;
  return "No order for 2 weeks";
}
export const statusText = (st) => (st.r === "bad" ? "Out now" : st.r === "warn" ? "May run short before delivery" : st.over ? "May be left unused" : "Stock covers forecast");
const sevOf = (st) => (st.r === "bad" ? 0 : st.r === "warn" ? 1 : st.over ? 2 : 3);

// Stock risk's own headline numbers
function InvKpis({ F }) {
  const { S } = useApp();
  const w = win(S), ids = F.map((i) => i.id), set_ = new Set(ids), hasPrev = w.pb >= 0 && w.pa <= w.pb;
  const sv = stockValue(ids, LAST);
  const use28 = consumedValue(ids, LAST - 27, LAST) / 28;
  const doh = use28 > 0 ? sv / use28 : 0;
  const lv = F.map((i) => ({ i, l: stockLevels(i) }));
  const muV = sum(lv.map((x) => x.l.mu * x.i.cost)) || 1;
  const lowD = sum(lv.map((x) => x.l.reorder * x.i.cost)) / muV, highD = sum(lv.map((x) => x.l.target * x.i.cost)) / muV;
  const turns = (a, b) => { const av = avgStockValue(ids, a, b); return av > 0 ? (consumedValue(ids, a, b) / (b - a + 1)) * 30 / av : 0; };
  const tn = turns(w.a, w.b), tnP = hasPrev ? turns(w.pa, w.pb) : null;
  const sp = stockoutSplit(set_, w.a, w.b), spP = hasPrev ? stockoutSplit(set_, w.pa, w.pb) : null;
  const tabNow = tabOf("inv", S);
  const wks = weeksFrom(Math.max(0, LAST - 12 * 7 + 1), LAST);
  if (tabNow === "outs") {
    return (
      <Kpis>
        <Kpi act={{ page: "inv", tab: "outs", patch: { soView: "all" }, hint: "Run-out events" }} label="Run-out events" value={num(sp.all)} delta={deltaEl(sp.all, spP ? spP.all : null, num, true)}
          info="Count of times an ingredient ran out. Each event is counted once; this is not the number of days without stock." />
        <Kpi act={{ page: "inv", tab: "outs", patch: { soView: "em" }, hint: "Emergency buys" }} label="Emergency buys" value={num(sp.em)} delta={<><span className="t-flat">{peso(sp.emV)} spent · dish still served</span>{deltaEl(sp.em, spP ? spP.em : null, num, true)}</>}
          info="Run-out events covered by a same-day market purchase, so the dish could still be served. The amount shown is what was paid." />
        <Kpi act={{ page: "inv", tab: "outs", patch: { soView: "lost" }, hint: "Lost sales" }} label="Lost-sale events" value={num(sp.lost)} delta={<><span className="t-flat">{peso(sp.lostV)} margin lost</span>{deltaEl(sp.lost, spP ? spP.lost : null, num, true)}</>}
          info="Run-out events that were not covered, so dishes were not sold. The amount shown is the estimated margin lost, not the sales value." />
      </Kpis>
    );
  }
  return (
    <Kpis>
      <Kpi label="Stock value (₱)" value={peso(sv)} delta={<span className="t-flat">{daysTxt(doh)} days of use</span>}
        spark={wks.map((x) => stockValue(ids, x.b))}
        info="Peso value of the physical quantity currently on hand, using standard ingredient cost. It is not a quantity count." />
      <Kpi act={{ page: "inv", tab: "risk", hint: "Running out" }} label="Estimated days until stock runs out" value={daysTxt(doh) + " days"}
        info="Estimated days current stock would last if use continued at the average rate of the last four weeks." />
      <Kpi label="Stock value used per month" value={tn.toFixed(1) + "× / month"} delta={deltaEl(tn, tnP, (v) => v.toFixed(1) + "×", false)}
        info="Estimated ingredient use in a 30-day month divided by average stock value. With All ingredients selected, quantities are valued in pesos at standard ingredient cost and combined, so this is a value-based turnover rate, not a count of units or packs. Higher means stock value is being used up faster." />
      <Kpi label="Emergency purchase spend" value={peso(sp.emV)} delta={deltaEl(sp.emV, spP ? spP.emV : null, (v) => peso(v), true)}
        info="Amount paid for same-day emergency market purchases after ingredients ran out. This is actual purchase spending for the selected period." />
      <Kpi label="Estimated lost margin" value={peso(sp.lostV)} delta={deltaEl(sp.lostV, spP ? spP.lostV : null, (v) => peso(v), true)}
        info="Estimated profit that could not be earned when a dish could not be sold after an ingredient ran out. This is an estimate, not cash spent or lost sales revenue." />
    </Kpis>
  );
}

export function InvPage({ F, stale = false }) {
  const { S, set, exp } = useApp();
  const soView = S.soView || "all", setSoView = (v) => set({ soView: v });
  const ids = F.map((i) => i.id), set_ = new Set(ids), w = win(S), hasPrev = w.pb >= 0 && w.pa <= w.pb;
  const rows = F.map((i) => ({ i, st: stockStatus(i) }));
  const tableRows = rows.slice().sort((a, b) => sevOf(a.st) - sevOf(b.st) || a.st.d - b.st.d);
  const flagged = tableRows.filter((r) => sevOf(r.st) < 3);
  const shown = S.invAll ? tableRows : flagged;
  const low = rows.slice().sort((a, b) => a.st.d - b.st.d).slice(0, 6);
  const tab = tabOf("inv", S);

  // stockouts by ingredient, split by what happened: an emergency buy (still served) or a lost sale
  const so = soIn(set_, w.a, w.b), soP = hasPrev ? soIn(set_, w.pa, w.pb).length : null;
  const byIng = {};
  so.forEach((x) => { const o = (byIng[x[1]] || (byIng[x[1]] = { em: 0, lost: 0 })); if ((x[5] || 0) > 0) o.em++; else o.lost++; });
  const outRows = Object.entries(byIng).map(([id, o]) => ({ i: BYID[id], ...o, n: o.em + o.lost })).sort((a, b) => b.n - a.n).slice(0, 10);
  const sp = stockoutSplit(set_, w.a, w.b);
  // the events one by one: when, what, and how it ended (an emergency buy kept the dish on the menu; a lost sale did not)
  const evAll = so.slice().sort((a, b) => b[0] - a[0] || b[3] - a[3]);
  const evShown = evAll.filter((x) => (soView === "all" ? true : soView === "em" ? (x[5] || 0) > 0 : !((x[5] || 0) > 0))).slice(0, 9);
  // year by year over all the data (the other filters still apply); 2021 starts in September and 2026 ends on 8 September
  const yrAll = D.so.filter((x) => set_.has(x[1]));
  const y0 = new Date(D0).getUTCFullYear(), y1 = new Date(D0 + LAST * 864e5).getUTCFullYear();
  const yrs = Array.from({ length: y1 - y0 + 1 }, (_, k) => y0 + k);
  const yrOf = (x) => new Date(D0 + x[0] * 864e5).getUTCFullYear();
  const yrKeys = yrs.map((y) => (y === y0 || y === y1 ? y + "*" : String(y)));
  const yrEm = yrs.map((y) => yrAll.filter((x) => yrOf(x) === y && (x[5] || 0) > 0).length);
  const yrLost = yrs.map((y) => yrAll.filter((x) => yrOf(x) === y && !((x[5] || 0) > 0)).length);
  const topOut = outRows.slice(0, 2).map((r) => `${r.i.name} (${r.n} times)`);
  // how fast each ingredient turns over in the period
  const turnRows = F.map((i) => { const av = avgStockValue([i.id], w.a, w.b); return [i.name, av > 0 ? (consumedValue([i.id], w.a, w.b) / w.n) * 30 / av : 0, i.id]; })
    .filter((r) => r[1] > 0).sort((a, b) => b[1] - a[1]).slice(0, 12);
  // what running out cost each month
  const sm = bucketsFor(w.a, w.b, 31, S.agg), smUnit = bucketUnit(w.n, 31, S.agg);
  const smEm = sm.map((m) => emergencyValue(set_, m.a, m.b)), smLost = sm.map((m) => lostMargin(set_, m.a, m.b));

  const findings = [
    ["Change", `${num(so.length)} run-out events (${num(sp.em)} emergency buys, ${num(sp.lost)} lost-sale events)${soP !== null ? `, ${so.length <= soP ? soP - so.length + " fewer" : so.length - soP + " more"} than the period before` : ""}. Emergency purchase spend: ${peso(sp.emV)}; estimated lost margin: ${peso(sp.lostV)}.`],
    ["Cause", topOut.length ? `${topOut.join(" and ")} ran out most often.` : "No ingredient ran out in this period."],
    ["Action", flagged.length ? `${flagged.length} ${flagged.length === 1 ? "ingredient needs" : "ingredients need"} attention: ${flagged.slice(0, 3).map((r) => r.i.name).join(", ")}.` : "No ingredient should run short before its next delivery."],
  ];

  exp.current.stock = [["Ingredient", "Quantity on hand", "Unit", "Stock value (PHP)", "Expected daily use", "Days left", "Reorder when below", "Stock goal", "Status", "This week's plan"],
    ...tableRows.map(({ i, st }) => [i.name, Math.round(st.close), i.uom, Math.round(st.close * i.cost), i.uom === "pc" ? Math.round(st.u) : Math.round(st.u * 10) / 10,
      st.d >= 99 ? "" : Math.round(st.d), Math.round(st.below), Math.round(st.par), statusText(st), planAction(i)])];

  const cnt = (f) => rows.filter(({ st }) => f(st)).length;
  const statusItems = [["Stock covers forecast", cnt((st) => st.r === "good" && !st.over), "#10B981"], ["May run short before delivery", cnt((st) => st.r === "warn"), "#F59E0B"], ["Out now", cnt((st) => st.r === "bad"), "#DC2626"], ["May be left unused", cnt((st) => st.r === "good" && st.over), "#3B82F6"]].filter((x) => x[1] > 0);
  const action = (st) => (st.r === "bad" ? "Buy now" : st.r === "warn" ? "Buy a top-up before the delivery" : st.over ? "Hold back orders" : "");
  return (
    <>
      <div className="pb-head">
        <InvKpis F={F} />
      </div>
      {tab !== "outs" && <p className="note">Current stock and risk use the latest snapshot: {fd(LAST, true)}. The history period filter applies to past run-outs and stock-use KPIs.</p>}
      <div className="grid canvas" style={{ gridTemplateRows: tab === "risk" ? "minmax(0, 1fr)" : "minmax(0, 1fr) minmax(0, 1fr)" }}>
        {tab === "status" && (
          <>
            <div className="panel c3">
              <div className="ph"><h2>Stock status</h2><Info t="Ingredients short before the next delivery, with extra stock, or fine." /></div>
              <Donut counts items={statusItems} colors={statusItems.map((x) => x[2])} size="auto" center={String(rows.length)} sub="ingredients" label="Stock status" />
            </div>
            <CoverPanel F={F} cls="c5" />
            <TrimPanel F={F} cls="c4" />
            <div className="panel c12">
              <div className="ph">
                <h2>{S.invAll ? "All ingredients" : "Ingredients that need attention"}</h2>
                <Chip cls={flagged.some((r) => r.st.r !== "good") ? "warn" : "good"}>{flagged.length ? `${flagged.length} flagged` : "All OK"}</Chip>
                <button className="linkbtn noprint" style={{ margin: 0 }} onClick={() => set({ invAll: !S.invAll })}>{S.invAll ? "Show only flagged" : `Show all ${tableRows.length}`}</button>
                <button className="linkbtn noprint" style={{ margin: 0 }} onClick={() => exp.current.onExport("stock")}>Export</button>
              </div>
              <div className="tablewrap">
                <table>
                  <thead><tr><th>Ingredient</th><th className="n" data-t="Physical quantity currently recorded in stock; see the unit in the ingredient row.">Quantity on hand</th><th className="n">Lasts about</th><th className="n" data-t="Reorder point: forecast use until delivery arrives, plus a buffer for uncertain demand. Reorder when stock falls below this amount.">Reorder when below</th><th className="n" data-t="Stock goal after ordering: forecast use until the delivery after next, plus a buffer. At least one pack above the reorder point.">Stock goal</th><th className="n" data-t="Days from placing an order until the supplier delivers.">Delivery time</th><th data-t="The stock batch that expires first, and how much of it is left.">Expires first</th><th>Status</th><th>{stale ? "Saved plan · verify" : "This week's plan"}</th></tr></thead>
                  <tbody>
                    {shown.length ? shown.map(({ i, st }) => (
                      <tr key={i.id} className="click" tabIndex={0} aria-label={`View ${i.name} stock forecast`} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); set({ sel: i.id, itab: "risk" }); } }} onClick={() => set({ sel: i.id, itab: "risk" })}>
                        <td><b>{i.name}</b><small>{i.store}</small></td>
                        <td className="n">{qty(st.close, i.uom)}</td>
                        <td className="n">{st.d >= 99 ? "–" : daysWord(st.d)}</td>
                        <td className="n" data-t={`Forecast use until the order arrives (${qty(st.lv.mu * Math.max(1, i.lead), i.uom)}) plus a buffer for uncertain demand (${qty(st.lv.ss, i.uom)}) = ${qty(st.below, i.uom)}`}>{qty(st.below, i.uom)}</td>
                        <td className="n" data-t={`Forecast use until the delivery after next (${qty(st.lv.mu * (Math.max(1, i.lead) + Math.max(1, i.interval)), i.uom)}) plus a buffer for uncertain demand (${qty(st.lv.ss, i.uom)}), at least one ${qty(i.pack, i.uom)} pack above the reorder point = ${qty(st.par, i.uom)}`}>{qty(st.par, i.uom)}</td>
                        <td className="n">{i.lead === 0 ? "Same day" : i.lead + (i.lead === 1 ? " day" : " days")}</td>
                        <td>{(() => { const b = batchesOf(i.id)[0]; return b ? <><b>{fd(b[4])}</b><small>{qty(b[2], i.uom)} · {daysWord(b[4] - LAST)} left</small></> : <span className="t-flat">no stock</span>; })()}</td>
                        <td>
                          <Chip cls={st.r === "good" && !st.over ? "good" : st.r === "good" ? "stock-extra" : st.r}>{st.r === "good" && !st.over ? "Covered" : st.r === "warn" ? "May run short" : st.r === "bad" ? "Out now" : "May be left unused"}</Chip>
                        </td>
                        <td>{stale ? "Refresh data before acting" : planAction(i)}</td>
                      </tr>
                    )) : <tr><td colSpan={9} className="empty">{tableRows.length ? "Nothing needs attention. Every ingredient has enough stock and none is overstocked." : "No ingredients match these filters."}</td></tr>}
                  </tbody>
                </table>
              </div>
              <NoteTip t="May be left unused: at least 40% and ₱300 of current stock is not expected to be used before expiry in the forecast window. The excess-stock chart may also show smaller estimated amounts." />
            </div>
          </>
        )}
        {tab === "risk" && (
          <>
            <RiskPanels F={F} />
          </>
        )}
        {tab === "outs" && (
          <>
            <div className="panel c4">
              <div className="ph"><h2>How run-out events ended</h2><span className="note-inline">chosen period</span></div>
              {sp.all ? (
                <>
                  <Donut counts items={[["Emergency buy", sp.em], ["Lost-sale event", sp.lost]]} colors={["#1E3A8A", "#DC2626"]} size="auto" center={num(sp.all)} sub="run-out events" label="How run-out events ended" />
                  <NoteTip label="Emergency buy or lost sale?" t="Emergency buy: bought the same day, dish still served. Lost sale: not bought in time, dish not sold." />
                </>
              ) : <div className="empty">No run-out events in this period.</div>}
            </div>
            <div className="panel c4">
              <div className="ph"><h2>Year by year</h2><span className="note-inline">all years</span></div>
              <StackCols keys={yrKeys} fmt={num} axis={num} label="Run-out events each year: emergency buys and lost-sale events" w={420}
                series={[{ name: "Emergency buy (still served)", vals: yrEm, color: "#1E3A8A" }, { name: "Lost sale", vals: yrLost, color: "#DC2626" }]} />
              <div className="legend"><span>* part year</span></div>
            </div>
            <div className="panel c4">
              <div className="ph"><h2>Run-out events by ingredient</h2></div>
              {outRows.length ? (
                <StackH items={outRows.map((r) => [r.i.name, r.i.id])} label="Run-out events by ingredient and outcome" labelWidth={150} onRow={(id) => set({ ing: +id, sel: +id })}
                  series={[{ name: "Emergency buy (still served)", color: "#1E3A8A", vals: outRows.map((r) => r.em) }, { name: "Lost sale", color: "#DC2626", vals: outRows.map((r) => r.lost) }]} />
              ) : <div className="empty">No run-out events in this period.</div>}
            </div>
            <div className="panel c7">
              <div className="ph"><h2>Latest run-out events</h2>
                <div className="seg noprint" id="soseg">
                  <button aria-pressed={soView === "all"} onClick={() => setSoView("all")}>All</button>
                  <button aria-pressed={soView === "em"} onClick={() => setSoView("em")}>Emergency buy</button>
                  <button aria-pressed={soView === "lost"} onClick={() => setSoView("lost")}>Lost sale</button>
                </div>
              </div>
              <div className="tablewrap">
                <table>
                  <thead><tr><th>Date</th><th>Ingredient</th><th className="n">Short by</th><th className="n">Bought</th><th>How it ended</th></tr></thead>
                  <tbody>
                    {evShown.length ? evShown.map((x, k) => {
                      const i = BYID[x[1]], em = (x[5] || 0) > 0;
                      return (
                        <tr key={k}>
                          <td>{fd(x[0], true)}</td>
                          <td><b>{i.name}</b></td>
                          <td className="n">{qty(Math.max(nice(x[6] - x[7], i.uom, true), i.uom === "pc" ? 1 : 5), i.uom)}</td>
                          <td className="n">{em ? (() => { const eb = emergencyBuy(x); return <>{eb.packs} {eb.packs === 1 ? "pack" : "packs"}<small>{qty(eb.qty, i.uom)}</small></>; })() : <span className="t-flat">–</span>}</td>
                          <td style={{ whiteSpace: "nowrap" }}>{em ? <><Chip cls="good">Emergency buy</Chip> <small>{peso(emergencyBuy(x).paid)}</small></> : <><Chip cls="bad">Lost sale</Chip> <small>{peso(x[4])} margin lost</small></>}</td>
                        </tr>
                      );
                    }) : <tr><td colSpan={5} className="empty">{so.length ? "None of this kind in the period." : "No run-out events in this period."}</td></tr>}
                  </tbody>
                </table>
              </div>
              <NoteTip t="Emergency buys come in whole packs; the rest goes into stock." />
            </div>
            <section className="panel c5 stock-run-out-cost" aria-label="Run-out costs">
              <div className="ph"><h2>Run-out costs</h2><Info t="Emergency purchases are what was paid. Lost margin is the estimated profit lost when a dish could not be sold." />{w.n > 800 && <AggSeg S={S} set={set} />}</div>
              <div className="stock-cost-summary">
                <span>Emergency purchases <strong>{peso(sp.emV)}</strong></span>
                <span>Estimated lost margin <strong>{peso(sp.lostV)}</strong></span>
              </div>
              {sp.all > 0 && (
                <StackCols keys={sm.map((m) => m.label)} fmt={(v) => peso(v)} axis={(v) => v < 1000 ? peso(v) : kpeso(v)}
                  xInterval={Math.max(0, Math.ceil(sm.length / 5) - 1)} label={"Run-out costs per " + smUnit} w={520}
                  series={[
                    { name: "Emergency purchases", vals: smEm, color: "#1E3A8A" },
                    { name: "Estimated lost margin", vals: smLost, color: "#DC2626" },
                  ]} />
              )}
              {sp.all > 0 && partNote(sm) && <small className="stock-cost-note">{partNote(sm)}</small>}
            </section>
          </>
        )}
      </div>
    </>
  );
}
