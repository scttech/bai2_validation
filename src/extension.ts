import * as crypto from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { RECORD_NAMES } from './core/codes';
import { describeValue } from './core/describe';
import { toCsv, toJson } from './core/export';
import { applyEdits, recalculateControls } from './core/fixes';
import { parse } from './core/parser';
import { profileLabel, resolveConfig, RuleProfile } from './core/profiles';
import { Edit, Issue, RuleConfig, Severity, ValidationConfig } from './core/types';
import { summarize, validate, ValidationResult } from './core/validator';
import { SettingsPanel } from './settingsPanel';
import { renderBody } from './view/render';
import { shellHtml } from './view/shell';

const LANG = 'bai2';
const SOURCE = 'BAI2';
const SECTION = 'bai2Validation';

// ---------------------------------------------------------------- configuration

function readConfig(uri?: vscode.Uri): ValidationConfig {
  const c = vscode.workspace.getConfiguration(SECTION, uri);
  return {
    rules: (c.get<RuleConfig>('rules') ?? {}) as RuleConfig,
    severityOverrides: (c.get<ValidationConfig['severityOverrides']>('severityOverrides') ?? {}) as ValidationConfig['severityOverrides'],
  };
}

const maskDefault = (uri?: vscode.Uri) => vscode.workspace.getConfiguration(SECTION, uri).get<boolean>('maskSensitiveData', true);

const typeCodes = (uri?: vscode.Uri) => vscode.workspace.getConfiguration(SECTION, uri).get<Record<string, string>>('typeCodes') ?? {};

// ---------------------------------------------------------------- validation cache

const cache = new Map<string, { version: number; result: ValidationResult; profiles: string[] }>();

function getResult(doc: vscode.TextDocument): ValidationResult {
  const key = doc.uri.toString();
  const hit = cache.get(key);
  if (hit && hit.version === doc.version) {
    return hit.result;
  }
  const profiles = vscode.workspace.getConfiguration(SECTION, doc.uri).get<RuleProfile[]>('rulesByFile') ?? [];
  const resolved = resolveConfig(readConfig(doc.uri), profiles, path.basename(doc.uri.fsPath || doc.uri.path), doc.uri.fsPath || doc.uri.path);
  const result = validate(doc.getText(), resolved.config, typeCodes(doc.uri));
  cache.set(key, { version: doc.version, result, profiles: resolved.matched.map(profileLabel) });
  return result;
}

/** Names of the rule profiles applied to this document. */
function getProfiles(doc: vscode.TextDocument): string[] {
  getResult(doc);
  return cache.get(doc.uri.toString())?.profiles ?? [];
}

function invalidate(doc: vscode.TextDocument): void {
  cache.delete(doc.uri.toString());
}

const isBai = (doc: vscode.TextDocument) => doc.languageId === LANG;

const SEVERITY: Record<Severity, vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  information: vscode.DiagnosticSeverity.Information,
  hint: vscode.DiagnosticSeverity.Hint,
};

// ---------------------------------------------------------------- edits

/** Replace only the region of the document that actually changed. */
function minimalEdit(doc: vscode.TextDocument, newText: string): vscode.WorkspaceEdit {
  const old = doc.getText();
  let p = 0;
  const max = Math.min(old.length, newText.length);
  while (p < max && old.charCodeAt(p) === newText.charCodeAt(p)) {
    p++;
  }
  let s = 0;
  while (s < max - p && old.charCodeAt(old.length - 1 - s) === newText.charCodeAt(newText.length - 1 - s)) {
    s++;
  }
  const we = new vscode.WorkspaceEdit();
  we.replace(doc.uri, new vscode.Range(doc.positionAt(p), doc.positionAt(old.length - s)), newText.slice(p, newText.length - s));
  return we;
}

function editsAction(doc: vscode.TextDocument, title: string, edits: Edit[], diagnostic?: vscode.Diagnostic): vscode.CodeAction {
  const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  action.edit = minimalEdit(doc, applyEdits(doc.getText(), edits));
  if (diagnostic) {
    action.diagnostics = [diagnostic];
  }
  return action;
}

// ---------------------------------------------------------------- providers

