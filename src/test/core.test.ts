import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { accountRecords, accountTotal, formatAmount } from '../core/calc';
import { typeCodeInfo } from '../core/codes';
import { maskText, maskValue, toCsv, toJson } from '../core/export';
import { applyEdits, recalculateControls } from '../core/fixes';
import { computeMetrics } from '../core/metrics';
import { parse } from '../core/parser';
import { resolveConfig } from '../core/profiles';
import { sanitizeProfiles, sanitizeRules, sanitizeTypeCodes } from '../core/settings';
import { RuleConfig } from '../core/types';
import { validate } from '../core/validator';

const samples = path.join(__dirname, '..', '..', 'samples');
const read = (n: string) => fs.readFileSync(path.join(samples, n), 'utf8').replace(/\r\n/g, '\n');
const codes = (text: string, rules: RuleConfig = {}) => validate(text, { rules, severityOverrides: {} }).issues.map((i) => i.code);

/** Wraps account-level lines in a file with correct trailers. */
const file = (...body: string[]) => recalculateControls(['01,S,R,260101,0000,1,,,2/', '02,R,S,1,260101,,USD,2/', ...body, '98,0,0,0/', '99,0,0,0/'].join('\n'));
const account = (summaries: string, ...txns: string[]) => file(`03,ACCT1,,${summaries}/`, ...txns, '49,0,0/');

test('clean samples have no issues', () => {
  for (const f of ['valid-prior-day.bai', 'balance-only.bai', 'multi-currency.bai']) {
    assert.deepEqual(validate(read(f)).issues.map((i) => `${i.code}@${i.line + 1}`), [], f);
  }
});

test('detects the problems in the error sample', () => {
  const found = codes(read('sample-with-errors.bai'));
  for (const expected of ['BAI002', 'BAI004', 'BAI203', 'BAI601', 'BAI701', 'BAI801', 'BAI853', 'BAI854']) {
    assert.ok(found.includes(expected), `missing ${expected}: ${found.join(',')}`);
  }
});

test('control totals and record counts follow the specification', () => {
  const [a] = parse(read('valid-prior-day.bai')).file.groups[0].accounts;
  assert.equal(accountTotal(a), 25800000n);
  assert.equal(accountRecords(a), 10);
});

test('continuations extend both fields and text', () => {
  const { file } = parse(read('valid-prior-day.bai'));
  const a = file.groups[0].accounts[0];
  assert.deepEqual(a.summaries.map((s) => s.typeCode), ['010', '015', '040', '045', '100', '400']);
  assert.equal(a.transactions[1].text, 'INCOMING WIRE ORIG: CONTOSO LTD REF 889900, INVOICE 1001/A');
});

test('reads every funds type', () => {
  const t = parse(read('valid-prior-day.bai')).file.groups[0].accounts.flatMap((a) => a.transactions);
  assert.deepEqual([t[1].funds?.immediate, t[1].funds?.oneDay, t[1].funds?.twoOrMore], [300000n, 150000n, 50000n]);
  assert.equal(t[2].funds?.valueDate, '261224');
  assert.deepEqual(t[6].funds?.distribution, [{ days: '1', amount: 30000n }, { days: '2', amount: 10000n }]);
  assert.equal(t[2].bankRef, 'LBX0001');
});

test('availability must add up', () => {
  assert.ok(codes(account('010,0', '16,195,100,S,50,10,10,R,C,x')).includes('BAI604'));
  assert.ok(codes(account('010,0', '16,195,100,D,2,1,100')).includes('BAI605'));
  assert.ok(codes(account('010,0', '16,195,100,Q,R,C,x')).includes('BAI603'));
});

test('signed balances are summed algebraically', () => {
  const a = parse(account('010,-500,,,015,+200,,')).file.groups[0].accounts[0];
  assert.equal(accountTotal(a), -300n);
});

test('large amounts keep full precision', () => {
  const text = account('010,90071992547409930001,,');
  assert.deepEqual(codes(text), []);
  assert.ok(text.includes('49,90071992547409930001,'));
});

test('structural problems', () => {
  assert.ok(codes('').includes('BAI113'));
  const c = codes('02,R,S,1,260101,,USD,2/\n16,165,1,/\n77,x/');
  for (const x of ['BAI101', 'BAI105', 'BAI100', 'BAI102', 'BAI110']) {
    assert.ok(c.includes(x), `${x} in ${c}`);
  }
});

test('accepts CRLF, fixed-width padding and a trailing newline', () => {
  const text = read('valid-prior-day.bai').trimEnd().split('\n').map((l) => l.padEnd(80, ' ')).join('\r\n') + '\r\n';
  assert.deepEqual(codes(text), []);
});

test('quick fixes correct the trailers and delimiter', () => {
  const broken = read('valid-prior-day.bai').replace('49,25800000,10/', '49,1,2');
  const { issues } = validate(broken);
  assert.deepEqual(issues.map((i) => i.code).sort(), ['BAI004', 'BAI701', 'BAI702']);
  let text = broken;
  // Apply right to left so earlier columns stay valid.
  for (const i of [...issues].sort((a, b) => b.start - a.start)) {
    text = applyEdits(text, i.fixes![0].edits);
  }
  assert.deepEqual(codes(text), []);
});

test('recalculate repairs every trailer and keeps data', () => {
  const good = read('valid-prior-day.bai');
  const broken = good.replace('49,25800000,10/', '49,1,\n88,2/').replace('99,26445000,1,18/', '99,0,0,0/');
  assert.equal(recalculateControls(broken), good);
});

