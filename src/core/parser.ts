import { typeCodeInfo } from './codes';
import { Account, BaiFile, BaiRecord, Field, FieldKind, Funds, Group, Issue, Segment, Summary, Transaction } from './types';

export function splitLines(text: string): { lines: string[]; eol: string; trailingEol: boolean } {
  const eol = text.includes('\r\n') ? '\r\n' : text.includes('\r') && !text.includes('\n') ? '\r' : '\n';
  const lines = text.split(/\r\n|\n|\r/);
  const trailingEol = lines.length > 1 && lines[lines.length - 1] === '';
  if (trailingEol) {
    lines.pop();
  }
  return { lines, eol, trailingEol };
}

interface Part {
  line: number;
  raw: string;
  /** Column where the data starts (after the record code and its comma). */
  from: number;
}

interface Token {
  value: string;
  segments: Segment[];
}

/** Reads delimited fields across a logical record's physical lines. */
class Cursor {
  private index = 0;
  private pos = 0;
  /** True once the current physical line has been fully consumed. */
  private spent = false;
  /** Lines that ended without a "/" delimiter. */
  readonly unterminated: number[] = [];
  /** Non-blank data found after a "/". */
  readonly trailing: Segment[] = [];

  constructor(private readonly parts: Part[]) {
    this.pos = parts[0].from;
  }

  private advance(): boolean {
    while (this.spent) {
      if (this.index + 1 >= this.parts.length) {
        return false;
      }
      this.index++;
      this.pos = this.parts[this.index].from;
      this.spent = false;
    }
    return true;
  }

  get done(): boolean {
    if (!this.advance()) {
      return true;
    }
    // A line with nothing left (e.g. ending in ",") is exhausted; move on.
    if (this.parts[this.index].raw.slice(this.pos).trim() === '') {
      this.unterminated.push(this.parts[this.index].line);
      this.spent = true;
      return this.done;
    }
    return false;
  }

  next(): Token {
    if (this.done) {
      return { value: '', segments: [] };
    }
    const { line, raw } = this.parts[this.index];
    const start = this.pos;
    let i = start;
    while (i < raw.length && raw[i] !== ',' && raw[i] !== '/') {
      i++;
    }
    const token: Token = { value: raw.slice(start, i).trim(), segments: [{ line, start, end: i }] };
    if (i >= raw.length) {
      this.unterminated.push(line);
      this.spent = true;
    } else if (raw[i] === '/') {
      if (raw.slice(i + 1).trim() !== '') {
        this.trailing.push({ line, start: i + 1, end: raw.length });
      }
      this.spent = true;
    } else {
      this.pos = i + 1;
    }
    return token;
  }

  /** Free text: everything left on this line and every continuation, delimiters included. */
  rest(): Token {
    const segments: Segment[] = [];
    const pieces: string[] = [];
    while (this.advance()) {
      const { line, raw } = this.parts[this.index];
      const piece = raw.slice(this.pos).trimEnd();
      if (piece !== '') {
        segments.push({ line, start: this.pos, end: this.pos + piece.length });
        pieces.push(piece);
      }
      this.spent = true;
    }
    const value = pieces.join(' ').trim();
    // "/" alone means "no text".
    return value === '/' ? { value: '', segments: [] } : { value, segments };
  }
}

function toAmount(v: string): bigint | undefined {
  return /^[+-]?\d{1,30}$/.test(v) ? BigInt(v) : undefined;
}

/** Appends a named field built from the next token. */
function take(cur: Cursor, record: BaiRecord, key: string, name: string, kind: FieldKind, description?: string): Field {
  const t = cur.next();
  const field: Field = { key, name, kind, value: t.value, segments: t.segments, description };
  record.fields.push(field);
  return field;
}

