import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM, VirtualConsole } from 'jsdom';
const content = JSON.parse(fs.readFileSync('content.json', 'utf8'));
const app = fs.readFileSync('app.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const key = 'rzhr27-registration-regular';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function setup({ stored, code = 'INVALID_PARTICIPANT', pending = false, success = false, successCode, noStorage = false, responseBody, httpStatus, responses } = {}) {
  const dom = new JSDOM(html, { url: 'https://rozhrani.org/?today=2027-01-01', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: new VirtualConsole() });
  const w = dom.window, d = w.document;
  const retryTimers = [];
  const originalTimeout = w.setTimeout.bind(w);
  w.setTimeout = (callback, delay, ...args) => delay === 3000 ? (retryTimers.push({ callback, delay }), retryTimers.length) : originalTimeout(callback, delay, ...args);
  w.matchMedia = () => ({ matches: false, addEventListener() {} });
  w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
  w.HTMLElement.prototype.scrollIntoView = function () {};
  if (stored) w.localStorage.setItem(key, stored);
  if (noStorage) Object.defineProperty(w, 'localStorage', { get() { throw new Error('Storage disabled'); } });
  let calls = 0, release;
  const requests = [];
  w.fetch = async (url, options) => {
    if (url === 'content.json') return { ok: true, json: async () => content };
    calls++;
    assert.equal(url, content.registration.url);
    assert.equal(options.method, 'POST');
    requests.push(JSON.parse(options.body));
    if (responses) {
      const next = responses[Math.min(calls - 1, responses.length - 1)];
      return { ok: next.status < 400, status: next.status, json: async () => next.body };
    }
    if (pending) await new Promise(resolve => { release = resolve; });
    const status = httpStatus ?? (success ? 200 : 400);
    return { ok: status >= 200 && status < 300, status, json: async () => responseBody ?? (success ? { success: true, status: { code: successCode } } : { code }) };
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
    for (const [name, value] of Object.entries({ firstName: 'Test', lastName: 'Visitor', email: 'test@example.com', diet0: true })) change(name, value);
  };
  const agree = () => { change('recordConsent', true); change('terms', true); };
  const back = () => [...form().querySelectorAll('button[type=button]')].find(b => b.textContent === content.registration.back).click();
  const close = () => d.querySelector('#modal-close').click();
  const retry = async () => { const timer = retryTimers.shift(); assert.ok(timer); assert.equal(timer.delay, 3000); timer.callback(); await tick(); await tick(); };
  return { dom, w, d, open, form, change, submit, fill, agree, back, close, requests, retryTimers, retry, calls: () => calls, release: () => release(), stored: () => w.localStorage.getItem(key) };
}
test('all API errors show their exact messages and allow returning to saved participant details', async () => {
  for (const [code, message] of Object.entries(content.registration.errors)) {
    const s = await setup({ code });
    try {
      s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
      if (code === 'REGISTRATION_BUSY') for (let i = 0; i < 3; i++) await s.retry();
      const alert = s.form().querySelector('[role=alert]');
      assert.equal(alert.hidden, false);
      assert.equal(alert.querySelector('strong').textContent, message.title);
      assert.equal(alert.querySelector('span').textContent, message.text);
      s.back(); assert.equal(s.form().elements.firstName.value, 'Test');
      await s.submit();
      assert.equal(s.form().querySelector('[type=submit]').disabled, !!message.blockRetry);
      assert.equal(s.calls(), code === 'REGISTRATION_BUSY' ? 4 : 1);
    } finally { s.dom.window.close(); }
  }
});
test('busy retries keep processing and the exact payload, then stop after three retries', async () => {
  const s = await setup({ code: 'REGISTRATION_BUSY', httpStatus: 409 });
  try {
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    const first = JSON.stringify(s.requests[0]);
    for (let i = 0; i < 3; i++) {
      assert.equal(s.calls(), i + 1);
      assert.equal(s.retryTimers.length, 1);
      assert.equal(JSON.parse(s.stored()).result.status, 'pending');
      assert.equal(s.form().querySelector('[role=status].notice strong').textContent, content.registration.processing.title);
      assert.equal(s.form().querySelector('[type=submit]').disabled, true);
      await s.submit(); assert.equal(s.calls(), i + 1);
      await s.retry();
    }
    assert.equal(s.calls(), 4);
    assert.equal(s.retryTimers.length, 0);
    assert.ok(s.requests.every(request => JSON.stringify(request) === first));
    assert.equal(s.form().querySelector('[role=alert] strong').textContent, content.registration.errors.REGISTRATION_BUSY.title);
    assert.equal(s.form().querySelector('[type=submit]').disabled, false);
  } finally { s.dom.window.close(); }
});