test('an 88 after a complete trailer is reported, not absorbed', () => {
  const good = account('010,0', '16,165,5,0,R,C,a');
  const broken = good.replace('\n98,', '\n88,');
  const { issues } = validate(broken);
  assert.deepEqual(issues.map((i) => i.code).sort(), ['BAI114']);
  assert.equal(applyEdits(broken, issues.find((i) => i.code === 'BAI114')!.fixes![0].edits), good);
  assert.equal(recalculateControls(broken), good);
});

test('non-numeric amounts block total fixes', () => {
  const broken = account('010,0', '16,165,5,0,R,C,a').replace('16,165,5,', '16,165,5.00,');
  const total = validate(broken).issues.find((i) => i.code === 'BAI701');
  assert.ok(total && !total.fixes);
  assert.equal(recalculateControls(broken), broken);
});

test('group and file totals may add up the trailers below them', () => {
  const good = account('010,100,,', '16,165,5,0,R,C,a');
  // Only the account trailer disagrees with the data; the levels above follow it.
  const text = good.replace('49,105,', '49,205,').replace('98,105,', '98,205,').replace('99,105,', '99,205,');
  assert.deepEqual(codes(text), ['BAI701']);
});

test('an account without a trailer counts its data in the group total', () => {
  const text = file('03,A,,010,100,,/', '03,B,,010,20,,/', '49,0,0/').replace('49,20,2/', '49,25,2/').replace('98,120,', '98,125,').replace('99,120,', '99,125,');
  assert.deepEqual(codes(text).sort(), ['BAI109', 'BAI701']);
});

test('no reconciliation warnings on top of bad amounts', () => {
  assert.deepEqual(codes(account('010,100,,,015,105,,', '16,451,-5,0,R,C,a')), ['BAI602']);
});

test('custom business rules', () => {
  const found = codes(read('valid-prior-day.bai'), {
    maxTransactionAmount: 4000,
    maxAccountCreditTotal: 1000,
    maxTransactionsPerAccount: 1,
    minClosingAvailable: 100000,
    blockedTypeCodes: ['455'],
    allowedCurrencies: ['CAD'],
    allowedAccounts: ['1'],
    requiredTypeCodes: ['072'],
    requiredSenderId: 'X',
    requiredReceiverId: 'Y',
    requireBankReference: true,
    flagDuplicateTransactions: true,
  });
  for (const x of ['901', '902', '903', '904', '906', '907', '908', '909', '910', '911']) {
    assert.ok(found.includes(`BAI${x}`), `BAI${x} in ${found}`);
  }
  const dup = codes(account('010,0', '16,165,5,0,R,C,a', '16,165,5,0,R,C,a'), { flagDuplicateTransactions: true });
  assert.ok(dup.includes('BAI913'));
});

test('severity overrides and file profiles', () => {
  const r = validate(read('sample-with-errors.bai'), { rules: {}, severityOverrides: { BAI002: 'off', BAI854: 'error' } });
  assert.ok(!r.issues.some((i) => i.code === 'BAI002'));
  assert.equal(r.issues.find((i) => i.code === 'BAI854')?.severity, 'error');
  const resolved = resolveConfig({ rules: { maxTransactionAmount: 1 }, severityOverrides: {} }, [{ pattern: 'lockbox-*.bai', rules: { maxTransactionAmount: 9 } }], 'lockbox-1.bai');
  assert.equal(resolved.config.rules.maxTransactionAmount, 9);
});

test('type codes: table, ranges and bank overrides', () => {
  assert.equal(typeCodeInfo('015')?.description, 'Closing Ledger');
  assert.equal(typeCodeInfo('475')?.direction, 'debit');
  assert.equal(typeCodeInfo('921')?.direction, 'credit');
  assert.equal(typeCodeInfo('921', { '921': 'Sweep' })?.description, 'Sweep');
  assert.equal(typeCodeInfo('12'), undefined);
  assert.deepEqual(typeCodeInfo('458'), { code: '458', description: 'Real Time Payment Debit', category: 'detail', direction: 'debit' });
});

test('settings input is validated', () => {
  assert.deepEqual(sanitizeRules({ minClosingAvailable: '-5', allowedCurrencies: 'usd, cad', requiredSenderId: ' A ' }).value, { minClosingAvailable: -5, allowedCurrencies: ['USD', 'CAD'], requiredSenderId: 'A' });
  assert.equal(sanitizeRules({ maxTransactionAmount: '-1', allowedTypeCodes: 'abc' }).errors.length, 2);
  assert.deepEqual(sanitizeTypeCodes('921 = Sweep\n\n').value, { '921': 'Sweep' });
  assert.equal(sanitizeTypeCodes('nope').errors.length, 1);
  assert.equal(sanitizeProfiles([{ pattern: '' }]).errors.length, 1);
});

test('metrics keep currencies apart', () => {
  const m = computeMetrics(parse(read('multi-currency.bai')).file);
  assert.deepEqual(m.currencies.map((c) => c.currency), ['GBP', 'EUR', 'JPY']);
  assert.equal(m.currencies[0].credits, 230000n);
  assert.equal(formatAmount(m.currencies[2].closingLedger!, 'JPY'), '16,500,000');
});

test('masking and exports', () => {
  assert.equal(maskValue('000123456789'), '********6789');
  assert.equal(maskText('to 1234567 ref AB12'), 'to ***4567 ref AB12');
  const { file } = parse(read('valid-prior-day.bai'));
  for (const out of [toCsv(file, true), toJson(file, true)]) {
    assert.ok(!out.includes('000123456789') && !out.includes('889900'));
  }
  assert.ok(toCsv(file, false).includes('000123456789'));
  assert.equal(toCsv(file, true).trim().split('\r\n').length, 9);
  const hostile = parse(account('010,0', '16,165,5,0,R,C,=HYPERLINK(1)')).file;
  assert.ok(toCsv(hostile, false).includes("'=HYPERLINK"));
});
