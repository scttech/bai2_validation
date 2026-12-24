import { abs, accountRecords, accountTotal, activity, fileTotal, formatAmount, formatMoney, groupRecords, groupTotal, sum } from '../core/calc';
import { FUNDS_TYPE, RECORD_NAMES, typeCodeInfo } from '../core/codes';
import { describeValue } from '../core/describe';
import { accountNumbers, maskField, maskValue } from '../core/export';
import { Bucket, computeMetrics, CurrencyMetrics, Metrics } from '../core/metrics';
import { Account, BaiFile, BaiRecord, Funds, Group, Issue, Severity, Transaction } from '../core/types';
import { accountsStated, groupsStated, summarize, ValidationResult } from '../core/validator';

export interface RenderOptions {
  reveal: boolean;
  maxEntries: number;
  fileName: string;
  /** Names of the rule profiles applied to this file. */
  profiles?: string[];
  /** Bank-specific type code descriptions. */
  typeCodes?: Record<string, string>;
}

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const SEV_ICON: Record<Severity, string> = { error: '✖', warning: '▲', information: 'ℹ', hint: '•' };
const SEV_RANK: Record<Severity, number> = { error: 0, warning: 1, information: 2, hint: 3 };

interface Ctx {
  opts: RenderOptions;
  lineIssues: Map<number, Issue[]>;
  /** Account numbers, for masking them wherever they appear. */
  accounts: string[];
  rows: number;
}

function worst(list: Issue[]): Severity {
  return list.reduce((w, i) => (SEV_RANK[i.severity] < SEV_RANK[w] ? i.severity : w), list[0].severity);
}

const issuesOn = (ctx: Ctx, records: (BaiRecord | undefined)[]): Issue[] => records.flatMap((r) => r?.lines.flatMap((l) => ctx.lineIssues.get(l) ?? []) ?? []);

function badge(list: Issue[]): string {
  if (!list.length) {
    return '';
  }
  const sev = worst(list);
  const title = list.map((i) => `${i.code}: ${i.message}`).join('\n');
  return `<span class="sev ${sev}" title="${esc(title)}">${SEV_ICON[sev]}${list.length > 1 ? list.length : ''}</span>`;
}

const lineLink = (line: number): string => `<a href="#" class="ln" data-line="${line}">${line + 1}</a>`;

const shown = (ctx: Ctx, key: string, value: string): string => (ctx.opts.reveal ? value : maskField(key, value, ctx.accounts));

const messages = (list: Issue[]) => list.map((i) => `<div class="msg ${i.severity}">${esc(i.code)} · ${esc(i.message)}</div>`).join('');

