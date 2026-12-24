import { strict as assert } from 'node:assert';
import { test } from 'node:test';

// The panel imports `vscode`, which only exists inside the editor; stub just what show() touches.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require('node:module');

test('configuration screen script is syntactically valid', () => {
  let html = '';
  const stub = {
    window: { createWebviewPanel: () => ({ webview: { set html(v: string) { html = v; }, onDidReceiveMessage() {}, postMessage() {}, cspSource: '' }, onDidDispose() {} }) },
    ViewColumn: {},
    Uri: { joinPath: () => ({}) },
    workspace: {},
  };
  const load = Module._load;
  Module._load = function (request: string, ...rest: unknown[]) {
    return request === 'vscode' ? stub : load.call(this, request, ...rest);
  };
  try {
    require('../settingsPanel').SettingsPanel.show({});
  } finally {
    Module._load = load;
  }
  const js = /<script nonce="[^"]*">([\s\S]*)<\/script>/.exec(html)![1];
  assert.doesNotThrow(() => new Function(js));
});
