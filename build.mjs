/* Prerender: node build.mjs (vyžaduje `npm i`, jediná závislost je jsdom, jen pro build).
   Co dělá:
   1. Spustí app.js v jsdom nad index.html a informace.html a výsledné HTML vloží mezi značky <!--p:id-->…<!--/p:id-->,
      takže crawlery a LLM boty vidí celý obsah i bez JavaScriptu.
   2. Z content.json vygeneruje meta tagy, JSON-LD (Event, FAQPage), llms.txt, sitemap.xml a robots.txt.
   informace.html se vždy odvodí z index.html (rám stránky se tak nerozjede). Upravuje se index.html, content.json a app.js, ne informace.html. */
import fs from 'node:fs';
import { JSDOM, VirtualConsole } from 'jsdom';

/* Produkce: https://rozhrani.org/. Test build (např. GH Pages): SITE=https://kws-com.github.io/web-rozhrani-2027/ npm run build */
const SITE = (process.env.SITE || 'https://www.rozhrani.org/').replace(/\/?$/, '/');
const C = JSON.parse(fs.readFileSync('content.json', 'utf8'));
const APP = fs.readFileSync('app.js', 'utf8');
const OG = { img: SITE + 'assets/rzhr27-og-image.jpg', w: 1200, h: 630 };

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const plain = (s) => String(s).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => (/^mailto:/.test(u) ? t : t));
const czk = (n) => n.toLocaleString('cs-CZ').replace(/\s/g, ' ') + ' Kč';
const csDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d}. ${m}. ${y}`; };
const isoOf = (label) => { const [d, m, y] = label.split('.').map((x) => x.trim()); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; };
const T = C.tickets.items;
const E = C.event;
const START = isoOf(E.dateLabel);

/* ---------- meta a JSON-LD ---------- */
const org = { '@type': 'Organization', '@id': SITE + '#org', name: 'Court of Moravia', url: 'https://www.courtofmoravia.com', email: 'info@courtofmoravia.com' };
const PAGES = {
  home: {
    file: 'index.html', url: SITE,
    title: `${E.name} | Konference o serious games, ${E.place} ${E.dateLabel}`,
    desc: `${E.name}: třetí ročník konference o serious games v Brně, ${E.dateLabel}. ${E.tagline}. Řečníci, témata, vstupenky a Playground.`,
    search: 'Landing page konference Rozhraní 2027 o serious games v Brně. Obsahuje informace o akci, vstupenky, řečníky, témata, kalendář otevřených workshopů Rozhraní: Playground s přihlášením, fotogalerii s lightboxem, ohlasy účastníků a nákup vstupenky. Tmavý design s tečkovaným pozadím, mono nadpisy a tyrkysovým akcentem.',
    ld: [org,
      { '@type': 'WebSite', '@id': SITE + '#web', url: SITE, name: E.name, inLanguage: 'cs', publisher: { '@id': SITE + '#org' } },
      { '@type': 'Event', '@id': SITE + '#event', name: E.name, description: plain(C.info.paragraphs[0]), url: SITE,
        startDate: START, endDate: START, inLanguage: ['cs', 'sk'],
        eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
        location: { '@type': 'Place', name: E.place, address: { '@type': 'PostalAddress', addressLocality: E.place, addressCountry: 'CZ' } },
        image: [OG.img], organizer: { '@id': SITE + '#org' }, isAccessibleForFree: false,
        offers: T.map((w) => ({ '@type': 'Offer', name: w.name, price: String(w.price), priceCurrency: 'CZK', url: SITE + '#vstupenky', availability: 'https://schema.org/InStock', ...(w.from ? { validFrom: w.from } : {}), validThrough: w.end || w.to })) }],
    fill: ['nav', 'hero-meta', 'hero-title', 'hero-lead', 'info', 'vstupenky', 'speakers', 'temata', 'playground', 'galerie', 'ohlasy'],
  },
  info: {
    file: 'informace.html', url: SITE + 'informace.html',
    title: `Informace a FAQ | ${E.name}`,
    desc: `Kontakt, nejčastější otázky a ochrana osobních údajů konference ${E.name} (serious games, ${E.place}, ${E.dateLabel}).`,
    search: 'Podstránka s informacemi ke konferenci Rozhraní 2027: kontakt a koordinátor akce, fakturační údaje, často kladené otázky o programu, vstupenkách, dojezdu a dress code a informace o zpracování osobních údajů. Tmavý design s mono nadpisy a tyrkysovým akcentem.',
    ld: [org,
      { '@type': 'WebPage', '@id': SITE + 'informace.html#page', url: SITE + 'informace.html', name: `Informace a FAQ | ${E.name}`, inLanguage: 'cs', isPartOf: { '@id': SITE + '#web' } },
      { '@type': 'FAQPage', mainEntity: C.informace.faq.groups.flatMap((g) => g.qa.map((x) => ({
        '@type': 'Question', name: x.q,
        acceptedAnswer: { '@type': 'Answer', text: plain([...x.a, ...(x.list || [])].join(' ')) } }))) }],
    fill: ['nav', 'info-page'],
  },
};
const metaBlock = (p) => `<title>${esc(p.title)}</title>
<meta name="claude:search" content="${esc(p.search)}">
<meta name="description" content="${esc(p.desc)}">
<meta name="robots" content="index,follow,max-image-preview:large,max-snippet:-1">
<meta name="author" content="Court of Moravia">
<meta name="theme-color" content="#121212">
<meta name="color-scheme" content="dark">
<link rel="canonical" href="${p.url}">
<link rel="icon" type="image/svg+xml" href="assets/rzhr27-favicon.svg">
<link rel="icon" type="image/png" sizes="96x96" href="assets/rzhr27-favicon-96x96.png">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(E.name)}">
<meta property="og:locale" content="cs_CZ">
<meta property="og:url" content="${p.url}">
<meta property="og:title" content="${esc(p.title)}">
<meta property="og:description" content="${esc(p.desc)}">
<meta property="og:image" content="${OG.img}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="${OG.w}">
<meta property="og:image:height" content="${OG.h}">
<meta property="og:image:alt" content="${esc(`${E.name}, konference o serious games, ${E.place} ${E.dateLabel}`)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(p.title)}">
<meta name="twitter:description" content="${esc(p.desc)}">
<meta name="twitter:image" content="${OG.img}">
<script type="application/ld+json">
${JSON.stringify({ '@context': 'https://schema.org', '@graph': p.ld }, null, 2).replace(/</g, '\\u003c')}
</script>`;
const withMeta = (html, p) => html.replace(/<!--meta:start-->[\s\S]*?<!--meta:end-->/, () => `<!--meta:start-->\n${metaBlock(p)}\n<!--meta:end-->`);

/* ---------- prerender ---------- */
async function render(html, file) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => console.error('jsdom:', e.message));
  vc.on('error', (...a) => console.error('page error:', ...a));
  const dom = new JSDOM(html, {
    url: 'http://localhost/' + file, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      w.fetch = async () => ({ ok: true, json: async () => structuredClone(C) });
      w.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} };
      w.scrollTo = () => {};
    },
  });
  dom.window.eval(APP);
  await new Promise((r) => setTimeout(r, 250));
  return dom.window.document;
}
function inject(html, doc, ids) {
  for (const id of ids) {
    const el = doc.getElementById(id);
    const re = new RegExp(`<!--p:${id}-->[\\s\\S]*?<!--/p:${id}-->`);
    if (!el || !re.test(html)) throw new Error('chybí kontejner nebo značka: ' + id);
    if (!el.innerHTML.trim()) throw new Error('prázdný výstup renderu: ' + id);
    html = html.replace(re, () => `<!--p:${id}-->${el.innerHTML}<!--/p:${id}-->`);
  }
  return html;
}

const src = fs.readFileSync('index.html', 'utf8');
const homeT = withMeta(src, PAGES.home);
const infoT = withMeta(
  homeT.replace('data-page="home"', 'data-page="info"').replace(/<main id="top">[\s\S]*?<\/main>/, '<main id="info-page"><!--p:info-page--><!--/p:info-page--></main>'),
  PAGES.info);
for (const [key, tpl] of [['home', homeT], ['info', infoT]]) {
  const p = PAGES[key];
  const doc = await render(tpl, p.file);
  fs.writeFileSync(p.file, inject(tpl, doc, p.fill));
  console.log('OK', p.file);
}

/* ---------- llms.txt, sitemap.xml, robots.txt ---------- */
const waves = T.map((w) => `- ${w.name}: ${czk(w.price)}, ${w.from ? `od ${csDate(w.from)} do ${csDate(w.end || w.to)}` : `do ${csDate(w.to)}`}`).join('\n');
const topics = C.topics.items.map((t) => `- ${t.title}: ${t.text}`).join('\n');
const events = C.playground.events.map((e) => `- ${e.title}`).join('\n');
fs.writeFileSync('llms.txt', `# ${E.name}

