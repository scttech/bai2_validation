import { abs, accountRecords, accountTotal, activity, fileTotal, formatMoney, groupRecords, groupTotal, hasBadAmounts, sum, summaryAmount, toMinor } from './calc';
import { RULE_SEVERITY } from './catalog';
import { AS_OF_MODIFIER, CURRENCIES, FUNDS_TYPE, GROUP_STATUS, typeCodeInfo } from './codes';
import { isValidTime, parseDate } from './describe';
import { parse } from './parser';
import { Account, BaiFile, BaiRecord, DEFAULT_CONFIG, Field, Fix, Funds, Group, Issue, Severity, ValidationConfig } from './types';

export interface ValidationResult {
  file: BaiFile;
  issues: Issue[];
}

export interface Summarized {
  errors: number;
  warnings: number;
  information: number;
  hints: number;
}

export function summarize(issues: Issue[]): Summarized {
  const s = { errors: 0, warnings: 0, information: 0, hints: 0 };
  for (const i of issues) {
    s[i.severity === 'error' ? 'errors' : i.severity === 'warning' ? 'warnings' : i.severity === 'information' ? 'information' : 'hints']++;
  }
  return s;
}

const field = (r: BaiRecord, key: string): Field | undefined => r.fields.find((f) => f.key === key);
const value = (r: BaiRecord, key: string): string => field(r, key)?.value ?? '';

class Collector {
  readonly issues: Issue[] = [];

  constructor(private readonly file: BaiFile) {}

  /** Reports against a whole record. */
  record(code: string, r: BaiRecord, message: string, fixes?: Fix[]): void {
    this.issues.push({ code, severity: RULE_SEVERITY.get(code)!, message, line: r.line, start: 0, end: (this.file.lines[r.line] ?? '').length, fixes });
  }

  /** Reports against one field (by key or instance); falls back to the record when the field is absent. */
  field(code: string, r: BaiRecord, key: string | Field | undefined, message: string, fixes?: Fix[]): void {
    const f = typeof key === 'string' ? field(r, key) : key;
    const seg = f?.segments[0];
    if (!seg) {
      this.record(code, r, message, fixes);
      return;
    }
    this.issues.push({ code, severity: RULE_SEVERITY.get(code)!, message, line: seg.line, start: seg.start, end: Math.max(seg.end, seg.start + 1), fixes });
  }
}

const REQUIRED: Record<string, string[]> = {
  '01': ['senderId', 'receiverId', 'creationDate', 'creationTime', 'fileId', 'version'],
  '02': ['originatorId', 'groupStatus', 'asOfDate'],
  '03': ['accountNumber'],
  '16': ['typeCode'],
  '49': ['controlTotal', 'recordCount'],
  '98': ['controlTotal', 'accountCount', 'recordCount'],
  '99': ['controlTotal', 'groupCount', 'recordCount'],
};

const FIELD_NAMES: Record<string, string> = {
  senderId: 'Sender Identification',
  receiverId: 'Receiver Identification',
  creationDate: 'File Creation Date',
  creationTime: 'File Creation Time',
  fileId: 'File Identification Number',
  version: 'Version Number',
  originatorId: 'Originator Identification',
  groupStatus: 'Group Status',
  asOfDate: 'As-of Date',
  accountNumber: 'Customer Account Number',
  typeCode: 'Type Code',
  controlTotal: 'Control Total',
  accountCount: 'Number of Accounts',
  groupCount: 'Number of Groups',
  recordCount: 'Number of Records',
};

/** Checks that apply to any record: required fields, numbers, dates, times. */
function checkFields(c: Collector, r: BaiRecord): void {
  for (const key of REQUIRED[r.type] ?? []) {
    if (!value(r, key)) {
      c.field('BAI201', r, key, `${FIELD_NAMES[key]} is required.`);
    }
  }
  for (const f of r.fields) {
    const v = f.value;
    if (f.key === 'extra') {
      if (v) {
        c.field('BAI205', r, f, `Unexpected extra field '${v}'.`);
      }
      continue;
    }
    if (!v) {
      continue;
    }
    if (f.kind === 'date' && !parseDate(v)) {
      c.field('BAI203', r, f, `${f.name} '${v}' is not a valid YYMMDD date.`);
    } else if (f.kind === 'time' && !isValidTime(v)) {
      c.field('BAI204', r, f, `${f.name} '${v}' is not a valid HHMM time.`);
    } else if ((f.kind === 'amount' || f.kind === 'total') && !/^[+-]?\d{1,30}$/.test(v)) {
      c.field('BAI202', r, f, `${f.name} '${v}' must be digits with an optional sign (no decimal point or commas).`);
    } else if (f.kind === 'count' && !/^\d+$/.test(v)) {
      c.field('BAI202', r, f, `${f.name} '${v}' must be a whole number.`);
    }
  }
}

