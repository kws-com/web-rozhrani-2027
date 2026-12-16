import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';
const content = JSON.parse(fs.readFileSync('content.json', 'utf8'));
const app = fs.readFileSync('app.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const key = 'rzhr27-registration-regular';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function setup({ stored, code = 'INVALID_PARTICIPANT', pending = false, success = false, noStorage = false } = {}) {
  const dom = new JSDOM(html, { url: 'https://rozhrani.org/?today=2027-01-01', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window, d = w.document;
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  if (stored) w.localStorage.setItem(key, stored);
  if (noStorage) Object.defineProperty(w, 'localStorage', { get() { throw new Error('Storage disabled'); } });
  let calls = 0, release;
  w.fetch = async (url, options) => {
    if (url === 'content.json') return { ok: true, json: async () => content };
    calls++;
    assert.equal(url, content.registration.url);
    assert.equal(options.method, 'POST');
    if (pending) await new Promise(resolve => { release = resolve; });
    return { ok: success, json: async () => success ? { ok: true } : { code } };
  };
  w.eval(app); await tick(); await tick();
  const open = () => d.querySelector('[data-ticket="regular"]').click();
  const form = () => d.querySelector('.reg-main form');
  const change = (name, value) => {
    const el = form().elements[name]; assert.ok(el, name);
    if (el.type === 'checkbox') el.checked = value; else el.value = value;
    el.dispatchEvent(new w.Event('input', { bubbles: true }));
    el.dispatchEvent(new w.Event('change', { bubbles: true }));
  };
  const submit = async () => { form().dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true })); await tick(); await tick(); };
  const fill = () => {
    for (const [name, value] of Object.entries({ firstName: 'Test', lastName: 'Visitor', email: 'test@example.com', diet0: true, recordConsent: true, terms: true })) change(name, value);
  };
  const back = () => form().querySelector('button[type=button]').click();
  const close = () => d.querySelector('#modal-close').click();
  return { dom, w, d, open, form, change, submit, fill, back, close, calls: () => calls, release: () => release(), stored: () => w.localStorage.getItem(key) };
}
test('all API errors show their exact messages and allow returning to saved participant details', async () => {
  for (const [code, message] of Object.entries(content.registration.errors)) {
    const s = await setup({ code });
    try {
      s.open(); s.fill(); await s.submit(); await s.submit();
      const alert = s.form().querySelector('[role=alert]');
      assert.equal(alert.hidden, false);
      assert.equal(alert.querySelector('strong').textContent, message.title);
      assert.equal(alert.querySelector('span').textContent, message.text);
      s.back(); assert.equal(s.form().elements.firstName.value, 'Test');
      await s.submit();
      assert.equal(s.form().querySelector('[type=submit]').disabled, !!message.blockRetry);
      assert.equal(s.calls(), 1);
    } finally { s.dom.window.close(); }
  }
});
test('draft survives editing, closing, reloading, billing changes and forward/back navigation', async () => {
  const s = await setup(); let stored;
  try {
    s.open(); s.fill();
    assert.equal(JSON.parse(s.stored()).state.people[0].email, 'test@example.com');
    s.close(); s.open(); assert.equal(s.form().elements.firstName.value, 'Test');
    await s.submit();
    s.change('billProforma', true);
    for (const [name, value] of Object.entries({ bStreet: 'Test 1', bCity: 'Brno', bZip: '60200' })) s.change(name, value);
    s.back(); s.change('firstName', 'Updated'); await s.submit();
    assert.equal(s.form().elements.bStreet.value, 'Test 1');
    await s.submit(); assert.equal(s.calls(), 1);
    s.close(); stored = s.stored();
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try {
    restored.open(); assert.equal(restored.form().elements.bCity.value, 'Brno');
    assert.equal(restored.form().elements.billProforma.checked, true);
    assert.equal(restored.form().querySelector('[role=alert]').hidden, false);
    restored.back(); assert.equal(restored.form().elements.firstName.value, 'Updated');
  } finally { restored.dom.window.close(); }
});
test('quantity and current participant persist immediately', async () => {
  const s = await setup();
  try {
    s.open(); s.fill();
    const qty = s.d.querySelector('#qty'); qty.value = 2; qty.dispatchEvent(new s.w.Event('input', { bubbles: true }));
    assert.equal(JSON.parse(s.stored()).state.qty, 2);
    s.form().querySelectorAll('[role=tab]')[1].click(); s.change('firstName', 'Second');
    s.close(); s.open(); assert.equal(s.form().elements.firstName.value, 'Second');
    assert.equal(s.d.querySelector('#qty').value, '2');
  } finally { s.dom.window.close(); }
});
test('closing in flight preserves eventual success and reopening does not resend', async () => {
  const s = await setup({ pending: true, success: true }); let stored;
  try {
    s.open(); s.fill(); await s.submit(); await s.submit();
    assert.equal(JSON.parse(s.stored()).result.status, 'pending');
    s.close(); s.release(); await tick(); await tick();
    stored = s.stored(); assert.equal(JSON.parse(stored).result.status, 'success');
    s.open(); assert.match(s.d.querySelector('.reg-cart').textContent, /Objednávka přijata/);
    assert.equal(s.calls(), 1);
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try { restored.open(); assert.match(restored.d.querySelector('.reg-cart').textContent, /Objednávka přijata/); assert.equal(restored.calls(), 0); }
  finally { restored.dom.window.close(); }
});
test('reloading in flight blocks a duplicate submission but allows returning to details', async () => {
  const s = await setup({ pending: true }); let stored;
  try { s.open(); s.fill(); await s.submit(); await s.submit(); stored = s.stored(); }
  finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try {
    restored.open(); assert.match(restored.form().textContent, /Vaši registraci již zpracováváme/);
    restored.back(); await restored.submit(); await restored.submit();
    assert.equal(restored.calls(), 0);
  } finally { restored.dom.window.close(); }
});
test('invalid or disabled storage does not prevent checkout', async () => {
  for (const options of [{ stored: '{broken' }, { noStorage: true }]) {
    const s = await setup(options);
    try { s.open(); s.fill(); await s.submit(); assert.ok(s.form().elements.billCompany); s.close(); }
    finally { s.dom.window.close(); }
  }
});