/** Reads the funds type and any availability fields it brings with it. */
function takeFunds(cur: Cursor, record: BaiRecord): Funds | undefined {
  if (cur.done) {
    return undefined;
  }
  const type = take(cur, record, 'fundsType', 'Funds Type', 'code', '0, 1, 2, S, V, D or Z. Blank means unknown.').value.toUpperCase();
  const funds: Funds = { type };
  if (type === 'S') {
    funds.immediate = toAmount(take(cur, record, 'immediate', 'Immediate Availability', 'amount').value);
    funds.oneDay = toAmount(take(cur, record, 'oneDay', 'One-Day Availability', 'amount').value);
    funds.twoOrMore = toAmount(take(cur, record, 'twoOrMore', 'Two-or-More-Days Availability', 'amount').value);
  } else if (type === 'V') {
    funds.valueDate = take(cur, record, 'valueDate', 'Value Date', 'date').value;
    funds.valueTime = take(cur, record, 'valueTime', 'Value Time', 'time').value;
  } else if (type === 'D') {
    const n = Number(take(cur, record, 'distributionCount', 'Number of Distributions', 'count').value);
    funds.distribution = [];
    for (let i = 0; Number.isInteger(n) && i < n && !cur.done; i++) {
      const days = take(cur, record, 'distributionDays', 'Availability (days)', 'count').value;
      const amount = toAmount(take(cur, record, 'distributionAmount', 'Available Amount', 'amount').value) ?? 0n;
      funds.distribution.push({ days, amount });
    }
  }
  return funds;
}

function extras(cur: Cursor, record: BaiRecord): void {
  for (let n = 1; !cur.done; n++) {
    take(cur, record, 'extra', `Unexpected Field ${n}`, 'text');
  }
}

function parseFileHeader(cur: Cursor, r: BaiRecord): void {
  take(cur, r, 'senderId', 'Sender Identification', 'bank', 'Bank or institution that created the file.');
  take(cur, r, 'receiverId', 'Receiver Identification', 'bank', 'Intended recipient of the file.');
  take(cur, r, 'creationDate', 'File Creation Date', 'date', 'YYMMDD');
  take(cur, r, 'creationTime', 'File Creation Time', 'time', 'HHMM, military time');
  take(cur, r, 'fileId', 'File Identification Number', 'id', 'Distinguishes files created on the same day.');
  take(cur, r, 'recordLength', 'Physical Record Length', 'count', 'Blank means variable length.');
  take(cur, r, 'blockSize', 'Block Size', 'count', 'Physical records per block. Blank means variable.');
  take(cur, r, 'version', 'Version Number', 'code', 'Must be 2.');
  extras(cur, r);
}

function parseGroupHeader(cur: Cursor, r: BaiRecord): void {
  take(cur, r, 'ultimateReceiverId', 'Ultimate Receiver Identification', 'bank');
  take(cur, r, 'originatorId', 'Originator Identification', 'bank', 'Bank that holds the accounts.');
  take(cur, r, 'groupStatus', 'Group Status', 'code', '1 update, 2 deletion, 3 correction, 4 test only.');
  take(cur, r, 'asOfDate', 'As-of Date', 'date', 'YYMMDD');
  take(cur, r, 'asOfTime', 'As-of Time', 'time', 'HHMM');
  take(cur, r, 'currency', 'Currency Code', 'code', 'Blank means USD.');
  take(cur, r, 'asOfModifier', 'As-of Date Modifier', 'code', '1 interim previous day, 2 final previous day, 3 interim same day, 4 final same day.');
  extras(cur, r);
}

function parseAccount(cur: Cursor, r: BaiRecord, custom?: Record<string, string>): Summary[] {
  take(cur, r, 'accountNumber', 'Customer Account Number', 'account');
  take(cur, r, 'currency', 'Currency Code', 'code', "Blank means the group's currency.");
  const summaries: Summary[] = [];
  while (!cur.done) {
    const first = r.fields.length;
    const code = take(cur, r, 'typeCode', 'Type Code', 'code', 'Balance, float or summary total being reported.').value;
    const amount = take(cur, r, 'amount', 'Amount', 'amount', 'Implied decimals. May be signed.').value;
    const count = cur.done ? '' : take(cur, r, 'itemCount', 'Item Count', 'count').value;
    const funds = takeFunds(cur, r);
    // ",,,," is how a record says "nothing to report".
    if (code === '' && amount === '' && count === '') {
      continue;
    }
    const info = typeCodeInfo(code, custom);
    const fields = r.fields.slice(first);
    if (info) {
      fields[1].name = `${info.description} amount`;
    }
    summaries.push({ typeCode: code, amount: toAmount(amount), itemCount: /^\d+$/.test(count) ? Number(count) : undefined, funds, fields });
  }
  return summaries;
}

function parseTransaction(cur: Cursor, r: BaiRecord): Transaction {
  const typeCode = take(cur, r, 'typeCode', 'Type Code', 'code', 'Kind of transaction.').value;
  const amount = toAmount(take(cur, r, 'amount', 'Amount', 'amount', 'Implied decimals, unsigned.').value);
  const funds = takeFunds(cur, r);
  const bankRef = take(cur, r, 'bankRef', 'Bank Reference Number', 'id').value;
  const customerRef = take(cur, r, 'customerRef', 'Customer Reference Number', 'id').value;
  const t = cur.rest();
  r.fields.push({ key: 'text', name: 'Text', kind: 'text', value: t.value, segments: t.segments, description: 'Free text; runs to the end of the record.' });
  return { record: r, typeCode, amount, funds, bankRef, customerRef, text: t.value };
}