function checkCurrency(c: Collector, r: BaiRecord): void {
  const cur = value(r, 'currency').toUpperCase();
  if (cur && !CURRENCIES.has(cur)) {
    c.field('BAI304', r, 'currency', `'${cur}' is not a recognized ISO 4217 currency code.`);
  }
}

function checkHeaders(c: Collector, file: BaiFile): void {
  const h = file.header;
  if (h && value(h, 'version') && value(h, 'version') !== '2') {
    c.field('BAI301', h, 'version', `Version Number must be 2 for BAI2 (found '${value(h, 'version')}').`);
  }
  for (const g of file.groups) {
    const r = g.header;
    const status = value(r, 'groupStatus');
    if (status && !GROUP_STATUS[status]) {
      c.field('BAI302', r, 'groupStatus', `Group Status must be 1-4 (found '${status}').`);
    } else if (status === '2' || status === '4') {
      c.field('BAI305', r, 'groupStatus', status === '2' ? 'This group deletes previously reported data.' : 'This group is test data only.');
    }
    const mod = value(r, 'asOfModifier');
    if (mod && !AS_OF_MODIFIER[mod]) {
      c.field('BAI303', r, 'asOfModifier', `As-of Date Modifier must be 1-4 (found '${mod}').`);
    }
    checkCurrency(c, r);
  }
}

function checkFunds(c: Collector, r: BaiRecord, funds: Funds | undefined, amount: bigint | undefined, typeField: Field | undefined): void {
  if (!funds || !funds.type) {
    return;
  }
  if (!FUNDS_TYPE[funds.type]) {
    c.field('BAI603', r, typeField, `Funds Type '${funds.type}' is not one of 0, 1, 2, S, V, D, Z.`);
    return;
  }
  let parts: bigint | undefined;
  if (funds.type === 'S') {
    parts = sum([funds.immediate, funds.oneDay, funds.twoOrMore]);
  } else if (funds.type === 'D') {
    const at = typeField ? r.fields.indexOf(typeField) : -1;
    const declared = at >= 0 ? Number(r.fields[at + 1]?.value) : NaN;
    if (declared !== funds.distribution?.length) {
      c.field('BAI605', r, typeField, `Number of distributions is ${Number.isNaN(declared) ? 'missing' : declared} but ${funds.distribution?.length ?? 0} were found.`);
      return;
    }
    parts = sum(funds.distribution.map((d) => d.amount));
  }
  if (parts !== undefined && amount !== undefined && parts !== amount) {
    c.field('BAI604', r, typeField, `Availability amounts add up to ${parts} but the amount is ${amount}.`);
  }
}

function checkSummaries(c: Collector, a: Account, custom?: Record<string, string>): void {
  const r = a.record;
  const seen = new Set<string>();
  for (const s of a.summaries) {
    const [codeField, amountField] = s.fields;
    const fundsField = s.fields.find((f) => f.key === 'fundsType');
    if (!s.typeCode) {
      c.field('BAI201', r, codeField, 'Type Code is required when an amount or item count is given.');
      continue;
    }
    const info = typeCodeInfo(s.typeCode, custom);
    if (!info) {
      c.field('BAI202', r, codeField, `Type Code '${s.typeCode}' must be 3 digits.`);
      continue;
    }
    if (seen.has(s.typeCode)) {
      c.field('BAI506', r, codeField, `Type code ${s.typeCode} is reported more than once for this account.`);
    }
    seen.add(s.typeCode);
    if (info.category === 'detail') {
      c.field('BAI502', r, codeField, `${s.typeCode} (${info.description}) is a transaction detail code; an Account record expects status or summary codes.`);
    } else if (info.category === 'unknown' && !custom?.[s.typeCode]) {
      c.field('BAI501', r, codeField, `Type code ${s.typeCode} is not in the type code table.`);
    }
    if (info.category === 'status' && (s.itemCount !== undefined || s.funds?.type)) {
      c.field('BAI503', r, codeField, `Status code ${s.typeCode} should not carry an item count or funds type.`);
    }
    if (info.category === 'summary' && s.amount !== undefined && s.amount < 0n) {
      c.field('BAI505', r, amountField, 'Summary totals are normally unsigned.');
    }
    checkFunds(c, r, s.funds, s.amount, fundsField);
  }
}

