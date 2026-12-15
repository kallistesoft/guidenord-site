// The founding-guide invite page (/guide/?k=<key>, /en/guide/?k=<key>): the guide checks their contact details and
// prepares their offers without an account, through the invite Cloud Functions (guidenord-android functions/). The
// offer form mirrors the app's editor: the same 5 steps, fields, rules, help and errors (feature/becomeguide).
//   ?env=dev       the dev Firebase project (guidehunter-dev)
//   ?emulator=1    on localhost only: the local Functions emulator (port 5001, or ?emulatorPort=; ?project=demo-x)
// Words and species come from the page (tools/copy.mjs INVITE, SPECIES) as JSON in #guide-data.

const FIREBASE = 'https://www.gstatic.com/firebasejs/13.1.0';
const REGION = 'northamerica-northeast1';
// Public web configs (from each project's /__/firebase/init.json).
const CONFIGS = {
  prod: {
    apiKey: 'AIzaSyD3V7Gr85LxKRIBE99tSvPJJc9WS7F9L30', appId: '1:478199351321:web:9e6a5793183ead16c58288',
    authDomain: 'guidehunter-55e70.firebaseapp.com', messagingSenderId: '478199351321', projectId: 'guidehunter-55e70',
    storageBucket: 'guidehunter-55e70.firebasestorage.app',
  },
  dev: {
    apiKey: 'AIzaSyBluuHi752I2AAZHEOerC2v1CsjZte_hRM', appId: '1:274764916601:web:f947160a612594af48b1a8',
    authDomain: 'guidehunter-dev.firebaseapp.com', messagingSenderId: '274764916601', projectId: 'guidehunter-dev',
    storageBucket: 'guidehunter-dev.firebasestorage.app',
  },
};
// Leaflet, pinned, with its integrity hashes; the map tiles are OpenStreetMap's.
const LEAFLET = {
  js: ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.js', 'sha384-cxOPjt7s7Iz04uaHJceBmS+qpjv2JkIHNVcuOrM+YHwZOmJGBXI00mdUXEq65HTH'],
  css: ['https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.css', 'sha384-sHL9NAb7lN7rfvG5lfHpm643Xkcjzp4jFvuavGOndn6pjVqS6ny56CAt3nsEVT4H'],
};

// The app's limits (core/model OfferDraft, TripLength) and the invite functions' (photos, offers).
const MIN_DESCRIPTION = 30;
const MAX_TITLE = 100;
const MAX_DESCRIPTION = 2000;
const MAX_REGION = 200;
const MAX_DEPARTURES = 60;
const MAX_DAYS = 60;
const MAX_PHOTOS = 6;
const PHOTO_SIDE = 1600;
const PHOTO_QUALITY = 0.82;
const LENGTHS = ['HALF_DAY', 1, 2, 3, 7];
const STEPS = 5;
const FIELD_STEP = { title: 0, description: 0, activity: 0, species: 1, region: 2, location: 2, duration: 3, dates: 3, price: 4 };

const DATA = JSON.parse(document.getElementById('guide-data').textContent);
const T = DATA.t;
const params = new URLSearchParams(location.search);
const KEY = (params.get('k') || '').trim();
const LOCAL = ['localhost', '127.0.0.1'].includes(location.hostname);
const EMULATOR = LOCAL && params.get('emulator') === '1';
const BASE_CONFIG = params.get('env') === 'dev' ? CONFIGS.dev : CONFIGS.prod;
// Under the emulator, ?project= names the emulator's project (for example demo-guidenord).
const CONFIG = EMULATOR && params.get('project') ? { ...BASE_CONFIG, projectId: params.get('project') } : BASE_CONFIG;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const view = $('#g-view');
const h1 = $('#g-h1');
const eyebrow = $('.g-eyebrow');

