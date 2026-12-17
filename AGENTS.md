# AGENTS.md

Landing page for Rozhraní 2027 (Court of Moravia serious-games conference, Brno, 10. 6. 2027). Production domain: `rozhrani.org`.

## Stack and layout
- Plain HTML, CSS and JS. No TypeScript, no Tailwind. One dev-only dependency (`jsdom`) for the prerender step.
- `index.html` is the source of the page frame (topbar, bottombar, rails, modal, lightbox). `app.js` renders every section from `content.json`. `styles.css` holds all styles.
- Two real pages: `index.html` and `informace.html` (contact, FAQ, GDPR). **`informace.html` is generated from `index.html` by `build.mjs`. Never edit it by hand.**
- All copy lives in `content.json`. Text is inserted with `textContent` through the `h()` helper, never with `innerHTML`. Minimal markup in info texts: `**bold**` and `[text](url)`.

## Build (prerender)
- `npm install`, then `npm run build` (runs `node build.mjs`) after every change to `content.json`, `app.js` or the frame in `index.html`.
- It runs `app.js` in jsdom and writes the rendered HTML between the `<!--p:id-->…<!--/p:id-->` markers, so crawlers and LLM bots see the full content without JavaScript. In the browser `app.js` clears those containers and renders them again (events, today's date).
- It also generates the meta tags (between `<!--meta:start-->` and `<!--meta:end-->`), JSON-LD (Event, FAQPage), `llms.txt`, `sitemap.xml` and `robots.txt`. Edit facts in `content.json` or in `build.mjs`, not in the generated output.
- The site URL is the constant `SITE` in `build.mjs`.
- Assets live in `assets/`: `rzhr27-og-image.jpg` (1200×630), `rzhr27-favicon.svg`, `rzhr27-favicon-96x96.png`, `rzhr27-hero.webp`, `badge.svg`, gallery photos.

## Run and test locally
- `python3 -m http.server 8000`, then open `http://localhost:8000/`.
- Ticket waves and the hero buttons depend on today's date. Test them with `?today=YYYY-MM-DD`, for example `?today=2027-06-11`. Remove this override (`todayOverride` in `app.js`) before launch.

## Design rules
- Accent colour is teal. Red must never appear anywhere.
- Body text is 16px at minimum. The frame (topbar, bottombar, corner cells, side rails) follows com-design.md.
- Check mobile (below 860px) as well as desktop.

## Analytics (Google Analytics 4)
- GA4 runs only on `https://rozhrani.org` and `https://www.rozhrani.org`, with a valid `analytics.gaId` in `content.json` (`G-XXXXXXXXXX)) and after the visitor accepts. The cookie bar appears on the first visit to a production site with a valid ID and on non-production sites regardless of the ID. The choice is stored in `localStorage` as `rzhr27-cookies`. The footer link “Cookies” reopens the bar so it can be changed or withdrawn.
- Events (all go through `track()` in `app.js`, only with consent, never with names, e-mails or other form values):
  - `cta_click` {cta, location}: any button with `data-open` (hero, topbar, tickets).
  - `section_view` {section}: once per visit when a section crosses the middle of the viewport.
  - `link_click` {link_url, link_domain, link_text, location}: external links. `contact_click` {method, location}: mailto and tel links.
  - `gallery_open` {index}, `playground_signup_click` {event_id, event_title}.
  - Checkout funnel: `begin_checkout` → `checkout_step` {step: 2} → `add_payment_info` → `registration_complete`. Abandonment: `checkout_abandon` {step, last_field}. Validation: `form_error` {form, step, fields}.
  - Interest form: `interest_open` → `interest_submit`; `interest_abandon` {step, last_field}.
  - `js_error` {message, source}, at most 5 per visit.
- `add_payment_info` also carries `invoice` (`none`|`person`|`company`) and `proforma` (bool), never the billing values themselves.
- `registration_complete` is a stand-in. When a real payment gateway exists, replace it with the standard `purchase` event with `transaction_id`.
- Register these custom dimensions (event scope) in GA admin: `cta`, `location`, `section`, `link_domain`, `step`, `last_field`, `form`, `fields`, `payment_type`, `wave`, `event_id`. Mark `registration_complete` and `interest_submit` as key events.

## Billing (checkout step 2)

- Registration drafts are saved per ticket in `localStorage` as `rzhr27-registration-<ticket id>`, including the current step and submission result. Returning from an error preserves the draft. Successful submissions reopen the confirmation, where “Nová objednávka” starts a blank order for the same ticket with a new request ID; pending or uncertain results remain protected against duplicate submission. Run `npm test` for registration flow checks with mocked API responses.
- All texts and settings live in `content.json` → `billing`: `requiredAbove` (billing data required when the order total is above it, 9 999,99 = from 10 000 Kč), `aresUrl`, labels.
- Below the limit billing is optional: the visitor opens it with “Objednávám na firmu” or “Potřebuji fakturu předem” (opt-in, default off). Above it the form is always open; without the company box it asks for name and address only.
- Company mode: IČO first, checked locally (mod 11), then ARES is called straight from the browser and fills name, DIČ and address (editable). If ARES fails or the IČO is foreign, the visitor fills it in by hand; nothing blocks. If ARES ever lacks CORS headers, point `aresUrl` at a Cloudflare Worker proxy that returns the same JSON.
- API payload uses `request_id`, `event_id`, `price_variant_id`, `order_source`, `customer`, `billing`, `participants`, `coupon_code`, `consent_terms`, `consent_marketing`, `order_note`, plus `consent_recording` for the separate recording consent. Marketing stays `null` because the checkout has no marketing opt-in.
- API event and source are configured under `registration.eventId` / `registration.orderSource`. Each ticket has `priceVariantId`; values `00000000001` through `00000000004` are placeholders to replace before live registrations.
- `customer` is the first participant. Each participant has an `addition_info` object containing `nickname`, `company`, `position`, `diet`. `diet` is a comma-separated string of selected labels, with custom text included as `Jiné: <text>`; no separate `diet_other` field is sent. Every participant must supply a valid e-mail. The checkout does not collect phones; API phone fields are `null`. Both required consents appear on step 2 and persist with the draft.
- Without billing details, billing is `{ "billing_type": "anonymous", "billing_preinvoice": false }`. Otherwise it uses `billing_type`, `billing_name`, `billing_company_id`, `billing_vat_id`, `billing_street`, `billing_city`, `billing_postal_code`, `billing_country`, `billing_preinvoice`. `billing_country` contains the country entered in the form without code conversion.
- The persisted request UUID is reused for identical payloads, including retries and reloads. Changing the payload creates a new UUID. Pending, uncertain or successful submissions retain their existing duplicate-submission protection.
- `REGISTRATION_BUSY` automatically retries up to three times after 3 seconds each, reusing the exact JSON body and request UUID. Processing stays visible throughout; success or any other error stops automatic retries.
- We are not VAT payers, so prices are final (`billing.vatNote`).

## Privacy
- Do not put secrets, API tokens or internal data (budgets, capacities, owners) into this repo or the page.

## Still open
- Event coordinator contact (Filip Gábor): phone and e-mail are placeholders.
- Venue, ticket wave dates and prices are not final.
- Ticket registrations POST JSON to `registration.url` in `content.json`. The interest form does not send data yet.
- The GDPR text still describes Webflow and Monday.com as the platforms.
- Tickets (`content.json` → `tickets.items`): `id`, `name`, `price`, `from`/`to`/`end` (ISO dates; no `from` = on sale already, after `to`/`end` = past), `text`, optional `more` {label,text} (collapsible `<details>` in the box), `tone: "violet"` (patron, `--violet-l`), `primary: true` (ticket used by hero/top-bar buy buttons; first on-sale primary wins). Boxes in sale have a buy button with `data-ticket`; upcoming boxes are grey-d without a button; past ones are struck through. Solidární "limit 20" is text only (no counter).
- Build base URL: `SITE=https://kws-com.github.io/web-rozhrani-2027/ npm run build` for test deploys (canonical, og:image, JSON-LD, sitemap, llms.txt follow it); plain `npm run build` = production (`https://rozhrani.org/`). Always rebuild without `SITE` before launch.
