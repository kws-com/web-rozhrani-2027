/* Rozhraní 2027 landing. Veškerý text bydlí v content.json a vkládá se přes textContent, takže emoji a speciální znaky se vykreslí bez escapování. */
(() => {
  'use strict';

  const MONTHS = ['led', 'úno', 'bře', 'dub', 'kvě', 'čvn', 'čvc', 'srp', 'zář', 'říj', 'lis', 'pro'];
  const DAYS = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];
  const $ = (s, r = document) => r.querySelector(s);

  /* Sanitizace: NFC, bez řídicích a neviditelných znaků. ZWJ (200D) a FE0F zůstávají kvůli emoji sekvencím. */
  const clean = (v) => {
    let s = String(v ?? '');
    if (s.toWellFormed) s = s.toWellFormed();
    return s.normalize('NFC').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​⁠﻿]/g, '');
  };

  /* Tvorba elementů bez innerHTML. */
  const h = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === false || v == null) continue;
      if (k === 'class') n.className = v;
      else if (k === 'text') n.textContent = clean(v);
      else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? '' : clean(v));
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid.nodeType ? kid : document.createTextNode(clean(kid)));
    return n;
  };

  /* Cena se vstupenkou: sleva, zaokrouhlení nahoru na stovky a minus 10 Kč (1 290 → 690, 590 → 290). */
  const discounted = (price, pct) => (price ? Math.ceil(price * (1 - pct / 100) / 100) * 100 - 10 : 0);

  const czk = (n) => new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 }).format(n);

  /* Datum z ISO řetězce bez posunu časových pásem. */
  const parts = (iso) => {
    const [d, t] = iso.split('T');
    const [y, m, day] = d.split('-').map(Number);
    return { y, m, day, time: (t || '').slice(0, 5), dow: new Date(Date.UTC(y, m - 1, day)).getUTCDay() };
  };

  /* Přihláška se odesílá na pozadí, potvrzení zobrazíme až po přijetí API. */
  function registrationPayload(state, ticket, billing) {
    const participants = state.people.map((p) => ({
      first_name: p.firstName, last_name: p.lastName, email: p.email, phone: null,
      addition_info: {
        nickname: p.nick || null, company: p.company || null, position: p.position || null,
        diet: p.diet.map((i) => i === C.diet.length - 1 && p.dietOther ? `${C.diet[i]}: ${p.dietOther}` : C.diet[i]).join('; ')
      }
    }));
    const first = participants[0];
    return {
      event_id: C.registration.eventId,
      price_variant_id: ticket.priceVariantId,
      order_source: C.registration.orderSource,
      customer: { first_name: first.first_name, last_name: first.last_name, email: first.email, phone: first.phone },
      billing: billing ? {
        billing_type: billing.type, billing_name: billing.name,
        billing_company_id: billing.ico || null, billing_vat_id: billing.dic || null,
        billing_street: billing.street, billing_city: billing.city, billing_postal_code: billing.zip,
        billing_country: billing.country,
        billing_preinvoice: billing.proforma
      } : { billing_type: 'anonymous', billing_preinvoice: false },
      participants,
      coupon_code: null, consent_terms: state.terms, consent_marketing: null,
      consent_recording: state.recordConsent, order_note: null
    };
  }
  async function submitRegistration(payload) {
    const body = JSON.stringify(payload);
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(C.registration.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body
      });
      const data = await response.json().catch(() => null);
      const code = data?.status?.code || data?.code || data?.error?.code || (typeof data?.error === 'string' ? data.error : null);
      const text = [data?.error?.text, data?.status?.text, data?.text].find(value => typeof value === 'string' && value.trim());
      const responseText = text ? clean(text).trim() : null;
      if (code === 'REGISTRATION_BUSY' && attempt < 3) {
        await new Promise(resolve => setTimeout(resolve, 3000));
        continue;
      }
      if (!response.ok || data?.ok === false || data?.success === false || code && Object.hasOwn(C.registration.errors, code)) {
        const error = new Error('Registration request failed');
        error.code = code;
        error.responseText = responseText;
        throw error;
      }
      return { code, text: responseText };
    }
  }
  const where = (el) => (el.closest('.fbar.top') ? 'topbar' : el.closest('.fbar.bot') ? 'footer' : el.closest('section[id]')?.id || 'page');
  const track = (name, detail = {}) => {
    console.info('[ga]', name, detail);
    if (gaOn && consent.get() === 'granted') window.gtag('event', String(name).replace(/[^A-Za-z0-9_]/g, '_').slice(0, 40), detail);
    window.dispatchEvent(new CustomEvent('cta', { detail: { name, ...detail } }));
  };

  let C = null;
  const PAGE = document.body.dataset.page === 'info' ? 'info' : 'home';

  /* ---------- sekce ---------- */
  const head = (id, title, note) => h('div', { class: 'sec-head' }, h('h2', { id, text: title }));

  function renderHero() {
    const e = C.event;
    $('#hero-meta').append(h('span', { text: e.dateLabel }), h('span', { text: e.place }), h('span', { text: e.edition }));
    const t = $('#hero-title');
    t.textContent = clean(e.tagline);
    $('#hero-lead').textContent = clean(e.lead);
  }

  function renderNav() {
    const items = [['info', 'Info'], ['vstupenky', 'Vstupenky'], ['speakers', 'Speakeři'], ['temata', 'Témata'], ['playground', 'Playground'], ['galerie', 'Galerie'], ['ohlasy', 'Ohlasy']];
    const base = PAGE === 'info' ? 'index.html' : '';
    $('.bar-cta a[href$="#vstupenky"]')?.setAttribute('href', base + '#vstupenky');
    $('#nav').append(...items.map(([id, label]) => h('a', { href: base + '#' + id, text: label })));
  }

  function renderInfo() {
    const i = C.info;
    $('#info').append(
      head('info-h', i.title),
      h('div', { class: 'grid g2' },
        h('div', {}, h('span', { class: 'tab', text: 'O akci' }), h('div', { class: 'box box-body stack' }, i.paragraphs.map((p) => h('p', { text: p })))),
        h('div', {}, h('span', { class: 'tab', text: i.audienceTitle }), h('div', { class: 'box box-body stack' }, h('p', { text: i.audience })))
      )
    );
  }

  function renderSpeakers() {
    const s = C.speakers;
    $('#speakers').append(
      head('speakers-h', s.title, s.note),
      h('div', { class: 'grid g2' }, s.items.map((p) =>
        h('article', { class: 'speaker' },
          h('span', { class: 'tab', text: p.role }),
          h('div', { class: 'sp-body' },
            /* Fotka (p.photo) je plnobarevná a překrývá iniciály; když soubor chybí nebo se nenačte, zůstanou iniciály. */
            h('div', { class: 'avatar', 'aria-hidden': 'true', text: p.initials },
              p.photo && h('img', { onerror: (e) => e.currentTarget.remove(), src: p.photo, alt: '', loading: 'lazy', decoding: 'async' })),
            h('div', { class: 'txt' }, h('h4', { text: p.name }), h('p', { text: p.bio })))
        )))
    );
  }

  function renderTopics() {
    const t = C.topics;
    $('#temata').append(
      head('topics-h', t.title, t.note),
      h('div', { class: 'grid g3' }, t.items.map((x, i) =>
        h('article', { class: 'topic' }, h('h6', { text: x.title }), h('p', { text: x.text }))))
    );
  }

  /* ---------- Vstupenky: vlny podle dnešního data ---------- */
  /* TESTOVÁNÍ: ?today=RRRR-MM-DD přepíše dnešní datum (jen v tomto prohlížeči). Před ostrým spuštěním odstranit. */
  const todayOverride = new URLSearchParams(location.search).get('today');
  const todayIso = () => { if (/^\d{4}-\d{2}-\d{2}$/.test(todayOverride || '')) return todayOverride; const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; };
  const waveState = (w, today = todayIso()) => ((w.end || w.to) && today > (w.end || w.to) ? 'past' : w.from && today < w.from ? 'next' : 'now');
  /* Vstupenka pro košík: konkrétní podle id (tlačítko v boxu), jinak běžná aktuální (hero, horní lišta). */
  const activeTicket = (id) => {
    const it = C.tickets.items, now = it.filter((w) => waveState(w) === 'now');
    return it.find((w) => w.id === id && waveState(w) === 'now') || now.find((w) => w.primary) || now[0] || it.find((w) => waveState(w) === 'next') || it[it.length - 1];
  };
  const dotNum = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const isoCz = (iso) => iso.split('-').reverse().join('.');

  function renderTickets() {
    const T = C.tickets;
    /* now = teal (Patron fialová), budoucí a prošlé = grey-d (prošlé přeškrtnuté); koupit jde jen vstupenku v prodeji */
    const states = T.items.map((w) => waveState(w));
    $('#vstupenky').append(
      head('tk-h', T.sectionTitle || 'Vstupenky'),
      h('div', { class: 'tk-grid' }, T.items.map((w, i) => h('article', { class: ['tk', states[i], w.tone].filter(Boolean).join(' ') },
        h('div', { class: 'tk-top' + (w.limit ? ' split' : '') },
          h('span', { class: 'tk-tab', text: w.name }),
          h('span', { class: 'tk-date', text: w.limit ? `${w.left ?? w.limit} z ${w.limit}` : w.to ? `Do ${isoCz(w.to)}` : `Od ${isoCz(w.from)}` })),
        h('div', { class: 'tk-price', text: `${dotNum(w.price)} CZK` }),
        (w.text || w.more) && h('div', { class: 'tk-desc' },
          w.text && h('p', { text: w.text }),
          w.more && h('details', {}, h('summary', { text: w.more.label }), h('p', { text: w.more.text }))),
        states[i] === 'now' ? h('button', { class: 'btn alt tk-buy', type: 'button', 'data-cta': 'buy-' + w.id, 'data-open': 'buy', 'data-ticket': w.id, text: 'Koupit vstupenku' }) : null))),
      ...(T.note ? [h('p', { class: 'sec-note', style: 'margin-top:var(--s4)', text: T.note })] : []));
  }

  /* ---------- Playground ---------- */
  function renderPlayground() {
    const p = C.playground;
    const root = $('#playground');
    root.append(head('pg-h', p.title, p.sampleNote), h('p', { text: p.lead, style: 'margin-bottom:var(--s5)' }));
    const list = h('div', { class: 'pg-list' });
    root.append(list);

    const now = new Date();
    const nowIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const upcoming = [...p.events].filter((e) => (e.end || e.start) >= nowIso).sort((a, b) => a.start.localeCompare(b.start));
    if (!upcoming.length) { list.append(h('div', { class: 'pg-empty mono', text: 'Další akce připravujeme.' })); return; }
    if (p.footnote) root.append(h('p', { class: 'sec-note', style: 'margin-top:var(--s3)', text: p.footnote }));

    for (const ev of upcoming) {
      const s = parts(ev.start), en = ev.end ? parts(ev.end) : null;
      const free = !ev.price;
      const disc = discounted(ev.price, p.discountPercent);
      list.append(h('article', { class: 'ev', 'data-id': ev.id },
        h('div', { class: 'ev-box' },
          h('div', { class: 'ev-top' },
            h('span', { class: 'ev-date mono', text: `${String(s.day).padStart(2, '0')}.${String(s.m).padStart(2, '0')}.${s.y}` }),
            h('span', { class: 'ev-time mono' }, free ? 'Zdarma' : [h('s', { class: 'ev-old', text: czk(ev.price) }), czk(disc)])),
          h('div', { class: 'ev-main' },
            h('h4', { text: ev.title }),
            h('p', { text: ev.description })),
          free
            ? null
            : null
                ),

        h('button', { class: 'btn line', type: 'button', onclick: () => { track('playground_signup_click', { event_id: ev.id, event_title: ev.title }); openMondayStub(ev); }, text: 'Přihlásit se' })));
    }
  }

  /* ---------- galerie + lightbox ---------- */
  let lbIndex = 0, lbOpener = null;
  /* Náhledy galerie se stahují až ~300 px před viewportem (nativní loading="lazy" je v prohlížečích příliš štědré). */
  const galIO = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.src = e.target.dataset.src; galIO.unobserve(e.target);
  }), { rootMargin: '300px 0px' }) : null;
  const lazyImg = (img) => { galIO ? galIO.observe(img) : (img.src = img.dataset.src); return img; };

  function renderGallery() {
    const g = C.gallery;
    $('#galerie').append(
      head('gal-h', g.title, g.note),
      h('div', { class: 'gal' }, g.items.map((it, i) =>
        h('button', { class: 'thumb', type: 'button', 'aria-label': `Otevřít: ${it.alt}`, onclick: (e) => openLb(i, e.currentTarget) },
          /* Náhled = malý soubor it.thumb (když existuje), plná fotka it.src se stahuje až v lightboxu. */
          it.src ? lazyImg(h('img', { onerror: (e) => { const im = e.currentTarget; if (im.getAttribute('src') !== it.src) im.src = it.src; }, 'data-src': it.thumb || it.src, alt: it.alt, decoding: 'async' })) : h('div', { class: 'ph' }, h('span', { text: String(i + 1).padStart(2, '0') }))))),
      g.linkUrl && h('div', { class: 'gal-more' }, h('a', { class: 'btn', href: g.linkUrl, target: '_blank', rel: 'noopener noreferrer', text: g.linkLabel || 'Fotogalerie' }))
    );
  }
  function showLb() {
    const items = C.gallery.items, it = items[lbIndex];
    const stage = $('#lb-stage');
    stage.replaceChildren(it.src ? h('img', { src: it.src, alt: it.alt }) : h('span', { class: 'mono', text: 'Zástupná fotka ' + (lbIndex + 1) }));
    $('#lb-cap').textContent = clean(`${lbIndex + 1} / ${items.length} · ${it.alt}`);
  }
  function openLb(i, opener) {
    lbIndex = i; lbOpener = opener; showLb();
    track('gallery_open', { index: i });
    $('#lb').hidden = false; $('#lb').classList.add('open'); lockScroll(true);
    $('#lb-close').focus();
  }
  function closeLb() {
    $('#lb').classList.remove('open'); $('#lb').hidden = true; lockScroll(false);
    lbOpener?.focus();
  }
  const stepLb = (d) => { const n = C.gallery.items.length; lbIndex = (lbIndex + d + n) % n; showLb(); };

  /* ---------- ohlasy ---------- */
  function renderTestimonials() {
    const t = C.testimonials;
    const track = h('div', { class: 'quotes', id: 'quotes' }, t.items.map((q) =>
      h('figure', { class: 'q' }, h('blockquote', { text: q.quote }), h('cite', {}, h('b', { text: q.name }), h('span', { text: q.role })))));
    $('#ohlasy').append(head('q-h', t.title), track);
  }

  /* ---------- modaly ---------- */
  /* Sledování procesu v modalu: otevřeno a zavřeno bez dokončení = opuštění (krok a poslední pole, bez hodnot). */
  let flow = null;
  const startFlow = (name) => { flow = { name, step: 1, done: false, last: '' }; };
  document.addEventListener('focusin', (e) => { if (flow && e.target.name) flow.last = String(e.target.name).slice(0, 40); });
  let modalOpener = null;
  let saveModal = null;
  addEventListener('pagehide', () => saveModal?.());
  function lockScroll(on) { document.body.style.overflow = on || $('#modal').classList.contains('open') || $('#lb').classList.contains('open') ? 'hidden' : ''; }
  function openModal(build) {
    saveModal?.(); saveModal = null;
    modalOpener = document.activeElement;
    $('#modal-box').classList.remove('wide');
    const box = $('#modal-box'); box.replaceChildren(); build(box);
    $('#modal').hidden = false; $('#modal').classList.add('open'); lockScroll(true);
    (box.querySelector('input,select,button.btn') || $('#modal-close')).focus({ preventScroll: true });
  }
  function closeModal() {
    saveModal?.(); saveModal = null;
    if (flow && !flow.done) track(flow.name + '_abandon', { step: flow.step, last_field: flow.last });
    flow = null;
    $('#modal').classList.remove('open'); $('#modal').hidden = true; lockScroll(false);
    modalOpener?.focus?.();
  }
  const modalHead = (sub, title) => h('header', {},
    h('div', {}, h('div', { class: 'sub mono', text: sub }), h('h3', { id: 'modal-title', text: title })),
    h('button', { class: 'btn alt sm x-btn', type: 'button', id: 'modal-close', 'aria-label': 'Zavřít', onclick: closeModal, text: '×' }));

  const field = (id, label, type = 'text', opts = {}) => {
    const input = h('input', { id, name: id, type, placeholder: opts.ph || '', autocomplete: opts.ac || 'off', maxlength: 55, required: opts.required, inputmode: opts.im });
    return h('div', { class: 'fld' + (opts.full ? ' full' : ''), 'data-f': id }, h('label', { for: id, text: label + (opts.required ? ' *' : '') }), input, h('span', { class: 'err-msg', 'aria-live': 'polite' }));
  };
  const check = (id, text, required) => h('label', { class: 'chk', 'data-f': id }, h('input', { type: 'checkbox', id, name: id, required }), h('span', { text }));
  const setErr = (wrap, msg) => { wrap.classList.toggle('err', !!msg); const m = wrap.querySelector('.err-msg'); if (m) m.textContent = msg || ''; };
  const emailOk = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

  /* Chyba zmizí, jakmile uživatel pole opraví. */
  document.addEventListener('input', (e) => { const w = e.target.closest('[data-f]'); if (w) { w.classList.remove('err'); const m = w.querySelector('.err-msg'); if (m) m.textContent = ''; } });
  document.addEventListener('change', (e) => { const w = e.target.closest('.chk'); if (w) w.classList.remove('err'); });

  function validate(form, rules) {
    let first = null;
    for (const [id, kind] of Object.entries(rules)) {
      const el = form.elements[id], wrap = form.querySelector(`[data-f="${id}"]`);
      let msg = '';
      if (kind === 'req' && !el.value.trim()) msg = 'Vyplňte prosím';
      if (kind === 'email' && !emailOk(el.value.trim())) msg = 'Zadejte platný e-mail';
      if (kind === 'chk' && !el.checked) { msg = 'Souhlas je potřeba'; }
      if (wrap.classList.contains('chk')) wrap.classList.toggle('err', !!msg); else setErr(wrap, msg);
      if (msg && !first) first = el;
    }
    first?.focus();
    return !first;
  }

  function doneStep(box, title, text) {
    box.replaceChildren(modalHead('Hotovo', title), h('div', { class: 'step done' },
      h('div', { class: 'big', text: '✓' }), h('p', { text }),
      h('button', { class: 'btn', type: 'button', onclick: closeModal, text: 'Zavřít' })));
    $('#modal-close').focus();
  }

  /* Zástupný modal pro tlačítka u akcí Playground. */
  function openMondayStub(ev) {
    openModal((box) => {
      box.append(modalHead('Rozhraní: Playground', ev.title),
        h('div', { class: 'step' },
          h('p', { text: 'Teď by se otevřel Monday' }),
          h('button', { class: 'btn', type: 'button', onclick: closeModal, text: 'Zavřít' })));
    });
  }

  /* Badge: statické SVG (badge.svg bez textů) a živý text přes něj. */
  const SVGNS = 'http://www.w3.org/2000/svg';
  function buildBadge() {
    const svg = document.createElementNS(SVGNS, 'svg');
    svg.setAttribute('viewBox', '0 0 485 807');
    svg.setAttribute('aria-hidden', 'true');
    const mk = (x, y) => { const t = document.createElementNS(SVGNS, 'text'); t.setAttribute('x', x); t.setAttribute('y', y); svg.append(t); return t; };
    /* Popisky (NICKNAME, TITLE, COMPANY) jsou vektory z původního SVG a posouvají se s textem. */
    const LABELS = {"nick": "M48.4 465.12V456.53H49.58L53.07 464.21V456.53H53.9V465.12H52.72L49.23 457.43V465.12H48.4Z M55.78 465.12V464.32H57.99V457.32H55.78V456.53H61.03V457.32H58.82V464.32H61.03V465.12H55.78Z M65.7 465.31C65.04 465.31 64.47 465.13 63.99 464.77C63.52 464.4 63.16 463.89 62.9 463.22C62.65 462.55 62.53 461.75 62.53 460.83C62.53 459.91 62.65 459.11 62.9 458.44C63.16 457.77 63.52 457.25 63.99 456.89C64.47 456.52 65.04 456.33 65.7 456.33C66.46 456.33 67.09 456.58 67.6 457.07C68.11 457.56 68.45 458.25 68.63 459.13L67.75 459.2C67.61 458.52 67.35 458.01 66.99 457.66C66.64 457.32 66.21 457.14 65.7 457.14C65.22 457.14 64.81 457.29 64.46 457.58C64.12 457.87 63.86 458.29 63.68 458.85C63.49 459.4 63.4 460.06 63.4 460.83C63.4 461.6 63.49 462.26 63.68 462.81C63.86 463.36 64.12 463.77 64.46 464.06C64.81 464.36 65.22 464.5 65.7 464.5C66.24 464.5 66.69 464.32 67.06 463.94C67.44 463.56 67.7 463 67.83 462.26L68.7 462.32C68.54 463.25 68.21 463.98 67.68 464.51C67.16 465.05 66.5 465.31 65.7 465.31Z M70.81 462.38V461.28L74.89 456.53H75.89L70.81 462.38ZM70.1 465.12V456.53H70.92V465.12H70.1ZM75.01 465.12L71.89 460.65L72.46 460.06L76.03 465.12H75.01Z M77.43 465.12V456.53H78.6L82.1 464.21V456.53H82.92V465.12H81.75L78.25 457.43V465.12H77.43Z M84.2 465.12L86.88 456.53H87.97L90.66 465.12H89.78L87.43 457.29L85.08 465.12H84.2ZM85.48 462.54L85.76 461.74H89.1L89.38 462.54H85.48Z M94.31 464.15L92.42 457.2H92.52V465.12H91.69V456.53H92.95L94.88 463.71H94.49L96.41 456.53H97.67V465.12H96.85V457.2H96.95L95.06 464.15H94.31Z M99.43 465.12V456.53H104.59V457.32H100.26V460.42H104.44V461.21H100.26V464.32H104.69V465.12H99.43Z M113.95 464.39L118.61 464.38V459.75L119.33 460.47V465.12H114.67L113.95 464.39ZM113.81 459.07L119.21 464.46L118.68 465L113.28 459.6L113.81 459.07Z", "title": "M260.88 541.21V533.41H258.15V532.61H264.44V533.41H261.71V541.21H260.88Z M265.93 541.21V540.41H268.14V533.41H265.93V532.61H271.18V533.41H268.96V540.41H271.18V541.21H265.93Z M275.4 541.21V533.41H272.66V532.61H278.95V533.41H276.22V541.21H275.4Z M280.68 541.21V532.61H281.5V540.81L281.13 540.41H285.93V541.21H280.68Z M287.81 541.21V532.61H292.97V533.41H288.64V536.51H292.82V537.3H288.64V540.41H293.07V541.21H287.81Z M302.33 540.48L306.99 540.47V535.83L307.71 536.56V541.21H303.05L302.33 540.48ZM302.19 535.15L307.59 540.55L307.06 541.09L301.66 535.69L302.19 535.15Z", "comp": "M261.32 612.49C260.66 612.49 260.09 612.31 259.62 611.94C259.15 611.58 258.78 611.06 258.53 610.39C258.27 609.73 258.15 608.93 258.15 608.01C258.15 607.08 258.27 606.28 258.53 605.61C258.78 604.95 259.15 604.43 259.62 604.07C260.09 603.69 260.66 603.51 261.32 603.51C262.08 603.51 262.71 603.75 263.22 604.25C263.73 604.74 264.07 605.42 264.25 606.3L263.38 606.38C263.23 605.7 262.98 605.19 262.62 604.84C262.26 604.49 261.83 604.32 261.32 604.32C260.85 604.32 260.43 604.47 260.09 604.75C259.75 605.05 259.49 605.47 259.3 606.03C259.11 606.57 259.02 607.24 259.02 608.01C259.02 608.78 259.11 609.43 259.3 609.98C259.49 610.53 259.75 610.95 260.09 611.24C260.43 611.53 260.85 611.68 261.32 611.68C261.86 611.68 262.32 611.49 262.69 611.12C263.07 610.74 263.32 610.18 263.45 609.44L264.32 609.5C264.17 610.43 263.83 611.16 263.31 611.69C262.78 612.22 262.12 612.49 261.32 612.49Z M268.54 612.49C267.88 612.49 267.31 612.31 266.85 611.97C266.38 611.61 266.02 611.1 265.77 610.43C265.53 609.76 265.41 608.95 265.41 608.01C265.41 607.06 265.53 606.25 265.77 605.58C266.02 604.91 266.38 604.4 266.85 604.04C267.31 603.69 267.88 603.51 268.54 603.51C269.2 603.51 269.77 603.69 270.23 604.04C270.7 604.4 271.06 604.91 271.3 605.58C271.55 606.25 271.67 607.06 271.67 608.01C271.67 608.95 271.55 609.76 271.3 610.43C271.06 611.1 270.7 611.61 270.23 611.97C269.77 612.31 269.2 612.49 268.54 612.49ZM268.54 611.68C269.02 611.68 269.44 611.54 269.77 611.25C270.11 610.97 270.37 610.56 270.54 610.01C270.71 609.46 270.8 608.79 270.8 608.01C270.8 607.23 270.71 606.56 270.54 606.01C270.37 605.46 270.11 605.04 269.77 604.75C269.44 604.47 269.02 604.32 268.54 604.32C268.06 604.32 267.64 604.47 267.31 604.75C266.97 605.04 266.71 605.46 266.53 606.01C266.36 606.56 266.28 607.23 266.28 608.01C266.28 608.79 266.36 609.46 266.53 610.01C266.71 610.56 266.97 610.97 267.31 611.25C267.64 611.54 268.06 611.68 268.54 611.68Z M275.42 611.33L273.53 604.38H273.63V612.29H272.81V603.7H274.07L275.99 610.89H275.6L277.53 603.7H278.79V612.29H277.96V604.38H278.06L276.17 611.33H275.42Z M280.6 612.29V603.7H283.11C283.71 603.7 284.23 603.81 284.66 604.02C285.1 604.22 285.44 604.51 285.68 604.9C285.92 605.28 286.04 605.74 286.04 606.28C286.04 606.82 285.92 607.28 285.68 607.66C285.44 608.04 285.1 608.33 284.66 608.53C284.23 608.73 283.71 608.83 283.11 608.83H281.42V612.29H280.6ZM281.42 608.03H283.02C283.73 608.03 284.27 607.88 284.62 607.59C284.99 607.29 285.17 606.85 285.17 606.28C285.17 605.7 284.99 605.26 284.62 604.96C284.27 604.65 283.73 604.5 283.02 604.5H281.42V608.03Z M287.08 612.29L289.76 603.7H290.85L293.54 612.29H292.65L290.31 604.47L287.96 612.29H287.08ZM288.36 609.72L288.64 608.92H291.98L292.26 609.72H288.36Z M294.82 612.29V603.7H295.99L299.49 611.39V603.7H300.31V612.29H299.14L295.64 604.61V612.29H294.82Z M304.42 612.29V608.78L301.71 603.7H302.65L304.82 607.94L306.99 603.7H307.93L305.24 608.78V612.29H304.42Z M316.83 611.57L321.49 611.56V606.92L322.21 607.65V612.29H317.55L316.83 611.57ZM316.69 606.24L322.09 611.64L321.56 612.17L316.16 606.78L316.69 606.24Z"};
    const mkLabel = (d) => { const p = document.createElementNS(SVGNS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', '#9EF2FA'); svg.append(p); return p; };
    const lNick = mkLabel(LABELS.nick), lTitle = mkLabel(LABELS.title), lComp = mkLabel(LABELS.comp);
    const tName = mk(48.4, 420), tNick = mk(48.4, 496), tTitle = mk(258, 556), tComp = mk(258, 627);
    const wrap = (s, n) => {
      const out = []; let cur = '';
      for (let w of s.split(' ')) {
        while (w.length > n) { if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
        if (!w) continue;
        if (!cur) cur = w;
        else if ((cur + ' ' + w).length <= n) cur += ' ' + w;
        else { out.push(cur); cur = w; }
      }
      if (cur) out.push(cur);
      return out;
    };
    const up = (v) => clean(v).trim().replace(/\s+/g, ' ').toLocaleUpperCase('cs');
    const CH = 0.6; /* šířka znaku Geist Mono v em */
    const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    /* Každé pole má max 3 řádky, další bloky se posunou dolů. */
    const block = (t, str, ph, size, maxW, x, y, lh, max) => {
      const v = up(str);
      t.setAttribute('class', v ? '' : 'ph');
      t.setAttribute('font-size', size);
      t.setAttribute('y', y);
      const n = Math.floor(maxW / (size * CH));
      let l = wrap(v || ph, n);
      if (l.length > max) { const w = v || ph; l = []; for (let i = 0; i < w.length; i += n) l.push(w.slice(i, i + n).trim()); }
      if (l.length > max) { l = l.slice(0, max); l[max - 1] = l[max - 1].slice(0, n - 1) + '…'; }
      t.replaceChildren(...l.map((s, i) => {
        const sp = document.createElementNS(SVGNS, 'tspan');
        sp.setAttribute('x', x); sp.setAttribute('dy', i ? lh : 0); sp.textContent = s;
        return sp;
      }));
      return l.length;
    };
    const update = (d = {}) => {
      /* Dlouhý text: menší písmo a nejvýš 2 řádky, aby se vešel celý bez zkracování. */
      const big = (v) => (up(v).length > 22 ? [23, 28] : [28, 32]);
      const [s1, lh1] = big(d.name), [s2, lh2] = big(d.nick);
      const n1 = block(tName, d.name, 'JMÉNO PŘÍJMENÍ', s1, 386, 48.4, 420, lh1, 2);
      const yN = 420 + (n1 - 1) * lh1 + 76;
      const n2 = block(tNick, d.nick, 'PŘEZDÍVKA', s2, 386, 48.4, yN, lh2, 2);
      const yT = 556 + (yN - 496) + (n2 - 1) * lh2;
      const n3 = block(tTitle, d.title, 'POZICE', 12, 177, 258, yT, 14, 3);
      const yC = yT + 71 + (n3 - 1) * 14;
      block(tComp, d.company, 'FIRMA', 12, 177, 258, yC, 14, 3);
      lNick.setAttribute('transform', `translate(0 ${yN - 496})`);
      lTitle.setAttribute('transform', `translate(0 ${yT - 556})`);
      lComp.setAttribute('transform', `translate(0 ${yC - 627})`);
    };
    update();
    const el = h('figure', { class: 'badge-fig' },
      h('div', { class: 'badge' }, h('img', { src: 'assets/badge.svg', alt: '' }), svg),
      h('figcaption', { class: 'badge-note', text: 'Design není finální a slouží jen pro ukázku.' }));
    return { el, update };
  }

  /* Fakturace: kontrola IČO (modulo 11) a načtení firmy z ARES. Selhání nikdy neblokuje, údaje jdou vyplnit ručně. */
  const icoOk = (s) => {
    if (!/^\d{8}$/.test(s)) return false;
    let sum = 0;
    for (let i = 0; i < 7; i++) sum += (8 - i) * Number(s[i]);
    return (11 - (sum % 11)) % 10 === Number(s[7]);
  };
  async function aresFetch(ico) {
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 6000);
    try {
      const r = await fetch(C.billing.aresUrl + ico, { signal: ctl.signal, headers: { accept: 'application/json' } });
      if (!r.ok) return null;
      const d = await r.json(), s = d.sidlo || {};
      if (!d.obchodniJmeno) return null;
      const num = [s.cisloDomovni, s.cisloOrientacni && s.cisloOrientacni + (s.cisloOrientacniPismeno || '')].filter(Boolean).join('/');
      return {
        name: d.obchodniJmeno, dic: d.dic || '',
        street: [s.nazevUlice || s.nazevCastiObce || s.nazevObce, num].filter(Boolean).join(' '),
        city: s.nazevObce || '', zip: String(s.psc || '').replace(/^(\d{3})(\d{2})$/, '$1 $2'), country: s.nazevStatu || C.billing.country,
      };
    } catch { return null; } finally { clearTimeout(to); }
  }

  /* Registrace a nákup vstupenky (obě tlačítka v hero): údaje, shrnutí a platba, potvrzení. Vlevo badge, vpravo košík. */
  function openRegister(ticketId, newOrder = false) {
    openModal((box) => {
      box.classList.add('wide');
      const t = activeTicket(ticketId);
      const gaItems = [{ item_id: t.id, item_name: 'Vstupenka ' + t.name, price: t.price, quantity: 1 }];
      startFlow('checkout');
      const checkoutFlow = flow;
      track('begin_checkout', { currency: 'CZK', value: t.price, wave: t.id, items: gaItems });
      const last = C.diet.length - 1; /* poslední volba = Jiné, první = Nemám */
      const blank = () => ({ firstName: '', lastName: '', email: '', nick: '', company: '', position: '', diet: [], dietOther: '' });
      const state = { method: 'transfer', qty: 1, cur: 0, people: [blank()], recordConsent: false, terms: false, email: '', billing: { company: false, proforma: false, auto: false, looked: '', ico: '', dic: '', name: '', street: '', city: '', zip: '', country: C.billing.country } };
      const draftKey = 'rzhr27-registration-' + t.id;
      let savedStep = 1, result = { status: 'idle', code: null };
      let request = null;
      try {
        const draft = newOrder ? null : JSON.parse(localStorage.getItem(draftKey));
        if (draft?.version === 1 && Array.isArray(draft.state?.people) && draft.state.people.length) {
          const s = draft.state;
          state.people = s.people.slice(0, 5).map((person) => {
            const p = blank();
            for (const key of Object.keys(p)) {
              if (key === 'diet') p.diet = Array.isArray(person?.diet) ? person.diet.filter((i) => Number.isInteger(i) && i >= 0 && i < C.diet.length) : [];
              else if (typeof person?.[key] === 'string') p[key] = clean(person[key]);
            }
            return p;
          });
          state.qty = state.people.length;
          state.cur = Number.isInteger(s.cur) ? Math.max(0, Math.min(state.qty - 1, s.cur)) : 0;
          state.recordConsent = s.recordConsent === true; state.terms = s.terms === true;
          state.email = state.people[0].email;
          for (const key of Object.keys(state.billing)) if (typeof s.billing?.[key] === typeof state.billing[key]) state.billing[key] = s.billing[key];
          state.billing.looked = '';
          if (typeof draft.request?.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.request.id) && typeof draft.request.signature === 'string') request = draft.request;
          savedStep = draft.step === 2 ? 2 : 1;
          if (['idle', 'blocked', 'success'].includes(draft.result?.status)) result = draft.result;
          else if (draft.result?.status === 'pending') result = { status: 'blocked', code: 'REQUEST_IN_PROGRESS' };
        }
      } catch { /* Neplatný nebo nedostupný koncept neblokuje formulář. */ }
      const save = () => {
        try { localStorage.setItem(draftKey, JSON.stringify({ version: 1, state, step: savedStep, result, request })); } catch { /* Formulář funguje i bez úložiště. */ }
      };
      const messageFor = (code) => Object.hasOwn(C.registration.errors, code) ? C.registration.errors[code] : C.registration.fallback;
      const withResponseText = (text, responseText) => [text, typeof responseText === 'string' ? responseText : ''].filter(Boolean).join(' ');
      const errorTextFor = (code, text) => withResponseText(messageFor(code).text, text);
      const newOrderButton = () => h('button', {
        class: 'btn ghost', type: 'button', text: C.registration.newOrder,
        disabled: result.status === 'pending',
        onclick: () => {
          if (result.status === 'pending') return;
          const warning = result.status === 'blocked' ? C.registration.newOrderUncertain : C.registration.newOrderConfirm;
          if (result.status === 'success' || confirm(warning)) openRegister(t.id, true);
        }
      });
      const total = () => t.price * state.qty;
      const badge = buildBadge();
      if (t.tone === 'violet') badge.el.querySelector('.badge').classList.add('violet');
      const head = modalHead('Krok 1 ze 3', C.tickets.title);
      const bar = h('div', { class: 'steps' }, h('i'), h('i'), h('i'));
      const setBar = (n) => [...bar.children].forEach((b, i) => b.classList.toggle('on', i <= n));
      const STEPS = ['Vstupenka', 'Platba', 'Potvrzení'];
      const setHead = (sub, title) => { const cur = Number(String(sub).match(/\d/)?.[0] || 1); head.querySelector('.sub').replaceChildren(h('div', { class: 'stepper' }, h('span', { class: 'stp on', 'aria-current': 'step' }, h('span', { class: 'stp-n', text: `${Math.min(cur, 3)}/3` }), ' ' + STEPS[Math.min(cur, 3) - 1]))); head.querySelector('h3').textContent = clean(title); };
      const main = h('div', { class: 'reg-main' });
      const tkBox = h('div', { class: 'sumbox ticket' + (t.tone === 'violet' ? ' violet' : '') + (t.id === 'solidarity' ? ' grey' : '') }, h('div', { class: 'row' }, h('span', { text: `Vstupenka (${t.name})` }), h('span', { text: czk(t.price) })));
      const setTk = () => { const r = tkBox.firstChild.children; r[0].textContent = state.qty > 1 ? `Vstupenka (${t.name}) × ${state.qty}` : `Vstupenka (${t.name})`; r[1].textContent = czk(total()); };
      box.replaceChildren(h('div', { class: 'reg-badge' }, tkBox, badge.el), h('div', { class: 'reg-cart' }, bar, head, main));
      const syncBadge = () => { const p = state.people[state.cur]; badge.update({ name: `${p.firstName} ${p.lastName}`, nick: p.nick, title: p.position, company: p.company }); };
      const TEXT = ['firstName', 'lastName', 'email', 'nick', 'company', 'position'];
      const personOk = (p) => p.firstName && p.lastName && p.diet.length && (!p.diet.includes(last) || p.dietOther) && emailOk(p.email);

      const step1 = () => {
        savedStep = 1; save();
        if (flow) flow.step = 1;
        const MAX = 5;
        const tabs = h('div', { class: 'ptabs', role: 'tablist' });
        const panel = h('div', { class: 'stack' });
        const maxMsg = h('p', { class: 'notice', role: 'alert', hidden: true }, 'Vstupenky pro více než 5 lidí prosím objednejte jako firemní objednávku e-mailem na ', h('a', { href: 'mailto:info@courtofmoravia.com', text: 'info@courtofmoravia.com' }), '.');
        const badgeWarn = h('p', { class: 'notice', hidden: true });
        const status = h('p', { class: 'prose dim', hidden: true });
        const btn = h('button', { class: 'btn alt', type: 'submit', text: 'Pokračovat k platbě', disabled: true });
        const qtyIn = h('input', { type: 'number', id: 'qty', name: 'qty', min: 1, max: MAX, inputmode: 'numeric', 'aria-label': 'Počet kusů' });
        qtyIn.value = state.qty;
        const stepBtn = (txt, label, d) => h('button', { type: 'button', 'aria-label': label, text: txt, onclick: () => setQty(state.qty + d) });
        const form = h('form', { class: 'step', novalidate: true },
          maxMsg, tabs, panel, badgeWarn, status, btn, newOrderButton());

        const qtyRow = h('div', { class: 'qty-row' }, h('label', { for: 'qty', text: 'Počet kusů *' }), h('div', { class: 'qty' }, stepBtn('−', 'Méně kusů', -1), qtyIn, stepBtn('+', 'Více kusů', 1)));
        const read = () => {
          const p = state.people[state.cur];
          TEXT.forEach((k) => { const el = form.elements[k]; if (el) p[k] = clean(el.value).trim(); });
          p.diet = C.diet.map((_, i) => i).filter((i) => form.elements['diet' + i]?.checked);
          p.dietOther = clean(form.elements.dietOther?.value ?? '').trim();
          state.email = state.people[0].email;
          save();
        };
        const refresh = () => {
          const bad = state.people.map((p, i) => (personOk(p, i) ? 0 : i + 1)).filter(Boolean);
          btn.disabled = bad.length > 0;
          status.hidden = !btn.disabled;
          if (state.qty > 1) status.replaceChildren('Doplňte povinné údaje u: ', ...bad.flatMap((n, i) => [
            ...(i ? [', '] : []),
            h('button', { type: 'button', class: 'person-link', text: 'Osoba ' + n, onclick: () => { selectPerson(n - 1); form.elements.firstName.focus(); } })
          ]), '.');
          else status.textContent = 'Doplňte povinné údaje označené hvězdičkou.';
          const miss = state.people.map((p, i) => (!p.nick || !p.company || !p.position ? i + 1 : 0)).filter(Boolean);
          badgeWarn.hidden = !miss.length;
          badgeWarn.textContent = 'Přezdívku, firmu a pozici tiskneme na jmenovku. Nechte prázdné, pokud je tam mít nechcete.' + (state.qty > 1 ? ' Prázdné u: ' + miss.map((n) => 'Osoba ' + n).join(', ') + '.' : '');
        };
        /* Jméno a příjmení dohromady nejvýš 55 znaků (včetně mezery), psaní se prostě zastaví. */
        const caps = () => {
          const a = form.elements.firstName, b = form.elements.lastName;
          if (!a || !b) return;
          a.maxLength = Math.min(55, 54 - b.value.length); b.maxLength = Math.min(55, 54 - a.value.length);
        };
        const selectPerson = (i) => {
          if (i === state.cur) return;
          read(); state.cur = i; save(); drawTabs(); drawPanel(); syncBadge(); refresh();
        };
        const drawTabs = () => {
          tabs.hidden = state.qty < 2;
          tabs.replaceChildren(...state.people.map((_, i) => h('button', { type: 'button', class: 'ptab' + (i === state.cur ? ' on' : ''), role: 'tab', 'aria-selected': String(i === state.cur), text: 'Osoba ' + (i + 1),
            onclick: () => selectPerson(i) })));
        };
        const drawPanel = () => {
          const p = state.people[state.cur];
          const dietBox = h('fieldset', { class: 'fld', 'data-f': 'diet' },
            h('legend', { text: 'Dietní požadavky *' }),
            h('div', { class: 'diet' }, C.diet.map((d, i) => check('diet' + i, d)),
              h('div', { class: 'fld', 'data-f': 'dietOther', hidden: true },
                h('input', { type: 'text', id: 'dietOther', name: 'dietOther', placeholder: 'Upřesněte', autocomplete: 'off', maxlength: 55, 'aria-label': 'Jiné dietní požadavky' }))));
          const other = dietBox.querySelector('[data-f="dietOther"]');
          panel.replaceChildren(
            h('div', { class: 'fields' },
              field('firstName', 'Jméno', 'text', { required: true, ac: 'given-name' }),
              field('lastName', 'Příjmení', 'text', { required: true, ac: 'family-name' }),
              field('email', 'E-mail', 'email', { required: true, ac: 'email', im: 'email' }),
              field('nick', 'Přezdívka', 'text')),
            h('div', { class: 'fields' },
              field('company', 'Firma', 'text', { ac: 'organization' }),
              field('position', 'Pozice', 'text', { ac: 'organization-title' })),
            dietBox);
          TEXT.forEach((k) => { const el = form.elements[k]; if (el && p[k]) el.value = p[k]; });
          p.diet.forEach((i) => { form.elements['diet' + i].checked = true; });
          if (p.diet.includes(last)) { other.hidden = false; form.elements.dietOther.value = p.dietOther; }
          dietBox.addEventListener('change', (e) => {
            if (!/^diet\d+$/.test(e.target.id)) return;
            const i = Number(e.target.id.replace('diet', ''));
            if (e.target.checked && i === 0) C.diet.forEach((_, j) => { if (j) form.elements['diet' + j].checked = false; });
            else if (e.target.checked) form.elements.diet0.checked = false;
            other.hidden = !form.elements['diet' + last].checked;
            if (other.hidden) form.elements.dietOther.value = '';
            read(); refresh();
          });
          caps();
        };
        const setQty = (v) => {
          if (v === '') return;
          let n = Math.round(Number(v));
          if (!Number.isFinite(n)) return;
          maxMsg.hidden = n <= MAX;
          n = Math.max(1, Math.min(MAX, n));
          qtyIn.value = n;
          if (n === state.qty) return;
          read();
          while (state.people.length < n) state.people.push(blank());
          state.people.length = n;
          state.qty = n;
          if (state.cur >= n) state.cur = n - 1;
          save();
          drawTabs(); drawPanel(); syncBadge(); setTk(); refresh();
        };
        qtyIn.addEventListener('input', () => setQty(qtyIn.value));
        qtyIn.addEventListener('change', () => { qtyIn.value = state.qty; });

        saveModal = read;
        form.addEventListener('input', () => { caps(); read(); syncBadge(); refresh(); });
        form.addEventListener('change', () => { read(); syncBadge(); refresh(); });
        form.addEventListener('submit', (e) => {
          e.preventDefault(); read(); refresh();
          if (btn.disabled) return;
          step2();
        });
        drawTabs(); drawPanel(); refresh(); setTk();
        setHead('Krok 1 ze 3', C.tickets.title); setBar(0);
        main.replaceChildren(qtyRow, form); syncBadge();
        form.elements.firstName.focus({ preventScroll: true });
      };

      const step2 = () => {
        savedStep = 2; save();
        flow.step = 2; gaItems[0].quantity = state.qty; track('checkout_step', { step: 2 });
        const B = C.billing, bl = state.billing;
        /* Pod limitem je fakturace volitelná, nad limitem povinná. Firma a záloha ji otevřou vždy. */
        const over = () => total() > B.requiredAbove;
        const isOpen = () => bl.company || bl.proforma || over();
        const kind = () => (isOpen() ? (bl.company ? 'company' : 'person') : 'none');
        const dietOf = (p) => p.diet.map((i) => (i === last && p.dietOther ? `${C.diet[i]}: ${p.dietOther}` : C.diet[i])).join(', ');
        const rows = state.people.flatMap((p, i) => [
          h('div', { class: 'row' }, h('span', { class: 'l mono', text: state.qty > 1 ? `Osoba ${i + 1}` : 'Objednávka pro' }), h('span', { text: `${p.firstName} ${p.lastName}` })),
          h('div', { class: 'row' }, h('span', { class: 'l mono', text: 'E-mail' }), h('span', { text: p.email })),
          dietOf(p) && h('div', { class: 'row' }, h('span', { class: 'l mono', text: 'Dieta' }), h('span', { text: dietOf(p) }))]);
        const cCompany = check('billCompany', B.companyLabel), cProforma = check('billProforma', B.proformaLabel);
        cCompany.querySelector('input').checked = bl.company; cProforma.querySelector('input').checked = bl.proforma;
        const reqNote = h('p', { class: 'notice', text: B.requiredNote.replace('{amount}', czk(Math.ceil(B.requiredAbove))) });
        const ares = h('p', { class: 'prose dim full', role: 'status', hidden: true });
        const fieldsBox = h('div', { class: 'fields' });
        const billBox = h('div', { class: 'billing' }, reqNote, fieldsBox);
        const payText = h('p', { class: 'prose' });
        const status = h('p', { class: 'prose dim', hidden: true });
        const btn = h('button', { class: 'btn alt', type: 'submit', text: 'Odeslat objednávku' });
        const errorTitle = h('strong'), errorText = h('span');
        const submitError = h('div', { class: 'notice', role: 'alert', hidden: true }, errorTitle, h('br'), errorText);
        let submitting = result.status === 'pending' || result.status === 'blocked';
        const back = h('button', { class: 'btn ghost', type: 'button', onclick: () => { if (result.status !== 'pending') { read(); step1(); } }, text: C.registration.back });
        const newOrder = newOrderButton();
        const consents = C.registration.consents;
        const terms = check('terms', '', true);
        terms.querySelector('span').replaceChildren(...rich(consents.terms));
        const form = h('form', { class: 'step', novalidate: true },
          h('div', { class: 'sumbox' },
            h('div', { class: 'row' }, h('span', { class: 'l mono', text: state.qty > 1 ? `${t.name} × ${state.qty}` : t.name }), h('span', { text: czk(total()) })),
            ...rows,
            h('div', { class: 'row total' }, h('span', { text: 'Celkem' }), h('span', { text: czk(total()) }))),
          h('p', { class: 'prose dim', text: B.vatNote }),
          h('div', { class: 'stack' }, cCompany, cProforma),
          billBox, payText,
          h('fieldset', { class: 'fld' }, h('legend', { text: consents.title }), h('div', { class: 'stack' },
            check('recordConsent', consents.recording, true), terms)),
          status, submitError,
          h('div', { class: 'cta-row' },
            newOrder, back, btn));
        const MAP = { ico: 'bIco', dic: 'bDic', name: 'bName', street: 'bStreet', city: 'bCity', zip: 'bZip', country: 'bCountry' };
        const MAXLEN = { bIco: 12, bDic: 14, bName: 120, bStreet: 120, bCity: 60, bZip: 12, bCountry: 60 };
        const read = () => {
          for (const [k, id] of Object.entries(MAP)) { const el = form.elements[id]; if (el) bl[k] = clean(el.value).trim(); }
          bl.company = form.elements.billCompany.checked; bl.proforma = form.elements.billProforma.checked;
          state.recordConsent = form.elements.recordConsent.checked; state.terms = form.elements.terms.checked;
          save();
        };
        const fill = () => { for (const [k, id] of Object.entries(MAP)) { const el = form.elements[id]; if (el) el.value = bl[k]; } };
        const setAres = (msg) => { ares.textContent = msg; ares.hidden = !msg; };
        const drawBilling = () => {
          const o = isOpen(), co = bl.company;
          billBox.hidden = !o; reqNote.hidden = !over();
          if (!o) return;
          if (!co && !bl.name) { const p = state.people[0]; bl.name = `${p.firstName} ${p.lastName}`.trim(); bl.auto = true; }
          fieldsBox.replaceChildren(...[
            co && field('bIco', 'IČO', 'text', { required: true, im: 'numeric' }),
            co && field('bDic', 'DIČ (pokud máte)'),
            co && ares,
            field('bName', co ? 'Název firmy' : 'Jméno nebo název', 'text', { required: true, ac: co ? 'organization' : 'name', full: true }),
            field('bStreet', 'Ulice a číslo popisné', 'text', { required: true, ac: 'address-line1', full: true }),
            field('bCity', 'Město', 'text', { required: true, ac: 'address-level2' }),
            field('bZip', 'PSČ', 'text', { required: true, ac: 'postal-code' }),
            field('bCountry', 'Země', 'text', { required: true, ac: 'country-name' })].filter(Boolean));
          for (const [id, n] of Object.entries(MAXLEN)) { const el = form.elements[id]; if (el) el.maxLength = n; }
          fill();
        };
        const valid = () => !isOpen() || !!(bl.name && bl.street && bl.city && bl.zip && bl.country && (!bl.company || bl.ico));
        const refresh = () => {
          const consentOk = state.recordConsent && state.terms;
          btn.disabled = submitting || !valid() || !consentOk || !state.people.every(personOk);
          status.hidden = valid() && consentOk; status.textContent = !valid() ? B.missing : consents.missing;
          payText.textContent = `Platba probíhá bankovním převodem. Platební údaje (číslo účtu, variabilní symbol a QR kód) vám po odeslání objednávky pošleme na ${state.email}.` + (bl.proforma ? ' ' + B.proformaNote : '');
        };
        let seq = 0;
        const lookup = async () => {
          const v = bl.ico.replace(/\s/g, '');
          if (!/^\d{8}$/.test(v)) { bl.looked = ''; setAres(''); return; }
          if (v === bl.looked) return;
          if (!icoOk(v)) { setAres(B.icoBad); return; }
          bl.looked = v; const my = ++seq; setAres(B.aresLoading);
          const d = await aresFetch(v);
          if (my !== seq || !form.isConnected) return;
          if (!d) { bl.looked = ''; setAres(B.aresFail); return; }
          Object.assign(bl, d, { auto: false });
          save();
          fill(); setAres(B.aresOk); refresh();
        };
        form.addEventListener('input', (e) => {
          read(); if (e.target.name === 'bName') bl.auto = false;
          refresh(); if (e.target.name === 'bIco') lookup();
        });
        form.addEventListener('change', (e) => {
          if (e.target.name === 'recordConsent' || e.target.name === 'terms') { read(); refresh(); return; }
          if (!/^bill/.test(e.target.name || '')) return;
          read();
          if (bl.company && bl.auto) { bl.name = ''; bl.auto = false; }
          drawBilling(); refresh();
          save();
          if (bl.company) lookup();
        });
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          read(); refresh();
          if (submitting || btn.disabled) return;
          if (result.status === 'success') { step3(); return; }
          if (!C.registration.eventId || !t.priceVariantId) {
            errorTitle.textContent = C.registration.configurationError.title;
            errorText.textContent = C.registration.configurationError.text;
            submitError.hidden = false;
            return;
          }
          const billing = isOpen() ? { type: kind(), ...(bl.company && { ico: bl.ico.replace(/\s/g, ''), dic: bl.dic }), name: bl.name, street: bl.street, city: bl.city, zip: bl.zip, country: bl.country, proforma: bl.proforma } : null;
          const payload = registrationPayload(state, t, billing);
          const signature = JSON.stringify(payload);
          if (!request || request.signature !== signature) request = { id: crypto.randomUUID(), signature };
          payload.request_id = request.id;
          submitting = true;
          result = { status: 'pending', code: null }; save(); back.disabled = true; newOrder.disabled = true;
          submitError.setAttribute('role', 'status');
          errorTitle.textContent = C.registration.processing.title;
          errorText.textContent = C.registration.processing.text;
          submitError.hidden = false;
          state.method = 'transfer';
          btn.disabled = true;
          track('add_payment_info', { currency: 'CZK', value: total(), payment_type: state.method, invoice: kind(), proforma: bl.proforma, items: gaItems });
          try {
            const response = await submitRegistration(payload);
            result = { status: 'success', ...response }; save();
            if (flow === checkoutFlow && $('#modal').classList.contains('open') && main.contains(form)) step3(true);
          } catch (error) {
            const message = messageFor(error.code);
            submitError.setAttribute('role', 'alert');
            submitting = !!message.blockRetry;
            result = { status: submitting ? 'blocked' : 'idle', code: error.code || 'UNKNOWN', text: error.responseText || null }; save(); back.disabled = false; newOrder.disabled = false;
            errorTitle.textContent = message.title;
            errorText.textContent = errorTextFor(result.code, result.text);
            refresh();
            submitError.hidden = false;
          }
        });
        form.elements.recordConsent.checked = state.recordConsent;
        form.elements.terms.checked = state.terms;
        drawBilling(); refresh();
        saveModal = read;
        if (result.code || result.status === 'blocked') {
          const message = messageFor(result.code);
          errorTitle.textContent = message.title; errorText.textContent = errorTextFor(result.code, result.text); submitError.hidden = false;
        }
        setHead('Krok 2 ze 3', 'Shrnutí a platba'); setBar(1);
        main.replaceChildren(form);
        form.querySelector('button[type=submit]')?.focus();
        if (bl.company) lookup();
      };

      const step3 = (completedNow = false) => {
        saveModal = save; save();
        flow.step = 3; flow.done = true;
        /* Zástupná objednávka. Až bude platební brána, změnit na standardní událost 'purchase' s transaction_id. */
        if (completedNow) track('registration_complete', { currency: 'CZK', value: total(), payment_type: state.method, wave: t.id, items: gaItems });
        const message = Object.hasOwn(C.registration.successes, result.code) ? C.registration.successes[result.code] : null;
        setHead('Krok 3 ze 3', message?.title || 'Objednávka přijata'); setBar(2);
        main.replaceChildren(h('div', { class: 'step done' },
          h('div', { class: 'big', text: '✓' }),
          message && h('strong', { text: message.title }),
          h('p', { text: withResponseText(message ? message.text.replaceAll('${state.email}', () => state.email) : `Platební údaje ${state.billing.proforma ? 'a zálohovou fakturu ' : ''}k převodu pošleme na ${state.email}. Vstupenku dostanete po přijetí platby.`, result.text) }),
          h('div', { class: 'cta-row done-actions' }, newOrderButton(),
            h('button', { class: 'btn', type: 'button', onclick: closeModal, text: 'Zavřít' }))));
        main.querySelector('button').focus();
      };
      if (result.status === 'success') step3();
      else if (savedStep === 2 && (state.people.every(personOk) || result.status === 'blocked')) step2();
      else step1();
    });
  }

  /* Formulář zájmu o další ročník (nahrazuje přesměrování na Monday). Zatím bez odeslání, napíše se jen potvrzení. */
  function openInterest() {
    const I = C.interest;
    openModal((box) => {
      startFlow('interest'); track('interest_open');
      const group = (name, items) => h('fieldset', { class: 'fld', 'data-f': name },
        h('div', { class: 'diet' }, items.map((t, i) => check(name + i, t))));
      const sel = (id, label, hint, items) => h('div', { class: 'fld', 'data-f': id },
        h('label', { for: id, text: label }), hint ? h('span', { class: 'hint', text: hint }) : null,
        h('select', { id, name: id }, [h('option', { value: '', text: '—' }), ...items.map((t) => h('option', { value: t, text: t }))]));
      const count = h('span', { class: 'count mono', text: '0 / 2000' });
      const msg = h('textarea', { id: 'message', name: 'message', rows: 4, maxlength: 2000 });
      msg.addEventListener('input', () => { count.textContent = `${msg.value.length} / 2000`; });
      const name = field('name', 'Jméno a příjmení', 'text', { required: true, ac: 'name', full: true });
      name.querySelector('input').maxLength = 255;
      const phone = h('div', { class: 'fld full', 'data-f': 'phone' },
        h('label', { for: 'phone', text: 'Telefon' }),
        h('div', { class: 'phone' },
          h('select', { name: 'prefix', 'aria-label': 'Předvolba' }, ['+420', '+421', '+48', '+49', '+43'].map((p) => h('option', { value: p, text: p }))),
          h('input', { id: 'phone', name: 'phone', type: 'text', inputmode: 'tel', autocomplete: 'tel-national', maxlength: 20 })));
      const form = h('form', { class: 'step', novalidate: true },
        ...I.intro.map((t) => h('p', { class: 'prose', text: t })),
        h('p', { class: 'prose dim', text: I.gdpr }),
        check('consent', I.consent + ' *'),
        h('div', { class: 'fields' },
          name,
          field('nick', 'Přezdívka', 'text', { full: true }),
          field('email', 'E-mail', 'email', { required: true, ac: 'email', im: 'email', full: true }),
          phone),
        h('div', { class: 'fld', 'data-f': 'attitude' },
          h('span', { class: 'lbl', text: 'Jaký je váš postoj vůči tématu serious games?' }),
          h('span', { class: 'hint', text: I.attitudeHint }),
          group('attitude', I.attitude)),
        sel('absent', 'Conu Rozhraní 2026 jsem se neúčastnil z důvodu:', I.absentHint, I.absent),
        h('div', { class: 'fld', 'data-f': 'message' },
          h('label', { for: 'message', text: 'Prostor pro váš vzkaz či otázky:' }), msg, count),
        h('p', { class: 'notice', text: I.stub }),
        h('button', { class: 'btn alt', type: 'submit', text: 'Odeslat' }));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!validate(form, { name: 'req', email: 'email', consent: 'chk' })) { track('form_error', { form: 'interest', fields: [...form.querySelectorAll('.err')].map((n) => n.dataset.f).join(',') }); return; }
        flow.done = true; track('interest_submit');
        doneStep(box, 'Děkujeme', I.done);
      });
      box.append(modalHead(I.sub, I.title), form);
    });
  }

  /* ---------- události ---------- */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open],[data-cta]');
    if (!b) return;
    track('cta_click', { cta: b.dataset.cta || b.dataset.open, location: where(b) });
    /* Odkazy s data-cta bez data-open (kotva na Vstupenky) se jen měří. */
    if (b.dataset.open === 'interest') openInterest(); else if (b.dataset.open) openRegister(b.dataset.ticket);
  });
  /* Prokliky: externí odkazy, e-mail a telefon. Do GA jde jen cíl a místo na stránce, žádné osobní údaje. */
  document.addEventListener('click', (e) => {
    const l = e.target.closest('a[href]');
    if (!l) return;
    const href = l.getAttribute('href') || '';
    if (/^mailto:/i.test(href)) track('contact_click', { method: 'email', location: where(l) });
    else if (/^tel:/i.test(href)) track('contact_click', { method: 'phone', location: where(l) });
    else if (/^https?:/i.test(l.href) && l.host !== location.host) track('link_click', { link_url: l.href, link_domain: l.hostname, link_text: clean(l.textContent).trim().slice(0, 60), location: where(l) });
  });
  /* Zobrazení sekcí (jednou za návštěvu) a chyby skriptu. */
  function watchSections() {
    if (!('IntersectionObserver' in window)) return;
    const seen = new Set();
    const io = new IntersectionObserver((es) => es.forEach((en) => {
      if (en.isIntersecting && !seen.has(en.target.id)) { seen.add(en.target.id); track('section_view', { section: en.target.id }); io.unobserve(en.target); }
    }), { rootMargin: '-40% 0px -40% 0px' });
    document.querySelectorAll('main section[id]').forEach((s) => io.observe(s));
  }
  let jsErrors = 0;
  addEventListener('error', (e) => { if (jsErrors++ < 5) track('js_error', { message: String(e.message).slice(0, 100), source: String(e.filename || '').split('/').pop().slice(0, 40) }); });
  document.addEventListener('keydown', (e) => {
    if ($('#lb').classList.contains('open')) {
      if (e.key === 'Escape') closeLb();
      if (e.key === 'ArrowLeft') stepLb(-1);
      if (e.key === 'ArrowRight') stepLb(1);
      return;
    }
    if (e.key === 'Escape' && $('#modal').classList.contains('open')) closeModal();
  });
  $('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
  $('#lb').addEventListener('mousedown', (e) => { if (e.target.id === 'lb') closeLb(); });
  $('#lb-close').addEventListener('click', closeLb);
  $('#lb-prev').addEventListener('click', () => stepLb(-1));
  $('#lb-next').addEventListener('click', () => stepLb(1));

  /* Aktivní odkaz v navigaci podle sekce ve výřezu. */
  function navSpy() {
    const links = [...document.querySelectorAll('#nav a')];
    const secs = links.map((a) => document.getElementById(a.getAttribute('href').slice(1)));
    const upd = () => {
      const line = innerHeight * 0.35;
      let cur = -1;
      secs.forEach((s, i) => { if (s && s.offsetParent && s.getBoundingClientRect().top <= line) cur = i; });
      links.forEach((a, i) => { a.classList.toggle('on', i === cur); if (i === cur) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
    };
    addEventListener('scroll', upd, { passive: true });
    addEventListener('resize', upd);
    upd();
  }

  /* Blur pozadí hera: 0 až 30 px podle scrollu přes výšku hera. */
  (() => {
    const hero = $('#hero'), bg = $('#hero-bg');
    if (!hero || !bg) return;
    let raf = 0;
    const upd = () => { raf = 0; const k = Math.min(1, Math.max(0, scrollY / (hero.offsetHeight * 0.8))); bg.style.setProperty('--hero-blur', (k * 30).toFixed(1)); bg.style.setProperty('--hero-desat', k.toFixed(2)); };
    addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(upd); }, { passive: true });
    upd();
  })();

  /* Hamburger menu na mobilu. */
  (() => {
    const bar = $('.fbar.top'), btn = $('#menu-btn');
    const set = (on) => { bar.classList.toggle('menu-open', on); btn.setAttribute('aria-expanded', String(on)); };
    btn.addEventListener('click', () => set(!bar.classList.contains('menu-open')));
    $('#nav').addEventListener('click', (e) => { if (e.target.closest('a')) set(false); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') set(false); });
    addEventListener('resize', () => { if (innerWidth > 900) set(false); });
  })();

  /* Po skončení poslední vlny (10. 6. 2027) se prodej uzavře: hero a horní lišta místo nákupu nabídnou formulář zájmu. */
  function applyCtas() {
    if (!C.tickets.items.every((w) => waveState(w) === 'past')) return;
    const mk = (cls) => h('button', { class: cls, type: 'button', 'data-cta': 'interest', 'data-open': 'interest', text: 'Chci vědět o dalším' });
    $('.hero .cta-row')?.replaceChildren(mk('btn alt'));
    $('.bar-cta')?.replaceChildren(mk('btn sm alt'));
  }

  /* ---------- podstránka Informace (kontakt, FAQ, GDPR) ---------- */
  /* Mini markup v content.json: **tučně** a [text](url). Vše se skládá přes h(), tedy bez innerHTML. */
  const rich = (s) => String(s).split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/).filter(Boolean).map((t) => {
    let m = t.match(/^\*\*([^*]+)\*\*$/);
    if (m) return h('b', { text: m[1] });
    m = t.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (m) {
      try {
        const url = new URL(m[2], document.baseURI);
        if (['http:', 'https:', 'mailto:', 'tel:'].includes(url.protocol)) return h('a', Object.assign(
          { href: m[2], text: m[1] },
          /^https?:$/.test(url.protocol) ? { target: '_blank', rel: 'noopener noreferrer' } : {}));
      } catch { /* Neplatná adresa zůstane prostým textem. */ }
    }
    return t;
  });
  function renderInformace() {
    const I = C.informace;
    const p = (t, cls) => h('p', { class: cls }, rich(t));
    const ul = (a) => (a && a.length ? h('ul', { class: 'ilist' }, a.map((t) => h('li', {}, rich(t)))) : null);
    const sect = (id, title, ...kids) => h('section', { id, 'aria-labelledby': id + '-h' }, h('div', { class: 'sec-head' }, h('h2', { id: id + '-h', text: title })), ...kids);
    const K = I.kontakt, F = I.faq, G = I.gdpr;
    $('#info-page').append(h('div', { class: 'wrap info' },
      h('a', { class: 'info-back', href: 'index.html', text: I.back }),
      h('h1', { id: 'informace', text: I.title }),
      sect('kontakt', K.title, p(K.intro, 'lead2'),
        h('div', { class: 'ibox-grid' }, K.blocks.map((b) => h('div', { class: 'ibox' },
          h('h3', { text: b.title }), (b.p || []).map((t) => p(t)),
          b.lines ? h('div', { class: 'ilines' }, b.lines.map((t) => h('div', {}, rich(t)))) : null,
          b.note ? p(b.note, 'inote') : null)))),
      sect('faq', F.title, p(F.intro, 'lead2'),
        F.groups.map((g) => h('div', { class: 'igroup' }, h('h3', { text: g.title }),
          h('div', { class: 'iqas' }, g.qa.map((x) => h('div', { class: 'iqa' }, h('h4', { text: x.q }), x.a.map((t) => p(t)), ul(x.list))))))),
      sect('gdpr', G.title, p(G.intro),
        G.sections.filter((s) => !s.analytics || measurementId()).map((s) => h('div', { class: 'igroup' }, h('h3', { text: s.title }),
          h('div', { class: 'iqas' }, h('div', { class: 'iqa' }, (s.p || []).map((t) => p(t)), ul(s.list), (s.after || []).map((t) => p(t)))))))));
  }

  /* ---------- analytika (Google Analytics 4) a souhlas s cookies ---------- */
  const isProduction = ['https://rozhrani.org', 'https://www.rozhrani.org'].includes(location.origin);
  const CONSENT_KEY = 'rzhr27-cookies';
  const consent = {
    get() { try { return localStorage.getItem(CONSENT_KEY); } catch { return null; } },
    set(v) { try { localStorage.setItem(CONSENT_KEY, v); } catch { /* bez úložiště se lišta ukáže znovu */ } },
  };
  function measurementId() {
    const id = clean(C.analytics?.gaId || '').trim();
    return /^G-[A-Z0-9]{4,}$/i.test(id) ? id : '';
  }
  let gaId = '', gaOn = false;
  function gaStart() {
    if (!gaId) return;
    if (gaOn) { window.gtag('consent', 'update', { analytics_storage: 'granted' }); return; }
    gaOn = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag('consent', 'default', { analytics_storage: 'denied', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' });
    window.gtag('consent', 'update', { analytics_storage: 'granted' });
    window.gtag('js', new Date());
    window.gtag('config', gaId);
    document.head.append(h('script', { async: true, src: 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(gaId) }));
  }
  function gaStop() {
    if (!gaId) return;
    if (gaOn) window.gtag('consent', 'update', { analytics_storage: 'denied' });
    const host = location.hostname.split('.');
    const domains = ['', ...host.map((_, i) => '; domain=' + (i ? '.' : '') + host.slice(i).join('.'))];
    document.cookie.split(';').map((c) => c.split('=')[0].trim()).filter((n) => n.startsWith('_ga')).forEach((n) => {
      domains.forEach((dom) => { document.cookie = `${n}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${dom}`; });
    });
  }
  function cookieBar() {
    const K = C.cookies;
    $('#cookie')?.remove();
    const pick = (v) => { consent.set(v); if (v === 'granted') gaStart(); else gaStop(); $('#cookie')?.remove(); };
    document.body.append(h('div', { class: 'cookie', id: 'cookie', role: 'region', 'aria-label': K.title },
      h('div', { class: 'cookie-text' },
        h('b', { class: 'ctitle', text: K.title }),
        h('p', {}, (isProduction ? K.text : K.previewText) + ' ', h('a', { href: 'informace.html#gdpr', text: K.link }))),
      h('div', { class: 'cookie-btns' },
        h('button', { class: 'btn alt', type: 'button', onclick: () => pick('granted'), text: K.accept }),
        h('button', { class: 'btn', type: 'button', onclick: () => pick('denied'), text: K.reject }))));
  }
  function initAnalytics() {
    gaId = isProduction ? measurementId() : '';
    if (isProduction && !gaId) return;
    /* Odkaz v patičce umožní volbu kdykoliv změnit nebo odvolat. */
    $('.fbar.bot .ver')?.append(h('a', { href: '#', text: C.cookies.settings, onclick: (e) => { e.preventDefault(); cookieBar(); } }));
    const c = consent.get();
    if (c === 'granted') gaStart(); else if (c !== 'denied') cookieBar();
  }

  /* ---------- start ---------- */
  /* Obsah je předrenderovaný (build.mjs). Tady se kontejnery v jednom kroku vyprázdní a vykreslí znovu, aby fungovaly události a dnešní datum. */
  const FILL = PAGE === 'info' ? ['nav', 'info-page'] : ['nav', 'hero-meta', 'hero-title', 'hero-lead', 'info', 'vstupenky', 'speakers', 'temata', 'playground', 'galerie', 'ohlasy'];
  fetch('content.json').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((data) => {
    C = data;
    FILL.forEach((id) => $('#' + id)?.replaceChildren());
    renderNav();
    if (PAGE === 'info') renderInformace();
    else { renderHero(); renderInfo(); renderTickets(); renderSpeakers(); renderTopics(); renderPlayground(); renderGallery(); renderTestimonials(); }
    applyCtas(); initAnalytics(); watchSections();
    if (PAGE === 'home') navSpy();
    const hash = decodeURIComponent(location.hash.slice(1));
    if (hash) document.getElementById(hash)?.scrollIntoView({ behavior: 'instant' });
  }).catch((err) => {
    const t = $('#hero-title') || $('#info-page'); if (t) t.textContent = 'Obsah se nepodařilo načíst';
    console.error(err);
  });
})();
