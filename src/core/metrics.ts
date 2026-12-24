import { activity, summaryAmount } from './calc';
import { decimalsFor, FUNDS_TYPE, typeCodeInfo } from './codes';
import { Account, BaiFile, Transaction } from './types';

export interface Bucket {
  label: string;
  count: number;
  amount: bigint;
}

export interface AccountMetrics {
  number: string;
  currency: string;
  line: number;
  groupIndex: number;
  openingLedger?: bigint;
  closingLedger?: bigint;
  openingAvailable?: bigint;
  closingAvailable?: bigint;
  credits: bigint;
  debits: bigint;
  transactions: number;
}

export interface LargeTransaction {
  line: number;
  typeCode: string;
  description: string;
  direction?: 'credit' | 'debit';
  amount: bigint;
  account: string;
  reference: string;
  text: string;
}

/** Amounts of different currencies are never added together. */
export interface CurrencyMetrics {
  currency: string;
  accounts: AccountMetrics[];
  transactions: number;
  creditCount: number;
  debitCount: number;
  credits: bigint;
  debits: bigint;
  openingLedger?: bigint;
  closingLedger?: bigint;
  closingAvailable?: bigint;
  stats?: { min: bigint; max: bigint; mean: bigint; median: bigint };
  byTypeCode: Bucket[];
  byFundsType: Bucket[];
  sizes: Bucket[];
  largest: LargeTransaction[];
}

export interface Metrics {
  groups: number;
  accounts: number;
  transactions: number;
  records: number;
  possibleDuplicates: number;
  currencies: CurrencyMetrics[];
}

// Upper bounds in major currency units.
const SIZES: [string, number][] = [
  ['under 100', 100],
  ['100 - 1K', 1_000],
  ['1K - 10K', 10_000],
  ['10K - 100K', 100_000],
  ['100K - 1M', 1_000_000],
  ['1M and over', Infinity],
];

function addTo(map: Map<string, Bucket>, label: string, amount: bigint): void {
  const b = map.get(label) ?? { label, count: 0, amount: 0n };
  b.count++;
  b.amount += amount;
  map.set(label, b);
}

const byAmount = (a: bigint, b: bigint) => (a < b ? -1 : a > b ? 1 : 0);
const buckets = (map: Map<string, Bucket>) => [...map.values()].sort((a, b) => byAmount(b.amount, a.amount));

/** Sum of the values that are present; undefined when none are. */
function optionalSum(values: (bigint | undefined)[]): bigint | undefined {
  const present = values.filter((v): v is bigint => v !== undefined);
  return present.length ? present.reduce((s, v) => s + v, 0n) : undefined;
}

function currencyMetrics(currency: string, list: { account: Account; groupIndex: number }[]): CurrencyMetrics {
  const accounts = list.map(({ account: a, groupIndex }): AccountMetrics => {
    const act = activity(a);
    return {
      number: a.number,
      currency,
      line: a.record.line,
      groupIndex,
      openingLedger: summaryAmount(a, '010'),
      closingLedger: summaryAmount(a, '015'),
      openingAvailable: summaryAmount(a, '040'),
      closingAvailable: summaryAmount(a, '045'),
      // Prefer the reported totals: balance-only files carry no details.
      credits: a.transactions.length ? act.credits : summaryAmount(a, '100') ?? 0n,
      debits: a.transactions.length ? act.debits : summaryAmount(a, '400') ?? 0n,
      transactions: a.transactions.length,
    };
  });

  const byTypeCode = new Map<string, Bucket>();
  const byFundsType = new Map<string, Bucket>();
  const sizes = SIZES.map(([label]): Bucket => ({ label, count: 0, amount: 0n }));
  const all: { t: Transaction; account: string }[] = [];
  let creditCount = 0;
  let debitCount = 0;
  const scale = 10 ** decimalsFor(currency);
  for (const { account: a } of list) {
    const act = activity(a);
    creditCount += act.creditCount;
    debitCount += act.debitCount;
    for (const t of a.transactions) {
      const amount = t.amount ?? 0n;
      const info = typeCodeInfo(t.typeCode);
      addTo(byTypeCode, `${t.typeCode} ${info?.description ?? ''}`.trim(), amount);
      addTo(byFundsType, FUNDS_TYPE[t.funds?.type || 'Z'] ?? 'Invalid funds type', amount);
      const size = sizes[SIZES.findIndex(([, max]) => Number(amount) / scale < max)] ?? sizes[sizes.length - 1];
      size.count++;
      size.amount += amount;
      all.push({ t, account: a.number });
    }
  }

  const sorted = all.map((x) => x.t.amount ?? 0n).sort(byAmount);
  let stats: CurrencyMetrics['stats'];
  if (sorted.length) {
    const mid = Math.floor(sorted.length / 2);
    stats = {
      min: sorted[0],
      max: sorted[sorted.length - 1],
      mean: sorted.reduce((s, v) => s + v, 0n) / BigInt(sorted.length),
      median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2n,
    };
  }

  return {
    currency,
    accounts,
    transactions: all.length,
    creditCount,
    debitCount,
    credits: accounts.reduce((s, a) => s + a.credits, 0n),
    debits: accounts.reduce((s, a) => s + a.debits, 0n),
    openingLedger: optionalSum(accounts.map((a) => a.openingLedger)),
    closingLedger: optionalSum(accounts.map((a) => a.closingLedger)),
    closingAvailable: optionalSum(accounts.map((a) => a.closingAvailable)),
    stats,
    byTypeCode: buckets(byTypeCode),
    byFundsType: buckets(byFundsType),
    sizes: sizes.filter((s) => s.count),
    largest: all
      .sort((a, b) => byAmount(b.t.amount ?? 0n, a.t.amount ?? 0n))
      .slice(0, 10)
      .map(({ t, account }) => {
        const info = typeCodeInfo(t.typeCode);
        return { line: t.record.line, typeCode: t.typeCode, description: info?.description ?? '', direction: info?.direction, amount: t.amount ?? 0n, account, reference: t.bankRef || t.customerRef, text: t.text };
      }),
  };
}

export function computeMetrics(file: BaiFile): Metrics {
  const byCurrency = new Map<string, { account: Account; groupIndex: number }[]>();
  const seen = new Set<string>();
  let duplicates = 0;
  file.groups.forEach((g, groupIndex) => {
    for (const account of g.accounts) {
      const list = byCurrency.get(account.currency) ?? [];
      list.push({ account, groupIndex });
      byCurrency.set(account.currency, list);
      for (const t of account.transactions) {
        const key = [account.number, t.typeCode, t.amount, t.bankRef, t.customerRef].join('|');
        if (seen.has(key)) {
          duplicates++;
        }
        seen.add(key);
      }
    }
  });
  const currencies = [...byCurrency.entries()].map(([currency, list]) => currencyMetrics(currency, list));
  return {
    groups: file.groups.length,
    accounts: currencies.reduce((n, c) => n + c.accounts.length, 0),
    transactions: currencies.reduce((n, c) => n + c.transactions, 0),
    records: file.recordCount,
    possibleDuplicates: duplicates,
    currencies,
  };
}
