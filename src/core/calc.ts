import { decimalsFor, typeCodeInfo } from './codes';
import { Account, BaiFile, BaiRecord, Group } from './types';

export const sum = (values: (bigint | undefined)[]): bigint => values.reduce<bigint>((s, v) => s + (v ?? 0n), 0n);

export const abs = (v: bigint): bigint => (v < 0n ? -v : v);

/** Account Control Total: every 03 amount plus every 16 amount. */
export function accountTotal(a: Account): bigint {
  return sum([...a.summaries.map((s) => s.amount), ...a.transactions.map((t) => t.amount)]);
}

export const groupTotal = (g: Group): bigint => sum(g.accounts.map(accountTotal));

export const fileTotal = (f: BaiFile): bigint => sum(f.groups.map(groupTotal));

const physical = (r: BaiRecord | undefined) => r?.lines.length ?? 0;

/** True when some 03 or 16 amount is not a number, so totals that include it cannot be trusted. */
export function hasBadAmounts(accounts: Account[]): boolean {
  const bad = (r: BaiRecord) => r.fields.some((f) => f.kind === 'amount' && f.value !== '' && !/^[+-]?\d{1,30}$/.test(f.value));
  return accounts.some((a) => bad(a.record) || a.transactions.some((t) => bad(t.record)));
}

/** Physical records in an account: 03, 16s, continuations and 49. */
export function accountRecords(a: Account): number {
  return physical(a.record) + a.transactions.reduce((n, t) => n + physical(t.record), 0) + physical(a.trailer);
}

export function groupRecords(g: Group): number {
  return physical(g.header) + g.accounts.reduce((n, a) => n + accountRecords(a), 0) + physical(g.trailer);
}

export interface Activity {
  credits: bigint;
  debits: bigint;
  creditCount: number;
  debitCount: number;
}

/** Totals of an account's transaction details by direction. */
export function activity(a: Account): Activity {
  const out: Activity = { credits: 0n, debits: 0n, creditCount: 0, debitCount: 0 };
  for (const t of a.transactions) {
    const direction = typeCodeInfo(t.typeCode)?.direction;
    if (direction === 'credit') {
      out.credits += t.amount ?? 0n;
      out.creditCount++;
    } else if (direction === 'debit') {
      out.debits += t.amount ?? 0n;
      out.debitCount++;
    }
  }
  return out;
}

export function summaryAmount(a: Account, code: string): bigint | undefined {
  return a.summaries.find((s) => s.typeCode === code)?.amount;
}

/** Formats an implied-decimal amount, e.g. 123456 USD -> "1,234.56". */
export function formatAmount(value: bigint, currency = 'USD'): string {
  const places = decimalsFor(currency);
  const digits = abs(value).toString().padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = places ? '.' + digits.slice(-places) : '';
  return (value < 0n ? '-' : '') + whole + fraction;
}

export const formatMoney = (value: bigint, currency: string): string => `${formatAmount(value, currency)} ${currency}`;

/** Converts a configured amount in major units (e.g. dollars) to the file's implied-decimal units. */
export function toMinor(value: number, currency: string): bigint {
  return BigInt(Math.round(value * 10 ** decimalsFor(currency)));
}
