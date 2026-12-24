export type Severity = 'error' | 'warning' | 'information' | 'hint';

export type FieldKind =
  | 'recordType'
  | 'code'
  | 'bank'
  | 'account'
  | 'amount'
  | 'id'
  | 'text'
  | 'date'
  | 'time'
  | 'count'
  | 'total';

export interface Segment {
  /** 0-based line number. */
  line: number;
  /** 0-based start column. */
  start: number;
  /** 0-based exclusive end column. */
  end: number;
}

/** One delimited value of a logical record, with its meaning and where it sits in the document. */
export interface Field {
  key: string;
  name: string;
  kind: FieldKind;
  /** Trimmed value ('' when empty or omitted). */
  value: string;
  /** Location(s) in the document. Text can span several lines; omitted fields have none. */
  segments: Segment[];
  description?: string;
}

/** A logical record: its first physical line plus any 88 continuation lines. */
export interface BaiRecord {
  /** Record code: 01, 02, 03, 16, 49, 98, 99 (or whatever was found). */
  type: string;
  /** 0-based line of the first physical record. */
  line: number;
  /** All 0-based physical lines, continuations included. */
  lines: number[];
  fields: Field[];
}

export interface FundsDistribution {
  days: string;
  amount: bigint;
}

/** Funds type and its availability details. */
export interface Funds {
  type: string;
  immediate?: bigint;
  oneDay?: bigint;
  twoOrMore?: bigint;
  valueDate?: string;
  valueTime?: string;
  distribution?: FundsDistribution[];
}

/** One type code / amount group of a 03 record. */
export interface Summary {
  typeCode: string;
  amount?: bigint;
  itemCount?: number;
  funds?: Funds;
  fields: Field[];
}

export interface Transaction {
  record: BaiRecord;
  typeCode: string;
  amount?: bigint;
  funds?: Funds;
  bankRef: string;
  customerRef: string;
  text: string;
}

export interface Account {
  record: BaiRecord;
  number: string;
  /** Currency of the account (falls back to the group's, then USD). */
  currency: string;
  summaries: Summary[];
  transactions: Transaction[];
  trailer?: BaiRecord;
}

export interface Group {
  header: BaiRecord;
  currency: string;
  accounts: Account[];
  trailer?: BaiRecord;
}

export interface BaiFile {
  lines: string[];
  eol: string;
  trailingEol: boolean;
  header?: BaiRecord;
  groups: Group[];
  trailer?: BaiRecord;
  /** Every logical record in document order, placed or not. */
  records: BaiRecord[];
  /** Number of non-blank physical records. */
  recordCount: number;
}

export type Edit =
  | { type: 'replace'; line: number; start: number; end: number; text: string }
  | { type: 'appendLines'; lines: string[] }
  | { type: 'deleteLines'; from: number; to: number };

export interface Fix {
  title: string;
  edits: Edit[];
}

export interface Issue {
  code: string;
  severity: Severity;
  message: string;
  /** 0-based line. */
  line: number;
  /** 0-based start column. */
  start: number;
  /** 0-based exclusive end column. */
  end: number;
  fixes?: Fix[];
}

export interface RuleConfig {
  maxTransactionAmount?: number | null;
  maxAccountCreditTotal?: number | null;
  maxAccountDebitTotal?: number | null;
  maxTransactionsPerAccount?: number | null;
  minClosingAvailable?: number | null;
  allowedTypeCodes?: string[];
  blockedTypeCodes?: string[];
  allowedCurrencies?: string[];
  allowedAccounts?: string[];
  requiredTypeCodes?: string[];
  requiredSenderId?: string | null;
  requiredReceiverId?: string | null;
  requireBankReference?: boolean;
  flagDuplicateTransactions?: boolean;
}

export interface ValidationConfig {
  rules: RuleConfig;
  severityOverrides: Record<string, Severity | 'off'>;
}

export const DEFAULT_CONFIG: ValidationConfig = { rules: {}, severityOverrides: {} };
