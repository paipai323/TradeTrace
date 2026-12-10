const assert = require('node:assert/strict');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { chromium } = require('playwright');

async function run() {
  const root = path.resolve(__dirname, '..');
  const port = process.env.TRADETRACE_TEST_PORT || '18991';
  const url = 'http://127.0.0.1:' + port;
  const server = spawn(process.env.TRADETRACE_TEST_PYTHON || 'python',
    ['-B', 'tests/monitor_browser_server.py', '--port', port],
    { cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
  let browser;
  try {
    await new Promise((resolve, reject) => {
      server.stdout.on('data', chunk => { if (chunk.toString().includes(url)) resolve(); });
      server.on('error', reject);
      server.on('exit', code => reject(Error('Fixture exited ' + code)));
      setTimeout(() => reject(Error('Fixture timeout')), 15000).unref();
    });
    browser = await chromium.launch({ headless: true, executablePath: process.env.TRADETRACE_TEST_BROWSER ||
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', args: ['--disable-gpu'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    let previewCalls = 0, submitCalls = 0, closedM5Requests = 0, savedChecklist, savedReadout;
    let closedM5 = { open: 1.11, high: 1.11, low: 1.09, close: 1.1 };
    await page.route('**/api/terminal/market', async route => {
      const response = await route.fetch();
      const data = await response.json();
      if (route.request().postDataJSON().include_closed_m5) {
        closedM5Requests++;
        if (closedM5) data.closed_m5 = { ...closedM5, closed_at: Math.floor(Date.now() / 300000) * 300 };
      }
      await route.fulfill({ response, json: data });
    });
    await page.route('**/api/terminal/preview', route => {
      previewCalls++;
      return route.fulfill({ json: { preview: 'fake-preview', demo: true, expires_in: 60,
        account: '123', server: 'Demo', request: { symbol: 'EURUSD', volume: .01, price: 1.1 } } });
    });
    await page.route('**/api/terminal/submit', route => {
      submitCalls++;
      savedChecklist = route.request().postDataJSON().no_wick_checklist;
      savedReadout = route.request().postDataJSON().no_wick_m5_readout;
      return route.fulfill({ json: { retcode: 10009, operation: 'open', comment: 'Mocked execution',
        order: '99', deal: '100', price: 1.1, volume: .01, message: 'Fixture only' } });
    });
    await page.goto(url);
    await page.locator('#nav-terminal').click();
    await page.waitForFunction(() => document.querySelector('#terminal-chart-title').textContent.includes('EURUSD'));
    await page.locator('#terminal-sidebar-tab-order').click();
    const checklist = page.locator('#terminal-no-wick-checklist');
    assert.equal(await checklist.getAttribute('open'), null);
    assert.ok(closedM5Requests>0,'M5 data is requested before the checklist is opened');
    await checklist.locator('summary').click();
    const readout = page.locator('#terminal-no-wick-m5-status');
    await readout.filter({ hasText: 'Opposing bearish No Wick' }).waitFor();
    assert.equal(await checklist.locator('input:checked').count(), 0);
    assert.equal(await checklist.getByRole('checkbox').count(), 4);
    await checklist.getByRole('checkbox', { name: /Entry confirmation.*opposing closed M5 No Wick/ }).check();
    await page.locator('#terminal-preview').click();
    assert.equal(previewCalls, 1);
    assert.equal(await checklist.locator('input:checked').count(), 1);
    await checklist.locator('summary').click();
    assert.equal(await checklist.getAttribute('open'), null);
    await page.locator('#terminal-submit').click();
    await page.locator('#terminal-order-summary').filter({ hasText: 'Mocked execution' }).waitFor();
    assert.equal(submitCalls, 1);
    assert.deepEqual(savedChecklist, { trend: false, confluence: false, news: false, entry: true });
    assert.match(savedReadout, /^Last closed M5 .*Opposing bearish No Wick$/);
    assert.equal(await checklist.locator('input:checked').count(), 0);
    await checklist.locator('summary').click();
    await checklist.getByRole('checkbox', { name: /Confluence/ }).check();
    await page.locator('[data-ticket-side="SELL"]').click();
    assert.equal(await checklist.locator('input:checked').count(), 0);
    await readout.filter({ hasText: 'No opposing No Wick' }).waitFor();
    closedM5 = { open: 1.09, low: 1.09, high: 1.11, close: 1.1 };
    await readout.filter({ hasText: 'Opposing bullish No Wick' }).waitFor();
    closedM5 = null;
    await readout.filter({ hasText: 'unavailable' }).waitFor();
    const trade = { id: '77', symbol: 'EURUSD', side: 'BUY', volume: .01,
      start: Date.now() - 60000, end: Date.now(), entry: 1.1, exit: 1.11, net: 10, currency: 'USD', reason: 'Manual' };
    const account = { id: 'test-account', login: '123', server: 'Demo', currency: 'USD' };
    await page.route('**/api/journal/overview', route => route.fulfill({
      json: { account: account.id, accounts: [account], trades: [trade], condition_entries: [] }
    }));
    await page.route('**/api/journal/entry', route => route.fulfill({
      json: { trade, review: {}, images: [], condition_entries: [], no_wick_checklist: savedChecklist, no_wick_m5_readout: savedReadout }
    }));
    await page.locator('#nav-journal').click();
    await page.evaluate(async () => { await refreshJournal(); await openJournalTrade('77'); });
    assert.deepEqual(await page.locator('#journal-no-wick-checklist li').allTextContents(),
      ['Trend — Unchecked', 'Confluence — Unchecked', 'Red-folder news — Unchecked', 'Entry confirmation — Checked']);
    assert.equal(await page.locator('#journal-no-wick-m5-readout').textContent(), savedReadout);
    delete savedChecklist.entry;
    await page.evaluate(() => openJournalTrade('77'));
    assert.equal(await page.locator('#journal-no-wick-checklist li').count(), 3);
    savedChecklist = null;
    await page.evaluate(() => openJournalTrade('77'));
    assert.equal(await page.locator('#journal-no-wick-m5-readout').isVisible(), true);
    assert.equal(await page.locator('#journal-no-wick-checklist li').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Optional No Wick checklist passed: incomplete checklist allows review and submission, and checks reset for a new order.');
  } finally {
    await browser?.close();
    if (server.exitCode === null && server.signalCode === null) {
      const exited = once(server, 'exit');
      server.kill();
      await exited;
    }
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