class BaiCodeActions implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];

  provideCodeActions(doc: vscode.TextDocument, _range: vscode.Range, ctx: vscode.CodeActionContext): vscode.CodeAction[] {
    const { issues } = getResult(doc);
    const out: vscode.CodeAction[] = [];
    let offerRecalc = false;
    for (const d of ctx.diagnostics) {
      if (d.source !== SOURCE) {
        continue;
      }
      const issue = issues.find((i) => i.code === d.code && i.line === d.range.start.line && i.start === d.range.start.character && i.end === d.range.end.character);
      for (const fix of issue?.fixes ?? []) {
        out.push(editsAction(doc, fix.title, fix.edits, d));
      }
      if (typeof d.code === 'string' && /^BAI(70\d|80\d|81\d)$/.test(d.code)) {
        offerRecalc = true;
      }
    }
    if (offerRecalc) {
      const a = new vscode.CodeAction('Recalculate all control totals and record counts', vscode.CodeActionKind.QuickFix);
      a.command = { command: 'bai2.recalculateControls', title: 'Recalculate' };
      out.push(a);
    }
    return out;
  }
}

class BaiHover implements vscode.HoverProvider {
  provideHover(doc: vscode.TextDocument, pos: vscode.Position): vscode.Hover | undefined {
    const { file, issues } = getResult(doc);
    const record = file.records.find((r) => r.lines.includes(pos.line));
    if (!record) {
      return undefined;
    }
    const at = (s: { line: number; start: number; end: number }) => s.line === pos.line && pos.character >= s.start && pos.character < s.end;
    const field = record.fields.find((f) => f.segments.some(at));
    if (!field) {
      return undefined;
    }
    const segment = field.segments.find(at)!;
    const group = [...file.groups].reverse().find((g) => g.header.line <= pos.line);
    const account = group?.accounts.find((a) => a.record === record || a.trailer === record || a.transactions.some((t) => t.record === record));
    const md = new vscode.MarkdownString();
    md.appendMarkdown(`**${field.name}** — ${RECORD_NAMES[record.type] ?? 'Unknown record'}\n\n`);
    md.appendCodeblock(field.value || '(empty)', 'plaintext');
    const meaning = field.key === 'recordType' ? RECORD_NAMES[field.value] : describeValue(field.key, field.value, account?.currency ?? group?.currency, typeCodes(doc.uri));
    if (meaning) {
      md.appendText(meaning);
      md.appendMarkdown('\n\n');
    }
    if (field.description) {
      md.appendMarkdown(`_${field.description}_\n\n`);
    }
    for (const i of issues.filter((x) => x.line === pos.line && x.start < segment.end && x.end > segment.start)) {
      md.appendMarkdown(`\n$(${i.severity === 'error' ? 'error' : i.severity === 'warning' ? 'warning' : 'info'}) **${i.code}** `);
      md.appendText(i.message);
      md.appendMarkdown('\n');
    }
    md.supportThemeIcons = true;
    return new vscode.Hover(md, new vscode.Range(pos.line, segment.start, pos.line, segment.end));
  }
}

const TOKEN_TYPES = ['keyword', 'enumMember', 'type', 'variable', 'parameter', 'number', 'string', 'property', 'macro', 'comment'];
const KIND_TO_TOKEN: Record<string, string> = {
  recordType: 'keyword',
  code: 'enumMember',
  bank: 'type',
  account: 'variable',
  id: 'parameter',
  amount: 'number',
  count: 'property',
  total: 'number',
  text: 'string',
  date: 'macro',
  time: 'macro',
};
const legend = new vscode.SemanticTokensLegend(TOKEN_TYPES);

class BaiSemanticTokens implements vscode.DocumentSemanticTokensProvider {
  provideDocumentSemanticTokens(doc: vscode.TextDocument): vscode.SemanticTokens {
    // Parsed directly so highlighting stays current even when validate-on-type is off.
    const { file } = parse(doc.getText());
    const tokens = file.records.flatMap((r) => r.fields.flatMap((f) => f.segments.filter((s) => s.end > s.start).map((s) => ({ ...s, kind: f.kind }))));
    tokens.sort((a, b) => a.line - b.line || a.start - b.start);
    const b = new vscode.SemanticTokensBuilder(legend);
    for (const t of tokens) {
      b.push(t.line, t.start, t.end - t.start, TOKEN_TYPES.indexOf(KIND_TO_TOKEN[t.kind] ?? 'string'), 0);
    }
    return b.build();
  }
}

// ---------------------------------------------------------------- viewer panel

class Viewer {
  private static readonly panels = new Map<string, Viewer>();
  private reveal = false;
  private timer: NodeJS.Timeout | undefined;
  private ready = false;
  private tab: string | undefined;

  private constructor(private readonly panel: vscode.WebviewPanel, readonly uri: vscode.Uri, tab: string) {
    this.tab = tab;
    const nonce = crypto.randomBytes(16).toString('base64');
    panel.webview.html = shellHtml(nonce, panel.webview.cspSource);
    panel.webview.onDidReceiveMessage((m) => this.onMessage(m));
    panel.onDidDispose(() => {
      Viewer.panels.delete(uri.toString());
      if (this.timer) {
        clearTimeout(this.timer);
      }
    });
  }