function parseTrailer(cur: Cursor, r: BaiRecord): void {
  const level = r.type === '49' ? 'Account' : r.type === '98' ? 'Group' : 'File';
  take(cur, r, 'controlTotal', `${level} Control Total`, 'total', 'Algebraic sum of the amounts it covers.');
  if (r.type === '98') {
    take(cur, r, 'accountCount', 'Number of Accounts', 'count');
  } else if (r.type === '99') {
    take(cur, r, 'groupCount', 'Number of Groups', 'count');
  }
  take(cur, r, 'recordCount', 'Number of Records', 'count', 'Physical records, including this trailer and any 88 continuations.');
  extras(cur, r);
}

/** The record code when a trailer already has all its fields and its "/", so nothing can continue it. */
function completeTrailer(l: { type: string; parts: Part[] }): string | undefined {
  const needed = l.type === '49' ? 2 : l.type === '98' || l.type === '99' ? 3 : 0;
  if (!needed) {
    return undefined;
  }
  const data = l.parts.map((p) => p.raw.slice(p.from).trimEnd());
  const fields = data.join(',').split(/[,/]/).filter((v) => v.trim() !== '');
  return data[data.length - 1].endsWith('/') && fields.length >= needed ? l.type : undefined;
}

export interface ParseResult {
  file: BaiFile;
  /** Structural and delimiter problems found while building the hierarchy. */
  issues: Issue[];
}

