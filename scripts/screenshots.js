// Regenerates docs/images/*.png for the README.
// Renders the extension's real webview HTML (preview, metrics, configuration) in headless Edge/Chrome
// with the VS Code "Dark Modern" theme variables, using the files in samples/.
//
//   npm run compile && node scripts/screenshots.js
//
// Set BROWSER to a Chromium-based browser path if it isn't found automatically.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'docs', 'images');
const tmp = fs.mkdtempSync(path.join(process.env.SHOT_TMP || os.tmpdir(), 'bai2-shots-'));
fs.mkdirSync(outDir, { recursive: true });

const browser = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => p && fs.existsSync(p));
if (!browser) {
  throw new Error('No Chromium-based browser found. Set the BROWSER environment variable.');
}

const { validate } = require(path.join(root, 'out/core/validator.js'));
const { renderBody } = require(path.join(root, 'out/view/render.js'));
const { shellHtml } = require(path.join(root, 'out/view/shell.js'));
const { RULE_FIELDS } = require(path.join(root, 'out/core/settings.js'));
const { RULE_CATALOG } = require(path.join(root, 'out/core/catalog.js'));

// VS Code "Dark Modern" values for the variables the webviews use.
const THEME = `
:root{--vscode-font-family:"Segoe UI",system-ui,sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:Consolas,"Courier New",monospace;
--vscode-editor-background:#1f1f1f;--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-textLink-foreground:#4daafc;
--vscode-focusBorder:#0078d4;--vscode-panel-border:#3c3c3c;--vscode-editorWidget-background:#202020;--vscode-badge-background:#616161;--vscode-badge-foreground:#f8f8f8;
--vscode-list-hoverBackground:#2a2d2e;--vscode-textCodeBlock-background:#2b2b2b;--vscode-input-background:#313131;--vscode-input-foreground:#cccccc;--vscode-input-border:#3c3c3c;
--vscode-button-background:#0078d4;--vscode-button-foreground:#ffffff;--vscode-button-hoverBackground:#026ec1;--vscode-button-secondaryBackground:#313131;--vscode-button-secondaryForeground:#cccccc;--vscode-button-secondaryHoverBackground:#3c3c3c;
--vscode-errorForeground:#f85149;--vscode-editorWarning-foreground:#cca700;--vscode-editorInfo-foreground:#3794ff;--vscode-charts-green:#89d185;--vscode-charts-orange:#d18616;--vscode-charts-blue:#57a5ff;
--vscode-sideBarSectionHeader-background:#181818;--vscode-diffEditor-insertedLineBackground:#9bb95533;}
html{background:#1f1f1f}`;

function page(html, message, afterRender) {
  const stub = `<script>
window.acquireVsCodeApi=function(){return{postMessage:function(m){if(m.type==='ready'){setTimeout(function(){window.dispatchEvent(new MessageEvent('message',{data:${JSON.stringify(message)}}));setTimeout(function(){${afterRender || ''}},50);},0);}},getState:function(){return undefined},setState:function(){}};};
</script>`;
  return html
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    .replace('<head>', `<head><style>${THEME}</style>`)
    .replace(/<script nonce=/, `${stub}<script nonce=`);
}

function shoot(name, html, width, height) {
  const file = path.join(tmp, `${name}.html`);
  fs.writeFileSync(file, html);
  const out = path.join(outDir, `${name}.png`);
  execFileSync(
    browser,
    ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${width},${height}`, '--virtual-time-budget=4000', `--screenshot=${out}`, 'file:///' + file.replace(/\\/g, '/')],
    { stdio: 'ignore' }
  );
  console.log('wrote', path.relative(root, out), fs.statSync(out).size, 'bytes');
}

const sample = (n) => validate(fs.readFileSync(path.join(root, 'samples', n), 'utf8'));
const opts = (name, extra) => ({ reveal: false, maxEntries: 500, fileName: name, ...extra });
const shell = shellHtml('x', '');

// 1. Preview: structure of a file with problems, first entry expanded.
shoot(
  'preview-structure',
  page(shell, { type: 'render', tab: 'structure', html: renderBody(sample('sample-with-errors.bai'), opts('sample-with-errors.bai')) }, `document.getElementById('e1').hidden=false;`),
  1180,
  1500
);

// 2. Problems tab.
shoot('preview-problems', page(shell, { type: 'render', tab: 'problems', html: renderBody(sample('sample-with-errors.bai'), opts('sample-with-errors.bai')) }), 1180, 720);

// 3. Metrics.
shoot(
  'metrics',
  page(shell, { type: 'render', tab: 'metrics', html: renderBody(sample('valid-prior-day.bai'), opts('valid-prior-day.bai', { profiles: ['Prior day'] })) }),
  1180,
  1550
);

// 4. Configuration screen. Capture the real panel HTML through a stubbed `vscode` module.
let configHtml;
const stub = {
  window: { createWebviewPanel: () => ({ webview: { set html(v) { configHtml = v; }, onDidReceiveMessage() {}, postMessage() {}, cspSource: '' }, onDidDispose() {}, iconPath: null }) },
  ViewColumn: { Active: 1 },
  Uri: { joinPath: () => ({}) },
  workspace: {},
  ConfigurationTarget: {},
  commands: {},
};
const origLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === 'vscode' ? stub : origLoad.call(this, request, ...rest);
};
require(path.join(root, 'out/settingsPanel.js')).SettingsPanel.show({});
Module._load = origLoad;

const init = {
  type: 'init',
  scope: 'workspace',
  hasWorkspace: true,
  general: { validateOnType: true, maskSensitiveData: true, maxEntries: 500, typeCodes: '921 = Lockbox sweep credit' },
  rules: { maxTransactionAmount: 250000, minClosingAvailable: 10000, blockedTypeCodes: ['555'], requiredTypeCodes: ['010', '015'], flagDuplicateTransactions: true },
  severity: { BAI004: 'off', BAI854: 'error', BAI501: 'information' },
  profiles: [
    { name: 'Lockbox', pattern: 'lockbox-*.bai', rules: { maxTransactionAmount: 50000, allowedTypeCodes: ['115', '116', '118'] } },
    { name: 'Treasury', pattern: 'treasury-*.bai', inherit: false, rules: { allowedCurrencies: ['USD', 'CAD'] } },
  ],
  fields: RULE_FIELDS,
  catalog: RULE_CATALOG,
};
shoot('configuration', page(configHtml, init), 1100, 1150);
// Headless capture does not honour scrolling, so show only the "File-specific rules" section.
const onlyProfiles = `var f=document.getElementById('form');var hs=Array.from(f.children);var at=hs.findIndex(function(e){return e.tagName==='H2'&&e.textContent==='File-specific rules'});var end=hs.findIndex(function(e){return e.tagName==='H2'&&e.textContent==='Rule severities'});hs.forEach(function(e,k){if(k<at||k>=end)e.remove();});`;
shoot('configuration-profiles', page(configHtml, init, onlyProfiles), 1100, 1450);

fs.rmSync(tmp, { recursive: true, force: true });