test('busy retry stops immediately on success or a different error', async () => {
  for (const success of [true, false]) {
    const s = await setup({ responses: [
      { status: 200, body: { success: false, error: { code: 'REGISTRATION_BUSY' } } },
      { status: 200, body: success ? { success: true, status: { code: 'WAITLIST' } } : { success: false, error: { code: 'WRITE_ERROR', text: 'Write failed' } } }
    ] });
    try {
      s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
      await s.retry();
      assert.equal(s.calls(), 2);
      assert.deepEqual(s.requests[1], s.requests[0]);
      assert.equal(s.retryTimers.length, 0);
      if (success) assert.equal(s.d.querySelector('.done strong').textContent, content.registration.successes.WAITLIST.title);
      else assert.equal(s.form().querySelector('[role=alert] strong').textContent, content.registration.errors.WRITE_ERROR.title);
    } finally { s.dom.window.close(); }
  }
});

test('nested WRITE_ERROR is handled even with HTTP 200 and preserves details and retry ID', async () => {
  const returnedText = 'Chyba zápisu <img src=x onerror=alert(1)>';
  const s = await setup({ httpStatus: 200, responseBody: { success: false, error: { code: 'WRITE_ERROR', text: returnedText } } });
  try {
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    const alert = s.form().querySelector('[role=alert]');
    assert.equal(alert.hidden, false);
    assert.equal(alert.querySelector('strong').textContent, content.registration.errors.WRITE_ERROR.title);
    assert.equal(alert.querySelector('span').textContent, content.registration.errors.WRITE_ERROR.text + ' ' + returnedText);
    assert.equal(alert.querySelector('img'), null);
    assert.equal(s.d.querySelector('.done'), null);
    assert.equal(s.form().querySelector('[type=submit]').disabled, false);
    assert.equal(JSON.parse(s.stored()).state.people[0].email, 'test@example.com');
    assert.equal(JSON.parse(s.stored()).result.code, 'WRITE_ERROR');
    assert.equal(JSON.parse(s.stored()).result.text, returnedText);
    s.close(); s.open();
    assert.equal(s.form().querySelector('[role=alert] span').textContent, content.registration.errors.WRITE_ERROR.text + ' ' + returnedText);
    await s.submit();
    assert.equal(s.calls(), 2);
    assert.equal(s.requests[1].request_id, s.requests[0].request_id);
  } finally { s.dom.window.close(); }
});

