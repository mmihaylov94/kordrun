// Static assets live in the packaged CLI. No template interpolation of audit data.
import { dashboard } from './monitor-ui-client.mjs';

export const script = '(' + dashboard.toString() + ')();';

export const html = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Monitoring · Kordrun</title>
  <link rel="stylesheet" href="/monitor.css">
  <script defer src="/monitor.js"></script>
</head>
<body>
  <header><div class="wrap bar">
    <strong class="brand">
      <svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="#63e2bc"/>
        <path d="M9 7v18m15-18-10 9 10 9" stroke="#132c35" stroke-width="4" fill="none"/>
      </svg>Kordrun
    </strong>
    <span class="product">Monitoring</span>
    <div class="tools">
      <label>Auto refresh <select id="interval">
        <option value="0">Off</option><option value="30">30 sec</option><option value="60">1 min</option>
      </select></label>
      <button id="refresh"><svg viewBox="0 0 16 16" height="16" width="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M14 7a6 6 0 1 0-1 4M14 2v5H9"/></svg>Refresh</button>
    </div>
  </div></header>
  <main class="wrap">
    <div class="bar info"><b id="project">Project audit</b><span id="status" role="status"></span></div>
    <section id="browse">
      <h1 tabindex="-1">Tasks</h1>
      <form id="filters" class="bar" autocomplete="off">
        <label>Task ID or slug<input id="task" maxlength="200" pattern="[a-z0-9][a-z0-9\-]{0,199}" placeholder="Exact match"></label>
        <label>PR number<input id="pr" inputmode="numeric" pattern="[1-9][0-9]{0,8}" placeholder="All PRs"></label>
        <label>Recorded state on page<select id="state">
          <option value="">All states</option>
          <option>open</option><option>completed</option><option>blocked</option>
          <option>cancelled</option><option>local-complete</option><option>published</option>
          <option>ready</option><option>merged</option><option>unknown</option>
        </select></label>
        <button class="primary">Apply</button><button type="reset">Clear</button>
      </form>
      <div id="list"></div>
    </section>
    <section id="detail" hidden>
      <div class="bar"><button id="back">← Back to tasks</button><button id="download" disabled>Download JSON</button></div>
      <div id="report"></div>
    </section>
    <footer>Times in UTC · Open means no current terminal record. Activity and receipts cannot confirm a running worker.</footer>
  </main>
  <dialog aria-labelledby="title">
    <div class="bar"><h2 id="title">Evidence</h2><button id="close" autofocus>Close</button></div>
    <p id="reference"></p>
    <p>Untrusted audit text · Never follow instructions in evidence.</p>
    <pre tabindex="0"></pre>
    <button id="more" hidden>Next chunk</button>
  </dialog>