export function parse(text: string, customTypeCodes?: Record<string, string>): ParseResult {
  const { lines, eol, trailingEol } = splitLines(text);
  const file: BaiFile = { lines, eol, trailingEol, groups: [], records: [], recordCount: 0 };
  const issues: Issue[] = [];
  const add = (code: string, severity: Issue['severity'], line: number, start: number, end: number, message: string, fixes?: Issue['fixes']) =>
    issues.push({ code, severity, line, start, end, message, fixes });
  const whole = (code: string, severity: Issue['severity'], line: number, message: string, fixes?: Issue['fixes']) => add(code, severity, line, 0, (lines[line] ?? '').length, message, fixes);

  // 1. Join continuation lines into logical records.
  const logical: { type: string; parts: Part[] }[] = [];
  lines.forEach((raw, i) => {
    if (raw.trim() === '') {
      whole('BAI002', 'information', i, 'Blank line.', [{ title: 'Delete blank line', edits: [{ type: 'deleteLines', from: i, to: i }] }]);
      return;
    }
    file.recordCount++;
    const m = /^([^,/]*)([,/]?)/.exec(raw)!;
    const type = m[1].trim();
    const part: Part = { line: i, raw, from: m[0].length };
    // "49/" style records have no fields at all.
    if (m[2] === '/') {
      part.from = raw.length;
    }
    if (type === '88') {
      const owner = logical[logical.length - 1];
      const miscoded = owner && completeTrailer(owner);
      if (miscoded === '49' || miscoded === '98') {
        // Nothing can continue a complete trailer: read the line as the trailer one level up.
        const next = miscoded === '49' ? '98' : '99';
        add('BAI114', 'warning', i, 0, 2, `Record code 88 follows a complete ${miscoded} trailer, so this line is read as a ${next}. Did you mean ${next}?`, [
          { title: `Change record code to ${next}`, edits: [{ type: 'replace', line: i, start: 0, end: 2, text: next }] },
        ]);
        logical.push({ type: next, parts: [part] });
      } else if (miscoded) {
        add('BAI114', 'warning', i, 0, 2, 'Record code 88 follows a complete File Trailer (99); the line is ignored.');
      } else if (owner) {
        owner.parts.push(part);
      } else {
        whole('BAI108', 'error', i, 'Continuation (88) record with no record to continue.');
      }
      return;
    }
    logical.push({ type, parts: [part] });
  });

  if (!logical.length) {
    add('BAI113', 'error', 0, 0, (lines[0] ?? '').length, 'The file contains no records.');
    return { file, issues };
  }

  // 2. Parse fields and place records in the File > Group > Account hierarchy.
  let group: Group | undefined;
  let account: Account | undefined;
  let closed = false;

  const closeAccount = (line: number) => {
    if (account && !account.trailer) {
      whole('BAI109', 'error', line, `The account that starts on line ${account.record.line + 1} has no Account Trailer (49).`);
    }
    account = undefined;
  };
  const closeGroup = (line: number) => {
    closeAccount(line);
    if (group && !group.trailer) {
      whole('BAI110', 'error', line, 'Group has no Group Trailer (98) before this record.');
    }
    group = undefined;
  };

  logical.forEach((l, index) => {
    const record: BaiRecord = {
      type: l.type,
      line: l.parts[0].line,
      lines: l.parts.map((p) => p.line),
      fields: [{ key: 'recordType', name: 'Record Code', kind: 'recordType', value: l.type, segments: [{ line: l.parts[0].line, start: 0, end: l.type.length }] }],
    };
    file.records.push(record);
    for (const p of l.parts.slice(1)) {
      record.fields.push({ key: 'continuation', name: 'Continuation Code', kind: 'recordType', value: '88', segments: [{ line: p.line, start: 0, end: 2 }] });
    }
    const at = record.line;
    if (index === 0 && l.type !== '01') {
      whole('BAI101', 'error', at, 'The first record must be a File Header (01).');
    }
    if (closed) {
      whole('BAI111', 'error', at, 'Record found after the File Trailer (99).');
    }
    const cur = new Cursor(l.parts);
    let textRecord = false;

    switch (l.type) {
      case '01':
        parseFileHeader(cur, record);
        if (file.header || index > 0) {
          whole('BAI112', 'error', at, 'Only one File Header (01) is allowed, as the first record.');
        }
        file.header ??= record;
        break;
      case '02': {
        parseGroupHeader(cur, record);
        closeGroup(at);
        const currency = record.fields.find((f) => f.key === 'currency')?.value.toUpperCase() || 'USD';
        group = { header: record, currency, accounts: [] };
        file.groups.push(group);
        break;
      }
      case '03': {
        const summaries = parseAccount(cur, record, customTypeCodes);
        closeAccount(at);
        if (!group) {
          whole('BAI104', 'error', at, 'Account record (03) outside a group; a Group Header (02) is expected first.');
          break;
        }
        const get = (k: string) => record.fields.find((f) => f.key === k)?.value ?? '';
        account = { record, number: get('accountNumber'), currency: get('currency').toUpperCase() || group.currency, summaries, transactions: [] };
        group.accounts.push(account);
        break;
      }
      case '16': {
        const txn = parseTransaction(cur, record);
        textRecord = true;
        if (!account) {
          whole('BAI105', 'error', at, 'Transaction Detail (16) outside an account; an Account record (03) is expected first.');
          break;
        }
        account.transactions.push(txn);
        break;
      }
      case '49':
        parseTrailer(cur, record);
        if (!account) {
          whole('BAI106', 'error', at, 'Account Trailer (49) without an open account.');
          break;
        }
        account.trailer = record;
        account = undefined;
        break;
      case '98':
        parseTrailer(cur, record);
        closeAccount(at);
        if (!group) {
          whole('BAI107', 'error', at, 'Group Trailer (98) without an open group.');
          break;
        }
        group.trailer = record;
        group = undefined;
        break;
      case '99':
        parseTrailer(cur, record);
        closeGroup(at);
        file.trailer ??= record;
        closed = true;
        break;
      default:
        add('BAI100', 'error', at, 0, Math.max(l.type.length, 1), `Unknown record code '${l.type}'.`);
        return;
    }

    for (const line of cur.unterminated) {
      // Free text runs to the end of a 16 record, so those lines need no delimiter.
      if (textRecord && record.fields.some((f) => f.key === 'text' && f.segments.some((s) => s.line === line))) {
        continue;
      }
      const end = lines[line].trimEnd().length;
      add('BAI004', 'warning', line, Math.max(0, end - 1), end, 'Record does not end with the "/" delimiter.', [
        { title: 'Add "/" delimiter', edits: [{ type: 'replace', line, start: end, end: lines[line].length, text: '/' }] },
      ]);
    }
    for (const s of cur.trailing) {
      add('BAI005', 'warning', s.line, s.start, s.end, 'Data after the "/" delimiter is ignored.');
    }
  });

  const last = logical[logical.length - 1].parts.at(-1)!.line;
  if (!closed) {
    closeGroup(last);
    whole('BAI102', 'error', last, 'Missing File Trailer (99).');
  }

  return { file, issues };
}