  static show(doc: vscode.TextDocument, tab: 'structure' | 'metrics'): void {
    const key = doc.uri.toString();
    const existing = Viewer.panels.get(key);
    if (existing) {
      existing.tab = tab;
      existing.panel.reveal(undefined, true);
      existing.render();
      return;
    }
    const panel = vscode.window.createWebviewPanel('bai2Viewer', `BAI2: ${path.basename(doc.uri.fsPath || doc.uri.path)}`, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true });
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'icon.png');
    Viewer.panels.set(key, new Viewer(panel, doc.uri, tab));
  }

  static refresh(doc: vscode.TextDocument): void {
    Viewer.panels.get(doc.uri.toString())?.schedule();
  }

  static refreshAll(): void {
    for (const v of Viewer.panels.values()) {
      v.schedule();
    }
  }

  private schedule(): void {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => this.render(), 350);
  }

  private document(): vscode.TextDocument | undefined {
    return vscode.workspace.textDocuments.find((d) => d.uri.toString() === this.uri.toString());
  }

  private render(): void {
    const doc = this.document();
    if (!doc || !this.ready) {
      return;
    }
    const maxEntries = vscode.workspace.getConfiguration(SECTION, doc.uri).get<number>('preview.maxEntries', 500);
    const html = renderBody(getResult(doc), { reveal: this.reveal, maxEntries, fileName: path.basename(doc.uri.fsPath || doc.uri.path), profiles: getProfiles(doc), typeCodes: typeCodes(doc.uri) });
    void this.panel.webview.postMessage({ type: 'render', html, tab: this.tab });
    this.tab = undefined;
  }

  private async onMessage(m: { type: string; line?: number }): Promise<void> {
    const doc = this.document();
    switch (m.type) {
      case 'ready':
        this.ready = true;
        this.render();
        break;
      case 'reveal':
        if (doc && typeof m.line === 'number') {
          const editor = await vscode.window.showTextDocument(doc, { viewColumn: vscode.ViewColumn.One, preserveFocus: false });
          const line = Math.min(m.line, doc.lineCount - 1);
          const r = new vscode.Range(line, 0, line, doc.lineAt(line).text.length);
          editor.selection = new vscode.Selection(r.start, r.end);
          editor.revealRange(r, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
        }
        break;
      case 'toggleMask':
        this.reveal = !this.reveal;
        this.render();
        break;
      case 'exportCsv':
        if (doc) {
          await exportFile(doc, 'csv');
        }
        break;
      case 'exportJson':
        if (doc) {
          await exportFile(doc, 'json');
        }
        break;
    }
  }
}

// ---------------------------------------------------------------- export

async function exportFile(doc: vscode.TextDocument, kind: 'csv' | 'json'): Promise<void> {
  let mask = maskDefault(doc.uri);
  if (mask) {
    const pick = await vscode.window.showQuickPick(
      [
        { label: 'Masked (recommended)', description: 'Account numbers and long digit runs show only the last 4 characters', mask: true },
        { label: 'Full values', description: 'Include complete account numbers, references and text', mask: false },
      ],
      { title: `Export ${kind.toUpperCase()}` }
    );
    if (!pick) {
      return;
    }
    mask = pick.mask;
  }
  const base = doc.uri.fsPath.replace(/\.bai2?$/i, '');
  const target = await vscode.window.showSaveDialog({
    defaultUri: vscode.Uri.file(`${base}.${kind}`),
    filters: kind === 'csv' ? { CSV: ['csv'] } : { JSON: ['json'] },
  });
  if (!target) {
    return;
  }
  const { file } = getResult(doc);
  const text = kind === 'csv' ? toCsv(file, mask) : toJson(file, mask);
  await vscode.workspace.fs.writeFile(target, Buffer.from(text, 'utf8'));
  const open = await vscode.window.showInformationMessage(`Exported ${path.basename(target.fsPath)}${mask ? ' (masked)' : ''}.`, 'Open');
  if (open) {
    await vscode.window.showTextDocument(target);
  }
}

// ---------------------------------------------------------------- activation

let extensionUri: vscode.Uri;