function checkTransactions(c: Collector, a: Account, custom?: Record<string, string>): void {
  for (const t of a.transactions) {
    const r = t.record;
    if (t.typeCode) {
      const info = typeCodeInfo(t.typeCode, custom);
      if (!info) {
        c.field('BAI202', r, 'typeCode', `Type Code '${t.typeCode}' must be 3 digits.`);
      } else if (info.category === 'status' || info.category === 'summary') {
        c.field('BAI601', r, 'typeCode', `${t.typeCode} (${info.description}) is a ${info.category} code and cannot be used on a transaction.`);
      } else if (info.category === 'unknown' && !custom?.[t.typeCode]) {
        c.field('BAI501', r, 'typeCode', `Type code ${t.typeCode} is not in the type code table.`);
      }
    }
    if (t.amount !== undefined && t.amount < 0n) {
      c.field('BAI602', r, 'amount', 'Transaction amounts are unsigned; the type code gives the direction.');
    }
    checkFunds(c, r, t.funds, t.amount, field(r, 'fundsType'));
  }
}

/**
 * Sum of the control totals stated by lower-level trailers, which is how BAI2 defines group and file totals.
 * A level with no trailer contributes its data total. Undefined if a stated total is not numeric.
 */
export function statedTotal(children: { trailer?: BaiRecord; data: bigint }[]): bigint | undefined {
  const values = children.map((c) => (c.trailer ? value(c.trailer, 'controlTotal') : String(c.data)));
  return values.every((v) => /^[+-]?\d{1,30}$/.test(v)) ? sum(values.map((v) => BigInt(v))) : undefined;
}

export const accountsStated = (g: Group) => statedTotal(g.accounts.map((a) => ({ trailer: a.trailer, data: accountTotal(a) })));
export const groupsStated = (f: BaiFile) => statedTotal(f.groups.map((g) => ({ trailer: g.trailer, data: groupTotal(g) })));

/** Compares a trailer field with the calculated value and offers to correct it. */
function checkControl(c: Collector, code: string, r: BaiRecord, key: string, label: string, expected: bigint, unreliable = false, rollup?: bigint): void {
  const f = field(r, key);
  if (!f || !/^[+-]?\d{1,30}$/.test(f.value)) {
    return;
  }
  if (BigInt(f.value) === expected || BigInt(f.value) === rollup) {
    return;
  }
  if (unreliable) {
    c.field(code, r, f, `${label} is ${f.value}; the numeric amounts give ${expected}, but some amounts are not numbers. Fix those first.`);
    return;
  }
  const seg = f.segments[0];
  c.field(code, r, f, `${label} is ${f.value} but the data gives ${expected}.`, [
    { title: `Set ${label} to ${expected}`, edits: [{ type: 'replace', line: seg.line, start: seg.start, end: seg.end, text: String(expected) }] },
  ]);
}

function checkReconciliation(c: Collector, a: Account): void {
  // Bad or negative amounts are already reported; reconciling on top of them only adds noise.
  if (hasBadAmounts([a]) || a.transactions.some((t) => t.amount !== undefined && t.amount < 0n)) {
    return;
  }
  const act = activity(a);
  const credit = a.summaries.find((s) => s.typeCode === '100');
  const debit = a.summaries.find((s) => s.typeCode === '400');
  // A balance-only report has no details to reconcile against.
  if (a.transactions.length) {
    const check = (code: string, s: typeof credit, total: bigint, count: number, label: string) => {
      if (!s) {
        return;
      }
      if (s.amount !== undefined && s.amount !== total) {
        c.field(code, a.record, s.fields[1], `${label} reports ${formatMoney(s.amount, a.currency)} but the transaction details add up to ${formatMoney(total, a.currency)}.`);
      }
      if (s.itemCount !== undefined && s.itemCount !== count) {
        c.field('BAI853', a.record, s.fields.find((f) => f.key === 'itemCount'), `${label} reports ${s.itemCount} item(s) but there are ${count}.`);
      }
    };
    check('BAI851', credit, act.credits, act.creditCount, 'Total Credits (100)');
    check('BAI852', debit, act.debits, act.debitCount, 'Total Debits (400)');
  }
  const opening = summaryAmount(a, '010');
  const closing = summaryAmount(a, '015');
  const credits = credit?.amount ?? (a.transactions.length ? act.credits : undefined);
  const debits = debit?.amount ?? (a.transactions.length ? act.debits : undefined);
  if (opening === undefined || closing === undefined || (credits === undefined && debits === undefined)) {
    return;
  }
  const expected = opening + abs(credits ?? 0n) - abs(debits ?? 0n);
  if (expected !== closing) {
    const f = a.summaries.find((s) => s.typeCode === '015')!.fields[1];
    c.field('BAI854', a.record, f, `Closing Ledger is ${formatMoney(closing, a.currency)} but opening + credits - debits = ${formatMoney(expected, a.currency)}.`);
  }
}

