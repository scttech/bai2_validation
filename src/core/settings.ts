import { CURRENCIES, typeCodeInfo } from './codes';
import { RULE_CATALOG } from './catalog';
import { RuleProfile } from './profiles';
import { RuleConfig, Severity } from './types';

export type RuleFieldType = 'amount' | 'count' | 'list' | 'string' | 'bool';
export type ListKind = 'typeCode' | 'currency' | 'text';

export interface RuleField {
  key: keyof RuleConfig;
  label: string;
  help: string;
  type: RuleFieldType;
  code: string;
  list?: ListKind;
  group: string;
}

export const RULE_FIELDS: RuleField[] = [
  { key: 'maxTransactionAmount', label: 'Maximum transaction amount', help: 'No single transaction may exceed this (major units, e.g. dollars).', type: 'amount', code: 'BAI901', group: 'Limits' },
  { key: 'maxAccountCreditTotal', label: 'Maximum account credit total', help: 'Total transaction credits in one account.', type: 'amount', code: 'BAI902', group: 'Limits' },
  { key: 'maxAccountDebitTotal', label: 'Maximum account debit total', help: 'Total transaction debits in one account.', type: 'amount', code: 'BAI902', group: 'Limits' },
  { key: 'maxTransactionsPerAccount', label: 'Maximum transactions per account', help: 'Whole number.', type: 'count', code: 'BAI903', group: 'Limits' },
  { key: 'minClosingAvailable', label: 'Minimum closing available balance', help: 'Warn when type 045 is below this amount. May be negative.', type: 'amount', code: 'BAI904', group: 'Limits' },
  { key: 'allowedTypeCodes', label: 'Allowed type codes', help: 'Three-digit codes, comma or line separated. Leave empty to allow all.', type: 'list', list: 'typeCode', code: 'BAI905', group: 'Allowed / required values' },
  { key: 'blockedTypeCodes', label: 'Blocked type codes', help: 'Three-digit codes that must not appear.', type: 'list', list: 'typeCode', code: 'BAI906', group: 'Allowed / required values' },
  { key: 'allowedCurrencies', label: 'Allowed currencies', help: 'ISO 4217 codes, e.g. USD, CAD.', type: 'list', list: 'currency', code: 'BAI907', group: 'Allowed / required values' },
  { key: 'allowedAccounts', label: 'Expected account numbers', help: 'Accounts outside this list are reported.', type: 'list', list: 'text', code: 'BAI908', group: 'Allowed / required values' },
  { key: 'requiredTypeCodes', label: 'Required balance / summary codes', help: 'Every account must report these, e.g. 010, 015.', type: 'list', list: 'typeCode', code: 'BAI909', group: 'Allowed / required values' },
  { key: 'requiredSenderId', label: 'Required Sender Identification', help: 'Value the File Header must carry.', type: 'string', code: 'BAI910', group: 'File header' },
  { key: 'requiredReceiverId', label: 'Required Receiver Identification', help: 'Value the File Header must carry.', type: 'string', code: 'BAI911', group: 'File header' },
  { key: 'requireBankReference', label: 'Require bank reference', help: 'Every transaction must carry a Bank Reference Number.', type: 'bool', code: 'BAI912', group: 'Checks' },
  { key: 'flagDuplicateTransactions', label: 'Flag possible duplicate transactions', help: 'Same type, amount and references within an account.', type: 'bool', code: 'BAI913', group: 'Checks' },
];

export type SeverityChoice = Severity | 'off';
const SEVERITIES: SeverityChoice[] = ['error', 'warning', 'information', 'hint', 'off'];

export interface SanitizeResult<T> {
  value: T;
  errors: string[];
}

function toList(v: unknown): string[] {
  if (Array.isArray(v)) {
    return v.map((x) => String(x).trim()).filter(Boolean);
  }
  if (typeof v === 'string') {
    return v.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);
  }
  return [];
}