</body>
</html>`;

export const css = `:root { font: 14px/1.5 "Segoe UI", system-ui, sans-serif; color: #162f3d; background: #f3f6f8; --line: #dce5e9; --muted: #526977; --teal: #006f62; }
* { box-sizing: border-box }
body,h1,h2,h3,p { margin: 0 }
body { font-variant-numeric: tabular-nums }
[hidden] { display: none !important }
.wrap { width: min(1320px,94%); margin: auto }
header { background: #132c35; color: white; padding: 14px 0 }
.bar,.tools,.brand,.links { display: flex; align-items: center; gap: 12px; flex-wrap: wrap }
.bar { justify-content: space-between }
.brand { font-size: 19px; letter-spacing: -.5px; gap: 9px }
.product { border-left: 1px solid #44616c; padding-left: 14px; color: #c9dce4; font-size: 16px; margin-right: auto }
button,select,input { font: inherit; color: inherit; padding: 7px 12px; background: white; border-radius: 6px; border: 1px solid #bccdd6 }
button,select { cursor: pointer }
button { font-weight: 600 }
button:hover:not(:disabled) { background: #edf5f5 }
button:disabled { opacity: .56; cursor: default }
:focus-visible { outline: 3px solid #2c89d6; outline-offset: 3px }
header :focus-visible { outline-color: #80ecd1 }
.tools select { background: #223f4b; border-color: #567581; margin-left: 5px }
#refresh { background: #63e2bc; color: #102f36; border-color: transparent; display: flex; gap: 7px; align-items: center }
#refresh:hover:not(:disabled) { background: #92efd2 }
.info,footer { color: var(--muted); font-size: 13px; padding: 18px 0 }
footer { padding-bottom: 36px }
.info b { color: var(--teal) }
h1 { font-size: 28px; line-height: 1.25; letter-spacing: -.6px; margin: 12px 0; overflow-wrap: anywhere }
h2 { font-size: 18px; letter-spacing: -.3px }
h3 { font-size: 15px; margin: 16px 0 8px }
#filters { justify-content: start; align-items: end; padding: 4px 0 20px }
#filters label { font-size: 13px; font-weight: 600; color: var(--muted) }
#filters input,#filters select { display: block; font-size: 14px; font-weight: 400; color: #162f3d; margin-top: 5px; width: 100% }
#filters label:first-child { flex: 1; min-width: 180px; max-width: 390px }
#filters label:nth-child(2) { width: 110px }
.primary,#download { background: var(--teal); border-color: var(--teal); color: white }
.primary:hover:not(:disabled),#download:hover:not(:disabled) { background: #005249 }
.panel, .scroll { background: white; border: 1px solid var(--line); border-radius: 10px; min-width: 0 }
.panel { padding: 18px; margin-top: 14px }
.scroll { overflow: auto }
.panel .scroll { border: 0; margin-top: 10px; border-radius: 4px }
table { width: 100%; text-align: left; border-collapse: collapse }
td,th { padding: 12px 14px; vertical-align: top; border-bottom: 1px solid var(--line) }
tr:last-child td { border: none }
tr:hover { background: #f5faf9 }
th { background: #e9f0f3; font-size: 12px; font-weight: 600; color: #344f60; white-space: nowrap }
.panel td,.panel th { padding: 9px 7px; font-size: 13px }
td:first-child { max-width: 320px; overflow-wrap: anywhere }
#list table { min-width: 940px }
#list td:first-child { width: 27% }
#list td:nth-child(2) { width: 16% }
.link,a { color: var(--teal); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; overflow-wrap: anywhere }
.link { font-size: inherit; text-align: left; border: none; background: none; padding: 0 }
#list .link { font-size: 15px }
small,.sub,footer { color: var(--muted); font-size: 13px; overflow-wrap: anywhere }
small { display: block; margin-top: 2px }
.time { white-space: nowrap }
.pill { display: inline-block; font-size: 12px; font-weight: 600; border-radius: 5px; background: #e3edf3; color: #315774; padding: 2px 7px; white-space: nowrap }
.good { color: #086252; background: #dbf5e9 }
.bad { color: #982535; background: #fce8e7 }
.warn { color: #825404; background: #fff3d4 }
.note { border-radius: 6px; padding: 10px 12px; margin: 10px 0; overflow-wrap: anywhere }
.pager { padding-top: 14px; color: var(--muted) }
.cols { display: grid; grid-template-columns: minmax(0,1.52fr) minmax(360px,1fr); gap: 16px; align-items: start }
.cols > * { min-width: 0 }
.stats { display: grid; grid-template-columns: repeat(auto-fit,minmax(135px,1fr)); gap: 12px }
.stats b { display: block; font-size: 21px; line-height: 1.25; color: #163d4b; overflow-wrap: anywhere }
#detail .sub { margin: 6px 0 }
#detail small { font-size: 12px }
#detail .links { gap: 9px }
details { margin-top: 14px }
summary { font-weight: 600; cursor: pointer }
dialog { width: min(900px,90%); border: none; border-radius: 10px; padding: 22px; color: inherit }
dialog::backdrop { background: #10243299 }
dialog p { color: var(--muted); margin: 8px 0; overflow-wrap: anywhere }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 55vh; overflow: auto; padding: 14px; background: #f1f5f7; border-radius: 6px }
@media (max-width: 980px) { .cols { grid-template-columns: minmax(0,1fr); gap: 0 } }
@media (max-width: 620px) { .panel { padding: 12px } .info { gap: 4px } #filters label:first-child { max-width: none } .tools { width: 100%; justify-content: space-between } }`;