> ${E.name} je třetí ročník konference o serious games (hry s přesahem pro firemní vzdělávání, rozvoj lidí a byznys). Koná se ve čtvrtek 10. června 2027 v Brně. Pořádá Court of Moravia. Jazyk akce: čeština a slovenština.

## Základní fakta

${C.info.facts.map((f) => `- ${f.label}: ${f.value}`).join('\n')}
- Pro koho: ${plain(C.info.audience)}
- Charakter: nekomerční a komunitní, na pódiu se neprodává, důraz na zkušenosti z praxe včetně neúspěchů
- Kontakt: info@courtofmoravia.com

## Témata (pracovní seznam)

${topics}

## Vstupenky

${waves}

## Rozhraní: Playground

Menší otevřené akce v průběhu roku 2027, na které se lze hlásit s výhodou pro držitele vstupenky:

${events}

## Odkazy

- [Hlavní stránka](${SITE}): termín, vstupenky, řečníci, témata, Playground, galerie, ohlasy
- [Informace: kontakt, FAQ a ochrana osobních údajů](${SITE}informace.html): odpovědi na nejčastější otázky účastníků
- [Rozhraní 2026](https://2026.rozhrani.org/): předchozí ročník
- [Rozhraní 2025](https://2025.rozhrani.org/): první ročník
`);
const today = new Date().toISOString().slice(0, 10);
fs.writeFileSync('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>${SITE}</loc><lastmod>${today}</lastmod><priority>1.0</priority></url>
  <url><loc>${SITE}informace.html</loc><lastmod>${today}</lastmod><priority>0.7</priority></url>
</urlset>
`);
fs.writeFileSync('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${SITE}sitemap.xml\n`);
console.log('OK llms.txt, sitemap.xml, robots.txt');