/** Validates form input and returns a clean RuleConfig (empty/default values are omitted). */
export function sanitizeRules(raw: Record<string, unknown>, forProfile = false): SanitizeResult<RuleConfig> {
  const out: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const f of RULE_FIELDS) {
    const v = raw[f.key];
    switch (f.type) {
      case 'amount':
      case 'count': {
        if (v === undefined || v === null || v === '') {
          break;
        }
        const n = typeof v === 'number' ? v : Number(String(v).replace(/[$,\s]/g, ''));
        if (!Number.isFinite(n) || (n < 0 && f.key !== 'minClosingAvailable')) {
          errors.push(`${f.label}: enter a number${f.key === 'minClosingAvailable' ? '' : ' of 0 or more'}.`);
        } else if (f.type === 'count' && !Number.isInteger(n)) {
          errors.push(`${f.label}: enter a whole number.`);
        } else {
          out[f.key] = f.type === 'amount' ? Math.round(n * 100) / 100 : n;
        }
        break;
      }
      case 'list': {
        const items = toList(v);
        const ok: string[] = [];
        for (const item of items) {
          let val = item;
          let valid = true;
          if (f.list === 'typeCode') {
            valid = !!typeCodeInfo(item);
          } else if (f.list === 'currency') {
            val = item.toUpperCase();
            valid = CURRENCIES.has(val);
          }
          if (!valid) {
            errors.push(`${f.label}: '${item}' is not valid.`);
          } else if (!ok.includes(val)) {
            ok.push(val);
          }
        }
        if (ok.length) {
          out[f.key] = ok;
        }
        break;
      }
      case 'string': {
        const s = typeof v === 'string' ? v.trim() : '';
        if (!s) {
          break;
        }
        if (/[,/]/.test(s)) {
          errors.push(`${f.label}: cannot contain "," or "/".`);
        } else {
          out[f.key] = s;
        }
        break;
      }
      case 'bool':
        if (v === true || (forProfile && v === false)) {
          out[f.key] = v;
        }
        break;
    }
  }
  return { value: out as RuleConfig, errors };
}

/** Only entries that differ from "default" are kept. */
export function sanitizeSeverity(raw: Record<string, unknown>): SanitizeResult<Record<string, SeverityChoice>> {
  const out: Record<string, SeverityChoice> = {};
  const errors: string[] = [];
  const known = new Set(RULE_CATALOG.map((r) => r.code));
  for (const [code, v] of Object.entries(raw)) {
    if (v === 'default' || v === '' || v === undefined || v === null) {
      continue;
    }
    if (!known.has(code)) {
      errors.push(`Unknown rule code ${code}.`);
    } else if (!SEVERITIES.includes(v as SeverityChoice)) {
      errors.push(`${code}: invalid severity '${String(v)}'.`);
    } else {
      out[code] = v as SeverityChoice;
    }
  }
  return { value: out, errors };
}

export function sanitizeMaxEntries(v: unknown): SanitizeResult<number | undefined> {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 50) {
    return { value: undefined, errors: ['Preview row limit: enter a whole number of 50 or more.'] };
  }
  return { value: n, errors: [] };
}

export interface ProfileInput {
  name?: unknown;
  pattern?: unknown;
  inherit?: unknown;
  rules?: Record<string, unknown>;
  severityOverrides?: Record<string, unknown>;
}

/** Validates the profile list from the configuration form. Empty rule fields mean "inherit the base rules". */
export function sanitizeProfiles(raw: ProfileInput[]): SanitizeResult<RuleProfile[]> {
  const out: RuleProfile[] = [];
  const errors: string[] = [];
  raw.forEach((p, i) => {
    const label = typeof p.name === 'string' && p.name.trim() ? p.name.trim() : `Profile ${i + 1}`;
    const pattern = typeof p.pattern === 'string' ? p.pattern.trim() : '';
    if (!pattern) {
      errors.push(`${label}: a file name pattern is required.`);
      return;
    }
    const rules = sanitizeRules(p.rules ?? {}, true);
    errors.push(...rules.errors.map((e) => `${label} - ${e}`));
    const sev = sanitizeSeverity(p.severityOverrides ?? {});
    errors.push(...sev.errors.map((e) => `${label} - ${e}`));
    const profile: RuleProfile = { pattern };
    if (typeof p.name === 'string' && p.name.trim()) {
      profile.name = p.name.trim();
    }
    if (p.inherit === false) {
      profile.inherit = false;
    }
    if (Object.keys(rules.value).length) {
      profile.rules = rules.value;
    }
    if (Object.keys(sev.value).length) {
      profile.severityOverrides = sev.value;
    }
    out.push(profile);
  });
  return { value: out, errors };
}

/** Bank-specific type code descriptions, entered one per line as `921 = Description`. */
export function sanitizeTypeCodes(raw: unknown): SanitizeResult<Record<string, string>> {
  const out: Record<string, string> = {};
  const errors: string[] = [];
  for (const line of String(raw ?? '').split(/\r?\n/)) {
    if (!line.trim()) {
      continue;
    }
    const m = /^\s*(\d{3})\s*[=:]\s*(.+?)\s*$/.exec(line);
    if (m) {
      out[m[1]] = m[2];
    } else {
      errors.push(`Custom type codes: '${line.trim()}' should look like 921 = Description.`);
    }
  }
  return { value: out, errors };
}