function checkAccount(c: Collector, a: Account, custom?: Record<string, string>): void {
  checkCurrency(c, a.record);
  checkSummaries(c, a, custom);
  checkTransactions(c, a, custom);
  checkReconciliation(c, a);
  if (a.trailer) {
    checkControl(c, 'BAI701', a.trailer, 'controlTotal', 'Account Control Total', accountTotal(a), hasBadAmounts([a]));
    checkControl(c, 'BAI702', a.trailer, 'recordCount', 'Number of Records', BigInt(accountRecords(a)));
  }
}

function checkGroup(c: Collector, g: Group, custom?: Record<string, string>): void {
  const seen = new Set<string>();
  for (const a of g.accounts) {
    const key = `${a.number}|${a.currency}`;
    if (a.number && seen.has(key)) {
      c.field('BAI504', a.record, 'accountNumber', 'This account and currency already appear in this group.');
    }
    seen.add(key);
    checkAccount(c, a, custom);
  }
  if (g.trailer) {
    checkControl(c, 'BAI801', g.trailer, 'controlTotal', 'Group Control Total', groupTotal(g), hasBadAmounts(g.accounts), accountsStated(g));
    checkControl(c, 'BAI802', g.trailer, 'accountCount', 'Number of Accounts', BigInt(g.accounts.length));
    checkControl(c, 'BAI803', g.trailer, 'recordCount', 'Number of Records', BigInt(groupRecords(g)));
  }
}

function checkCustomRules(c: Collector, file: BaiFile, cfg: ValidationConfig): void {
  const rules = cfg.rules;
  const h = file.header;
  if (h) {
    if (rules.requiredSenderId && value(h, 'senderId') !== rules.requiredSenderId) {
      c.field('BAI910', h, 'senderId', `Sender Identification must be '${rules.requiredSenderId}'.`);
    }
    if (rules.requiredReceiverId && value(h, 'receiverId') !== rules.requiredReceiverId) {
      c.field('BAI911', h, 'receiverId', `Receiver Identification must be '${rules.requiredReceiverId}'.`);
    }
  }
  const set = (list: string[] | undefined) => (list && list.length ? new Set(list) : undefined);
  const allowedTypes = set(rules.allowedTypeCodes);
  const blockedTypes = set(rules.blockedTypeCodes);
  const currencies = set(rules.allowedCurrencies?.map((x) => x.toUpperCase()));
  const accounts = set(rules.allowedAccounts);

  const checkType = (r: BaiRecord, f: Field | undefined, code: string) => {
    if (!code) {
      return;
    }
    if (allowedTypes && !allowedTypes.has(code)) {
      c.field('BAI905', r, f, `Type code ${code} is not in your allowed list.`);
    }
    if (blockedTypes?.has(code)) {
      c.field('BAI906', r, f, `Type code ${code} is on your blocked list.`);
    }
  };

  for (const a of file.groups.flatMap((g) => g.accounts)) {
    const r = a.record;
    const money = (major: number) => toMinor(major, a.currency);
    if (currencies && !currencies.has(a.currency)) {
      c.field('BAI907', r, 'currency', `Currency ${a.currency} is not in your allowed list.`);
    }
    if (accounts && a.number && !accounts.has(a.number)) {
      c.field('BAI908', r, 'accountNumber', 'This account is not in your expected account list.');
    }
    for (const code of rules.requiredTypeCodes ?? []) {
      if (!a.summaries.some((s) => s.typeCode === code)) {
        c.record('BAI909', r, `Required type code ${code} (${typeCodeInfo(code)?.description ?? 'unknown'}) is not reported.`);
      }
    }
    for (const s of a.summaries) {
      checkType(r, s.fields[0], s.typeCode);
    }
    const min = rules.minClosingAvailable;
    const available = summaryAmount(a, '045');
    if (min !== undefined && min !== null && available !== undefined && available < money(min)) {
      const f = a.summaries.find((s) => s.typeCode === '045')!.fields[1];
      c.field('BAI904', r, f, `Closing Available ${formatMoney(available, a.currency)} is below your minimum of ${formatMoney(money(min), a.currency)}.`);
    }
    const act = activity(a);
    const over = (limit: number | null | undefined, total: bigint, label: string) => {
      if (limit !== undefined && limit !== null && total > money(limit)) {
        c.record('BAI902', r, `${label} of ${formatMoney(total, a.currency)} exceed your limit of ${formatMoney(money(limit), a.currency)}.`);
      }
    };
    over(rules.maxAccountCreditTotal, act.credits, 'Transaction credits');
    over(rules.maxAccountDebitTotal, act.debits, 'Transaction debits');
    const maxCount = rules.maxTransactionsPerAccount;
    if (maxCount !== undefined && maxCount !== null && a.transactions.length > maxCount) {
      c.record('BAI903', r, `${a.transactions.length} transactions exceed your limit of ${maxCount}.`);
    }

    const dupes = new Map<string, number>();
    for (const t of a.transactions) {
      checkType(t.record, field(t.record, 'typeCode'), t.typeCode);
      const max = rules.maxTransactionAmount;
      if (max !== undefined && max !== null && t.amount !== undefined && t.amount > money(max)) {
        c.field('BAI901', t.record, 'amount', `Amount ${formatMoney(t.amount, a.currency)} exceeds your per-transaction limit of ${formatMoney(money(max), a.currency)}.`);
      }
      if (rules.requireBankReference && !t.bankRef) {
        c.field('BAI912', t.record, 'bankRef', 'Bank Reference Number is missing.');
      }
      if (rules.flagDuplicateTransactions) {
        const key = [t.typeCode, t.amount, t.bankRef, t.customerRef].join('|');
        const first = dupes.get(key);
        if (first === undefined) {
          dupes.set(key, t.record.line);
        } else {
          c.record('BAI913', t.record, `Same type, amount and references as the transaction on line ${first + 1}.`);
        }
      }
    }
  }
}

