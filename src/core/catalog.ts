import { Severity } from './types';

export interface CatalogRule {
  code: string;
  severity: Severity;
  group: string;
  title: string;
}

function rules(group: string, list: [string, Severity, string][]): CatalogRule[] {
  return list.map(([code, severity, title]) => ({ code: `BAI${code}`, severity, group, title }));
}

export const RULE_CATALOG: CatalogRule[] = [
  ...rules('Characters and delimiters', [
    ['001', 'error', 'Non-printable or non-ASCII character'],
    ['002', 'information', 'Blank line'],
    ['003', 'warning', 'Line longer than the physical record length'],
    ['004', 'warning', 'Record does not end with "/"'],
    ['005', 'warning', 'Data after the "/" delimiter'],
  ]),
  ...rules('Structure', [
    ['100', 'error', 'Unknown record code'],
    ['101', 'error', 'File does not start with 01'],
    ['102', 'error', 'Missing File Trailer (99)'],
    ['104', 'error', 'Account record outside a group'],
    ['105', 'error', 'Transaction outside an account'],
    ['106', 'error', 'Account Trailer without an account'],
    ['107', 'error', 'Group Trailer without a group'],
    ['108', 'error', 'Continuation with nothing to continue'],
    ['109', 'error', 'Account without a trailer (49)'],
    ['110', 'error', 'Group without a trailer (98)'],
    ['111', 'error', 'Record after the File Trailer'],
    ['112', 'error', 'Misplaced or repeated File Header'],
    ['113', 'error', 'File contains no records'],
    ['114', 'warning', 'Continuation (88) used in place of a trailer'],
  ]),
  ...rules('Field formats', [
    ['201', 'error', 'Required field is missing'],
    ['202', 'error', 'Field is not numeric'],
    ['203', 'error', 'Invalid date'],
    ['204', 'error', 'Invalid time'],
    ['205', 'warning', 'Unexpected extra field'],
  ]),
  ...rules('Headers', [
    ['301', 'error', 'Version number is not 2'],
    ['302', 'error', 'Invalid group status'],
    ['303', 'error', 'Invalid as-of date modifier'],
    ['304', 'warning', 'Unknown currency code'],
    ['305', 'information', 'Group is a deletion or test'],
  ]),
  ...rules('Accounts', [
    ['501', 'information', 'Unlisted type code'],
    ['502', 'warning', 'Detail type code used in an Account record'],
    ['503', 'warning', 'Item count or funds type on a status code'],
    ['504', 'warning', 'Account reported twice in a group'],
    ['505', 'warning', 'Negative summary total'],
    ['506', 'warning', 'Type code repeated in an account'],
  ]),
  ...rules('Transactions', [
    ['601', 'error', 'Status or summary code used in a Transaction record'],
    ['602', 'error', 'Negative transaction amount'],
    ['603', 'error', 'Invalid funds type'],
    ['604', 'error', 'Availability amounts do not add up to the amount'],
    ['605', 'error', 'Number of distributions does not match the data'],
  ]),
  ...rules('Control totals and counts', [
    ['701', 'error', 'Account Control Total is wrong'],
    ['702', 'error', 'Account record count is wrong'],
    ['801', 'error', 'Group Control Total is wrong'],
    ['802', 'error', 'Group account count is wrong'],
    ['803', 'error', 'Group record count is wrong'],
    ['811', 'error', 'File Control Total is wrong'],
    ['812', 'error', 'File group count is wrong'],
    ['813', 'error', 'File record count is wrong'],
  ]),
  ...rules('Reconciliation', [
    ['851', 'warning', 'Total Credits (100) differs from the transaction details'],
    ['852', 'warning', 'Total Debits (400) differs from the transaction details'],
    ['853', 'warning', 'Item count differs from the number of transactions'],
    ['854', 'warning', 'Opening + credits - debits differs from the closing ledger'],
  ]),
  ...rules('Custom rules', [
    ['901', 'error', 'Transaction exceeds the maximum amount'],
    ['902', 'error', 'Account activity exceeds the maximum total'],
    ['903', 'error', 'Too many transactions in an account'],
    ['904', 'warning', 'Closing available balance below the minimum'],
    ['905', 'error', 'Type code is not allowed'],
    ['906', 'error', 'Type code is blocked'],
    ['907', 'error', 'Currency is not allowed'],
    ['908', 'error', 'Account is not expected'],
    ['909', 'warning', 'Required balance or summary code is missing'],
    ['910', 'error', 'Unexpected Sender Identification'],
    ['911', 'error', 'Unexpected Receiver Identification'],
    ['912', 'warning', 'Bank reference is missing'],
    ['913', 'warning', 'Possible duplicate transaction'],
  ]),
];

export const RULE_SEVERITY = new Map(RULE_CATALOG.map((r) => [r.code, r.severity]));
