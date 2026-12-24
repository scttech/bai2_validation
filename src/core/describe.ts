import { formatAmount } from './calc';
import { AS_OF_MODIFIER, FUNDS_TYPE, GROUP_STATUS, typeCodeInfo } from './codes';

export function parseDate(v: string): { y: number; m: number; d: number } | undefined {
  if (!/^\d{6}$/.test(v)) {
    return undefined;
  }
  const y = 2000 + Number(v.slice(0, 2));
  const m = Number(v.slice(2, 4));
  const d = Number(v.slice(4, 6));
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? { y, m, d } : undefined;
}

/** HHMM in military time; 2400 (end of day) and 9999 are also used by banks. */
export function isValidTime(v: string): boolean {
  return /^([01]\d|2[0-3])[0-5]\d$/.test(v) || v === '2400' || v === '9999';
}

/** Human meaning of a field's value, for hovers and the preview tables. */
export function describeValue(key: string, value: string, currency = 'USD', custom?: Record<string, string>): string | undefined {
  if (value === '') {
    return undefined;
  }
  switch (key) {
    case 'creationDate':
    case 'asOfDate':
    case 'valueDate': {
      const d = parseDate(value);
      return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : 'invalid date';
    }
    case 'creationTime':
    case 'asOfTime':
    case 'valueTime':
      if (value === '2400' || value === '9999') {
        return 'End of day';
      }
      return isValidTime(value) ? `${value.slice(0, 2)}:${value.slice(2)}` : 'invalid time';
    case 'typeCode': {
      const info = typeCodeInfo(value, custom);
      return info ? `${info.description}${info.direction ? ` (${info.direction})` : ''}` : 'invalid type code';
    }
    case 'amount':
    case 'immediate':
    case 'oneDay':
    case 'twoOrMore':
    case 'distributionAmount':
    case 'controlTotal':
      return /^[+-]?\d{1,30}$/.test(value) ? `${formatAmount(BigInt(value), currency)} ${currency}` : 'not a number';
    case 'groupStatus':
      return GROUP_STATUS[value];
    case 'asOfModifier':
      return AS_OF_MODIFIER[value];
    case 'fundsType':
      return FUNDS_TYPE[value.toUpperCase()];
    case 'continuation':
      return 'Continues the previous record';
    default:
      return undefined;
  }
}
