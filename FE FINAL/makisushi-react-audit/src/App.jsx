// App shell: loads the data from /api/dashboard, holds the page state, and lays out the screen like a
// Power BI report: a top bar, a row of slicers across the top of the page, and the pages in a navigation sidebar on the left.
import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { AppCtx } from "./AppContext.js";
import { initModel, selectPlan, LAST, fd, fdAsOf, filtered, win, MONTHS, D } from "./lib/model.js";
import { PAGES, DESTINATIONS, HEADS, SHORT_RANGE, SUBTABS, tabOf } from "./lib/constants.js";

// the period the page's numbers cover, printed beside the page title
const PERIOD_PAGES = new Set(["inv", "waste", "sales"]);
function periodText(S) {
  const w = win(S);
  const name = S.year ? (S.month === "" ? String(S.year) : `${MONTHS[+S.month]} ${S.year}`) : SHORT_RANGE[S.range] ? `Last ${SHORT_RANGE[S.range]}` : "All data";
  return `${name} · ${fd(w.a, true)} to ${fd(w.b, true)}`;
}
import { planDates } from "./lib/operations.js";
import { downloadCsv } from "./lib/actions.js";
import { TipLayer } from "./components/ui.jsx";
import { ActiveFilters, Controls, filtersFor } from "./components/Controls.jsx";
import { SalesPage } from "./pages/SalesPage.jsx";
import { WastePage } from "./pages/WastePage.jsx";
import { InvPage } from "./pages/InvPage.jsx";
import { PredPage } from "./pages/PredPage.jsx";
import { BuyPage } from "./pages/BuyPage.jsx";
import { TrackPage } from "./pages/TrackPage.jsx";
import { TodayPage } from "./pages/TodayPage.jsx";
import { ReportsPage } from "./pages/ReportsPage.jsx";
import { Icon } from "./components/Icons.jsx";
import { LoginPage } from "./login/LoginPage.jsx";
import { AccountMenu } from "./login/AccountMenu.jsx";
import { wasSignedIn, rememberSignIn, forgetSignIn } from "./login/auth.js";