/** Field-by-field breakdown of a logical record. */
function fieldsTable(ctx: Ctx, r: BaiRecord, currency: string): string {
  const unplaced = new Set(issuesOn(ctx, [r]));
  const rows = r.fields
    .filter((f) => f.key !== 'continuation')
    .map((f) => {
      const hit = [...unplaced].filter((i) => f.segments.some((s) => i.line === s.line && i.start < Math.max(s.end, s.start + 1) && i.end > s.start && !(i.start === 0 && i.end >= s.end && s.start > 0)));
      hit.forEach((i) => unplaced.delete(i));
      const cls = hit.length ? ` class="bad ${worst(hit)}"` : '';
      const where = f.segments.length ? f.segments.map((s) => `${s.line + 1}:${s.start + 1}`).join(', ') : '—';
      const val = shown(ctx, f.key, f.value);
      const meaning = f.key === 'recordType' ? RECORD_NAMES[f.value] : describeValue(f.key, f.value, currency, ctx.opts.typeCodes);
      return `<tr${cls}><td>${esc(f.name)}</td><td class="cols">${where}</td><td class="val">${val ? `<code>${esc(val)}</code>` : '<span class="muted">empty</span>'}</td><td>${esc(meaning ?? '')}${messages(hit)}</td></tr>`;
    })
    .join('');
  const rest = unplaced.size ? `<div>${messages([...unplaced])}</div>` : '';
  return `${rest}<table class="fields"><thead><tr><th>Field</th><th>Line:Col</th><th>Value</th><th>Meaning</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function recordCard(ctx: Ctx, id: string, title: string, r: BaiRecord | undefined, currency = 'USD', summary = ''): string {
  if (!r) {
    return `<div class="card missing-card"><strong>${esc(title)}</strong> <span class="muted">— missing</span></div>`;
  }
  return `<details class="card" data-id="${id}"><summary><span class="rt">${esc(title)}</span> ${esc(summary)} ${badge(issuesOn(ctx, [r]))} <span class="spacer"></span>${lineLink(r.line)}</summary>${fieldsTable(ctx, r, currency)}</details>`;
}

const val = (r: BaiRecord | undefined, key: string): string => r?.fields.find((f) => f.key === key)?.value ?? '';

function reconcile(rows: Array<{ label: string; inFile: string; calc: bigint; rollup?: bigint }>): string {
  const body = rows
    .map((r) => {
      const numeric = /^[+-]?\d+$/.test(r.inFile);
      const ok = numeric && (BigInt(r.inFile) === r.calc || BigInt(r.inFile) === r.rollup);
      const calc = ok ? BigInt(r.inFile) : r.calc;
      return `<tr class="${ok ? 'ok' : 'bad error'}"><td>${esc(r.label)}</td><td><code>${esc(r.inFile || '—')}</code></td><td><code>${calc}</code></td><td>${ok ? '✓' : '✖'}</td></tr>`;
    })
    .join('');
  return `<table class="recon"><thead><tr><th>Control field</th><th>In file</th><th>Calculated</th><th></th></tr></thead><tbody>${body}</tbody></table>`;
}

function fundsText(funds: Funds | undefined, currency: string): string {
  if (!funds?.type) {
    return '';
  }
  const money = (v: bigint | undefined) => formatAmount(v ?? 0n, currency);
  if (funds.type === 'S') {
    return `immediate ${money(funds.immediate)} · 1-day ${money(funds.oneDay)} · 2+ days ${money(funds.twoOrMore)}`;
  }
  if (funds.type === 'V') {
    return `value ${describeValue('valueDate', funds.valueDate ?? '') ?? ''} ${describeValue('valueTime', funds.valueTime ?? '') ?? ''}`.trim();
  }
  if (funds.type === 'D') {
    return (funds.distribution ?? []).map((d) => `${d.days}d ${money(d.amount)}`).join(' · ');
  }
  return FUNDS_TYPE[funds.type] ?? funds.type;
}

/** Balances and summary totals reported by the 03 record. */
function balances(ctx: Ctx, a: Account): string {
  if (!a.summaries.length) {
    return '<div class="muted">No balances or summary totals reported.</div>';
  }
  const rows = a.summaries
    .map((s) => {
      const info = typeCodeInfo(s.typeCode, ctx.opts.typeCodes);
      const lines = new Set(s.fields.flatMap((f) => f.segments.map((x) => `${x.line}:${x.start}`)));
      const hit = issuesOn(ctx, [a.record]).filter((i) => lines.has(`${i.line}:${i.start}`));
      const cls = hit.length ? ` class="bad ${worst(hit)}"` : '';
      return `<tr${cls}><td>${esc(s.typeCode)}</td><td>${esc(info?.description ?? 'invalid code')}${messages(hit)}</td><td class="amt ${info?.category === 'summary' ? info.direction : ''}">${s.amount === undefined ? '—' : esc(formatAmount(s.amount, a.currency))}</td><td class="num">${s.itemCount ?? ''}</td><td class="muted">${esc(fundsText(s.funds, a.currency))}</td></tr>`;
    })
    .join('');
  return `<div class="scroll"><table class="balances"><thead><tr><th>Code</th><th>Balance / summary</th><th class="r">Amount (${esc(a.currency)})</th><th>Items</th><th>Availability</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function transactionRow(ctx: Ctx, t: Transaction, currency: string): string {
  const info = typeCodeInfo(t.typeCode, ctx.opts.typeCodes);
  const dir = info?.direction ?? '';
  const id = ctx.rows++;
  const amount = t.amount === undefined ? '—' : `${dir === 'debit' ? '−' : ''}${formatAmount(abs(t.amount), currency)}`;
  const main = `<tr class="entry" data-toggle="e${id}"><td>${lineLink(t.record.line)}</td><td>${esc(t.typeCode)}</td><td class="muted">${esc(info?.description ?? 'invalid code')}</td><td class="amt ${dir}">${esc(amount)}</td><td><code>${esc(shown(ctx, 'bankRef', t.bankRef))}</code></td><td><code>${esc(shown(ctx, 'customerRef', t.customerRef))}</code></td><td class="text">${esc(shown(ctx, 'text', t.text))}</td><td>${badge(issuesOn(ctx, [t.record]))}</td></tr>`;
  const funds = fundsText(t.funds, currency);
  const detail = `<tr class="detail" id="e${id}" hidden><td colspan="8">${funds ? `<div class="addenda-title">${esc(funds)}</div>` : ''}${fieldsTable(ctx, t.record, currency)}</td></tr>`;
  return main + detail;
}

function accountBlock(ctx: Ctx, a: Account, id: string, truncated: { n: number }): string {
  const act = activity(a);
  const rows: string[] = [];
  for (const t of a.transactions) {
    if (ctx.rows >= ctx.opts.maxEntries) {
      truncated.n++;
      continue;
    }
    rows.push(transactionRow(ctx, t, a.currency));
  }
  const table = a.transactions.length
    ? `<div class="scroll"><table class="entries"><thead><tr><th>Line</th><th>Code</th><th>Type</th><th class="r">Amount (${esc(a.currency)})</th><th>Bank ref</th><th>Customer ref</th><th>Text</th><th></th></tr></thead><tbody>${rows.join('')}</tbody></table></div>`
    : '<div class="muted">No transaction details.</div>';
  const number = ctx.opts.reveal ? a.number : maskValue(a.number);
  const count = a.transactions.length;
  return (
    `<details class="account" open data-id="${id}"><summary><span class="rt">Account ${esc(number)}</span> ${esc(a.currency)} · ${count} ${count === 1 ? 'transaction' : 'transactions'} · <span class="amt credit">${esc(formatAmount(act.credits, a.currency))} cr</span> <span class="amt debit">${esc(formatAmount(act.debits, a.currency))} dr</span> ${badge(issuesOn(ctx, [a.record, ...a.transactions.map((t) => t.record), a.trailer]))} <span class="spacer"></span>${lineLink(a.record.line)}</summary>` +
    balances(ctx, a) +
    recordCard(ctx, `${id}h`, 'Account Record (03)', a.record, a.currency) +
    table +
    recordCard(ctx, `${id}t`, 'Account Trailer (49)', a.trailer, a.currency) +
    (a.trailer
      ? reconcile([
          { label: 'Account Control Total', inFile: val(a.trailer, 'controlTotal'), calc: accountTotal(a) },
          { label: 'Number of Records', inFile: val(a.trailer, 'recordCount'), calc: BigInt(accountRecords(a)) },
        ])
      : '') +
    `</details>`
  );
}

function groupBlock(ctx: Ctx, g: Group, i: number, truncated: { n: number }): string {
  const h = g.header;
  const asOf = describeValue('asOfDate', val(h, 'asOfDate')) ?? '';
  const modifier = describeValue('asOfModifier', val(h, 'asOfModifier')) ?? '';
  const records = [h, ...g.accounts.flatMap((a) => [a.record, ...a.transactions.map((t) => t.record), a.trailer]), g.trailer];
  return (
    `<details class="batch" open data-id="g${i}"><summary><span class="rt">Group ${i + 1}</span> ${esc(val(h, 'originatorId'))} → ${esc(val(h, 'ultimateReceiverId') || '—')} · as of <b>${esc(asOf)}</b>${modifier ? ' · ' + esc(modifier) : ''} · ${g.accounts.length} ${g.accounts.length === 1 ? 'account' : 'accounts'} ${badge(issuesOn(ctx, records))} <span class="spacer"></span>${lineLink(h.line)}</summary>` +
    recordCard(ctx, `g${i}h`, 'Group Header (02)', h, g.currency) +
    g.accounts.map((a, j) => accountBlock(ctx, a, `g${i}a${j}`, truncated)).join('') +
    recordCard(ctx, `g${i}t`, 'Group Trailer (98)', g.trailer, g.currency) +
    (g.trailer
      ? reconcile([
          { label: 'Group Control Total', inFile: val(g.trailer, 'controlTotal'), calc: groupTotal(g), rollup: accountsStated(g) },
          { label: 'Number of Accounts', inFile: val(g.trailer, 'accountCount'), calc: BigInt(g.accounts.length) },
          { label: 'Number of Records', inFile: val(g.trailer, 'recordCount'), calc: BigInt(groupRecords(g)) },
        ])
      : '') +
    `</details>`
  );
}

function structureTab(ctx: Ctx, file: BaiFile): string {
  const truncated = { n: 0 };
  const h = file.header;
  const parts = [recordCard(ctx, 'fh', 'File Header (01)', h, 'USD', h ? `· ${val(h, 'senderId')} → ${val(h, 'receiverId')}` : '')];
  file.groups.forEach((g, i) => parts.push(groupBlock(ctx, g, i, truncated)));
  if (truncated.n > 0) {
    parts.push(`<div class="notice">Showing the first ${ctx.opts.maxEntries} transactions; ${truncated.n} more are not rendered. The metrics tab covers the whole file. Raise <code>bai2Validation.preview.maxEntries</code> to show more.</div>`);
  }
  parts.push(recordCard(ctx, 'ft', 'File Trailer (99)', file.trailer));
  if (file.trailer) {
    parts.push(
      reconcile([
        { label: 'File Control Total', inFile: val(file.trailer, 'controlTotal'), calc: fileTotal(file), rollup: groupsStated(file) },
        { label: 'Number of Groups', inFile: val(file.trailer, 'groupCount'), calc: BigInt(file.groups.length) },
        { label: 'Number of Records', inFile: val(file.trailer, 'recordCount'), calc: BigInt(file.recordCount) },
      ])
    );
  }
  return parts.join('\n');
}

function bars(rows: Array<{ label: string; value: number; text: string; sub?: string; cls?: string }>): string {
  if (!rows.length) {
    return '<div class="muted">No data</div>';
  }
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    '<div class="bars">' +
    rows
      .map((r) => `<div class="bar-row"><div class="bar-label" title="${esc(r.label)}">${esc(r.label)}</div><div class="bar ${r.cls ?? ''}"><i data-w="${((r.value / max) * 100).toFixed(1)}"></i></div><div class="bar-val">${esc(r.text)}${r.sub ? `<span class="muted"> ${esc(r.sub)}</span>` : ''}</div></div>`)
      .join('') +
    '</div>'
  );
}

