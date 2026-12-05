import { D } from "../lib/model.js";
import { MODEL_NAMES } from "../lib/constants.js";

const modelName = (name) => MODEL_NAMES[name] || String(name || "Not available").replaceAll("_", " ");
const weeklyCandidates = [
  ["HW", "Holt-Winters · seasonal pattern", "Uses recurring weekly patterns and recent direction"],
  ["SES", "SES · recent level", "Uses recent demand to estimate near-term use"],
  ["SARIMA", "SARIMA · repeating patterns", "Looks for repeating patterns in past demand"],
];
const monthlyModelNames = {
  HW_MONTHLY: "Holt-Winters monthly",
  FLAT12: "Past-year average",
  DECOMP: "Seasonal pattern",
  SNAIVE12: "Same month last year",
  HYBRID: "Combined forecast",
  HW_EXT: "Daily Holt-Winters",
  SES_EXT: "Daily simple smoothing (SES)",
  SARIMA_EXT: "Daily SARIMA",
  SARIMA_MONTHLY: "Monthly seasonal pattern (SARIMA)",
  SES_MONTHLY: "Monthly simple smoothing (SES)",
};
const date = (value) => {
  if (!value) return "Date unavailable";
  const d = new Date(`${value}T00:00:00Z`);
  return `${d.getUTCDate()} ${d.toLocaleString("en", { month: "short", timeZone: "UTC" })} ${d.getUTCFullYear()}`;
};