// the loading screen: what is happening, and how long it has taken (the first load after the server starts can take a minute)
function LoadingNote() {
  const [sec, setSec] = useState(0);
  useEffect(() => { const t = setInterval(() => setSec((s) => s + 1), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="panel empty" role="status">
      <b>Loading the dashboard data from Supabase… {sec} s</b>
      <p className="note">The first load after the server starts reads every table and can take up to a minute and a half. After that, pages open at once.</p>
    </div>
  );
}

const initialPage = () => {
  try {
    const h = window.location.hash.slice(1);
    if (PAGES.includes(h)) return h;
  } catch (e) { /* no hash */ }
  return "today";
};

const initialState = () => ({
  topcat: "", topby: "n", year: null, month: "", yoyBy: "total", report: "orders", wyear: "",
  showHelp: false, allrows: false, invAll: false, heat: "all", ptab: "forecast", lr: 12, planRun: null,
  wi: 1, week: 0, grain: "", range: 90, cat: "", chan: "", mixBy: "cat", agg: "year", ing: 0, sup: 0,
  store: "", scen: "Base", sel: 0,
  stab: "overview", ttab: "", itab: "monitor", wtab: "where", btab: "next",
  page: initialPage(),
});

// used while the data loads or if it fails
const Screen = ({ children }) => (
  <div className="pbi-app">
    <main className="pbi-page">{children}</main>
  </div>
);

export default function App() {
  const [status, setStatus] = useState({ loading: true, error: null });
  const [signedIn, setSignedIn] = useState(wasSignedIn);
  const [S, setS] = useState(initialState);
  const up = null;   // data comes from the daily upload form (n8n), not from this page
  const [toastMsg, setToastMsg] = useState(null);
  const exp = useRef({});
  const toastTimer = useRef(null);

  // load the dashboard data from the server (which reads Supabase), once the user has signed in
  useEffect(() => {
    if (!signedIn) return undefined;
    let cancelled = false;
    fetch("/api/dashboard")
      .then(async (r) => {
        // the server session has ended (12 hours, or the browser was closed): show the sign-in page again
        if (r.status === 401) { forgetSignIn(); if (!cancelled) setSignedIn(false); return null; }
        const j = await r.json();
        if (!r.ok) throw new Error(j.detail || j.error || r.statusText);
        return j;
      })
      .then((j) => {
        if (cancelled || !j) return;
        initModel(j);
        setStatus({ loading: false, error: null });
      })
      .catch((e) => {
        if (!cancelled) setStatus({ loading: false, error: e.message });
      });
    return () => { cancelled = true; };
  }, [signedIn]);

  const set = useCallback((patch) => setS((s) => ({ ...s, ...patch })), []);
  const toast = useCallback((msg) => {
    setToastMsg(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 2400);
  }, []);
  const goto = useCallback((page, patch = {}) => {
    setS((s) => ({
      ...s,
      ...(s.page !== page ? { cat: "", chan: "", ing: 0, sup: 0, store: "", sel: 0, wi: 1 } : {}),
      ...patch,
      page,
    }));
    try { history.replaceState(null, "", "#" + page); } catch (e) { /* ignore */ }
    window.scrollTo(0, 0);
  }, []);
  const openLink = ([page, tab]) => {
    const key = SUBTABS[page]?.key;
    goto(page, { ...(key ? { [key]: page === "track" ? "" : tab } : {}), ...(page === "buy" && tab === "next" ? { orderWeek: 0, orderSupplier: 0 } : {}) });
  };

  // sign out: forget the sign-in and show the login page; the next sign-in loads the data again
  const signOut = useCallback(() => {
    forgetSignIn();
    setStatus({ loading: true, error: null });
    setSignedIn(false);
  }, []);

  // export helper used by the pages
  exp.current.onExport = (name) => {
    const rows = exp.current[name];
    if (rows) downloadCsv("makisushi_" + name + ".csv", rows, toast);
  };

  const ctx = useMemo(() => ({ S, set, exp, goto, toast, up, openUpload: () => {}, removeUpload: () => {} }), [S, set, goto, toast, up]);

  if (!signedIn) {
    return <LoginPage onSignIn={() => { rememberSignIn(); setSignedIn(true); }} />;
  }
  if (status.loading) {
    return <Screen><LoadingNote /></Screen>;
  }
  if (status.error) {
    return (
      <Screen>
        <div className="panel"><h2>The data could not be loaded</h2>
          <p className="note">{status.error}</p>
          <p className="note">Check that the server is running (npm start) and that DATABASE_URL in .env is correct.</p>
        </div>
      </Screen>
    );
  }

  selectPlan(S.planRun || D.defaultRun);
  const filters = filtersFor(S);
  const F = filtered({ ing: filters.ingredient ? S.ing : 0, sup: filters.supplier ? S.sup : 0, store: filters.storage ? S.store : "" });
  const dates = planDates();
  const stale = dates.snapshotStale;
  const activeTab = tabOf(S.page, S);
  const destination = DESTINATIONS.find(([, , links]) => links.some(([page, tab]) =>
    S.page === page && (S.page !== "pred" || activeTab === tab)
  ));
  const activeLink = { inv: ["risk", "status"].includes(activeTab) ? "monitor" : activeTab,
    buy: activeTab === "level" ? "next" : activeTab, track: "w1" }[S.page] || activeTab;
  const links = destination[2];
  const showPlanStatus = ["buy", "track"].includes(S.page) || (S.page === "inv" && activeTab !== "outs") || (S.page === "pred" && activeTab === "forecast");
  const showPeriod = PERIOD_PAGES.has(S.page) && filters.period;
  const dataPill = `Data as of ${fdAsOf(LAST)}`;
  const UPLOAD_FORM = "https://proficient-mouse.pikapod.net/form/makisushi-upload-7h3k9q";
  const headings = { next: "Order plan", prep: "Daily prep", level: "Compare policies",
    monitor: "Exceptions", risk: "Stock risk", status: "Stock inventory", outs: "Stockout history",
    where: "Waste summary", when: "Waste log", forecast: "14-day forecast", year: "Monthly outlook",
    weather: "Demand patterns", overview: "Sales", time: "Ingredient use" };
  const title = headings[activeTab] || HEADS[S.page][0];

  let body;
  if (S.page === "sales") body = <SalesPage F={F} />;
  else if (S.page === "reports") body = <ReportsPage F={F} />;
  else if (S.page === "track") body = <TrackPage />;
  else if (!F.length) body = <div className="panel empty">No ingredients match these filters. Press Reset.</div>;
  else if (S.page === "today") body = <TodayPage F={F} />;
  else if (S.page === "buy") body = <BuyPage F={F} />;
  else if (S.page === "pred") body = <PredPage F={F} />;
  else if (S.page === "inv") body = <InvPage F={F} />;
  else body = <WastePage F={F} />;

  return (
    <AppCtx.Provider value={ctx}>
      <div className="pbi-app">
        <header className="pbi-top top">
          <a className="logo" href="#today" onClick={(e) => { e.preventDefault(); goto("today"); }} aria-label="Makisushi Japanese Restaurant"><img src="/logo.png" alt="Makisushi Japanese Restaurant" /></a>
          <div className="topr">
            <span className={`pill${stale ? " stale" : ""}`} title={stale ? "The data has not been updated for more than 2 days. Send the latest daily upload." : undefined}>
              <span className="dot" /><span id="datapill">{dataPill}</span>
            </span>
            {stale && (
              <a className="btn pri noprint upl" href={UPLOAD_FORM} target="_blank" rel="noreferrer" aria-label="Upload the latest data">
                <span className="upl-ico"><Icon name="upload" size={18} /></span><span className="upl-t">Upload the latest data</span>
              </a>
            )}
          </div>
          {/* phones: the side navigation (and its account menu) is a row of icons, so Sign out sits here, at the top right */}
          <div className="top-acct noprint"><AccountMenu user="Admin" onSignOut={signOut} /></div>
        </header>

        <div className="pbi-body">
          <nav className="pbi-nav noprint" aria-label="Pages">
            <div className="nav-top">
              {DESTINATIONS.map(([name, icon, routes]) => (
                <button key={name} className="nav-item" aria-current={name === destination[0] ? "page" : undefined}
                  onClick={() => openLink(routes[0])}>
                  <Icon name={icon} /><span>{name}</span>
                </button>
              ))}
            </div>
            <div className="nav-acct"><AccountMenu user="Admin" onSignOut={signOut} /></div>
          </nav>
          <div className="pbi-main">
          {links.length > 1 && <nav className="section-tabs noprint" aria-label={destination[0] + " views"}>
            {links.map(([page, tab, label]) => <button key={page + tab}
              aria-current={S.page === page && (!tab || activeLink === tab) ? "true" : undefined}
              onClick={() => openLink([page, tab])}>{label}</button>)}
          </nav>}
          {Object.entries(filters).some(([key, enabled]) => enabled && key !== "forecastIngredient") && <div className="pbi-slicers noprint" id="filters" aria-label="Filters"><Controls /></div>}
          <main className="pbi-page" id="main">
            <div className="pagehead">
              <h1>{title}</h1>
              {showPeriod && S.range === 90 && !S.year && <span className="pagewin">{periodText(S)}</span>}
              <ActiveFilters period={filters.period ? periodText(S) : ""} />
            </div>
            <div className="print-title">Makisushi Japanese Restaurant · {title} · {dataPill}</div>
            {showPlanStatus && <div className={"plan-status" + (dates.historical ? " historical" : "")}>
              <strong>{dates.label}</strong><span>{dates.scope}</span>
              {dates.historical && <span>Verify stock on hand and load an up-to-date plan before placing orders or preparing food.</span>}
            </div>}
            {body}
          </main>
          </div>
        </div>
      </div>
      <TipLayer />
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      <div id="printarea" />
    </AppCtx.Provider>
  );
}
