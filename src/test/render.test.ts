import { strict as assert } from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { validate } from '../core/validator';
import { renderBody } from '../view/render';
import { shellHtml } from '../view/shell';

const samples = path.join(__dirname, '..', '..', 'samples');
const read = (n: string) => fs.readFileSync(path.join(samples, n), 'utf8');
const opts = { reveal: false, maxEntries: 2000, fileName: 'x.bai' };

test('renders every sample without throwing', () => {
  for (const f of fs.readdirSync(samples).filter((n) => n.endsWith('.bai'))) {
    const html = renderBody(validate(read(f)), opts);
    assert.ok(html.includes('data-pane="structure"'), f);
    assert.ok(!html.includes('NaN') && !html.includes('undefined'), f);
  }
});

test('masks account numbers unless revealed', () => {
  const r = validate(read('valid-prior-day.bai'));
  assert.ok(!renderBody(r, opts).includes('000123456789'));
  assert.ok(renderBody(r, { ...opts, reveal: true }).includes('000123456789'));
});

test('escapes hostile content', () => {
  const text = read('valid-prior-day.bai').replace('CHECK PAID', '<img src=x onerror=1>');
  const html = renderBody(validate(text), { ...opts, fileName: '<script>alert(1)</script>' });
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script>alert'));
});

test('truncates large files', () => {
  assert.ok(renderBody(validate(read('valid-prior-day.bai')), { ...opts, maxEntries: 1 }).includes('more are not rendered'));
});

test('shell script is syntactically valid and CSP forbids inline handlers', () => {
  const html = shellHtml('abc', 'vscode-resource:');
  const js = /<script nonce="abc">([\s\S]*)<\/script>/.exec(html)![1];
  assert.doesNotThrow(() => new Function('acquireVsCodeApi', 'document', 'window', js));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(!/ on\w+=/.test(html));
});
