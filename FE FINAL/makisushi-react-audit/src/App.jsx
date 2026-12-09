// App shell: loads the data from /api/dashboard, holds the page state, and lays out the screen like a
// Power BI report: a top bar, a row of slicers across the top of the page, and the pages in a navigation sidebar on the left.
import { Component, Fragment, useEffect, useMemo, useRef, useState, useCallback } from "react";
import { AppCtx } from "./AppContext.js";
import { initModel, selectPlan, LAST, D0, fdAsOf, filtered, D } from "./lib/model.js";
import { NAVN, PAGES, NAV_GROUPS, HEADS, SUBTABS, tabOf } from "./lib/constants.js";
import { downloadCsv } from "./lib/actions.js";
import { TipLayer } from "./components/ui.jsx";
import { Controls, filtersFor } from "./components/Controls.jsx";
import { SalesPage } from "./pages/SalesPage.jsx";
import { WastePage } from "./pages/WastePage.jsx";
import { InvPage } from "./pages/InvPage.jsx";
import { PredPage, WeatherCalendarPage } from "./pages/PredPage.jsx";
import { BuyPage } from "./pages/BuyPage.jsx";
import { TrackPage } from "./pages/TrackPage.jsx";
import { TodayPage } from "./pages/TodayPage.jsx";
import { ReportsPage } from "./pages/ReportsPage.jsx";
import { ModelsPage } from "./pages/ModelsPage.jsx";
import { Icon } from "./components/Icons.jsx";
import { LoginPage } from "./login/LoginPage.jsx";
import { AccountMenu } from "./login/AccountMenu.jsx";
import { wasSignedIn, rememberSignIn, rememberedUser, forgetSignIn } from "./login/auth.js";
import { AccountSettingsPage } from "./pages/AccountSettingsPage.jsx";

const ROLE_PAGES = {
  admin: new Set(["today", "buy", "track", "waste", "inv", "pred", "sales", "weather", "reports", "models", "account"]),
  manager: new Set(["today", "buy", "track", "waste", "inv", "pred", "sales", "weather", "reports"]),
  staff: new Set(["today", "track", "waste", "inv"]),
};
const canOpenPage = (role, page) => (ROLE_PAGES[role] || ROLE_PAGES.staff).has(page);