export function ModelsPage() {
  const weekly = D.engine || {};
  const weeklyCheck = D.weeklyModelCheck;
  const monthly = D.longRange;
  const currentWeekly = weekly.model;
  const storedWeeklyComparison = D.weeklyModelComparison;
  const storedWeeklyRows = storedWeeklyComparison?.scores || [];
  const weeklyRows = weeklyCheck?.scores?.length ? weeklyCheck.scores : storedWeeklyRows;
  const actionCheck = !!weeklyCheck?.scores?.length;
  const weeklyPicked = weeklyCheck?.chosen || currentWeekly;
  const weeklySelectionReason = actionCheck
    ? weeklyCheck.switched
      ? `${modelName(weeklyPicked)} replaced the prior model after passing all 4 checks.`
      : `${modelName(weeklyPicked)} stayed in use; no challenger passed all 4 checks.`
    : storedWeeklyComparison?.reason || `The current plan uses ${modelName(currentWeekly)}; no model comparison is saved yet.`;
  const comparison = monthly?.comparison;
  const rollingMonthly = comparison?.mode === "rolling-origin";
  const maxError = Math.max(0.01, ...(comparison?.rows || []).flatMap((r) =>
    rollingMonthly ? [r.error || 0] : [r.tuning_error || 0, r.test_error || 0]));
  const weeklyMaxError = Math.max(0.01, ...weeklyRows.map((r) => r.wmape));
  const monthlySelectionReason = rollingMonthly
    ? comparison.switched
      ? (monthlyModelNames[comparison.selected] || comparison.selected) + " replaced " + (monthlyModelNames[comparison.current] || comparison.current) + " after passing the overall-error and ingredient-level checks."
      : (monthlyModelNames[comparison.selected] || comparison.selected) + " stayed in use; no challenger beat both the 0.5-point margin and a majority of ingredients."
    : "Historical comparison only; the saved 12-month forecast has not been automatically reselected.";

  return <div className="grid canvas model-admin">
    <section className="panel c12">
      <div className="ph"><h2>Forecast models</h2></div>
      <div className="model-cards">
        <article className="model-card">
          <div className="model-card-head"><h3>Weekly forecast</h3><span>Selected</span></div>
          <strong>{modelName(currentWeekly)}</strong>
          <p>Next 14 days · data through {date(weekly.train_end)}</p>
          <div className="model-candidate-label">14-day forecast · checked monthly when new data arrives</div>
          <div className="model-candidates">{weeklyCandidates.map(([key, label, hint]) => <span key={key} title={hint} className={currentWeekly === key ? "current" : ""}>{label}{currentWeekly === key ? " · in use" : ""}</span>)}</div>
          {weeklyRows.length ? <div className="weekly-model-chart">
            <div className="weekly-model-chart-head">
              {actionCheck ? `Current monthly check · ${weeklyCheck.month}` : "Past-year comparison"}
              <small>{actionCheck
                ? "12 past forecast starts · lower % means closer to actual use"
                : "20 perishable ingredients · 7 Sep 2025 to 8 Sep 2026 · lower % means closer to actual use"}</small>
            </div>
            {[...weeklyRows].sort((a, b) => a.wmape - b.wmape).map((row) => {
              const selected = actionCheck ? row.model === weeklyPicked : row.selected;
              const score = Number(row.wmape);
              return <div key={row.model} className={`weekly-model-row${selected ? " selected" : ""}`}>
                <span>
                  {weeklyCandidates.find((m) => m[0] === row.model)?.[1] || row.model}{selected ? " · selected" : ""}
                  <small>{row.model === (actionCheck ? weeklyCheck.current : storedWeeklyComparison?.current)
                    ? "reference"
                    : Number.isFinite(row.ingredient_wins_vs_current)
                      ? "better on " + row.ingredient_wins_vs_current + "/" + row.ingredients_compared + " ingredients"
                      : ""}</small>
                </span>
                <div className="model-bar-track"><i className="tune" style={{ width: `${Math.max(2, score / weeklyMaxError * 100)}%` }} /></div>
                <b>{(score * 100).toFixed(actionCheck ? 1 : 2)}%</b>
            </div>;
            })}
            <small className="weekly-model-chart-foot">{actionCheck
                      ? "A switch needs all 4 checks: at least 1 point less overall error, closer than the simple baseline, better in 16 of 24 weekly tests, and closer on more than half of the ingredients. " + weeklySelectionReason
              : weeklySelectionReason}</small>
          </div> : <p className="weekly-model-empty">No weekly model comparison is available yet.</p>}
          <div className="model-checks">
            <div><b>1 point</b><span>less overall error</span></div>
            <div><b>Beats both</b><span>current model and simple baseline</span></div>
            <div><b>16 of 24</b><span>weekly tests closer</span></div>
            <div><b>More than half</b><span>of ingredients closer</span></div>
          </div>
          <small>All 4 checks must pass to switch. Otherwise, it keeps the current model.</small>
        </article>
        <article className="model-card">
          <div className="model-card-head"><h3>12-month forecast</h3><span>{monthly ? "In use" : "Unavailable"}</span></div>
          <strong>{monthly ? (monthly.model === "HW_MONTHLY" ? "Holt-Winters monthly" : modelName(monthly.model)) : "No model loaded"}</strong>
          <p>For monthly budgeting · prepared {monthly ? date(monthly.prepared || monthly.origin) : "date unavailable"}</p>
          <div className="model-candidate-label">The 12-month forecast refreshes weekly. Models are compared once a month, on the first weekly refresh that has new data. The selected model is used for the full 12-month forecast.</div>
          {comparison?.rows?.length ? <details className="model-compare">
            <summary>{rollingMonthly ? "Latest monthly model check" : "Historical model comparison"}</summary>
            <p>{rollingMonthly
              ? "Past 12-month forecasts · " + (comparison.origins?.length || 0) + " test starts · lower % means closer to actual ingredient use. A new model must improve by at least 0.5 points overall and be closer for most ingredients. " + monthlySelectionReason
              : "Earlier tuning and test results only. The automatic monthly comparison will appear here after a new-data retrain."}</p>
            {!rollingMonthly ? <div className="model-chart-legend"><span><i className="tune" />Tuning year</span><span><i className="test" />Test year</span></div> : null}
            <div className="model-chart" role="group" aria-label="12-month forecast error comparison. Lower bars mean smaller forecast errors.">
              {[...comparison.rows].sort((a, b) =>
                (rollingMonthly ? (Number.isFinite(a.error) ? a.error : Infinity) : a.tuning_error) -
                (rollingMonthly ? (Number.isFinite(b.error) ? b.error : Infinity) : b.tuning_error))
                .map((row) => <div key={row.model} className={`model-chart-row${row.selected ? " selected" : ""}`}>
                  <div className="model-chart-name">
                    {monthlyModelNames[row.model] || row.model}{row.selected ? <b>Selected</b> : null}
                    {rollingMonthly && Number.isFinite(row.ingredient_wins_vs_current)
                      ? <small>{row.ingredient_wins_vs_current}/{row.ingredients_compared} ingredients better than current</small>
                      : null}
                  </div>
                  <div className="model-bar-pair">
                    {rollingMonthly
                      ? <div className="model-bar-line">
                          <span>12 mo</span><div className="model-bar-track"><i className="tune" style={{ width: (Math.max(2, (row.error || 0) / maxError * 100)) + "%" }} /></div><b>{Number.isFinite(row.error) ? (row.error * 100).toFixed(1) + "%" : "—"}</b>
                        </div>
                      : [["tune", row.tuning_error], ["test", row.test_error]].map(([kind, value]) => <div className="model-bar-line" key={kind}>
                          <span>{kind === "tune" ? "Tune" : "Test"}</span><div className="model-bar-track"><i className={kind} style={{ width: (Math.max(2, value / maxError * 100)) + "%" }} /></div><b>{(value * 100).toFixed(1)}%</b>
                        </div>)}
                  </div>
                </div>)}
            </div>
          </details> : null}
        </article>
      </div>
    </section>
  </div>;
}