const bucketBars = (list: Bucket[], currency: string, by: 'count' | 'amount' = 'amount'): string =>
  bars(list.map((b) => ({ label: b.label, value: by === 'count' ? b.count : Number(abs(b.amount)), text: b.count.toLocaleString('en-US'), sub: formatAmount(b.amount, currency) })));

function tile(label: string, value: string, cls = ''): string {
  return `<div class="tile ${cls}"><div class="tile-label">${esc(label)}</div><div class="tile-value">${esc(value)}</div></div>`;
}

function currencySection(ctx: Ctx, m: CurrencyMetrics): string {
  const c = m.currency;
  const money = (v: bigint | undefined) => (v === undefined ? '—' : formatAmount(v, c));
  const number = (n: string) => (ctx.opts.reveal ? n : maskValue(n));
  const tiles = [
    tile('Accounts', String(m.accounts.length)),
    tile('Transactions', m.transactions.toLocaleString('en-US')),
    tile('Opening ledger', money(m.openingLedger)),
    tile('Closing ledger', money(m.closingLedger)),
    tile('Closing available', money(m.closingAvailable)),
    tile(`Credits (${m.creditCount})`, money(m.credits), 'credit'),
    tile(`Debits (${m.debitCount})`, money(m.debits), 'debit'),
    tile('Net (credits − debits)', money(m.credits - m.debits)),
    tile('Average transaction', money(m.stats?.mean)),
    tile('Median transaction', money(m.stats?.median)),
    tile('Largest transaction', money(m.stats?.max)),
  ].join('');

  const max = Math.max(1, ...m.accounts.flatMap((a) => [Number(abs(a.credits)), Number(abs(a.debits))]));
  const width = (v: bigint) => ((Number(abs(v)) / max) * 100).toFixed(1);
  const chart =
    '<div class="bars">' +
    m.accounts
      .map((a) => `<div class="bar-row two"><div class="bar-label">${esc(number(a.number))}</div><div><div class="bar credit"><i data-w="${width(a.credits)}"></i></div><div class="bar debit"><i data-w="${width(a.debits)}"></i></div></div><div class="bar-val">${esc(money(a.credits))} cr<br>${esc(money(a.debits))} dr</div></div>`)
      .join('') +
    '</div>';

  const closing = m.accounts.filter((a) => a.closingLedger !== undefined);
  const closingChart = bars(closing.map((a) => ({ label: number(a.number), value: Number(abs(a.closingLedger!)), text: money(a.closingLedger), cls: a.closingLedger! < 0n ? 'debit' : '' })));

  const accountTable =
    `<table class="plain"><thead><tr><th>Line</th><th>Account</th><th class="r">Opening ledger</th><th class="r">Credits</th><th class="r">Debits</th><th class="r">Closing ledger</th><th class="r">Opening available</th><th class="r">Closing available</th><th class="r">Txns</th></tr></thead><tbody>` +
    m.accounts
      .map((a) => `<tr><td>${lineLink(a.line)}</td><td><code>${esc(number(a.number))}</code></td><td class="r">${esc(money(a.openingLedger))}</td><td class="r amt credit">${esc(money(a.credits))}</td><td class="r amt debit">${esc(money(a.debits))}</td><td class="r">${esc(money(a.closingLedger))}</td><td class="r">${esc(money(a.openingAvailable))}</td><td class="r">${esc(money(a.closingAvailable))}</td><td class="r">${a.transactions}</td></tr>`)
      .join('') +
    '</tbody></table>';

  const largest = m.largest.length
    ? `<table class="plain"><thead><tr><th>Line</th><th>Type</th><th>Account</th><th>Reference</th><th>Text</th><th class="r">Amount</th></tr></thead><tbody>` +
      m.largest
        .map((l) => `<tr><td>${lineLink(l.line)}</td><td>${esc(l.typeCode)} ${esc(l.description)}</td><td><code>${esc(number(l.account))}</code></td><td><code>${esc(shown(ctx, 'bankRef', l.reference))}</code></td><td class="text">${esc(shown(ctx, 'text', l.text))}</td><td class="r amt ${l.direction ?? ''}">${esc(money(l.amount))}</td></tr>`)
        .join('') +
      '</tbody></table>'
    : '<div class="muted">No transaction details.</div>';

  return `<h2 class="currency">${esc(c)}</h2>
<div class="tiles">${tiles}</div>
<div class="grid2">
  <section class="panel"><h3>Credits vs debits by account</h3><div class="legend"><span class="sw credit"></span>credits <span class="sw debit"></span>debits</div>${chart}</section>
  <section class="panel"><h3>Closing ledger balance by account</h3>${closingChart}</section>
  <section class="panel"><h3>By type code</h3>${bucketBars(m.byTypeCode, c)}</section>
  <section class="panel"><h3>Transaction size distribution</h3>${bucketBars(m.sizes, c, 'count')}</section>
  <section class="panel"><h3>By funds availability</h3>${bucketBars(m.byFundsType, c)}</section>
</div>
<section class="panel scroll"><h3>Account balances</h3>${accountTable}</section>
<section class="panel scroll"><h3>Largest transactions</h3>${largest}</section>`;
}

