const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');
const crypto = require('crypto');

const chrome = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if (!fs.existsSync(chrome)) throw new Error('Set CHROME_PATH to a Chromium browser executable.');
const scratch = path.resolve(__dirname, '.vault-ui-' + crypto.randomBytes(12).toString('hex'));
fs.mkdirSync(scratch);
try {
  const result = spawnSync(chrome, [
    '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
    '--disable-sync', '--no-first-run', '--no-default-browser-check', '--disable-crash-reporter',
    '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir=' + scratch,
    '--virtual-time-budget=10000', '--dump-dom', pathToFileURL(path.join(__dirname, 'apply_vault_ui.html')).href
  ], {
    encoding: 'utf8', timeout: 45000, maxBuffer: 8 * 1024 * 1024,
    env: Object.assign({}, process.env, { TEMP: scratch, TMP: scratch })
  });
  if (result.error) throw result.error;
  assert.strictEqual(result.status, 0, 'Chromium did not complete successfully');
  const outcome = /<pre id="result">([^<]+)<\/pre>/.exec(result.stdout);
  assert(outcome, 'UI test did not report an outcome');
  assert.strictEqual(outcome[1], 'VAULT UI PASS');
  console.log(outcome[1]);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