test('draft survives editing, closing, reloading, billing changes and forward/back navigation', async () => {
  const s = await setup(); let stored;
  try {
    s.open(); s.fill();
    assert.equal(JSON.parse(s.stored()).state.people[0].email, 'test@example.com');
    s.close(); s.open(); assert.equal(s.form().elements.firstName.value, 'Test');
    await s.submit();
    s.agree(); s.change('billProforma', true);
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
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    assert.equal(JSON.parse(s.stored()).result.status, 'pending');
    const processing = s.form().querySelector('[role=status].notice');
    assert.equal(processing.hidden, false);
    assert.equal(processing.querySelector('strong').textContent, content.registration.processing.title);
    assert.equal(processing.querySelector('span').textContent, content.registration.processing.text);
    s.close(); s.release(); await tick(); await tick();
    stored = s.stored(); assert.equal(JSON.parse(stored).result.status, 'success');
    s.open(); assert.match(s.d.querySelector('.reg-cart').textContent, /Objednávka přijata/);
    assert.equal(s.calls(), 1);
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try { restored.open(); assert.match(restored.d.querySelector('.reg-cart').textContent, /Objednávka přijata/); assert.equal(restored.calls(), 0); }
  finally { restored.dom.window.close(); }
});
test('processing message is replaced by the API error', async () => {
  const s = await setup({ pending: true });
  try {
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    assert.equal(s.form().querySelector('[role=status].notice').hidden, false);
    s.release(); await tick(); await tick();
    assert.equal(s.form().querySelector('[role=status].notice'), null);
    const alert = s.form().querySelector('[role=alert]');
    assert.equal(alert.hidden, false);
    assert.equal(alert.querySelector('strong').textContent, content.registration.errors.INVALID_PARTICIPANT.title);
    assert.equal(s.form().querySelector('[type=submit]').disabled, false);
  } finally { s.dom.window.close(); }
});

test('successful API codes display their messages and survive reopening and reload without resubmission', async () => {
  for (const [code, message] of Object.entries(content.registration.successes)) {
    const s = await setup({ success: true, successCode: code }); let stored;
    const check = d => {
      assert.equal(d.querySelector('.done strong').textContent, message.title);
      assert.equal(d.querySelector('.done p').textContent, message.text.replaceAll('${state.email}', 'test@example.com'));
      assert.ok(d.querySelector('.done p').textContent.includes('test@example.com'));
      assert.equal(d.querySelector('#modal-title').textContent, message.title);
      assert.equal(d.querySelector('.reg-main form'), null);
      assert.equal(d.querySelectorAll('.done-actions > button').length, 2);
    };
    try {
      s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
      check(s.d);
      assert.equal(JSON.parse(s.stored()).result.code, code);
      s.close(); s.open(); check(s.d);
      assert.equal(s.calls(), 1);
      stored = s.stored();
    } finally { s.dom.window.close(); }
    const restored = await setup({ stored });
    try { restored.open(); check(restored.d); assert.equal(restored.calls(), 0); }
    finally { restored.dom.window.close(); }
  }
});

test('all response texts are displayed as plain text and persist after reload', async () => {
  const text = '<b>Podrobnosti z API</b>';
  for (const [success, code, location] of [
    [false, 'INVALID_REQUEST', 'error'], [false, 'UNKNOWN_CODE', 'root'],
    [true, 'REGISTERED', 'status'], [true, 'WAITLIST', 'status'],
    [true, 'REGISTERED', 'root'], [true, 'UNKNOWN_CODE', 'root']
  ]) {
    const responseBody = { success, ...(success ? { status: { code } } : { error: { code } }) };
    if (location === 'root') responseBody.text = text;
    else responseBody[location].text = text;
    const s = await setup({ httpStatus: 200, responseBody }); let stored;
    const check = d => {
      const element = d.querySelector(success ? '.done p' : '[role=alert] span');
      assert.ok(element.textContent.endsWith(text));
      assert.equal(element.querySelector('b'), null);
    };
    try {
      s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
      check(s.d); stored = s.stored();
      assert.equal(JSON.parse(stored).result.text, text);
    } finally { s.dom.window.close(); }
    const restored = await setup({ stored });
    try { restored.open(); check(restored.d); assert.equal(restored.calls(), 0); }
    finally { restored.dom.window.close(); }
  }
});

test('new order clears a successful draft and submits identical details with a new request ID', async () => {
  const s = await setup({ success: true }); let stored, id;
  try {
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    id = s.requests[0].request_id;
    s.close(); s.open();
    const newOrder = [...s.d.querySelectorAll('.reg-main button')].find(b => b.textContent === content.registration.newOrder);
    assert.ok(newOrder);
    newOrder.click();
    assert.equal(s.calls(), 1);
    assert.equal(s.form().elements.firstName.value, '');
    assert.equal(s.form().elements.email.value, '');
    assert.equal(s.d.querySelector('#qty').value, '1');
    const draft = JSON.parse(s.stored());
    assert.equal(draft.result.status, 'idle');
    assert.equal(draft.request, null);
    assert.equal(draft.step, 1);
    assert.equal(draft.state.terms, false);
    assert.equal(draft.state.recordConsent, false);
    assert.equal(draft.state.billing.proforma, false);
    stored = s.stored();
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored, success: true });
  try {
    restored.open(); assert.equal(restored.form().elements.firstName.value, '');
    restored.fill(); await restored.submit(); restored.agree(); await restored.submit();
    assert.equal(restored.calls(), 1);
    assert.notEqual(restored.requests[0].request_id, id);
    assert.equal(JSON.parse(restored.stored()).result.status, 'success');
  } finally { restored.dom.window.close(); }
});