function metricsTab(ctx: Ctx, m: Metrics): string {
  const tiles = [
    tile('Groups', String(m.groups)),
    tile('Accounts', String(m.accounts)),
    tile('Transactions', m.transactions.toLocaleString('en-US')),
    tile('Records', m.records.toLocaleString('en-US')),
    tile('Possible duplicates', String(m.possibleDuplicates), m.possibleDuplicates ? 'warn' : ''),
  ].join('');
  return `<div class="tiles">${tiles}</div>${m.currencies.map((c) => currencySection(ctx, c)).join('')}`;
}

function problemsTab(issues: Issue[]): string {
  if (!issues.length) {
    return '<div class="ok-banner">✓ No problems found.</div>';
  }
  const sorted = [...issues].sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || a.line - b.line);
  const LIMIT = 1000;
  const more = sorted.length > LIMIT ? `<div class="notice">Showing the first ${LIMIT} of ${sorted.length} problems, most severe first. See the Problems panel for the rest.</div>` : '';
  sorted.length = Math.min(sorted.length, LIMIT);
  return (
    `<table class="plain problems"><thead><tr><th></th><th>Code</th><th>Message</th><th>Line</th><th>Col</th></tr></thead><tbody>` +
    sorted
      .map((i) => `<tr><td><span class="sev ${i.severity}">${SEV_ICON[i.severity]}</span></td><td>${esc(i.code)}</td><td>${esc(i.message)}${i.fixes?.length ? ' <span class="chip">quick fix</span>' : ''}</td><td>${lineLink(i.line)}</td><td>${i.start + 1}</td></tr>`)
      .join('') +
    '</tbody></table>' +
    more
  );
}

