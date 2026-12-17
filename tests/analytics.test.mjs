import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';

const app = fs.readFileSync('app.js', 'utf8');
const content = JSON.parse(fs.readFileSync('content.json', 'utf8'));
const consentKey = 'rzhr27-cookies';
const testId = 'G-TEST1234';

async function openPage(t, url, gaId, savedConsent) {
  const file = new URL(url).pathname.endsWith('/informace.html') ? 'informace.html' : 'index.html';
  const html = fs.readFileSync(file, 'utf8');
  const dom = new JSDOM(html, { url, runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
  t.after(() => dom.window.close());
  const w = dom.window;
  if (savedConsent) w.localStorage.setItem(consentKey, savedConsent);
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.fetch = async () => ({ ok: true, json: async () => ({ ...content, analytics: { gaId } }) });
  w.eval(app);
  await new Promise(resolve => setImmediate(resolve));
  return w;
}

const banner = w => w.document.querySelector('#cookie');
const gaScript = w => w.document.querySelector('script[src*="googletagmanager.com"]');
const settings = w => w.document.querySelector('.fbar.bot .ver a[href="#"]');

test('non-production pages show the cookie bar without starting GA4', async t => {
  for (const [url, id] of [
    ['http://localhost:8000/', ''],
    ['https://kws-com.github.io/web-rozhrani-2027/informace.html', testId],
    ['https://preview.rozhrani.org/', testId],
  ]) {
    const w = await openPage(t, url, id);
    assert.ok(banner(w));
    assert.equal(banner(w).querySelector('a').getAttribute('href'), 'informace.html#gdpr');
    banner(w).querySelector('button').click();
    assert.equal(w.localStorage.getItem(consentKey), 'granted');
    assert.equal(banner(w), null);
    assert.equal(gaScript(w), null);
    assert.equal(w.dataLayer, undefined);
    settings(w).click();
    banner(w).querySelectorAll('button')[1].click();
    assert.equal(w.localStorage.getItem(consentKey), 'denied');
  }
});

test('saved consent skips the banner without starting GA4 on preview', async t => {
  const w = await openPage(t, 'https://preview.rozhrani.org/', testId, 'granted');
  assert.ok(settings(w));
  assert.equal(banner(w), null);
  assert.equal(gaScript(w), null);
  assert.equal(w.gtag, undefined);
});

test('production requires a valid ID and consent to load GA4', async t => {
  const withoutId = await openPage(t, 'https://rozhrani.org/', '');
  assert.equal(banner(withoutId), null);
  assert.equal(gaScript(withoutId), null);

  const apex = await openPage(t, 'https://rozhrani.org/', testId, 'granted');
  assert.equal(gaScript(apex).src, 'https://www.googletagmanager.com/gtag/js?id=' + testId);

  const w = await openPage(t, 'https://www.rozhrani.org/', testId);
  assert.equal(gaScript(w), null);
  banner(w).querySelector('button').click();
  assert.equal(gaScript(w).src, 'https://www.googletagmanager.com/gtag/js?id=' + testId);
  settings(w).click();
  banner(w).querySelectorAll('button')[1].click();
  assert.equal(w.dataLayer.at(-1)[2].analytics_storage, 'denied');
});
