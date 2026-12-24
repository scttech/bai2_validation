import * as crypto from 'node:crypto';
import * as vscode from 'vscode';
import { RULE_CATALOG } from './core/catalog';
import { RULE_FIELDS, sanitizeMaxEntries, sanitizeProfiles, sanitizeRules, sanitizeSeverity, sanitizeTypeCodes, ProfileInput } from './core/settings';

type Scope = 'user' | 'workspace';

interface SaveMessage {
  type: 'save';
  scope: Scope;
  general: { validateOnType: boolean; maskSensitiveData: boolean; maxEntries: unknown; typeCodes: unknown };
  rules: Record<string, unknown>;
  severity: Record<string, unknown>;
  profiles: ProfileInput[];
}

const SECTION = 'bai2Validation';

export class SettingsPanel {
  private static current: SettingsPanel | undefined;

  static show(extensionUri: vscode.Uri): void {
    if (SettingsPanel.current) {
      SettingsPanel.current.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel('bai2Settings', 'BAI2 Configuration', vscode.ViewColumn.Active, { enableScripts: true });
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'icon.png');
    SettingsPanel.current = new SettingsPanel(panel);
  }

  private constructor(private readonly panel: vscode.WebviewPanel) {
    const nonce = crypto.randomBytes(16).toString('base64');
    panel.webview.html = html(nonce, panel.webview.cspSource);
    panel.webview.onDidReceiveMessage((m) => this.onMessage(m));
    panel.onDidDispose(() => {
      SettingsPanel.current = undefined;
    });
  }