// the loading screen: what is happening, and how long it has taken (the first load after the server starts can take a minute)
function LoadingNote() {
  const [sec, setSec] = useState(0);
  useEffect(() => { const t = setInterval(() => setSec((s) => s + 1), 1000); return () => clearInterval(t); }, []);
  return (
    <section className="loading-screen" role="status" aria-live="polite" aria-label="We’re bringing in your latest data">
      <div className="loading-card">
        <div className="loading-art" aria-hidden="true">
          <div className="loading-plate"><i /><i /><i /><i /></div>
          <div className="loading-roll"><span className="loading-rice"><i /><i /><i /></span></div>
          <span className="loading-garnish garnish-a" /><span className="loading-garnish garnish-b" />
        </div>
        <h1 className="loading-message">We’re bringing in your latest data</h1>
        <div className="loading-track" role="progressbar" aria-label="Loading dashboard data"><span /></div>
        <div className="loading-foot"><span>Connecting to Supabase</span><span aria-hidden="true">{sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`} elapsed</span></div>
      </div>
    </section>
  );
}

const initialPage = () => {
  try {
    const h = window.location.hash.slice(1);
    if (PAGES.some((p) => p[0] === h)) return h;
  } catch (e) { /* no hash */ }
  return "today";
};

const initialState = () => ({
  topcat: "", topby: "n", year: null, month: "", yoyBy: "total", report: "orders", wyear: "",
  showHelp: false, allrows: false, invAll: false, heat: "all", ptab: "forecast", lr: 12, planRun: null,
  wi: 1, week: 0, grain: "", range: 90, cat: "", chan: "", mixBy: "cat", agg: "year", ing: 0, sup: 0,
  store: "", scen: "Base", sel: 0,
  stab: "overview", ttab: "w1", itab: "status", wtab: "where", btab: "orders",
  page: initialPage(),
});

// used while the data loads or if it fails
const Screen = ({ children }) => (
  <div className="pbi-app">
    <main className="pbi-page">{children}</main>
  </div>
);

class PageErrorBoundary extends Component {
  state = { error: null, componentStack: "" };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    console.error(`Page render failed: ${this.props.page}`, error, info);
    this.setState({ componentStack: info.componentStack || "" });
  }
  render() {
    if (!this.state.error) return this.props.children;
    const message = typeof this.state.error === "string" ? this.state.error : this.state.error?.message || "No error message was provided.";
    return (
      <section className="panel" role="alert">
        <h2>{this.props.page} could not load</h2>
        <p className="note">Reload the dashboard. If this keeps happening, share the details below.</p>
        <details open><summary>Error details</summary><p>{message}</p>{this.state.componentStack && <pre className="note" style={{ whiteSpace: "pre-wrap" }}>{this.state.componentStack}</pre>}</details>
        <button className="btn" type="button" onClick={() => window.location.reload()}>Reload dashboard</button>
      </section>
    );
  }
}

export default function App() {
  const [status, setStatus] = useState({ loading: true, error: null });
  const [signedIn, setSignedIn] = useState(wasSignedIn);
  const [account, setAccount] = useState(rememberedUser);
  const [S, setS] = useState(initialState);
  const [navExpanded, setNavExpanded] = useState("");
  const [toastMsg, setToastMsg] = useState(null);
  const exp = useRef({});
  const msgs = useRef({});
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
        setAccount(j.session);
        rememberSignIn(j.session);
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
  const goto = useCallback((page) => {
    if (!canOpenPage(account?.role || "admin", page)) page = "today";
    set({ page, cat: "", chan: "" });
    setNavExpanded(SUBTABS[page] ? page : "");
    try { history.replaceState(null, "", "#" + page); } catch (e) { /* ignore */ }
    window.scrollTo(0, 0);
  }, [account?.role, set, setNavExpanded]);

  const onNavPageClick = useCallback((page) => {
    if (S.page === page && SUBTABS[page]) {
      setNavExpanded((v) => v === page ? "" : page);
      return;
    }
    goto(page);
  }, [S.page, goto, setNavExpanded]);

  const openTab = useCallback((page, key, value) => {
    if (!canOpenPage(account?.role || "admin", page)) return;
    set({ page, [key]: value, cat: "", chan: "" });
    setNavExpanded(page);
    try { history.replaceState(null, "", "#" + page); } catch (e) { /* ignore */ }
  }, [account?.role, set, setNavExpanded]);

  // sign out: forget the sign-in and show the login page; the next sign-in loads the data again
  const signOut = useCallback(() => {
    forgetSignIn();
    setAccount(null);
    setStatus({ loading: true, error: null });
    setSignedIn(false);
  }, []);

  useEffect(() => {
    if (signedIn && account && !canOpenPage(account.role, S.page)) goto("today");
  }, [account, signedIn, S.page, goto]);

  // export helper used by the pages
  exp.current.onExport = (name) => {
    const rows = exp.current[name];
    if (rows) downloadCsv("makisushi_" + name + ".csv", rows, toast);
  };

  const ctx = useMemo(() => ({ S, set, exp, msgs, goto, toast }), [S, set, goto, toast]);

  if (!signedIn) {
    return <LoginPage onSignIn={(signedUser) => { rememberSignIn(signedUser); setAccount(signedUser); setSignedIn(true); }} />;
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
  const F = filtered(S);
  // how old the data is: the pill turns amber after 2 days
  const ageDays = Math.floor((Date.now() - (D0 + LAST * 864e5)) / 864e5);
  const stale = ageDays > 2;
  const missingStockCount = D.quality?.missingLatestInventory?.length || 0;
  const missingForecastCount = D.quality?.forecastMissingCells || 0;
  const dataPill = `Data as of ${fdAsOf(LAST)}`;
  const UPLOAD_FORM = "https://proficient-mouse.pikapod.net/form/makisushi-upload-7h3k9q";
  const h = HEADS[S.page];

  let body;
  if (S.page === "sales") body = <SalesPage F={F} />;
  else if (S.page === "weather") body = <WeatherCalendarPage S={S} set={set} />;
  else if (S.page === "reports") body = <ReportsPage F={F} />;
  else if (S.page === "models") body = <ModelsPage />;
  else if (S.page === "account") body = <AccountSettingsPage />;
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
          <div className="top-acct noprint"><AccountMenu user={account?.displayName || account?.username || "Admin"} role={account?.role || "admin"} onSignOut={signOut} onOpenModels={() => goto("models")} onOpenSettings={() => goto("account")} /></div>
        </header>

        <div className="pbi-body">
          <nav className="pbi-nav noprint" aria-label="Pages">
            <div className="nav-top">
              {NAV_GROUPS.map((g) => (
                <div className="nav-group" key={g}>
                  {g === "Reports" ? <div className="nav-sep" /> : <div className="nav-h">{g}</div>}
            {PAGES.filter((p) => p[2] === g && canOpenPage(account?.role || "admin", p[0])).map((p) => {
                    const sub = SUBTABS[p[0]], cur = p[0] === S.page, curTab = tabOf(p[0], S);
                    return (
                      <div key={p[0]} className={"nav-entry" + (cur ? " cur" : "") + (navExpanded === p[0] ? " open" : "")}>
                        <button className="nav-item" title={p[1]} aria-current={cur ? "page" : undefined} aria-expanded={sub ? navExpanded === p[0] : undefined} aria-controls={sub ? `nav-sub-${p[0]}` : undefined} onClick={() => onNavPageClick(p[0])}>
                          <Icon name={p[0]} /><span>{NAVN[p[0]]}</span>{sub && <i className="nav-caret" aria-hidden="true" />}
                        </button>
                        {sub && (
                          <div className="nav-sub" id={`nav-sub-${p[0]}`}>
                            {sub.list.map(([v, l]) => (
                              <button key={v} className="nav-subitem" aria-current={cur && curTab === v ? "true" : undefined} onClick={() => openTab(p[0], sub.key, v)}>{l}</button>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="nav-acct"><AccountMenu user={account?.displayName || account?.username || "Admin"} role={account?.role || "admin"} onSignOut={signOut} onOpenModels={() => goto("models")} onOpenSettings={() => goto("account")} /></div>
          </nav>
          <div className="pbi-main">
          {SUBTABS[S.page] && <details className="phone-subnav noprint" open={navExpanded === S.page} onToggle={(e) => setNavExpanded(e.currentTarget.open ? S.page : "")}>
            <summary>{(SUBTABS[S.page].list.find((t) => t[0] === tabOf(S.page, S)) || [])[1]}<i className="phone-subnav-caret" aria-hidden="true" /></summary>
            <div className="phone-subnav-options" role="group" aria-label="Sub-pages">{SUBTABS[S.page].list.map(([v, l]) => <button key={v} aria-current={tabOf(S.page, S) === v ? "true" : undefined} onClick={() => openTab(S.page, SUBTABS[S.page].key, v)}>{l}</button>)}</div>
          </details>}
          {Object.values(filtersFor(S)).some(Boolean) && <div className="pbi-slicers noprint" id="filters" aria-label="Filters"><Controls F={F} /></div>}
          <main className="pbi-page" id="main">
            <div className="pagehead">
              <h1>{h[0]}</h1>
              {SUBTABS[S.page] && <span className="subname">{(SUBTABS[S.page].list.find((t) => t[0] === tabOf(S.page, S)) || [])[1]}</span>}
            </div>
            <div className="print-title">Makisushi Japanese Restaurant · {h[0]} · {dataPill}</div>
            {(missingStockCount > 0 || missingForecastCount > 0) && <div className="freshness-alert" role="alert"><b>Some planning inputs are missing.</b> {missingStockCount > 0 ? `${missingStockCount} ingredients have no stock record for ${fdAsOf(LAST)}. ` : ""}{missingForecastCount > 0 ? `${missingForecastCount} ingredient-day forecast records are missing. ` : ""}Confirm stock counts and forecast coverage before acting on purchase or prep suggestions.</div>}
            <PageErrorBoundary key={S.page} page={h[0]}>{body}</PageErrorBoundary>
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
