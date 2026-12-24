export function shellHtml(nonce: string, cspSource: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}' ${cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BAI2 Viewer</title>
<style nonce="${nonce}">
:root { --credit: var(--vscode-charts-green, #3fb950); --debit: var(--vscode-charts-orange, #d29922); --err: var(--vscode-errorForeground, #f85149); --warn: var(--vscode-editorWarning-foreground, #cca700); --info: var(--vscode-editorInfo-foreground, #3794ff); }
* { box-sizing: border-box; }
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0 16px 40px; margin: 0; }
code { font-family: var(--vscode-editor-font-family); font-size: .95em; }
a { color: var(--vscode-textLink-foreground); text-decoration: none; }
a:hover { text-decoration: underline; }
.muted { color: var(--vscode-descriptionForeground); }
.r { text-align: right; }
header.top { display: flex; flex-wrap: wrap; gap: 12px 24px; align-items: center; padding: 14px 0 8px; }
header.top h1 { font-size: 1.35em; margin: 0 0 2px; font-weight: 600; }
.title { flex: 1 1 260px; }
.status { display: flex; gap: 6px; }
.pill { padding: 2px 10px; border-radius: 10px; font-weight: 600; font-size: .9em; border: 1px solid currentColor; }
.pill.ok { color: var(--credit); } .pill.error { color: var(--err); } .pill.warning { color: var(--warn); } .pill.information { color: var(--info); }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: 1px solid transparent; padding: 4px 10px; border-radius: 3px; cursor: pointer; font: inherit; }
button:hover { background: var(--vscode-button-secondaryHoverBackground); }
button:focus-visible, a:focus-visible, summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
nav.tabs { display: flex; gap: 2px; border-bottom: 1px solid var(--vscode-panel-border, #8884); margin-bottom: 14px; position: sticky; top: 0; background: var(--vscode-editor-background); z-index: 2; }
nav.tabs button { background: none; color: var(--vscode-foreground); border: none; border-bottom: 2px solid transparent; border-radius: 0; padding: 8px 14px; opacity: .75; }
nav.tabs button[aria-selected="true"] { opacity: 1; border-bottom-color: var(--vscode-focusBorder, #007fd4); font-weight: 600; }
.count { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); border-radius: 9px; padding: 0 6px; font-size: .85em; }
.tabpane { display: none; } .tabpane.active { display: block; }
details.card, details.batch { border: 1px solid var(--vscode-panel-border, #8884); border-radius: 4px; margin: 8px 0; background: var(--vscode-editorWidget-background, transparent); }
details.batch { background: transparent; }
summary { padding: 6px 10px; cursor: pointer; display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
details.batch > summary { font-size: 1.02em; padding: 8px 10px; background: var(--vscode-sideBarSectionHeader-background, #8881); }
details.batch > :not(summary) { margin-left: 10px; margin-right: 10px; }
.spacer { flex: 1; }
.rt { font-weight: 600; }
.missing-card { padding: 8px 10px; border-color: var(--err); }
table { border-collapse: collapse; width: 100%; }
th { text-align: left; font-weight: 600; color: var(--vscode-descriptionForeground); padding: 4px 8px; border-bottom: 1px solid var(--vscode-panel-border, #8884); white-space: nowrap; }
td { padding: 3px 8px; vertical-align: top; border-bottom: 1px solid #8882; }
table.fields { margin: 0 0 8px; } table.fields td.cols { color: var(--vscode-descriptionForeground); white-space: nowrap; }
table.fields td.val code { background: var(--vscode-textCodeBlock-background); padding: 0 4px; border-radius: 3px; white-space: pre-wrap; word-break: break-all; }
tr.entry { cursor: pointer; } tr.entry:hover td { background: var(--vscode-list-hoverBackground); }
tr.detail > td { background: var(--vscode-editorWidget-background, #8881); padding: 8px 12px 10px; }
.addenda-title { margin: 8px 0 4px; font-weight: 600; color: var(--vscode-descriptionForeground); }
.amt.credit { color: var(--credit); } .amt.debit { color: var(--debit); } td.amt { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
td.num { text-align: center; }
.sev { font-weight: 700; white-space: nowrap; } .sev.error { color: var(--err); } .sev.warning { color: var(--warn); } .sev.information, .sev.hint { color: var(--info); }
tr.bad.error > td:first-child, tr.bad.error > td:nth-child(1) { box-shadow: inset 3px 0 var(--err); }
tr.bad.warning > td:first-child { box-shadow: inset 3px 0 var(--warn); }
tr.bad.information > td:first-child, tr.bad.hint > td:first-child { box-shadow: inset 3px 0 var(--info); }
.msg { font-size: .92em; margin-top: 2px; } .msg.error { color: var(--err); } .msg.warning { color: var(--warn); } .msg.information, .msg.hint { color: var(--info); }
table.recon { width: auto; min-width: 420px; margin: 6px 0 10px; } tr.ok td:last-child { color: var(--credit); } tr.bad td:last-child { color: var(--err); }
.notice, .pad { margin: 10px 0; padding: 8px 10px; border-left: 3px solid var(--info); background: var(--vscode-editorWidget-background, #8881); }
.ok-banner { padding: 16px; color: var(--credit); font-weight: 600; }
.chip { font-size: .8em; padding: 0 6px; border: 1px solid currentColor; border-radius: 8px; color: var(--info); }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 8px; margin-bottom: 14px; }
.tile { border: 1px solid var(--vscode-panel-border, #8884); border-radius: 4px; padding: 8px 10px; }
.tile-label { color: var(--vscode-descriptionForeground); font-size: .85em; } .tile-value { font-size: 1.25em; font-weight: 600; font-variant-numeric: tabular-nums; }
.tile.credit .tile-value { color: var(--credit); } .tile.debit .tile-value { color: var(--debit); } .tile.warn .tile-value { color: var(--warn); }
.grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 12px; margin-bottom: 12px; }
.panel { border: 1px solid var(--vscode-panel-border, #8884); border-radius: 4px; padding: 4px 12px 12px; margin-bottom: 12px; overflow-x: auto; }
.grid2 .panel { margin-bottom: 0; }
.panel h3 { margin: 10px 0 8px; font-size: 1em; }
.bars { display: flex; flex-direction: column; gap: 6px; }
.bar-row { display: grid; grid-template-columns: minmax(90px, 36%) 1fr auto; gap: 8px; align-items: center; }
.bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar { height: 10px; background: var(--vscode-input-background, #8882); border-radius: 5px; overflow: hidden; margin: 1px 0; }
.bar i { display: block; height: 100%; width: 0; background: var(--vscode-charts-blue, #3794ff); border-radius: 5px; }
.bar.credit i { background: var(--credit); } .bar.debit i { background: var(--debit); }
.bar-val { font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
.legend { margin-bottom: 8px; color: var(--vscode-descriptionForeground); } .sw { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin: 0 4px 0 8px; } .sw.credit { background: var(--credit); } .sw.debit { background: var(--debit); }
table.plain td, table.plain th { padding: 4px 8px; }
details.account { border: 1px solid var(--vscode-panel-border, #8884); border-radius: 4px; margin: 8px 0; }
details.account > summary { padding: 6px 10px; }
details.account > :not(summary) { margin-left: 10px; margin-right: 10px; }
.scroll { overflow-x: auto; }
table.balances { width: auto; min-width: 460px; margin: 4px 0 10px; }
td.text { max-width: 340px; overflow-wrap: anywhere; }
h2.currency { font-size: 1.1em; margin: 18px 0 8px; }
</style>
</head>
<body>
<div id="app"><p class="muted">Loading…</p></div>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const app = document.getElementById('app');
  let state = vscode.getState() || { tab: 'structure' };

  function applyWidths() { document.querySelectorAll('.bar i[data-w]').forEach(function (el) { el.style.width = el.getAttribute('data-w') + '%'; }); }
  function showTab(tab) {
    state.tab = tab; vscode.setState(state);
    document.querySelectorAll('.tabpane').forEach(function (p) { p.classList.toggle('active', p.getAttribute('data-pane') === tab); });
    document.querySelectorAll('nav.tabs button').forEach(function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === tab)); });
    applyWidths();
  }

  window.addEventListener('message', function (ev) {
    const msg = ev.data;
    if (msg.type !== 'render') { return; }
    if (msg.tab) { state.tab = msg.tab; }
    const closed = new Set(); const opened = new Set();
    app.querySelectorAll('details[data-id]').forEach(function (d) { (d.open ? opened : closed).add(d.getAttribute('data-id')); });
    const shownRows = new Set();
    app.querySelectorAll('tr.detail:not([hidden])').forEach(function (r) { shownRows.add(r.id); });
    const y = window.scrollY;
    app.innerHTML = msg.html;
    app.querySelectorAll('details[data-id]').forEach(function (d) {
      const id = d.getAttribute('data-id');
      if (opened.has(id)) { d.open = true; } else if (closed.has(id)) { d.open = false; }
    });
    shownRows.forEach(function (id) { const r = document.getElementById(id); if (r) { r.hidden = false; } });
    showTab(state.tab);
    window.scrollTo(0, y);
  });

  document.addEventListener('click', function (ev) {
    const t = ev.target.closest('[data-line],[data-action],[data-tab],[data-toggle]');
    if (!t) { return; }
    if (t.hasAttribute('data-line')) { ev.preventDefault(); ev.stopPropagation(); vscode.postMessage({ type: 'reveal', line: Number(t.getAttribute('data-line')) }); }
    else if (t.hasAttribute('data-action')) { vscode.postMessage({ type: t.getAttribute('data-action') }); }
    else if (t.hasAttribute('data-tab')) { showTab(t.getAttribute('data-tab')); }
    else if (t.hasAttribute('data-toggle')) { const r = document.getElementById(t.getAttribute('data-toggle')); if (r) { r.hidden = !r.hidden; } }
  });
  vscode.postMessage({ type: 'ready' });
})();
</script>
</body>
</html>`;
}