  private hasWorkspace(): boolean {
    return (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
  }

  private target(scope: Scope): vscode.ConfigurationTarget {
    return scope === 'workspace' && this.hasWorkspace() ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
  }

  private load(scope: Scope): void {
    const c = vscode.workspace.getConfiguration(SECTION);
    const pick = <T>(key: string): T | undefined => {
      const i = c.inspect<T>(key);
      return scope === 'workspace' ? i?.workspaceValue : i?.globalValue;
    };
    void this.panel.webview.postMessage({
      type: 'init',
      scope,
      hasWorkspace: this.hasWorkspace(),
      general: {
        validateOnType: pick<boolean>('validateOnType') ?? c.get<boolean>('validateOnType', true),
        maskSensitiveData: pick<boolean>('maskSensitiveData') ?? c.get<boolean>('maskSensitiveData', true),
        maxEntries: pick<number>('preview.maxEntries') ?? c.get<number>('preview.maxEntries', 500),
        typeCodes: Object.entries(pick<Record<string, string>>('typeCodes') ?? {}).map(([k, v]) => `${k} = ${v}`).join('\n'),
      },
      rules: pick<Record<string, unknown>>('rules') ?? {},
      severity: pick<Record<string, unknown>>('severityOverrides') ?? {},
      profiles: pick<unknown[]>('rulesByFile') ?? [],
      fields: RULE_FIELDS,
      catalog: RULE_CATALOG,
    });
  }

  private async onMessage(m: { type: string; scope?: Scope } & Partial<Omit<SaveMessage, 'type'>>): Promise<void> {
    if (m.type === 'ready') {
      this.load(this.hasWorkspace() ? 'workspace' : 'user');
    } else if (m.type === 'scope' && m.scope) {
      this.load(m.scope);
    } else if (m.type === 'openJson') {
      await vscode.commands.executeCommand(m.scope === 'workspace' && this.hasWorkspace() ? 'workbench.action.openWorkspaceSettingsFile' : 'workbench.action.openSettingsJson');
    } else if (m.type === 'save' && m.scope && m.general && m.rules && m.severity && Array.isArray(m.profiles)) {
      await this.save(m as SaveMessage);
    }
  }

  private async save(m: SaveMessage): Promise<void> {
    const rules = sanitizeRules(m.rules);
    const sev = sanitizeSeverity(m.severity);
    const max = sanitizeMaxEntries(m.general.maxEntries);
    const profiles = sanitizeProfiles(m.profiles);
    const types = sanitizeTypeCodes(m.general.typeCodes);
    const errors = [...types.errors, ...max.errors, ...rules.errors, ...sev.errors, ...profiles.errors];
    if (errors.length) {
      void this.panel.webview.postMessage({ type: 'result', ok: false, errors });
      return;
    }
    const c = vscode.workspace.getConfiguration(SECTION);
    const t = this.target(m.scope);
    try {
      await c.update('validateOnType', !!m.general.validateOnType, t);
      await c.update('maskSensitiveData', !!m.general.maskSensitiveData, t);
      await c.update('preview.maxEntries', max.value, t);
      await c.update('typeCodes', Object.keys(types.value).length ? types.value : undefined, t);
      await c.update('rules', Object.keys(rules.value).length ? rules.value : undefined, t);
      await c.update('severityOverrides', Object.keys(sev.value).length ? sev.value : undefined, t);
      await c.update('rulesByFile', profiles.value.length ? profiles.value : undefined, t);
    } catch (e) {
      void this.panel.webview.postMessage({ type: 'result', ok: false, errors: [`Could not write settings: ${e instanceof Error ? e.message : String(e)}`] });
      return;
    }
    void this.panel.webview.postMessage({ type: 'result', ok: true, errors: [] });
    this.load(m.scope);
  }
}

function html(nonce: string, csp: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}' ${csp}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BAI2 Configuration</title>
<style nonce="${nonce}">
body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); padding: 0 20px 80px; max-width: 980px; }
h1 { font-size: 1.4em; margin: 18px 0 4px; } h2 { font-size: 1.1em; margin: 26px 0 8px; padding-bottom: 4px; border-bottom: 1px solid var(--vscode-panel-border, #8884); } h3 { font-size: 1em; margin: 16px 0 6px; color: var(--vscode-descriptionForeground); }
.muted { color: var(--vscode-descriptionForeground); }
.row { display: grid; grid-template-columns: 280px 1fr; gap: 6px 16px; padding: 7px 0; align-items: start; }
.row label.name { font-weight: 600; } .row .help { color: var(--vscode-descriptionForeground); font-size: .92em; margin-top: 2px; }
.code { font-family: var(--vscode-editor-font-family); font-size: .85em; color: var(--vscode-descriptionForeground); }
input[type=text], input[type=number], textarea, select { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, #8886); padding: 4px 6px; font: inherit; border-radius: 2px; max-width: 100%; }
input[type=text], input[type=number] { width: 220px; } textarea { width: 320px; height: 64px; font-family: var(--vscode-editor-font-family); }
input:focus, textarea:focus, select:focus { outline: 1px solid var(--vscode-focusBorder); }
button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 6px 14px; border-radius: 2px; cursor: pointer; font: inherit; }
button:hover { background: var(--vscode-button-hoverBackground); } button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
.bar { position: fixed; left: 0; right: 0; bottom: 0; padding: 10px 20px; background: var(--vscode-editor-background); border-top: 1px solid var(--vscode-panel-border, #8884); display: flex; gap: 8px; align-items: center; }
.scope { display: flex; gap: 14px; align-items: center; margin: 10px 0; }
table { border-collapse: collapse; width: 100%; } td, th { padding: 3px 8px; border-bottom: 1px solid #8882; text-align: left; } th { color: var(--vscode-descriptionForeground); }
tr.changed td { background: var(--vscode-diffEditor-insertedLineBackground, #8881); }
.errors { color: var(--vscode-errorForeground); margin: 8px 0; } .errors div::before { content: '✖ '; } .saved { color: var(--vscode-charts-green, #3fb950); }
.profile { border: 1px solid var(--vscode-panel-border, #8884); border-radius: 4px; margin: 8px 0; padding: 4px 12px 10px; } .profile summary { cursor: pointer; font-weight: 600; padding: 6px 0; } .phead { display: flex; gap: 8px; margin: 6px 0; flex-wrap: wrap; align-items: center; } .phead input[data-pf=pattern] { width: 340px; }
.sev-error { color: var(--vscode-errorForeground); } .sev-warning { color: var(--vscode-editorWarning-foreground); } .sev-information, .sev-hint { color: var(--vscode-editorInfo-foreground); }
</style></head>
<body>
<h1>BAI2 Configuration</h1>
<div class="muted">Changes are written to your VS Code settings and apply to open BAI2 files immediately.</div>
<div class="scope"><strong>Save to:</strong>
  <label><input type="radio" name="scope" value="user"> User (all projects)</label>
  <label><input type="radio" name="scope" value="workspace" id="ws"> Workspace (this project)</label>
  <button class="secondary" id="openjson">Open settings.json</button></div>
<div id="form"><p class="muted">Loading…</p></div>
<div class="bar"><button id="save">Save</button><button class="secondary" id="reset">Discard changes</button><span id="msg"></span></div>
<script nonce="${nonce}">
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  let model = null, scope = 'user';

  function el(tag, props, children) {
    const e = document.createElement(tag);
    Object.entries(props || {}).forEach(function (kv) { if (kv[0] === 'text') e.textContent = kv[1]; else if (kv[0] === 'class') e.className = kv[1]; else e.setAttribute(kv[0], kv[1]); });
    (children || []).forEach(function (c) { e.appendChild(c); });
    return e;
  }
  function row(label, help, control, code) {
    const left = el('div', {}, [el('label', { class: 'name', text: label })]);
    if (code) left.appendChild(el('span', { class: 'code', text: '  ' + code }));
    const right = el('div', {}, [control]);
    if (help) right.appendChild(el('div', { class: 'help', text: help }));
    return el('div', { class: 'row' }, [left, right]);
  }

  function ruleControl(f, v, inProfile, attr) {
    let c;
    if (f.type === 'bool' && inProfile) {
      c = el('select', {}); ['inherit', 'on', 'off'].forEach(function (o) { c.appendChild(el('option', { value: o, text: o === 'inherit' ? 'Inherit' : o === 'on' ? 'On' : 'Off' })); });
      c.value = v === true ? 'on' : v === false ? 'off' : 'inherit';
    }
    else if (f.type === 'bool') { c = el('input', { type: 'checkbox' }); c.checked = v === true; }
    else if (f.type === 'list') { c = el('textarea', { spellcheck: 'false' }); c.value = Array.isArray(v) ? v.join('\\n') : ''; }
    else if (f.type === 'string') { c = el('input', { type: 'text', spellcheck: 'false' }); c.value = v || ''; }
    else { c = el('input', { type: 'number', step: f.type === 'count' ? '1' : '0.01' }); c.value = (v === null || v === undefined) ? '' : v; }
    c.setAttribute(attr, f.key); c.setAttribute('data-type', f.type);
    return c;
  }

  function profileCard(p) {
    const name = el('input', { type: 'text', placeholder: 'Name (optional)', 'data-pf': 'name' }); name.value = p.name || '';
    const pattern = el('input', { type: 'text', placeholder: 'File name pattern, e.g. lockbox-*.bai', spellcheck: 'false', 'data-pf': 'pattern' }); pattern.value = p.pattern || '';
    const inh = el('input', { type: 'checkbox', 'data-pf': 'inherit' }); inh.checked = p.inherit !== false;
    const inhLabel = el('label', { title: 'Unticked: ignore the base rules and earlier profiles; use only this profile.' }, [inh, el('span', { text: ' Inherit base rules' })]);
    const del = el('button', { class: 'secondary', text: 'Remove' });
    const head = el('div', { class: 'phead' }, [name, pattern, inhLabel, del]);
    const body = el('div', { class: 'pbody' });
    model.fields.forEach(function (f) { body.appendChild(row(f.label, '', ruleControl(f, (p.rules || {})[f.key], true, 'data-prule'), f.code)); });
    const card = el('details', { class: 'profile', open: 'open' }, [el('summary', { text: (p.name || p.pattern || 'New profile') }), head, body]);
    card.sevOverrides = p.severityOverrides || {};
    if (p.severityOverrides && Object.keys(p.severityOverrides).length) body.appendChild(el('div', { class: 'muted', text: 'Severity overrides for this profile (edit in settings.json): ' + Object.keys(p.severityOverrides).join(', ') }));
    del.addEventListener('click', function () { card.remove(); });
    return card;
  }

  function build(m) {
    model = m; scope = m.scope;
    document.querySelectorAll('input[name=scope]').forEach(function (r) { r.checked = r.value === m.scope; });
    $('ws').disabled = !m.hasWorkspace;
    const form = $('form'); form.textContent = '';

    form.appendChild(el('h2', { text: 'General' }));
    const vt = el('input', { type: 'checkbox', id: 'g_vt' }); vt.checked = !!m.general.validateOnType;
    form.appendChild(row('Validate while typing', 'When off, files are validated on open and save.', vt));
    const mk = el('input', { type: 'checkbox', id: 'g_mask' }); mk.checked = !!m.general.maskSensitiveData;
    form.appendChild(row('Mask sensitive data', 'Mask account numbers (and long digit runs in references and text) in the preview and exports.', mk));
    const mx = el('input', { type: 'number', id: 'g_max', min: '50', step: '50' }); mx.value = m.general.maxEntries;
    form.appendChild(row('Preview row limit', 'Transactions rendered in the preview before it truncates. Metrics always cover the whole file.', mx));

    const tc = el('textarea', { id: 'g_types', spellcheck: 'false', placeholder: '921 = Lockbox sweep credit' }); tc.value = m.general.typeCodes || '';
    form.appendChild(row('Custom type codes', 'Names for bank-specific type codes, one per line as CODE = Description.', tc));

    form.appendChild(el('h2', { text: 'Business rules' }));
    form.appendChild(el('div', { class: 'muted', text: 'Checked in addition to the BAI2 rules. Leave a field empty to disable that rule.' }));
    let lastGroup = '';
    m.fields.forEach(function (f) {
      if (f.group !== lastGroup) { form.appendChild(el('h3', { text: f.group })); lastGroup = f.group; }
      form.appendChild(row(f.label, f.help, ruleControl(f, m.rules[f.key], false, 'data-rule'), f.code));
    });

    form.appendChild(el('h2', { text: 'File-specific rules' }));
    form.appendChild(el('div', { class: 'muted', text: 'Apply different rules depending on the file name. Every profile whose pattern matches is layered over the business rules above, in order (later profiles win). Untick \\'Inherit base rules\\' to ignore the base rules and earlier profiles and use only that profile. In a profile, leave a field empty to inherit the base value; enter 0 or an empty-list override in settings.json to switch a base rule off.' }));
    form.appendChild(el('div', { class: 'muted', text: 'Pattern examples:  prior-day-*.bai  ·  {boa,chase}_*.bai2  ·  inbound/lockbox/*.bai  ·  *-TEST.bai  (case-insensitive)' }));
    const plist = el('div', { id: 'profiles' });
    form.appendChild(plist);
    (m.profiles || []).forEach(function (p) { plist.appendChild(profileCard(p)); });
    const add = el('button', { class: 'secondary', id: 'addprofile', text: '+ Add profile' });
    add.addEventListener('click', function () { const c = profileCard({ name: '', pattern: '' }); plist.appendChild(c); c.querySelector('input').focus(); });
    form.appendChild(el('div', { style: 'margin:10px 0' }, [add]));

    form.appendChild(el('h2', { text: 'Rule severities' }));
    form.appendChild(el('div', { class: 'muted', text: 'Change how serious a rule is, or turn it off. "Default" uses the built-in severity.' }));
    const filter = el('input', { type: 'text', id: 'filter', placeholder: 'Filter by code or text…' });
    form.appendChild(el('div', { style: 'margin:8px 0' }, [filter]));
    const tbody = el('tbody');
    m.catalog.forEach(function (r) {
      const sel = el('select', { 'data-code': r.code });
      ['default', 'error', 'warning', 'information', 'hint', 'off'].forEach(function (s) { sel.appendChild(el('option', { value: s, text: s === 'default' ? 'Default (' + r.severity + ')' : s })); });
      sel.value = m.severity[r.code] || 'default';
      const tr = el('tr', { 'data-search': (r.code + ' ' + r.title + ' ' + r.group).toLowerCase() }, [el('td', { class: 'code', text: r.code }), el('td', { class: 'sev-' + r.severity, text: r.group }), el('td', { text: r.title }), el('td', {}, [sel])]);
      sel.addEventListener('change', function () { tr.className = sel.value === 'default' ? '' : 'changed'; });
      if (sel.value !== 'default') tr.className = 'changed';
      tbody.appendChild(tr);
    });
    form.appendChild(el('table', {}, [el('thead', {}, [el('tr', {}, ['Code', 'Area', 'Rule', 'Severity'].map(function (t) { return el('th', { text: t }); }))]), tbody]));
    filter.addEventListener('input', function () {
      const q = filter.value.toLowerCase();
      tbody.querySelectorAll('tr').forEach(function (tr) { tr.hidden = q && tr.getAttribute('data-search').indexOf(q) < 0; });
    });
  }

  function collect() {
    const rules = {};
    document.querySelectorAll('[data-rule]').forEach(function (c) {
      const t = c.getAttribute('data-type');
      rules[c.getAttribute('data-rule')] = t === 'bool' ? c.checked : c.value;
    });
    const severity = {};
    document.querySelectorAll('select[data-code]').forEach(function (s) { severity[s.getAttribute('data-code')] = s.value; });
    const profiles = [];
    document.querySelectorAll('details.profile').forEach(function (card) {
      const pr = {};
      card.querySelectorAll('[data-prule]').forEach(function (c) {
        const t = c.getAttribute('data-type'), k = c.getAttribute('data-prule');
        if (t === 'bool') { if (c.value === 'on') pr[k] = true; else if (c.value === 'off') pr[k] = false; }
        else pr[k] = c.value;
      });
      profiles.push({ name: card.querySelector('[data-pf=name]').value, pattern: card.querySelector('[data-pf=pattern]').value, inherit: card.querySelector('[data-pf=inherit]').checked, rules: pr, severityOverrides: card.sevOverrides });
    });
    return { type: 'save', profiles: profiles, scope: scope, general: { validateOnType: $('g_vt').checked, maskSensitiveData: $('g_mask').checked, maxEntries: $('g_max').value, typeCodes: $('g_types').value }, rules: rules, severity: severity };
  }

  document.querySelectorAll('input[name=scope]').forEach(function (r) {
    r.addEventListener('change', function () { if (r.checked) { scope = r.value; vscode.postMessage({ type: 'scope', scope: scope }); } });
  });
  $('save').addEventListener('click', function () { $('msg').textContent = ''; vscode.postMessage(collect()); });
  $('reset').addEventListener('click', function () { vscode.postMessage({ type: 'scope', scope: scope }); $('msg').textContent = ''; });
  $('openjson').addEventListener('click', function () { vscode.postMessage({ type: 'openJson', scope: scope }); });

  window.addEventListener('message', function (ev) {
    const m = ev.data;
    if (m.type === 'init') { build(m); }
    else if (m.type === 'result') {
      const box = $('msg'); box.textContent = '';
      if (m.ok) { box.className = 'saved'; box.textContent = '✓ Saved'; }
      else { box.className = 'errors'; m.errors.forEach(function (e) { box.appendChild(el('div', { text: e })); }); }
    }
  });
  vscode.postMessage({ type: 'ready' });
})();
</script></body></html>`;
}