/** Complete body (toolbar + all tabs) of the viewer. */
export function renderBody(result: ValidationResult, opts: RenderOptions): string {
  const { file, issues } = result;
  const lineIssues = new Map<number, Issue[]>();
  for (const i of issues) {
    lineIssues.set(i.line, [...(lineIssues.get(i.line) ?? []), i]);
  }
  const ctx: Ctx = { opts, lineIssues, accounts: accountNumbers(file), rows: 0 };
  const s = summarize(issues);
  const metrics = computeMetrics(file);
  const status = s.errors > 0 ? `<span class="pill error">✖ ${s.errors} error${s.errors === 1 ? '' : 's'}</span>` : `<span class="pill ok">✓ Valid</span>`;
  const warn = s.warnings ? `<span class="pill warning">▲ ${s.warnings} warning${s.warnings === 1 ? '' : 's'}</span>` : '';
  const info = s.information + s.hints ? `<span class="pill information">ℹ ${sum([BigInt(s.information), BigInt(s.hints)])}</span>` : '';
  const h = file.header;
  const created = h ? describeValue('creationDate', val(h, 'creationDate')) : undefined;
  const balance = metrics.currencies.map((c) => (c.closingLedger === undefined ? '' : `closing ledger ${formatMoney(c.closingLedger, c.currency)}`)).filter(Boolean);

  return `
<header class="top">
  <div class="title"><h1>${esc(opts.fileName)}</h1>
    <div class="muted">${h ? `${esc(val(h, 'senderId'))} → ${esc(val(h, 'receiverId'))}` : ''}${created ? ' · created ' + esc(created) : ''}${balance.length ? ' · ' + esc(balance.join(' · ')) : ''}</div>
    ${opts.profiles && opts.profiles.length ? `<div class="muted">Rule profiles: ${opts.profiles.map((p) => `<span class="chip">${esc(p)}</span>`).join(' ')}</div>` : ''}</div>
  <div class="status">${status}${warn}${info}</div>
  <div class="actions">
    <button data-action="toggleMask" title="Account numbers are masked unless revealed">${opts.reveal ? '🔓 Hide sensitive data' : '🔒 Reveal sensitive data'}</button>
    <button data-action="exportCsv">Export CSV</button>
    <button data-action="exportJson">Export JSON</button>
  </div>
</header>
<nav class="tabs" role="tablist">
  <button role="tab" data-tab="structure">Structure</button>
  <button role="tab" data-tab="metrics">Metrics</button>
  <button role="tab" data-tab="problems">Problems <span class="count">${issues.length}</span></button>
</nav>
<main>
  <section class="tabpane" data-pane="structure">${structureTab(ctx, file)}</section>
  <section class="tabpane" data-pane="metrics">${metricsTab(ctx, metrics)}</section>
  <section class="tabpane" data-pane="problems">${problemsTab(issues)}</section>
</main>`;
}