/** Lines that are not printable ASCII, or longer than the declared physical record length. */
function checkLines(file: BaiFile): Issue[] {
  const out: Issue[] = [];
  const declared = Number((file.header && value(file.header, 'recordLength')) || 0);
  file.lines.forEach((raw, line) => {
    const bad = /[^\x20-\x7e]/.exec(raw);
    if (bad) {
      out.push({ code: 'BAI001', severity: 'error', line, start: bad.index, end: bad.index + 1, message: `Non-printable or non-ASCII character (U+${bad[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}).` });
    }
    const length = raw.trimEnd().length;
    if (declared > 0 && length > declared) {
      out.push({ code: 'BAI003', severity: 'warning', line, start: declared, end: length, message: `Line is ${length} characters; the file header declares a physical record length of ${declared}.` });
    }
  });
  return out;
}

export function validate(text: string, cfg: ValidationConfig = DEFAULT_CONFIG, customTypeCodes?: Record<string, string>): ValidationResult {
  const parsed = parse(text, customTypeCodes);
  const file = parsed.file;
  const c = new Collector(file);

  for (const r of file.records) {
    checkFields(c, r);
  }
  checkHeaders(c, file);
  for (const g of file.groups) {
    checkGroup(c, g, customTypeCodes);
  }
  if (file.trailer) {
    checkControl(c, 'BAI811', file.trailer, 'controlTotal', 'File Control Total', fileTotal(file), hasBadAmounts(file.groups.flatMap((g) => g.accounts)), groupsStated(file));
    checkControl(c, 'BAI812', file.trailer, 'groupCount', 'Number of Groups', BigInt(file.groups.length));
    checkControl(c, 'BAI813', file.trailer, 'recordCount', 'Number of Records', BigInt(file.recordCount));
  }
  checkCustomRules(c, file, cfg);

  const issues: Issue[] = [];
  for (const issue of [...parsed.issues, ...checkLines(file), ...c.issues]) {
    const override = cfg.severityOverrides[issue.code];
    if (override !== 'off') {
      issues.push(override ? { ...issue, severity: override as Severity } : issue);
    }
  }
  issues.sort((a, b) => a.line - b.line || a.start - b.start || a.code.localeCompare(b.code));
  return { file, issues };
}