export function activate(context: vscode.ExtensionContext): void {
  extensionUri = context.extensionUri;
  const diagnostics = vscode.languages.createDiagnosticCollection('bai2');
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  status.command = 'workbench.actions.view.problems';
  const timers = new Map<string, NodeJS.Timeout>();

  const publish = (doc: vscode.TextDocument) => {
    if (!isBai(doc)) {
      return;
    }
    const { issues } = getResult(doc);
    diagnostics.set(
      doc.uri,
      issues.map((i: Issue) => {
        const range = new vscode.Range(i.line, i.start, i.line, Math.max(i.end, i.start));
        const d = new vscode.Diagnostic(range, i.message, SEVERITY[i.severity]);
        d.code = i.code;
        d.source = SOURCE;
        return d;
      })
    );
    updateStatus();
    Viewer.refresh(doc);
  };

  const updateStatus = () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !isBai(editor.document)) {
      status.hide();
      return;
    }
    const s = summarize(getResult(editor.document).issues);
    if (s.errors > 0) {
      status.text = `$(error) BAI2: ${s.errors} error${s.errors === 1 ? '' : 's'}${s.warnings ? `, ${s.warnings} warning${s.warnings === 1 ? '' : 's'}` : ''}`;
      status.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
    } else if (s.warnings > 0) {
      status.text = `$(warning) BAI2: ${s.warnings} warning${s.warnings === 1 ? '' : 's'}`;
      status.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
    } else {
      status.text = '$(check) BAI2: valid';
      status.backgroundColor = undefined;
    }
    const profiles = getProfiles(editor.document);
    status.tooltip = `Click to show problems${profiles.length ? `\nRule profiles: ${profiles.join(', ')}` : ''}`;
    status.show();
  };

  const schedule = (doc: vscode.TextDocument) => {
    const key = doc.uri.toString();
    const t = timers.get(key);
    if (t) {
      clearTimeout(t);
    }
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        publish(doc);
      }, 250)
    );
  };

  const active = (): vscode.TextDocument | undefined => {
    const d = vscode.window.activeTextEditor?.document;
    if (d && isBai(d)) {
      return d;
    }
    return vscode.window.visibleTextEditors.map((e) => e.document).find(isBai);
  };
  const withDoc = (fn: (d: vscode.TextDocument) => unknown) => () => {
    const d = active();
    if (!d) {
      void vscode.window.showInformationMessage('Open a BAI2 (.bai or .bai2) file first.');
      return;
    }
    return fn(d);
  };

  context.subscriptions.push(
    diagnostics,
    status,
    vscode.languages.registerCodeActionsProvider({ language: LANG }, new BaiCodeActions(), { providedCodeActionKinds: BaiCodeActions.kinds }),
    vscode.languages.registerHoverProvider({ language: LANG }, new BaiHover()),
    vscode.languages.registerDocumentSemanticTokensProvider({ language: LANG }, new BaiSemanticTokens(), legend),
    vscode.workspace.onDidOpenTextDocument(publish),
    vscode.workspace.onDidSaveTextDocument((d) => {
      if (isBai(d)) {
        publish(d);
      }
    }),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!isBai(e.document)) {
        return;
      }
      invalidate(e.document);
      if (vscode.workspace.getConfiguration(SECTION, e.document.uri).get<boolean>('validateOnType', true)) {
        schedule(e.document);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((d) => {
      diagnostics.delete(d.uri);
      invalidate(d);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration(SECTION)) {
        cache.clear();
        vscode.workspace.textDocuments.forEach(publish);
        Viewer.refreshAll();
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(updateStatus),
    vscode.commands.registerCommand('bai2.openPreview', withDoc((d) => Viewer.show(d, 'structure'))),
    vscode.commands.registerCommand('bai2.showMetrics', withDoc((d) => Viewer.show(d, 'metrics'))),
    vscode.commands.registerCommand('bai2.revalidate', withDoc((d) => {
      invalidate(d);
      publish(d);
    })),
    vscode.commands.registerCommand('bai2.recalculateControls', withDoc(async (d) => {
      if (getResult(d).issues.some((i) => i.code === 'BAI202')) {
        void vscode.window.showWarningMessage('Fix the non-numeric values (BAI202) first; totals cannot be recalculated reliably.');
        return;
      }
      const fixed = recalculateControls(d.getText());
      if (fixed === d.getText()) {
        void vscode.window.showInformationMessage('Control totals and record counts are already correct.');
        return;
      }
      await vscode.workspace.applyEdit(minimalEdit(d, fixed));
    })),
    vscode.commands.registerCommand('bai2.openSettings', () => SettingsPanel.show(context.extensionUri)),
    vscode.commands.registerCommand('bai2.exportCsv', withDoc((d) => exportFile(d, 'csv'))),
    vscode.commands.registerCommand('bai2.exportJson', withDoc((d) => exportFile(d, 'json')))
  );

  vscode.workspace.textDocuments.forEach(publish);
  updateStatus();
}

export function deactivate(): void {
  cache.clear();
}