// ---------------------------------------------------------------------------------------------------------------
// Text

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (s, vars = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
// Escaped, with **bold** and the contact address as a link.
const md = (s, vars) => esc(fmt(s, vars))
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replaceAll(esc(DATA.contact), `<a href="mailto:${DATA.contact}">${DATA.contact}</a>`);
const plural = (one, other, count, vars = {}) => fmt(count === 1 ? one : other, { count, ...vars });

const speciesById = Object.fromEntries(DATA.species.map((s) => [s.id, s]));

function tripLength(length) {
  if (length === 'HALF_DAY') return T.when.halfDay;
  if (length % 7 === 0) return plural(T.when.week, T.when.weeks, length / 7);
  return plural(T.when.day, T.when.daysN, length);
}

const dayFormat = new Intl.DateTimeFormat(DATA.locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const monthFormat = new Intl.DateTimeFormat(DATA.locale, { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdayFormat = new Intl.DateTimeFormat(DATA.locale, { weekday: 'narrow', timeZone: 'UTC' });
const utc = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d); };
const isoOf = (y, m, d) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const todayIso = () => { const n = new Date(); return isoOf(n.getFullYear(), n.getMonth(), n.getDate()); };
const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function departureText(dep) {
  const [date, slot] = dep.split('/');
  const day = dayFormat.format(utc(date));
  return slot === 'AM' ? fmt(T.when.morningOf, { date: day }) : slot === 'PM' ? fmt(T.when.afternoonOf, { date: day }) : day;
}

// ---------------------------------------------------------------------------------------------------------------
// Backend: the invite callables, through the Firebase JS SDK (loaded on first use).

let functions;
async function call(name, data = {}) {
  functions ??= (async () => {
    const [{ initializeApp }, sdk] = await Promise.all([import(`${FIREBASE}/firebase-app.js`), import(`${FIREBASE}/firebase-functions.js`)]);
    const fns = sdk.getFunctions(initializeApp(CONFIG), REGION);
    if (EMULATOR) sdk.connectFunctionsEmulator(fns, location.hostname, Number(params.get('emulatorPort')) || 5001);
    return { fns, sdk };
  })().catch((e) => { functions = undefined; throw e; });
  const { fns, sdk } = await functions;
  const result = await sdk.httpsCallable(fns, name, { timeout: 60_000 })({ key: KEY, ...data });
  return result.data;
}
const code = (e) => String(e?.code ?? '').replace(/^functions\//, '');
// An invalid or claimed invite ends the page whatever the call; true when it did.
function fatal(e) {
  if (code(e) === 'not-found') { showError('invalid'); return true; }
  if (code(e) === 'failed-precondition' && /claimed/.test(e?.message ?? '')) { showError('claimed', e?.details?.email); return true; }
  return false;
}

// 20 letters and digits from crypto (the offer and photo ids), without modulo bias.
function newId(length = 20) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  while (id.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) if (b < 248 && id.length < length) id += abc[b % 62];
  }
  return id;
}

// ---------------------------------------------------------------------------------------------------------------
// State

let invite = null; // { name, company, email, phone, website }
let offers = [];
let flash = null; // a one-time message on the landing
let contact = null; // the contact form while open: { name, company, phone, website, errors, busy, failed }
let ed = null; // the editor while open (see openEditor)

// The FR/EN link keeps the invite (and env/emulator) in the other language.
for (const a of $$('.lang')) a.href = a.getAttribute('href') + location.search;

// ---------------------------------------------------------------------------------------------------------------
// Landing

async function load() {
  view.innerHTML = `<p class="g-muted g-loading">${esc(T.loading)}</p>`;
  if (!/^[A-Za-z0-9]{10,64}$/.test(KEY)) return showError('invalid');
  try {
    const data = await call('inviteLoad');
    invite = data.invite;
    offers = data.offers ?? [];
    showLanding();
  } catch (e) {
    if (!fatal(e)) showError('network');
  }
}

function showError(kind, email) {
  ed = null;
  eyebrow.hidden = true;
  h1.textContent = T.eyebrow;
  const text = kind === 'invalid' ? md(T.invalid) : kind === 'claimed' ? md(email ? T.claimed : T.claimedNoEmail, { email: esc(email ?? '') }) : md(T.network);
  view.innerHTML = `<div class="g-card g-message g-message-${kind}"><p>${text}</p>${kind === 'network' ? `<button class="btn btn-primary" type="button" id="g-retry">${esc(T.retry)}</button>` : ''}</div>`;
  $('#g-retry')?.addEventListener('click', load);
}

function badge(o) {
  const s = T.status;
  switch (o.status) {
    case 'PUBLISHED': return o.live ? ['live', s.live] : ['off', s.off];
    case 'REFUSED': return o.live ? ['refused', s.changesRefused, o.reviewNote, s.changesRefusedHelp] : ['refused', s.refused, o.reviewNote, s.refusedHelp];
    case 'REMOVED': return ['refused', s.removed, o.reviewNote, s.refusedHelp];
    default: return o.live ? ['live', s.livePending] : ['wait', s.pending];
  }
}

function thumb(o) {
  const kind = o.activity === 'FISH' ? 'fish' : 'hunt';
  return o.photos?.[0]
    ? `<img class="g-thumb" src="${esc(o.photos[0])}" alt="" loading="lazy">`
    : `<span class="g-thumb g-thumb-${kind}" aria-hidden="true"><span class="dot dot-${kind}"></span></span>`;
}

function showLanding() {
  ed = null;
  eyebrow.hidden = false;
  h1.textContent = invite.name ? fmt(T.hello, { name: invite.name }) : T.helloNoName;
  const c = T.contact;
  const row = (label, value) => `<dt>${esc(label)}</dt><dd>${value ? esc(value) : '—'}</dd>`;
  const card = contact ? contactForm() : `<div class="g-card g-contact">
  <dl class="g-kv">${row(c.name, invite.name)}${row(c.company, invite.company)}${row(c.email, invite.email)}${row(c.website, invite.website)}${row(c.phone, invite.phone)}</dl>
  <button class="g-link" type="button" id="g-edit-contact">${esc(c.edit)}</button>
</div>`;
  const list = offers.length ? `<ul class="g-offers">${offers.map((o) => {
    const [kind, label, note, help] = badge(o);
    const meta = [o.activity === 'FISH' ? T.what.fish : o.activity === 'HUNT' ? T.what.hunt : '', o.region].filter(Boolean).join(' · ');
    return `<li><button class="g-card g-offer" type="button" data-offer="${esc(o.id)}">${thumb(o)}<span class="g-offer-text">
      <span class="g-offer-title">${esc(o.title)}</span>
      ${meta ? `<span class="g-offer-meta">${esc(meta)}</span>` : ''}
      <span class="g-badge g-badge-${kind}">${esc(label)}</span>
      ${note || help ? `<span class="g-offer-note">${note ? esc(note) + ' ' : ''}${help ? esc(help) : ''}</span>` : ''}
    </span></button></li>`;
  }).join('')}</ul>` : `<p class="g-muted">${esc(T.noOffers)}</p>`;
  view.innerHTML = `${flash ? `<p class="g-flash" role="status">${esc(flash)}</p>` : ''}
<p class="g-intro">${esc(T.intro)}</p>
${card}
<h2 class="g-h2">${esc(T.offersHeading)}</h2>
${list}
<button class="btn btn-primary g-wide" type="button" id="g-add">+ ${esc(T.addOffer)}</button>
<p class="g-note">${md(T.appNote, { email: esc(invite.email) })}</p>`;
  $('#g-edit-contact')?.addEventListener('click', () => {
    flash = null;
    contact = { name: invite.name ?? '', company: invite.company ?? '', phone: invite.phone ?? '', website: invite.website ?? '', errors: {} };
    showLanding();
    $('#c-name')?.focus();
  });
  if (contact) wireContact();
  $('#g-add').addEventListener('click', () => openEditor(null));
  for (const b of $$('[data-offer]')) b.addEventListener('click', () => openEditor(offers.find((o) => o.id === b.dataset.offer)));
}

// ---------------------------------------------------------------------------------------------------------------
// Contact details: the email is fixed (the app finds the offers by it), the rest is editable.

function contactForm() {
  const c = T.contact;
  const f = contact;
  const field = (id, label, value, type, err, extra = '') => `<div class="g-field">
  <label for="c-${id}">${esc(label)}</label>
  <input id="c-${id}" name="${id}" type="${type}" value="${esc(value)}" ${extra} ${err ? `aria-invalid="true" aria-describedby="c-${id}-err"` : ''}>
  ${err ? `<p class="g-error" id="c-${id}-err">${esc(err)}</p>` : ''}
</div>`;
  return `<form class="g-card g-contact-form" id="g-contact" novalidate>
  ${field('name', c.nameField, f.name, 'text', f.errors.name, 'autocomplete="name" maxlength="200" required')}
  ${field('company', c.companyField, f.company, 'text', null, 'autocomplete="organization" maxlength="200"')}
  <div class="g-field"><label for="c-email">${esc(c.email)}</label><input id="c-email" type="email" value="${esc(invite.email)}" readonly aria-describedby="c-email-help"><p class="g-help" id="c-email-help">${md(c.emailLocked)}</p></div>
  ${field('phone', c.phoneField, f.phone, 'tel', f.errors.phone, 'autocomplete="tel" maxlength="30"')}
  ${field('website', c.websiteField, f.website, 'url', f.errors.website, 'autocomplete="url" maxlength="200" inputmode="url"')}
  ${f.failed ? `<p class="g-error" role="alert">${esc(c.failed)}</p>` : ''}
  <div class="g-row">
    <button class="btn btn-ghost" type="button" id="c-cancel">${esc(c.cancel)}</button>
    <button class="btn btn-primary" type="submit" ${f.busy ? 'disabled' : ''}>${esc(f.busy ? c.saving : c.save)}</button>
  </div>
</form>`;
}

function wireContact() {
  const form = $('#g-contact');
  for (const input of $$('input[name]', form)) input.addEventListener('input', () => { contact[input.name] = input.value; });
  $('#c-cancel').addEventListener('click', () => { contact = null; showLanding(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = contact;
    const errors = {};
    if (!f.name.trim()) errors.name = T.contact.errorName;
    const digits = f.phone.replace(/\D/g, '');
    if (f.phone.trim() && (!/^[0-9 +().-]+$/.test(f.phone.trim()) || digits.length < 7 || digits.length > 15)) errors.phone = T.contact.errorPhone;
    if (f.website.trim() && !/^(https?:\/\/)?[^\s/.]+(\.[^\s/.]+)+(\/\S*)?$/i.test(f.website.trim())) errors.website = T.contact.errorWebsite;
    f.errors = errors;
    f.failed = false;
    if (Object.keys(errors).length) {
      showLanding();
      $(`#c-${Object.keys(errors)[0]}`)?.focus();
      return;
    }
    f.busy = true;
    showLanding();
    const values = { name: f.name.trim(), company: f.company.trim(), phone: f.phone.trim(), website: f.website.trim() };
    try {
      await call('inviteSaveContact', values);
      Object.assign(invite, values);
      contact = null;
      flash = T.contact.saved;
      showLanding();
    } catch (err) {
      if (fatal(err)) return;
      f.busy = false;
      f.failed = true;
      showLanding();
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Offer editor: a new offer starts on step 1, an existing one on the summary (like the app).

function draftOf(o) {
  return {
    id: o?.id ?? newId(),
    title: o?.title ?? '',
    description: o?.description ?? '',
    // 'BOTH' only on older offers: it has to become hunting or fishing.
    activity: ['HUNT', 'FISH'].includes(o?.activity) ? o.activity : null,
    species: (o?.species ?? []).filter((id) => speciesById[id]),
    region: o?.region ?? '',
    lat: typeof o?.lat === 'number' ? o.lat : null,
    lng: typeof o?.lng === 'number' ? o.lng : null,
    priceFrom: o?.priceFrom ? String(o.priceFrom) : '',
    tripLength: o?.tripLength === 'HALF_DAY' || Number.isInteger(o?.tripLength) ? o.tripLength : null,
    departures: [...(o?.departures ?? [])].sort(),
    everyYear: !!o?.everyYear,
    photos: [...(o?.photos ?? [])],
  };
}

function openEditor(offer) {
  flash = null;
  const draft = draftOf(offer);
  const first = draft.departures[0]?.slice(0, 10) ?? todayIso();
  ed = {
    draft,
    isNew: !offer,
    live: !!offer?.live,
    step: offer ? 4 : 0,
    returnToReview: false,
    shown: new Set(), // the steps the guide tried to leave: their errors show
    other: Number.isInteger(draft.tripLength) && !LENGTHS.includes(draft.tripLength),
    slots: new Set(['AM']),
    month: [Number(first.slice(0, 4)), Number(first.slice(5, 7)) - 1],
    send: 'idle',
    uploading: 0,
    photoError: null,
    sessionUploads: new Set(), // uploaded while editing, not saved yet: deleted if the guide leaves
    pendingRemovals: [], // saved photos removed: the next save drops their files
    confirm: null, // 'delete' | 'leave'
    serverField: null, // a field the functions refused
    deleting: false,
    deleteFailed: false,
    dirty: false,
    location: null, // 'failed' | 'denied' | 'map'
    coords: false,
  };
  history.pushState({ guide: 'editor' }, '');
  renderEditor();
}

function errorsOf(d) {
  const e = new Set();
  if (!d.title.trim()) e.add('title');
  if (d.description.trim().length < MIN_DESCRIPTION) e.add('description');
  if (!d.activity) e.add('activity');
  if (!d.species.length || (d.activity && d.species.some((id) => speciesById[id].d !== d.activity))) e.add('species');
  if (!d.region.trim()) e.add('region');
  if (d.lat == null || d.lng == null) e.add('location');
  const len = d.tripLength;
  if (len == null || (len !== 'HALF_DAY' && !(len >= 1 && len <= MAX_DAYS))) e.add('duration');
  const half = len === 'HALF_DAY';
  if (d.departures.length > MAX_DEPARTURES || new Set(d.departures).size !== d.departures.length
    || d.departures.some((x) => x.includes('/') !== half)) e.add('dates');
  if (d.priceFrom.trim() && !(Number(d.priceFrom) > 0 && Number(d.priceFrom) <= 999999)) e.add('price');
  return e;
}
const stepErrors = (step) => [...errorsOf(ed.draft)].filter((f) => FIELD_STEP[f] === step);
// The errors on screen: the fields of the steps the guide tried to leave, kept up to date as they type.
// Plus a field the functions refused (invalid-argument names it), until the guide changes something.
const shownErrors = () => new Set([...errorsOf(ed.draft)].filter((f) => ed.shown.has(FIELD_STEP[f])).concat(ed.serverField ? [ed.serverField] : []));

// The functions' invalid-argument message is the field's name: the form's field it belongs to.
const SERVER_FIELDS = {
  title: 'title', description: 'description', activity: 'activity', species: 'species', region: 'region',
  lat: 'location', lng: 'location', priceFrom: 'price', tripLength: 'duration', departures: 'dates', everyYear: 'dates',
};

function errorText(field) {
  switch (field) {
    case 'title': return T.what.errorTitle;
    case 'description': return fmt(T.what.errorDescription, { min: MIN_DESCRIPTION });
    case 'activity': return T.what.errorActivity;
    case 'species': return T.species.error;
    case 'region': return T.where.errorRegion;
    case 'location': return T.where.errorLocation;
    case 'duration': return fmt(T.when.errorDuration, { max: MAX_DAYS });
    case 'dates': return fmt(T.when.errorDates, { max: MAX_DEPARTURES });
    case 'price': return T.review.errorPrice;
  }
  return '';
}

// Each field's error slot: <p class="g-error" data-error="title">, filled or emptied without redrawing the step.
function refreshErrors() {
  const shown = shownErrors();
  for (const p of $$('[data-error]', view)) {
    const on = shown.has(p.dataset.error);
    p.textContent = on ? errorText(p.dataset.error) : '';
    p.hidden = !on;
    for (const input of $$(`[data-field="${p.dataset.error}"]`, view)) input.toggleAttribute('aria-invalid', on);
  }
}
const errorSlot = (field) => `<p class="g-error" data-error="${field}" id="err-${field}" hidden></p>`;

function edit(change, { redraw = false } = {}) {
  change(ed.draft);
  ed.dirty = true;
  ed.serverField = null;
  if (redraw) renderEditor({ keepFocus: true });
  else refreshErrors();
}

function renderEditor({ keepFocus = false, focusStep = false } = {}) {
  if (ed.step !== 2) destroyMap();
  const focused = keepFocus ? document.activeElement?.dataset?.focus : null;
  eyebrow.hidden = true;
  h1.textContent = ed.isNew ? T.editor.newTitle : T.editor.editTitle;
  const e = T.editor;
  const last = ed.step === STEPS - 1;
  const backLabel = ed.returnToReview ? e.back : e.back;
  const canBack = ed.returnToReview || (ed.step > 0 && !(ed.step === 4 && !ed.isNew));
  view.innerHTML = `<div class="g-editor">
  <button class="icon-btn g-close" type="button" id="g-close" aria-label="${esc(e.close)}"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
  <div class="g-progress" aria-hidden="true">${Array.from({ length: STEPS }, (_, i) => `<i class="${i <= ed.step ? 'on' : ''}"></i>`).join('')}</div>
  <p class="g-step" id="g-step" tabindex="-1">${esc(fmt(e.stepOf, { n: ed.step + 1, total: STEPS }))} · ${esc(e.steps[ed.step])}</p>
  <div class="g-step-body">${[stepWhat, stepSpecies, stepWhere, stepWhen, stepReview][ed.step]()}</div>
  ${ed.confirm ? confirmPanel() : ''}
  <div class="g-actions" ${ed.confirm ? 'hidden' : ''}>
    ${canBack ? `<button class="btn btn-ghost" type="button" id="g-back">${esc(backLabel)}</button>` : ''}
    <button class="btn btn-primary" type="button" id="g-next" ${ed.send === 'sending' || ed.uploading ? 'disabled' : ''}>${esc(last ? (ed.send === 'sending' ? T.review.sending : T.review.send) : e.next)}</button>
  </div>
</div>`;
  $('#g-close').addEventListener('click', () => closeEditor());
  $('#g-back')?.addEventListener('click', back);
  $('#g-next').addEventListener('click', next);
  [wireWhat, wireSpecies, wireWhere, wireWhen, wireReview][ed.step]();
  if (ed.confirm) wireConfirm();
  refreshErrors();
  if (focused) $(`[data-focus="${CSS.escape(focused)}"]`, view)?.focus();
  if (focusStep) { scrollTo({ top: 0 }); $('#g-step').focus({ preventScroll: true }); }
}

function setStep(step, returnToReview = false) {
  ed.step = step;
  ed.returnToReview = returnToReview;
  ed.confirm = null;
  renderEditor({ focusStep: true });
}

function next() {
  if (ed.step === STEPS - 1) return send();
  if (stepErrors(ed.step).length) {
    ed.shown.add(ed.step);
    refreshErrors();
    $('[aria-invalid]', view)?.focus();
    return;
  }
  setStep(ed.returnToReview ? STEPS - 1 : ed.step + 1);
}

function back() {
  if (ed.returnToReview) return setStep(STEPS - 1);
  if (ed.step === 0 || (ed.step === STEPS - 1 && !ed.isNew)) return closeEditor();
  setStep(ed.step - 1);
}

// The browser's Back button works like the form's Back, and closes the editor from its first screen.
let leavingByScript = false;
addEventListener('popstate', () => {
  if (leavingByScript) { leavingByScript = false; return; }
  if (!ed) return;
  if (ed.returnToReview || (ed.step > 0 && !(ed.step === STEPS - 1 && !ed.isNew))) {
    history.pushState({ guide: 'editor' }, '');
    back();
  } else if (ed.dirty) {
    history.pushState({ guide: 'editor' }, '');
    ed.confirm = 'leave';
    renderEditor();
  } else {
    discardUploads();
    showLanding();
  }
});

function closeEditor({ force = false } = {}) {
  if (!force && ed.dirty) { ed.confirm = 'leave'; renderEditor(); $('#g-confirm-yes')?.focus(); return; }
  discardUploads();
  ed = null;
  if (history.state?.guide === 'editor') { leavingByScript = true; history.back(); }
  showLanding();
  scrollTo({ top: 0 });
}

// Photos uploaded during an edit that's dropped: nothing refers to them.
function discardUploads() {
  for (const url of ed?.sessionUploads ?? []) call('inviteDeletePhoto', { offerId: ed.draft.id, url }).catch(() => {});
}

function confirmPanel() {
  const r = T.remove;
  const e = T.editor;
  const [title, body, yes, no] = ed.confirm === 'delete'
    ? [r.title, ed.live ? r.liveBody : r.body, ed.deleting ? r.deleting : r.confirm, r.cancel]
    : [e.leaveTitle, e.leaveBody, e.leave, e.stay];
  return `<div class="g-confirm" role="alertdialog" aria-labelledby="g-confirm-title" aria-describedby="g-confirm-body">
  <p class="g-confirm-title" id="g-confirm-title">${esc(title)}</p>
  <p id="g-confirm-body">${esc(body)}</p>
  ${ed.deleteFailed && ed.confirm === 'delete' ? `<p class="g-error" role="alert">${esc(r.failed)}</p>` : ''}
  <div class="g-row">
    <button class="btn btn-ghost" type="button" id="g-confirm-no">${esc(no)}</button>
    <button class="btn btn-danger" type="button" id="g-confirm-yes" ${ed.deleting ? 'disabled' : ''}>${esc(yes)}</button>
  </div>
</div>`;
}

function wireConfirm() {
  $('#g-confirm-no').addEventListener('click', () => { ed.confirm = null; ed.deleteFailed = false; renderEditor(); });
  $('#g-confirm-yes').addEventListener('click', async () => {
    if (ed.confirm === 'leave') return closeEditor({ force: true });
    ed.deleting = true;
    ed.deleteFailed = false;
    renderEditor();
    try {
      await call('inviteDeleteOffer', { offerId: ed.draft.id });
      offers = offers.filter((o) => o.id !== ed.draft.id);
      ed.sessionUploads.clear();
      flash = T.deleted;
      closeEditor({ force: true });
      refreshOffers();
    } catch (err) {
      if (fatal(err)) return;
      ed.deleting = false;
      ed.deleteFailed = true;
      renderEditor();
    }
  });
}

// Reads the offers again (their status), quietly.
async function refreshOffers() {
  try {
    const data = await call('inviteLoad');
    invite = data.invite;
    offers = data.offers ?? [];
    if (!ed) showLanding();
  } catch (e) {
    fatal(e);
  }
}

// ---- Step 1: the trip --------------------------------------------------------------------------------------

function stepWhat() {
  const d = ed.draft;
  const w = T.what;
  const seg = (value, label) => `<button type="button" class="g-seg-btn g-seg-${value.toLowerCase()}" data-activity="${value}" data-focus="act-${value}" aria-pressed="${d.activity === value}">${esc(label)}</button>`;
  return `<div class="g-field" role="group" aria-labelledby="l-activity">
  <p class="g-label" id="l-activity">${esc(w.activity)}</p>
  <div class="g-seg" data-field="activity">${seg('HUNT', w.hunt)}${seg('FISH', w.fish)}</div>
  <p class="g-help">${esc(w.activityHelp)}</p>
  ${errorSlot('activity')}
</div>
<div class="g-field">
  <label for="f-title">${esc(w.title)}</label>
  <input id="f-title" data-field="title" type="text" maxlength="${MAX_TITLE}" value="${esc(d.title)}" aria-describedby="h-title err-title">
  <p class="g-help" id="h-title">${esc(w.titleHelp)}</p>
  ${errorSlot('title')}
</div>
<div class="g-field">
  <label for="f-description">${esc(w.description)}</label>
  <textarea id="f-description" data-field="description" rows="6" maxlength="${MAX_DESCRIPTION}" aria-describedby="h-description err-description">${esc(d.description)}</textarea>
  <p class="g-help g-help-row" id="h-description"><span>${esc(fmt(w.descriptionHelp, { min: MIN_DESCRIPTION }))}</span><span class="g-count" id="c-description">${d.description.trim().length}/${MIN_DESCRIPTION}</span></p>
  ${errorSlot('description')}
</div>`;
}

function wireWhat() {
  for (const b of $$('[data-activity]', view)) {
    b.addEventListener('click', () => edit((d) => {
      d.activity = b.dataset.activity;
      // Species the new type doesn't cover are dropped (a fishing guide can't offer moose).
      d.species = d.species.filter((id) => speciesById[id].d === d.activity);
    }, { redraw: true }));
  }
  $('#f-title').addEventListener('input', (e) => edit((d) => { d.title = e.target.value; }));
  $('#f-description').addEventListener('input', (e) => {
    edit((d) => { d.description = e.target.value; });
    const n = e.target.value.trim().length;
    $('#c-description').textContent = n >= MIN_DESCRIPTION ? String(n) : `${n}/${MIN_DESCRIPTION}`;
  });
}

// ---- Step 2: species ---------------------------------------------------------------------------------------

function stepSpecies() {
  const d = ed.draft;
  const list = DATA.species.filter((s) => s.d === d.activity);
  return `<div class="g-field" role="group" aria-labelledby="l-species">
  <p class="g-label" id="l-species">${esc(T.species.label)}</p>
  ${d.activity ? `<div class="g-chips" data-field="species">${list.map((s) => `<button type="button" class="g-chip" data-species="${s.id}" data-focus="sp-${s.id}" aria-pressed="${d.species.includes(s.id)}">${esc(s.name)}</button>`).join('')}</div>`
    : `<p class="g-help">${esc(T.species.help)}</p>`}
  ${errorSlot('species')}
</div>`;
}

function wireSpecies() {
  for (const b of $$('[data-species]', view)) {
    b.addEventListener('click', () => edit((d) => {
      const id = b.dataset.species;
      d.species = d.species.includes(id) ? d.species.filter((x) => x !== id) : [...d.species, id];
      // The app's order (core/model Species).
      d.species.sort((a, c) => DATA.species.indexOf(speciesById[a]) - DATA.species.indexOf(speciesById[c]));
    }, { redraw: true }));
  }
}

// ---- Step 3: where -----------------------------------------------------------------------------------------

function stepWhere() {
  const d = ed.draft;
  const w = T.where;
  return `<div class="g-field">
  <label for="f-region">${esc(w.region)}</label>
  <input id="f-region" data-field="region" type="text" maxlength="${MAX_REGION}" value="${esc(d.region)}" aria-describedby="err-region" autocomplete="off">
  ${errorSlot('region')}
</div>
<div class="g-field">
  <p class="g-label">${esc(w.location)}</p>
  <div class="g-map" id="g-map" data-field="location" role="application" aria-label="${esc(w.location)}"></div>
  <p class="g-help" id="g-pin-note">${esc(d.lat == null ? w.help : w.set)}</p>
  <div class="g-row">
    <button class="btn btn-ghost btn-sm" type="button" id="g-locate">${esc(w.useMyLocation)}</button>
    <button class="btn btn-ghost btn-sm" type="button" id="g-coords-open" aria-expanded="${ed.coords}">${esc(w.typeCoordinates)}</button>
  </div>
  <p class="g-error" id="g-loc-msg" ${ed.location ? '' : 'hidden'}>${esc(ed.location === 'denied' ? w.locationDenied : ed.location === 'map' ? w.mapFailed : ed.location === 'failed' ? w.locationFailed : '')}</p>
  <div id="g-coords">${ed.coords ? coordsForm() : ''}</div>
  ${errorSlot('location')}
</div>`;
}

function coordsForm() {
  const w = T.where;
  const d = ed.draft;
  return `<form class="g-card g-coords" id="g-coords-form" novalidate>
  <p class="g-help">${esc(w.coordinatesHelp)}</p>
  <div class="g-row g-row-fields">
    <div class="g-field"><label for="f-lat">${esc(w.latitude)}</label><input id="f-lat" inputmode="decimal" value="${d.lat ?? ''}" autocomplete="off"></div>
    <div class="g-field"><label for="f-lng">${esc(w.longitude)}</label><input id="f-lng" inputmode="decimal" value="${d.lng ?? ''}" autocomplete="off"></div>
  </div>
  <p class="g-error" id="g-coords-err" hidden>${esc(w.errorCoordinates)}</p>
  <div class="g-row">
    <button class="btn btn-ghost btn-sm" type="button" id="g-coords-cancel">${esc(w.cancel)}</button>
    <button class="btn btn-primary btn-sm" type="submit">${esc(w.place)}</button>
  </div>
</form>`;
}

function setPin(lat, lng, { pan = false } = {}) {
  edit((d) => { d.lat = Math.round(lat * 1e5) / 1e5; d.lng = Math.round(lng * 1e5) / 1e5; });
  ed.location = null;
  const msg = $('#g-loc-msg');
  if (msg) msg.hidden = true;
  const note = $('#g-pin-note');
  if (note) note.textContent = T.where.set;
  drawPin({ pan });
}

function wireWhere() {
  $('#f-region').addEventListener('input', (e) => edit((d) => { d.region = e.target.value; }));
  $('#g-locate').addEventListener('click', () => {
    const fail = (kind) => { ed.location = kind; const m = $('#g-loc-msg'); if (m) { m.hidden = false; m.textContent = kind === 'denied' ? T.where.locationDenied : T.where.locationFailed; } };
    if (!navigator.geolocation) return fail('failed');
    navigator.geolocation.getCurrentPosition(
      (p) => setPin(p.coords.latitude, p.coords.longitude, { pan: true }),
      (err) => fail(err.code === 1 ? 'denied' : 'failed'),
      { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 },
    );
  });
  const openCoords = (open) => {
    ed.coords = open;
    $('#g-coords').innerHTML = open ? coordsForm() : '';
    $('#g-coords-open').setAttribute('aria-expanded', String(open));
    if (open) wireCoords(); else $('#g-coords-open').focus();
  };
  const wireCoords = () => {
    $('#f-lat').focus();
    $('#g-coords-cancel').addEventListener('click', () => openCoords(false));
    $('#g-coords-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const num = (s) => Number(String(s).trim().replace(',', '.'));
      const lat = num($('#f-lat').value);
      const lng = num($('#f-lng').value);
      const ok = $('#f-lat').value.trim() && $('#f-lng').value.trim() && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
      if (!ok) { $('#g-coords-err').hidden = false; return; }
      setPin(lat, lng, { pan: true });
      openCoords(false);
    });
  };
  $('#g-coords-open').addEventListener('click', () => openCoords(!ed.coords));
  if (ed.coords) wireCoords();
  showMap();
}

let leafletLoading;
function loadLeaflet() {
  leafletLoading ??= new Promise((resolve, reject) => {
    const css = document.createElement('link');
    Object.assign(css, { rel: 'stylesheet', href: LEAFLET.css[0], integrity: LEAFLET.css[1], crossOrigin: 'anonymous' });
    document.head.append(css);
    const js = document.createElement('script');
    Object.assign(js, { src: LEAFLET.js[0], integrity: LEAFLET.js[1], crossOrigin: 'anonymous', onload: () => resolve(window.L), onerror: reject });
    document.head.append(js);
  }).catch((e) => { leafletLoading = undefined; throw e; });
  return leafletLoading;
}

let map = null;
let marker = null;
async function showMap() {
  let L;
  try {
    L = await loadLeaflet();
  } catch {
    ed.location = 'map';
    const m = $('#g-loc-msg');
    if (m) { m.hidden = false; m.textContent = T.where.mapFailed; }
    return;
  }
  const el = $('#g-map');
  if (!el || !ed || ed.step !== 2) return;
  destroyMap();
  const d = ed.draft;
  map = L.map(el, { zoomControl: true, attributionControl: true });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);
  map.attributionControl.setPrefix(false);
  // Canada at first; the pin, close up, once placed.
  if (d.lat != null) map.setView([d.lat, d.lng], 9); else map.fitBounds([[42, -140], [70, -52]]);
  map.on('click', (e) => setPin(e.latlng.lat, e.latlng.lng));
  drawPin();
}

function drawPin({ pan = false } = {}) {
  const L = window.L;
  if (!map || !L || !ed) return;
  const d = ed.draft;
  if (d.lat == null) return;
  const kind = d.activity === 'FISH' ? 'fish' : 'hunt';
  const icon = L.divIcon({ className: '', html: `<span class="g-pin pin-${kind}"></span>`, iconSize: [30, 40], iconAnchor: [15, 40] });
  if (marker) marker.setLatLng([d.lat, d.lng]).setIcon(icon);
  else marker = L.marker([d.lat, d.lng], { icon, keyboard: false, interactive: false }).addTo(map);
  if (pan) map.setView([d.lat, d.lng], Math.max(map.getZoom(), 9));
}

function destroyMap() {
  if (map) { map.remove(); map = null; marker = null; }
}

// ---- Step 4: when ------------------------------------------------------------------------------------------

function stepWhen() {
  const d = ed.draft;
  const w = T.when;
  const half = d.tripLength === 'HALF_DAY';
  const chip = (value) => `<button type="button" class="g-chip" data-length="${value}" data-focus="len-${value}" aria-pressed="${!ed.other && d.tripLength === value}">${esc(tripLength(value))}</button>`;
  const slot = (value, label) => `<button type="button" class="g-chip" data-slot="${value}" data-focus="slot-${value}" aria-pressed="${ed.slots.has(value)}">${esc(label)}</button>`;
  return `<div class="g-field" role="group" aria-labelledby="l-duration">
  <p class="g-label" id="l-duration">${esc(w.duration)}</p>
  <div class="g-chips" data-field="duration">${LENGTHS.map(chip).join('')}<button type="button" class="g-chip" id="len-other" data-focus="len-other" aria-pressed="${ed.other}">${esc(w.other)}</button></div>
  ${ed.other ? `<div class="g-field g-days"><label for="f-days">${esc(w.days)}</label><input id="f-days" data-field="duration" inputmode="numeric" maxlength="2" value="${Number.isInteger(d.tripLength) && d.tripLength > 0 ? d.tripLength : ''}" autocomplete="off"></div>` : ''}
  ${errorSlot('duration')}
</div>
<div class="g-field" role="group" aria-labelledby="l-departures">
  <p class="g-label" id="l-departures">${esc(w.departures)}</p>
  <p class="g-help">${esc(w.departuresHelp)}</p>
  ${half ? `<div class="g-slots"><span>${esc(w.halfDaySlots)}</span>${slot('AM', w.morning)}${slot('PM', w.afternoon)}</div>` : ''}
  ${calendar()}
  ${d.departures.length ? `<ul class="g-dates">${d.departures.map((x) => `<li><span>${esc(departureText(x))}</span><button type="button" class="g-x" data-remove="${x}" aria-label="${esc(fmt(w.removeDate, { date: departureText(x) }))}">×</button></li>`).join('')}</ul>` : ''}
  ${errorSlot('dates')}
</div>
${d.departures.length ? `<div class="g-field" role="group" aria-labelledby="l-repeat">
  <p class="g-label" id="l-repeat">${esc(w.repeat)}</p>
  <div class="g-seg g-seg-green">
    <button type="button" class="g-seg-btn" data-every="0" data-focus="every-0" aria-pressed="${!d.everyYear}">${esc(w.once)}</button>
    <button type="button" class="g-seg-btn" data-every="1" data-focus="every-1" aria-pressed="${d.everyYear}">${esc(w.everyYear)}</button>
  </div>
  <p class="g-help">${esc(d.everyYear ? w.everyYearHelp : w.onceHelp)}</p>
</div>` : ''}`;
}

function calendar() {
  const d = ed.draft;
  const [y, m] = ed.month;
  const today = todayIso();
  const now = new Date();
  const atStart = y < now.getFullYear() || (y === now.getFullYear() && m <= now.getMonth());
  const first = new Date(Date.UTC(y, m, 1)).getUTCDay(); // weeks start on Sunday, as in Canada
  const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const heads = Array.from({ length: 7 }, (_, i) => `<span class="g-cal-head" aria-hidden="true">${esc(weekdayFormat.format(Date.UTC(2023, 0, 1 + i)))}</span>`).join('');
  let cells = '<span></span>'.repeat(first);
  for (let day = 1; day <= days; day++) {
    const iso = isoOf(y, m, day);
    const on = d.departures.filter((x) => x.startsWith(iso));
    const full = d.tripLength === 'HALF_DAY' ? on.length === 2 : on.length > 0;
    const cls = on.length ? (full ? 'on' : 'part') : '';
    const label = on.length ? on.map(departureText).join(', ') : dayFormat.format(utc(iso));
    cells += `<button type="button" class="g-day ${cls}" data-day="${iso}" data-focus="day-${iso}" aria-pressed="${on.length > 0}" aria-label="${esc(label)}" ${iso < today ? 'disabled' : ''}>${day}${on.length && d.tripLength === 'HALF_DAY' && !full ? `<small>${on[0].endsWith('AM') ? 'AM' : 'PM'}</small>` : ''}</button>`;
  }
  return `<div class="g-card g-cal">
  <div class="g-cal-top">
    <button type="button" class="icon-btn" id="cal-prev" data-focus="cal-prev" aria-label="${esc(T.when.prevMonth)}" ${atStart ? 'disabled' : ''}>‹</button>
    <b>${esc(capital(monthFormat.format(Date.UTC(y, m, 1))))}</b>
    <button type="button" class="icon-btn" id="cal-next" data-focus="cal-next" aria-label="${esc(T.when.nextMonth)}">›</button>
  </div>
  <div class="g-cal-grid">${heads}${cells}</div>
  <p class="g-help">${esc(T.when.calendarHelp)}</p>
</div>`;
}

function wireWhen() {
  const redraw = (change) => edit(change, { redraw: true });
  for (const b of $$('[data-length]', view)) {
    b.addEventListener('click', () => {
      ed.other = false;
      const v = b.dataset.length === 'HALF_DAY' ? 'HALF_DAY' : Number(b.dataset.length);
      redraw((d) => setLength(d, v));
    });
  }
  $('#len-other').addEventListener('click', () => {
    if (!ed.other) { ed.other = true; redraw((d) => setLength(d, 0)); setTimeout(() => $('#f-days')?.focus()); }
  });
  $('#f-days')?.addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 2);
    edit((d) => setLength(d, Number(e.target.value) || 0));
  });
  for (const b of $$('[data-slot]', view)) {
    b.addEventListener('click', () => {
      const s = b.dataset.slot;
      // At least one half stays chosen.
      if (ed.slots.has(s) && ed.slots.size > 1) ed.slots.delete(s); else ed.slots.add(s);
      renderEditor({ keepFocus: true });
    });
  }
  for (const b of $$('[data-day]', view)) b.addEventListener('click', () => toggleDay(b.dataset.day));
  for (const b of $$('[data-remove]', view)) {
    b.addEventListener('click', () => redraw((d) => { d.departures = d.departures.filter((x) => x !== b.dataset.remove); }));
  }
  const month = (delta) => {
    const [y, m] = ed.month;
    const t = new Date(Date.UTC(y, m + delta, 1));
    ed.month = [t.getUTCFullYear(), t.getUTCMonth()];
    renderEditor({ keepFocus: true });
  };
  $('#cal-prev').addEventListener('click', () => month(-1));
  $('#cal-next').addEventListener('click', () => month(1));
  for (const b of $$('[data-every]', view)) b.addEventListener('click', () => redraw((d) => { d.everyYear = b.dataset.every === '1'; }));
}

// Switching to or from a half day keeps the dates: mornings, or whole days (like the app).
function setLength(d, length) {
  d.tripLength = length;
  const half = length === 'HALF_DAY';
  d.departures = [...new Set(d.departures.map((x) => (half ? (x.includes('/') ? x : x + '/AM') : x.slice(0, 10))))].sort();
}

// A day on the calendar: added (on a half day, once per chosen half), or taken off when it's already all there.
function toggleDay(iso) {
  const d = ed.draft;
  const wanted = d.tripLength === 'HALF_DAY' ? [...ed.slots].sort().map((s) => `${iso}/${s}`) : [iso];
  const has = wanted.every((x) => d.departures.includes(x));
  if (!has && new Set([...d.departures, ...wanted]).size > MAX_DEPARTURES) {
    ed.shown.add(3);
    const p = $('[data-error="dates"]', view);
    p.hidden = false;
    p.textContent = errorText('dates');
    return;
  }
  edit((dd) => {
    dd.departures = has
      ? dd.departures.filter((x) => !(d.tripLength === 'HALF_DAY' ? wanted.includes(x) : x.startsWith(iso)))
      : [...new Set([...dd.departures, ...wanted])].sort();
  }, { redraw: true });
}

// ---- Step 5: photos, price and send ------------------------------------------------------------------------

function stepReview() {
  const d = ed.draft;
  const r = T.review;
  const w = T.when;
  const species = d.species.map((id) => speciesById[id]?.name).filter(Boolean).join(', ');
  const when = d.departures.length
    ? plural(w.count, w.countN, d.departures.length, { date: departureText(d.departures[0]) }) + (d.everyYear ? ' · ' + w.everyYear : '')
    : w.onRequest;
  const summary = (step, lines) => `<div class="g-card g-sum">
  <div class="g-sum-top"><b>${esc(T.editor.steps[step])}</b><button type="button" class="g-link" data-change="${step}">${esc(T.editor.change)}<span class="sr"> · ${esc(T.editor.steps[step])}</span></button></div>
  ${lines.filter(Boolean).map((l) => `<p>${esc(l)}</p>`).join('')}
</div>`;
  return `${ed.live ? `<p class="g-note">${esc(r.liveIntro)}</p>` : ''}
<div class="g-field" role="group" aria-labelledby="l-photos">
  <p class="g-label" id="l-photos">${esc(r.photos)} <span class="g-muted">${esc(fmt(r.photosHint, { max: MAX_PHOTOS }))}</span></p>
  <div id="g-photos">${photosGrid()}</div>
  <p class="g-help">${esc(r.photosHelp)}</p>
  <p class="g-error" id="g-photo-err" ${ed.photoError ? '' : 'hidden'}>${esc(ed.photoError ?? '')}</p>
</div>
<div class="g-field">
  <label for="f-price">${esc(r.price)}</label>
  <div class="g-suffix"><input id="f-price" data-field="price" inputmode="numeric" maxlength="6" value="${esc(d.priceFrom)}" aria-describedby="err-price" autocomplete="off"><span>${esc(r.priceSuffix)}</span></div>
  ${errorSlot('price')}
</div>
${summary(0, [d.title, d.activity === 'FISH' ? T.what.fish : d.activity === 'HUNT' ? T.what.hunt : '', d.description.length > 160 ? d.description.slice(0, 157).trim() + '…' : d.description])}
${summary(1, [species])}
${summary(2, [d.region, d.lat != null ? `${d.lat.toFixed(4)}, ${d.lng.toFixed(4)}` : ''])}
${summary(3, [d.tripLength != null && d.tripLength !== 0 ? tripLength(d.tripLength) : '', when])}
${ed.send === 'failed' ? `<p class="g-error" role="alert">${esc(T.review.sendFailed)}</p>` : ''}
${ed.send === 'tooMany' ? `<p class="g-error" role="alert">${md(T.review.tooMany)}</p>` : ''}
${ed.send === 'photos' ? `<p class="g-error" role="alert">${esc(T.review.photosRefused)}</p>` : ''}
${ed.send === 'notYours' ? `<p class="g-error" role="alert">${md(T.review.notYours)}</p>` : ''}
${ed.send === 'invalid' ? `<p class="g-error" role="alert">${esc(T.editor.formHasErrors)}</p>` : ''}
<p class="g-help">${esc(r.note)}</p>
${ed.isNew ? '' : `<button type="button" class="g-link g-danger-link" id="g-delete">${esc(T.remove.button)}</button>`}`;
}

function photosGrid() {
  const d = ed.draft;
  const r = T.review;
  const n = d.photos.length;
  const tiles = d.photos.map((url, i) => `<div class="g-photo">
  <img src="${esc(url)}" alt="${esc(`${r.photos} ${i + 1}`)}" loading="lazy">
  ${i === 0 ? `<span class="g-cover">${esc(r.cover)}</span>` : ''}
  <div class="g-photo-tools">
    <button type="button" data-move="${i}:-1" data-focus="mv-${i}-b" aria-label="${esc(r.moveBefore)}" ${i === 0 ? 'disabled' : ''}>‹</button>
    <button type="button" data-move="${i}:1" data-focus="mv-${i}-a" aria-label="${esc(r.moveAfter)}" ${i === n - 1 ? 'disabled' : ''}>›</button>
    <button type="button" data-unphoto="${i}" aria-label="${esc(r.removePhoto)}">×</button>
  </div>
</div>`).join('');
  const busy = Array.from({ length: ed.uploading }, () => `<div class="g-photo g-photo-busy"><span>${esc(r.uploading)}</span></div>`).join('');
  const add = n + ed.uploading < MAX_PHOTOS
    ? `<label class="g-photo g-photo-add" data-focus="photo-add"><input type="file" accept="image/*" multiple id="f-photos"><span>+ ${esc(r.addPhoto)}</span></label>`
    : '';
  return `<div class="g-photos">${tiles}${busy}${add}</div>`;
}

function redrawPhotos() {
  const box = $('#g-photos');
  if (!box) return;
  box.innerHTML = photosGrid();
  wirePhotos();
  const err = $('#g-photo-err');
  if (err) { err.hidden = !ed.photoError; err.textContent = ed.photoError ?? ''; }
  const nextBtn = $('#g-next');
  if (nextBtn) nextBtn.disabled = ed.uploading > 0 || ed.send === 'sending';
}

function wirePhotos() {
  for (const b of $$('[data-move]', view)) {
    b.addEventListener('click', () => {
      const [i, delta] = b.dataset.move.split(':').map(Number);
      const p = ed.draft.photos;
      [p[i], p[i + delta]] = [p[i + delta], p[i]];
      ed.dirty = true;
      redrawPhotos();
      $(`[data-move="${i + delta}:${delta}"]`, view)?.focus();
    });
  }
  for (const b of $$('[data-unphoto]', view)) {
    b.addEventListener('click', () => {
      const url = ed.draft.photos[Number(b.dataset.unphoto)];
      ed.draft.photos = ed.draft.photos.filter((x) => x !== url);
      ed.dirty = true;
      ed.photoError = null;
      // Not saved yet: deleted now. Saved: the offer still shows it until the next save, which drops the file.
      if (ed.sessionUploads.delete(url)) call('inviteDeletePhoto', { offerId: ed.draft.id, url }).catch(() => {});
      else ed.pendingRemovals.push(url);
      redrawPhotos();
    });
  }
  $('#f-photos')?.addEventListener('change', (e) => addPhotos([...e.target.files]));
}

async function addPhotos(files) {
  const room = MAX_PHOTOS - ed.draft.photos.length - ed.uploading;
  ed.photoError = files.length > room ? T.review.photosFull : null;
  const batch = files.slice(0, Math.max(0, room));
  // The functions keep at most 6 files per offer: removed photos go first when they'd be in the way.
  if (ed.draft.photos.length + ed.uploading + batch.length + ed.pendingRemovals.length > MAX_PHOTOS) await flushRemovals(ed.draft.id, ed.pendingRemovals.splice(0));
  const editor = ed;
  editor.uploading += batch.length;
  redrawPhotos();
  await Promise.all(batch.map(async (file) => {
    let jpegBase64;
    try {
      jpegBase64 = await toJpeg(file);
    } catch {
      editor.photoError = T.review.photoUnreadable;
      editor.uploading--;
      if (ed === editor) redrawPhotos();
      return;
    }
    try {
      const { url } = await call('inviteUploadPhoto', { offerId: editor.draft.id, jpegBase64 });
      editor.draft.photos.push(url);
      editor.sessionUploads.add(url);
      editor.dirty = true;
    } catch (e) {
      if (fatal(e)) return;
      const m = String(e?.message ?? '');
      editor.photoError = code(e) === 'resource-exhausted' ? (m === 'uploads' ? T.review.uploadsLimit : T.review.photosFull)
        : code(e) === 'permission-denied' ? T.review.notYours.replaceAll('**', '') : T.review.photoFailed;
    }
    editor.uploading--;
    if (ed === editor) redrawPhotos();
  }));
}

// A photo as the functions take it: JPEG, longest side 1600 px, quality 0.82, base64.
async function toJpeg(file) {
  let source;
  try {
    source = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    source = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }
  const scale = Math.min(1, PHOTO_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode'))), 'image/jpeg', PHOTO_QUALITY));
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
  return String(dataUrl).split(',')[1];
}

const flushRemovals = (offerId, urls) => Promise.all(urls.map((url) => call('inviteDeletePhoto', { offerId, url }).catch(() => {})));

function wireReview() {
  $('#f-price').addEventListener('input', (e) => {
    e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
    edit((d) => { d.priceFrom = e.target.value; });
  });
  for (const b of $$('[data-change]', view)) b.addEventListener('click', () => setStep(Number(b.dataset.change), true));
  $('#g-delete')?.addEventListener('click', () => {
    ed.confirm = 'delete';
    ed.deleteFailed = false;
    renderEditor();
    $('#g-confirm-no')?.focus();
  });
  wirePhotos();
}

function payload(d) {
  const departures = d.departures;
  return {
    title: d.title.trim(),
    description: d.description.trim(),
    activity: d.activity,
    species: d.species,
    region: d.region.trim(),
    lat: d.lat,
    lng: d.lng,
    priceFrom: d.priceFrom.trim() ? Number(d.priceFrom) : null,
    tripLength: d.tripLength,
    departures,
    everyYear: departures.length ? d.everyYear : false,
    photos: d.photos,
  };
}

async function send() {
  if (ed.send === 'sending' || ed.uploading) return;
  const all = errorsOf(ed.draft);
  if (all.size) {
    for (const f of all) ed.shown.add(FIELD_STEP[f]);
    const firstStep = Math.min(...[...all].map((f) => FIELD_STEP[f]));
    if (firstStep === STEPS - 1) { ed.send = 'invalid'; renderEditor(); $('[aria-invalid]', view)?.focus(); return; }
    ed.send = 'idle';
    return setStep(firstStep, true);
  }
  const editor = ed;
  editor.send = 'sending';
  renderEditor();
  try {
    await call('inviteSaveOffer', { offerId: editor.draft.id, offer: payload(editor.draft) });
  } catch (e) {
    if (fatal(e)) return;
    const c = code(e);
    const message = String(e?.message ?? '');
    if (c === 'invalid-argument' && SERVER_FIELDS[message]) {
      editor.send = 'idle';
      editor.serverField = SERVER_FIELDS[message];
      if (ed === editor) setStep(FIELD_STEP[editor.serverField], editor.serverField !== 'price');
      return;
    }
    editor.send = c === 'resource-exhausted' && message === 'offers' ? 'tooMany'
      : c === 'invalid-argument' && message === 'photos' ? 'photos'
      : c === 'permission-denied' ? 'notYours' : 'failed';
    if (ed === editor) renderEditor();
    return;
  }
  // The save drops the files it no longer lists (removed photos).
  editor.pendingRemovals = [];
  editor.sessionUploads.clear();
  const saved = { ...payload(editor.draft), id: editor.draft.id, status: 'PENDING', live: editor.live, reviewNote: null };
  offers = editor.isNew ? [saved, ...offers] : offers.map((o) => (o.id === saved.id ? saved : o));
  flash = T.sent;
  closeEditor({ force: true });
  refreshOffers();
}

load();