test('new order is available before submission and after errors, and cancellation preserves details', async () => {
  const s = await setup();
  const button = () => [...s.d.querySelectorAll('.reg-main button')].find(b => b.textContent === content.registration.newOrder);
  try {
    s.open(); s.fill();
    s.w.confirm = () => false;
    button().click();
    assert.equal(s.form().elements.firstName.value, 'Test');
    await s.submit(); s.agree(); await s.submit();
    assert.equal(s.calls(), 1);
    button().click();
    assert.equal(JSON.parse(s.stored()).state.people[0].firstName, 'Test');
    s.w.confirm = () => true;
    button().click();
    assert.equal(s.form().elements.firstName.value, '');
    assert.equal(JSON.parse(s.stored()).request, null);
    s.fill(); button().click();
    assert.equal(s.form().elements.firstName.value, '');
    assert.equal(s.calls(), 1);
  } finally { s.dom.window.close(); }
});

test('new order is disabled during submission and warns before resetting an uncertain result', async () => {
  const s = await setup({ pending: true }); let stored;
  const button = d => [...d.querySelectorAll('.reg-main button')].find(b => b.textContent === content.registration.newOrder);
  try {
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    assert.equal(button(s.d).disabled, true);
    stored = s.stored();
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try {
    restored.open();
    restored.w.confirm = message => { assert.equal(message, content.registration.newOrderUncertain); return true; };
    assert.equal(button(restored.d).disabled, false);
    button(restored.d).click();
    assert.equal(restored.form().elements.firstName.value, '');
    assert.equal(JSON.parse(restored.stored()).result.status, 'idle');
    assert.equal(restored.calls(), 0);
  } finally { restored.dom.window.close(); }
});

test('reloading in flight blocks a duplicate submission but allows returning to details', async () => {
  const s = await setup({ pending: true }); let stored;
  try { s.open(); s.fill(); await s.submit(); s.agree(); await s.submit(); stored = s.stored(); }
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

test('API payload uses the agreed names, nullable fields and participant details', async () => {
  const s = await setup();
  try {
    s.open(); s.fill();
    for (const [name, value] of Object.entries({ nick: 'Tester', company: 'Test company', position: 'Designer' })) s.change(name, value);
    const qty = s.d.querySelector('#qty'); qty.value = 2; qty.dispatchEvent(new s.w.Event('input', { bubbles: true }));
    s.form().querySelectorAll('[role=tab]')[1].click();
    for (const [name, value] of Object.entries({ firstName: 'Second', lastName: 'Visitor', email: 'second@example.com', diet4: true, dietOther: 'Nut allergy' })) s.change(name, value);
    await s.submit(); s.agree(); await s.submit();
    const p = s.requests[0];
    assert.match(p.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(p.event_id, content.registration.eventId);
    assert.equal(p.price_variant_id, content.tickets.items.find(t => t.id === 'regular').priceVariantId);
    assert.equal(p.order_source, 'web-rozhrani');
    assert.deepEqual(p.customer, { first_name: 'Test', last_name: 'Visitor', email: 'test@example.com', phone: null });
    assert.deepEqual(p.participants[0], { ...p.customer, addition_info: { nickname: 'Tester', company: 'Test company', position: 'Designer', diet: content.diet[0] } });
    assert.deepEqual(p.participants[1], { first_name: 'Second', last_name: 'Visitor', email: 'second@example.com', phone: null, addition_info: { nickname: null, company: null, position: null, diet: 'Jiné: Nut allergy' } });
    assert.deepEqual(p.billing, { billing_type: 'anonymous', billing_preinvoice: false });
    assert.equal(p.coupon_code, null); assert.equal(p.order_note, null);
    assert.equal(p.consent_terms, true); assert.equal(p.consent_recording, true); assert.equal(p.consent_marketing, null);
    for (const old of ['type', 'ticket', 'qty', 'email', 'people']) assert.equal(Object.hasOwn(p, old), false);
  } finally { s.dom.window.close(); }
});

test('request ID survives retry/reload, and changes only after editing the order', async () => {
  const s = await setup(); let stored, id;
  try {
    s.open(); s.fill(); await s.submit(); s.agree(); await s.submit();
    id = s.requests[0].request_id; await s.submit();
    assert.equal(s.requests[1].request_id, id);
    s.close(); stored = s.stored();
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try {
    restored.open(); await restored.submit(); assert.equal(restored.requests[0].request_id, id);
    restored.back(); restored.change('lastName', 'Changed'); await restored.submit(); await restored.submit();
    assert.notEqual(restored.requests[1].request_id, id);
    assert.equal(restored.requests[1].participants[0].last_name, 'Changed');
  } finally { restored.dom.window.close(); }
});

test('billing fields map to API keys and preserve the entered country', async () => {
  for (const company of [true, false]) {
    const s = await setup();
    try {
      s.open(); s.fill(); await s.submit();
      s.agree(); s.change('billProforma', true);
      assert.equal(s.form().querySelector('[name=bEmail]'), null);
      if (company) { s.change('billCompany', true); s.change('bIco', 'FOREIGN123'); s.change('bDic', 'SK123456'); }
      for (const [name, value] of Object.entries({ bName: 'Billing customer', bStreet: 'Test 1', bCity: 'Brno', bZip: '60200' })) s.change(name, value);
      await s.submit();
      assert.deepEqual(s.requests[0].billing, {
        billing_type: company ? 'company' : 'person', billing_name: 'Billing customer',
        billing_company_id: company ? 'FOREIGN123' : null, billing_vat_id: company ? 'SK123456' : null,
        billing_street: 'Test 1', billing_city: 'Brno', billing_postal_code: '60200', billing_country: content.billing.country,
        billing_preinvoice: true
      });
    } finally { s.dom.window.close(); }
  }
});

test('every participant needs a valid email and checkout has no phone input', async () => {
  const s = await setup();
  try {
    s.open(); s.fill();
    assert.equal(s.form().querySelector('[name=phone]'), null);
    assert.equal(s.form().querySelector('[name=recordConsent]'), null);
    assert.equal(s.form().querySelector('[name=terms]'), null);
    const qty = s.d.querySelector('#qty'); qty.value = 2; qty.dispatchEvent(new s.w.Event('input', { bubbles: true }));
    const personLink = s.form().querySelector('.person-link');
    assert.equal(personLink.textContent, 'Osoba 2');
    personLink.click();
    assert.equal(s.form().querySelector('[role=tab][aria-selected=true]').textContent, 'Osoba 2');
    assert.equal(s.d.activeElement, s.form().elements.firstName);
    assert.equal(JSON.parse(s.stored()).state.people[0].firstName, 'Test');
    assert.equal(s.form().elements.email.required, true);
    for (const [name, value] of Object.entries({ firstName: 'Second', lastName: 'Visitor', diet0: true })) s.change(name, value);
    await s.submit(); assert.ok(s.form().elements.firstName);
    s.change('email', 'invalid'); await s.submit(); assert.ok(s.form().elements.firstName);
    s.change('email', 'second@example.com'); await s.submit();
    assert.ok(s.form().elements.terms);
    assert.match(s.form().querySelector('.sumbox').textContent, /second@example.com/);
    assert.equal(s.calls(), 0);
  } finally { s.dom.window.close(); }
});

test('both consents are required on step two and persist across navigation and reload', async () => {
  const s = await setup(); let stored;
  try {
    s.open(); s.fill(); await s.submit();
    assert.equal(s.form().elements.recordConsent.required, true);
    assert.equal(s.form().elements.terms.required, true);
    await s.submit(); assert.equal(s.calls(), 0);
    s.change('terms', true); await s.submit(); assert.equal(s.calls(), 0);
    s.change('recordConsent', true);
    s.back(); assert.equal(s.form().elements.terms, undefined);
    await s.submit(); assert.equal(s.form().elements.terms.checked, true);
    assert.equal(s.form().elements.recordConsent.checked, true);
    s.change('recordConsent', false); s.close(); stored = s.stored();
  } finally { s.dom.window.close(); }
  const restored = await setup({ stored });
  try {
    restored.open(); assert.equal(restored.form().elements.terms.checked, true);
    assert.equal(restored.form().elements.recordConsent.checked, false);
    await restored.submit(); assert.equal(restored.calls(), 0);
    restored.change('recordConsent', true); await restored.submit();
    assert.equal(restored.calls(), 1);
  } finally { restored.dom.window.close(); }
});

test('legacy drafts with missing participant email return to step one and discard saved phone', async () => {
  const s = await setup(); let draft;
  try { s.open(); s.fill(); await s.submit(); s.close(); draft = JSON.parse(s.stored()); }
  finally { s.dom.window.close(); }
  draft.state.people.push({ ...draft.state.people[0], email: '', phone: '+420777123456' });
  const restored = await setup({ stored: JSON.stringify(draft) });
  try {
    restored.open(); assert.ok(restored.form().elements.firstName);
    assert.equal(restored.form().querySelector('[type=submit]').disabled, true);
    assert.equal(Object.hasOwn(JSON.parse(restored.stored()).state.people[1], 'phone'), false);
  } finally { restored.dom.window.close(); }
});
