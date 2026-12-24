import { formatAmount } from './calc';
import { FUNDS_TYPE, typeCodeInfo } from './codes';
import { BaiFile, BaiRecord, Funds } from './types';

/** Keeps the last 4 characters, e.g. `******1234`. Blank values stay blank. */
export function maskValue(value: string, keep = 4): string {
  if (value === '') {
    return value;
  }
  return value.length <= keep ? '*'.repeat(value.length) : '*'.repeat(value.length - keep) + value.slice(-keep);
}

/** Free text and references can embed account numbers: mask long digit runs and known account numbers. */
export function maskText(text: string, accounts: string[] = []): string {
  let out = text;
  for (const a of accounts) {
    if (a.length > 4) {
      out = out.split(a).join(maskValue(a));
    }
  }
  return out.replace(/\d{6,}/g, (m) => maskValue(m));
}

export const accountNumbers = (file: BaiFile): string[] => [...new Set(file.groups.flatMap((g) => g.accounts.map((a) => a.number)))].filter(Boolean);

/** Value of a field as it should be displayed or exported. */
export function maskField(key: string, value: string, accounts: string[]): string {
  if (key === 'accountNumber') {
    return maskValue(value);
  }
  return key === 'text' || key === 'bankRef' || key === 'customerRef' || key === 'extra' ? maskText(value, accounts) : value;
}

function csvCell(v: string | number): string {
  let s = String(v);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) {
    s = "'" + s;
  }
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const plain = (v: bigint | undefined, currency: string) => (v === undefined ? '' : formatAmount(v, currency).replace(/,/g, ''));

/** One row per transaction detail. */
export function toCsv(file: BaiFile, mask: boolean): string {
  const header = ['Line', 'As-of Date', 'Originator', 'Account Number', 'Currency', 'Type Code', 'Type', 'Direction', 'Amount', 'Funds Type', 'Bank Reference', 'Customer Reference', 'Text'];
  const rows: string[] = [header.map(csvCell).join(',')];
  const accounts = accountNumbers(file);
  const hide = (s: string) => (mask ? maskText(s, accounts) : s);
  for (const g of file.groups) {
    const head = (k: string) => g.header.fields.find((f) => f.key === k)?.value ?? '';
    for (const a of g.accounts) {
      for (const t of a.transactions) {
        const info = typeCodeInfo(t.typeCode);
        rows.push(
          [
            t.record.line + 1,
            head('asOfDate'),
            head('originatorId'),
            mask ? maskValue(a.number) : a.number,
            a.currency,
            t.typeCode,
            info?.description ?? '',
            info?.direction ?? '',
            plain(t.amount, a.currency),
            t.funds?.type ? FUNDS_TYPE[t.funds.type] ?? t.funds.type : '',
            hide(t.bankRef),
            hide(t.customerRef),
            hide(t.text),
          ]
            .map(csvCell)
            .join(',')
        );
      }
    }
  }
  return rows.join('\r\n') + '\r\n';
}

export function toJson(file: BaiFile, mask: boolean): string {
  const accounts = accountNumbers(file);
  const rec = (r: BaiRecord | undefined) => {
    if (!r) {
      return null;
    }
    const out: Record<string, string> = {};
    for (const f of r.fields) {
      if (f.key !== 'recordType' && f.key !== 'continuation') {
        out[f.key] = mask ? maskField(f.key, f.value, accounts) : f.value;
      }
    }
    return out;
  };
  // Amounts are strings so large values survive any JSON reader.
  const amount = (v: bigint | undefined, currency: string) => (v === undefined ? null : plain(v, currency));
  const funds = (f: Funds | undefined, currency: string) =>
    f?.type
      ? {
          type: f.type,
          immediate: amount(f.immediate, currency) ?? undefined,
          oneDay: amount(f.oneDay, currency) ?? undefined,
          twoOrMore: amount(f.twoOrMore, currency) ?? undefined,
          valueDate: f.valueDate,
          valueTime: f.valueTime,
          distribution: f.distribution?.map((d) => ({ days: d.days, amount: amount(d.amount, currency) })),
        }
      : undefined;
  const obj = {
    fileHeader: rec(file.header),
    groups: file.groups.map((g) => ({
      header: rec(g.header),
      accounts: g.accounts.map((a) => ({
        line: a.record.line + 1,
        accountNumber: mask ? maskValue(a.number) : a.number,
        currency: a.currency,
        summaries: a.summaries.map((s) => ({
          typeCode: s.typeCode,
          description: typeCodeInfo(s.typeCode)?.description ?? '',
          amount: amount(s.amount, a.currency),
          itemCount: s.itemCount,
          funds: funds(s.funds, a.currency),
        })),
        transactions: a.transactions.map((t) => ({
          line: t.record.line + 1,
          typeCode: t.typeCode,
          description: typeCodeInfo(t.typeCode)?.description ?? '',
          amount: amount(t.amount, a.currency),
          funds: funds(t.funds, a.currency),
          bankReference: mask ? maskText(t.bankRef, accounts) : t.bankRef,
          customerReference: mask ? maskText(t.customerRef, accounts) : t.customerRef,
          text: mask ? maskText(t.text, accounts) : t.text,
        })),
        trailer: rec(a.trailer),
      })),
      trailer: rec(g.trailer),
    })),
    fileTrailer: rec(file.trailer),
    masked: mask,
  };
  return JSON.stringify(obj, null, 2) + '\n';
}
