import {
  MAX_DESCRIPTION_BYTES, MAX_TEXT_BYTES, buildGroup, byteLength, fromBase64Url, keysFromMaster, open, randomBytes, toBase64Url,
} from './crypto.js';
import { getLang, setLang, t, translate } from './i18n.js';

const app = document.getElementById('app');
const MIN_PARTICIPANTS = 3;
const MAX_PARTICIPANTS = 100;
let refreshTimer = null;
// Draws the current view again: used when the language changes.
let redraw = () => {};

// ---------------------------------------------------------------- helpers

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.className = value;
    else if (value === true) el.setAttribute(key, '');
    else if (value !== false && value != null) el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((child) => child != null && child !== false));
  return el;
}

function show(...nodes) {
  clearInterval(refreshTimer);
  refreshTimer = null;
  app.replaceChildren(...nodes);
  window.scrollTo(0, 0);
}

// The server answers in Italian: what the user reads is chosen here, from the status.
const API_ERRORS = { 401: 'error.badLink', 404: 'error.notFound', 409: 'error.taken', 429: 'error.tooMany' };

async function api(path, { method = 'GET', auth, body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: { ...(auth && { Authorization: `Bearer ${auth}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error(t('error.network')), { network: true });
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(t(API_ERRORS[response.status] ?? 'error.generic')), { status: response.status });
  return data;
}

// Runs a form submit: disables the button, shows a busy label, reports errors under the form.
function submitter(form, busyLabel, action) {
  const button = form.querySelector('button[type=submit]');
  const idleLabel = button.textContent;
  const errorBox = h('p', { class: 'error', role: 'alert', hidden: true });
  form.append(errorBox);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    button.disabled = true;
    button.textContent = busyLabel;
    try {
      await action(new FormData(form));
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = idleLabel;
    }
  });
}

function confirmDialog(title, text) {
  const dialog = document.getElementById('confirm');
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-text').textContent = text;
  return new Promise((resolve) => {
    const yes = document.getElementById('confirm-yes');
    const no = document.getElementById('confirm-no');
    const finish = (answer) => {
      yes.removeEventListener('click', onYes);
      no.removeEventListener('click', onNo);
      dialog.removeEventListener('cancel', onNo);
      dialog.close();
      resolve(answer);
    };
    const onYes = () => finish(true);
    const onNo = () => finish(false);
    yes.addEventListener('click', onYes);
    no.addEventListener('click', onNo);
    dialog.addEventListener('cancel', onNo);
    dialog.showModal();
  });
}

document.getElementById('card-close').addEventListener('click', () => document.getElementById('card-dialog').close());
document.getElementById('card-share').addEventListener('click', () => {
  // Cancelled or refused: the card is still on screen, to download or save with a long press.
  if (cardFile) navigator.share({ files: [cardFile] }).catch(() => {});
});
document.getElementById('card-download').addEventListener('click', () => {
  if (!cardFile) return;
  const url = URL.createObjectURL(cardFile);
  h('a', { href: url, download: cardFile.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
});
document.getElementById('card-dialog').addEventListener('close', () => document.getElementById('card-image').removeAttribute('src'));

function copyButton(label, text) {
  const button = h('button', { type: 'button', class: 'btn', onclick: async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = t('created.copied');
    } catch {
      button.textContent = t('created.copyFailed');
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  } }, label);
  return button;
}

const inviteLink = (code, master) => `${location.origin}/#/g/${code}/${toBase64Url(master)}`;
const backLink = () => h('a', { class: 'btn-link', href: '#/' }, t('back'));

function template(id) {
  const node = document.getElementById(id).content.firstElementChild.cloneNode(true);
  translate(node);
  return node;
}

// String lights and snow. The CSP forbids inline styles in markup, so positions are set from here.
function decorate() {
  const garland = document.getElementById('garland');
  for (let i = 0; i < 30; i++) garland.append(template('tpl-garland'));
  const flakes = document.getElementById('flakes');
  for (let i = 0; i < 18; i++) {
    const flake = h('i');
    const size = 3 + (i % 4);
    flake.style.left = `${(i * 37 + 11) % 100}%`;
    flake.style.width = flake.style.height = `${size}px`;
    flake.style.animationDuration = `${9 + ((i * 5) % 9)}s`;
    flake.style.animationDelay = `-${(i * 3.7) % 14}s`;
    flakes.append(flake);
  }
}

// The IT / EN switch in the header. What is typed in a form survives the change.
function languageSwitch() {
  const buttons = [...document.querySelectorAll('[data-lang]')];
  const mark = () => buttons.forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.lang === getLang())));
  for (const button of buttons) {
    button.addEventListener('click', () => {
      if (button.dataset.lang === getLang()) return;
      const typed = [...app.querySelectorAll('input[id], textarea[id]')].map((field) => [field.id, field.value]);
      setLang(button.dataset.lang);
      mark();
      translate(document);
      redraw();
      for (const [id, value] of typed) {
        const field = document.getElementById(id);
        if (!field) continue;
        field.value = value;
        field.dispatchEvent(new Event('input'));
      }
    });
  }
  mark();
  translate(document);
}

// ---------------------------------------------------------------- home

function homeView() {
  redraw = homeView;
  const step = (number) => h('li', {},
    h('b', { 'aria-hidden': 'true' }, String(number)),
    h('h3', {}, t(`steps.${number}.title`)),
    h('p', {}, t(`steps.${number}.text`)),
  );
  show(
    h('section', { class: 'hero' },
      h('div', { class: 'hero-text' },
        h('h1', { class: 'display' }, `${t('home.title')} `, h('em', {}, t('home.titleAccent'))),
        h('p', { class: 'lead' }, t('home.lead')),
        h('a', { class: 'btn', href: '#/crea' }, t('home.create')),
        h('p', { class: 'muted' }, t('home.invited')),
      ),
    ),
    h('section', { class: 'steps' },
      h('h2', {}, t('steps.title')),
      h('ol', {}, step(1), step(2), step(3)),
    ),
  );
}

// ---------------------------------------------------------------- create

const splitNames = (text) => text.split(/[\n,;]/).map((name) => name.trim().replace(/\s+/g, ' ')).filter(Boolean);

function parseNames(text) {
  const names = splitNames(text);
  if (names.length < MIN_PARTICIPANTS) throw new Error(t('create.tooFew', { min: MIN_PARTICIPANTS }));
  if (names.length > MAX_PARTICIPANTS) throw new Error(t('create.tooMany', { max: MAX_PARTICIPANTS }));
  const seen = new Set();
  for (const name of names) {
    if (byteLength(name) > MAX_TEXT_BYTES) throw new Error(t('create.personTooLong', { name }));
    const key = name.toLocaleLowerCase('it');
    if (seen.has(key)) throw new Error(t('create.duplicate', { name }));
    seen.add(key);
  }
  return names;
}

function createView() {
  redraw = createView;
  const names = h('textarea', { id: 'names', name: 'names', required: true, placeholder: t('create.namesPlaceholder') });
  const counter = h('span', { class: 'chip warn', 'aria-live': 'polite' });
  const previewList = h('ul', { class: 'tags' });
  const previewEmpty = h('p', { class: 'preview-empty' }, t('create.previewEmpty'));

  const count = () => {
    const list = splitNames(names.value);
    const missing = MIN_PARTICIPANTS - list.length;
    counter.className = `chip ${missing > 0 || list.length > MAX_PARTICIPANTS ? 'warn' : ''}`;
    counter.textContent = missing > 0 ? t('create.missing', { n: missing }) : t('create.count', { n: list.length });
    previewList.replaceChildren(...list.slice(0, MAX_PARTICIPANTS).map((name) => h('li', { class: 'tag static' }, h('span', {}, name))));
    previewEmpty.hidden = list.length > 0;
  };
  names.addEventListener('input', count);
  count();

  const form = h('form', { class: 'card' },
    h('div', { class: 'field' },
      h('label', { for: 'name' }, t('create.name')),
      h('input', { id: 'name', name: 'name', required: true, maxlength: 40, placeholder: t('create.namePlaceholder') }),
    ),
    h('div', { class: 'field' },
      h('label', { for: 'description' }, t('create.description'), h('small', {}, t('create.optional'))),
      h('textarea', { id: 'description', name: 'description', class: 'short', maxlength: 500, placeholder: t('create.descriptionPlaceholder') }),
      h('p', { class: 'muted' }, t('create.descriptionHint')),
    ),
    h('div', { class: 'field' },
      h('div', { class: 'field-head' }, h('label', { for: 'names' }, t('create.names')), counter),
      names,
      h('p', { class: 'muted' }, t('create.namesHint', { min: MIN_PARTICIPANTS, max: MAX_PARTICIPANTS })),
    ),
    h('button', { type: 'submit', class: 'btn block' }, t('create.submit')),
  );
  submitter(form, t('create.busy'), async (data) => {
    const groupName = String(data.get('name')).trim();
    if (!groupName) throw new Error(t('create.needName'));
    if (byteLength(groupName) > MAX_TEXT_BYTES) throw new Error(t('create.nameTooLong'));
    const description = String(data.get('description')).trim();
    if (byteLength(description) > MAX_DESCRIPTION_BYTES) throw new Error(t('create.descriptionTooLong'));
    const people = parseNames(String(data.get('names')));
    const { master, body } = await buildGroup(groupName, people, description);
    const { code } = await api('/api/groups', { method: 'POST', body });
    createdView(groupName, code, master);
  });
  show(
    h('div', { class: 'page-head' }, backLink(), h('h1', {}, t('create.title'))),
    h('div', { class: 'split' },
      form,
      h('aside', { class: 'panel preview' }, h('h3', {}, t('create.preview')), previewEmpty, previewList),
    ),
  );
}

function createdView(groupName, code, master) {
  redraw = () => createdView(groupName, code, master);
  const link = inviteLink(code, master);
  const shareData = { title: t('created.shareTitle', { name: groupName }), text: t('created.shareText', { name: groupName }), url: link };
  show(
    h('div', { class: 'page-head' },
      h('span', { class: 'eyebrow' }, t('created.eyebrow')),
      h('h1', {}, t('created.title', { name: groupName })),
    ),
    h('div', { class: 'stack created' },
      h('section', { class: 'card' },
        h('h3', {}, t('created.link')),
        h('div', { class: 'share-box' }, link),
        h('div', { class: 'row even' },
          copyButton(t('created.copy'), link),
          navigator.share && h('button', { type: 'button', class: 'btn outline', onclick: () => navigator.share(shareData).catch(() => {}) }, t('created.share')),
        ),
        h('p', { class: 'muted' }, t('created.hint')),
      ),
      h('p', { class: 'notice', role: 'alert' }, t('created.notice')),
      h('a', { class: 'btn white', href: `#/g/${code}/${toBase64Url(master)}` }, t('created.enter')),
    ),
  );
}

// ---------------------------------------------------------------- join

// The invite link is the only way in: the key after the code both proves membership and decrypts the group.
async function joinView(code, masterText) {
  redraw = () => joinView(code, masterText);
  show(h('p', { class: 'loading' }, t('join.loading')));
  let salt;
  try {
    ({ salt } = await api(`/api/groups/${code}/salt`));
  } catch (err) {
    return err.status === 404 ? messageView('join.notFoundTitle', 'join.notFound') : messageView('message.error', err.message);
  }
  let session;
  try {
    session = { code, salt, ...(await keysFromMaster(fromBase64Url(masterText ?? ''))) };
  } catch {
    return messageView('join.badLinkTitle', 'join.badLink');
  }
  try {
    await groupView(session);
  } catch (err) {
    // 401: a well-formed key that is not this group's. Anything else that fails to decrypt is a damaged link too.
    if (err.network || (err.status && err.status !== 401)) return messageView('message.error', err.message);
    messageView('join.badLinkTitle', 'join.badLink');
  }
}

async function loadGroup(session) {
  const group = await api(`/api/groups/${session.code}`, { auth: session.auth });
  return {
    name: await open(session.key, group.name, `${session.salt}|group`),
    // Groups created before descriptions existed have none.
    description: group.description ? await open(session.key, group.description, `${session.salt}|description`) : '',
    participants: await Promise.all(group.participants.map(async (p) => ({
      index: p.index,
      claimed: p.claimed,
      name: await open(session.key, p.name, `${session.salt}|name|${p.index}`),
    }))),
  };
}

async function groupView(session) {
  let group = await loadGroup(session);
  // A claim this browser sent before a reload, whose answer never arrived: ask again with the same token.
  let resumeError = null;
  for (const p of group.participants) {
    if (!p.claimed || !pendingToken(session.code, p.index)) continue;
    try {
      return revealView(group.name, p.name, await claim(session, p.index));
    } catch (err) {
      // 409: too late, or the name went to someone else. The list below already shows it as taken.
      if (err.status !== 409) resumeError = err.message;
    }
  }
  redraw = () => groupView(session).catch(() => {});
  const list = h('ul', { class: 'tags' });
  const errorBox = h('p', { class: 'error', role: 'alert', hidden: true });
  const hint = h('p', { class: 'muted' });
  const done = h('span');
  const left = h('span');
  const bar = h('i');

  const render = () => {
    const total = group.participants.length;
    const claimed = group.participants.filter((p) => p.claimed).length;
    list.replaceChildren(...group.participants.map((p) => h('li', {},
      // A name this browser claimed without reading the answer stays clickable: the click asks again.
      h('button', { type: 'button', class: 'tag', disabled: p.claimed && !pendingToken(session.code, p.index), onclick: () => choose(p) },
        h('span', {}, p.name),
        p.claimed && h('span', { class: 'badge' }, t('group.taken')),
      ),
    )));
    done.textContent = t('group.done', { claimed, total });
    left.textContent = claimed === total ? t('group.all') : t('group.left', { n: total - claimed });
    bar.style.width = `${(claimed / total) * 100}%`;
    hint.textContent = t(claimed === total ? 'group.hintDone' : 'group.hint');
  };

  const refresh = async () => {
    try {
      group = await loadGroup(session);
      render();
    } catch {
      // Temporary failure: keep the current list, the next tick retries.
    }
  };

  const choose = async (participant) => {
    errorBox.hidden = true;
    const sure = await confirmDialog(t('confirm.title', { name: participant.name }), t('confirm.text'));
    if (!sure) return;
    try {
      const receiver = await claim(session, participant.index);
      revealView(group.name, participant.name, receiver);
    } catch (err) {
      errorBox.textContent = err.message;
      errorBox.hidden = false;
      await refresh();
    }
  };

  show(h('div', { class: 'split group' },
    h('div', { class: 'stack sticky' },
      h('div', { class: 'stack tight' }, h('span', { class: 'eyebrow' }, 'Secret Santa'), h('h1', {}, group.name)),
      group.description && h('p', { class: 'note' }, group.description),
      h('div', { class: 'progress' }, h('div', { class: 'progress-labels' }, done, left), h('div', { class: 'bar' }, bar)),
    ),
    h('section', { class: 'stack' },
      h('div', { class: 'stack tight' }, h('h2', {}, t('group.who')), hint),
      list, errorBox,
    ),
  ));
  render();
  if (resumeError) {
    errorBox.textContent = resumeError;
    errorBox.hidden = false;
  }
  refreshTimer = setInterval(refresh, 8000);
}

// Tokens of claims whose answer has not been read yet, kept across reloads.
// localStorage can throw (private windows, blocked site data): then a claim is just not resumable.
const CLAIM_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const pendingKey = (code, index) => `claim:${code}:${index}`;

function pendingToken(code, index) {
  try {
    const token = localStorage.getItem(pendingKey(code, index));
    return CLAIM_TOKEN.test(token ?? '') ? token : null;
  } catch {
    return null;
  }
}

function savePendingToken(code, index, token) {
  try {
    localStorage.setItem(pendingKey(code, index), token);
  } catch {
    // Not saved: the claim still works, it only cannot be resumed after a reload.
  }
}

function forgetPendingToken(code, index) {
  try {
    localStorage.removeItem(pendingKey(code, index));
  } catch {
    // Nothing to remove.
  }
}

// Claims a name and returns the decrypted receiver. The one-time token lets this same browser
// repeat the request if the answer gets lost on a bad connection, without reopening the name to others.
// The token is saved before the request leaves, so a reload or a closed tab does not lose it: the
// server keeps answering the same token until the grace period ends. Alone it decrypts nothing.
async function claim(session, index) {
  const token = pendingToken(session.code, index) ?? toBase64Url(randomBytes(32));
  savePendingToken(session.code, index, token);
  const body = { index, token };
  const path = `/api/groups/${session.code}`;
  let assignment;
  for (let attempt = 1; ; attempt++) {
    try {
      ({ assignment } = await api(`${path}/claim`, { method: 'POST', auth: session.auth, body }));
      break;
    } catch (err) {
      // A 5xx may arrive after the server stored the claim: the same token is safe to send again.
      const retryable = err.network || err.status >= 500;
      // A final answer (taken by someone else, or grace period over): the token is of no use any more.
      if (!retryable) forgetPendingToken(session.code, index);
      if (!retryable || attempt === 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  const receiver = await open(session.key, assignment, `${session.salt}|draw|${index}`);
  forgetPendingToken(session.code, index);
  // Decrypted and about to be shown: ask the server to erase its copy now.
  // If this call fails, the server erases it by itself a few minutes later.
  api(`${path}/ack`, { method: 'POST', auth: session.auth, body }).catch(() => {});
  return receiver;
}

// ---------------------------------------------------------------- reveal

const SLEIGH_WIDTH = 350; // .bob in style.css
const SLEIGH_CENTRE = 68; // Santa's seat, from the left edge of .bob
// A phone held sideways has no room for the scene: style.css covers it with "turn your phone".
const SIDEWAYS = matchMedia('(orientation: landscape) and (max-height: 520px) and (pointer: coarse)');

function revealView(groupName, giver, receiver) {
  redraw = () => revealView(groupName, giver, receiver);
  const scene = template('tpl-scene');
  const slot = (name) => scene.querySelector(`[data-slot=${name}]`);
  slot('group').textContent = groupName;
  slot('hello').textContent = t('reveal.hello', { name: giver });
  slot('receiver').textContent = receiver;
  const length = [...receiver].length;
  if (length > 9) scene.querySelector('.reveal-name').classList.add(length > 22 ? 'xlong' : 'long');

  const deer = scene.querySelector('.deer');
  for (const extra of ['d3', 'd2']) {
    const clone = deer.cloneNode(true);
    clone.classList.add(extra);
    deer.after(clone);
  }

  // Drawn now, so a tap can hand the card to the share sheet straight away: iOS only opens it from a
  // tap, and waiting for the canvas first could use up that permission.
  const card = renderCard(groupName, giver, receiver);
  let ready = null;
  card.then((blob) => { ready = blob; }, (err) => console.error('card:', err));
  scene.querySelector('[data-act=download]').addEventListener('click', async () => saveCard(ready ?? (await card), giver));
  scene.querySelector('[data-act=replay]').addEventListener('click', () => revealView(groupName, giver, receiver));
  show(scene);

  if (SIDEWAYS.matches) {
    // Hold the animation until the phone is upright, then start it from the beginning.
    scene.classList.add('waiting');
    SIDEWAYS.addEventListener('change', () => { if (scene.isConnected) revealView(groupName, giver, receiver); }, { once: true });
    return;
  }

  // The gift leaves the sleigh when Santa is above the middle of the screen: that moment depends on the
  // screen width, so it is computed here and the stylesheet times every later step from it.
  const scale = Number(getComputedStyle(scene).getPropertyValue('--s')) || 1;
  const path = innerWidth + SLEIGH_WIDTH * scale;
  const flight = Math.min(5.5, Math.max(3.6, path / 320));
  const drop = flight * (innerWidth / 2 - SLEIGH_CENTRE * scale + SLEIGH_WIDTH * scale) / path;
  scene.style.setProperty('--fly', `${flight}s`);
  scene.style.setProperty('--t0', `${drop}s`);
}

function fitText(ctx, text, maxWidth, size, weight, family) {
  do {
    ctx.font = `${weight} ${size}px ${family}`;
    size -= 4;
  } while (ctx.measureText(text).width > maxWidth && size > 24);
}

async function renderCard(groupName, giver, receiver) {
  const display = '"Bricolage Grotesque", "Arial Narrow", sans-serif';
  const sans = '"DM Sans", system-ui, sans-serif';
  // Canvas only uses web fonts that are already loaded.
  await Promise.all([document.fonts.load(`800 100px ${display}`), document.fonts.load(`700 40px ${sans}`)]).catch(() => {});

  const width = 1000;
  const height = 1300;
  const canvas = h('canvas', { width, height });
  const ctx = canvas.getContext('2d');
  const centre = width / 2;
  const maxWidth = width - 160;

  ctx.fillStyle = '#0f1a3d';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#ffffff';
  for (const [x, y, r] of [[120, 140, 4], [840, 190, 5], [500, 90, 4], [900, 600, 4], [70, 660, 5], [240, 420, 3], [760, 440, 4], [640, 760, 3], [330, 800, 3]]) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Snowy hill.
  ctx.beginPath();
  ctx.moveTo(0, 1020);
  ctx.bezierCurveTo(200, 920, 380, 940, 540, 996);
  ctx.bezierCurveTo(700, 1052, 840, 1020, 1000, 960);
  ctx.lineTo(1000, 1300);
  ctx.lineTo(0, 1300);
  ctx.fill();

  const triangle = (x, base, half, top, colour) => {
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(x - half, base);
    ctx.lineTo(x, top);
    ctx.lineTo(x + half, base);
    ctx.fill();
  };
  const tree = (x, base, size, colour) => {
    ctx.fillStyle = '#6b4226';
    ctx.fillRect(x - size * 0.08, base - 4, size * 0.16, size * 0.26);
    triangle(x, base, size * 0.42, base - size, colour);
    triangle(x, base - size * 0.45, size * 0.32, base - size * 1.3, colour);
  };
  tree(110, 1000, 100, '#1f8a62');
  tree(880, 990, 80, '#167052');

  // Gift box.
  const box = { x: centre - 130, y: 900 };
  ctx.fillStyle = '#cf2a30';
  ctx.beginPath();
  ctx.roundRect(box.x + 20, box.y + 40, 220, 150, 14);
  ctx.fill();
  ctx.fillStyle = '#e23b3b';
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, 260, 58, 14);
  ctx.fill();
  ctx.fillStyle = '#ffc94d';
  ctx.fillRect(centre - 21, box.y, 42, 190);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(centre, box.y);
    ctx.bezierCurveTo(centre + side * 52, box.y - 78, centre + side * 110, box.y - 42, centre + side * 68, box.y);
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = '#ffffff';
  ctx.font = `700 44px ${display}`;
  ctx.fillText('Secret Santa', centre, 150);
  ctx.fillStyle = '#ffc94d';
  const heading = groupName.toLocaleUpperCase(getLang());
  fitText(ctx, heading, maxWidth, 30, 700, sans);
  ctx.fillText(heading, centre, 215);

  ctx.fillStyle = '#ffffff';
  const hello = t('reveal.hello', { name: giver });
  fitText(ctx, hello, maxWidth, 80, 800, display);
  ctx.fillText(hello, centre, 400);
  ctx.fillStyle = '#dbe1f7';
  ctx.font = `500 42px ${sans}`;
  ctx.fillText(t('reveal.giftFor'), centre, 500);

  ctx.fillStyle = '#ffc94d';
  fitText(ctx, receiver, maxWidth, 210, 800, display);
  ctx.fillText(receiver, centre, 690);

  ctx.fillStyle = '#33406b';
  ctx.font = `700 38px ${sans}`;
  ctx.fillText(t('card.hush'), centre, 1200);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('canvas vuoto'))), 'image/png');
  });
}

// The card always opens in a dialog: it shows what is being saved and gives every platform the same
// steps. The buttons depend on what the browser can do:
// - Download: not on iOS (Safari and the in-app browsers of Telegram, Instagram… built on the same
//   engine) nor in Android in-app browsers ("; wv)"): they do not all honour <a download> on a blob:
//   address, and the in-app ones try to open it as a page and fail. There the card is saved with a
//   long press.
// - Share: only where the share sheet takes files. Telegram's browser on iOS has navigator.share but
//   rejects it without showing anything, which is why the card is never handed to it directly.
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const ANDROID_WEBVIEW = /; wv\)/.test(navigator.userAgent);

// A data: address rather than blob:, so "Save to Photos" on a long press works in in-app browsers too.
// The dialog opens at once and the image arrives a moment later: a tap never looks ignored.
let cardFile = null;
function saveCard(blob, giver) {
  const safeName = giver.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'secret-santa';
  cardFile = new File([blob], `${t('card.file')}-${safeName}.png`, { type: 'image/png' });
  const dialog = document.getElementById('card-dialog');
  const canDownload = !(IOS || ANDROID_WEBVIEW);
  const hint = document.getElementById('card-hint');
  hint.dataset.i18n = canDownload ? 'card.saveTextButtons' : 'card.saveText';
  hint.textContent = t(hint.dataset.i18n);
  document.getElementById('card-download').hidden = !canDownload;
  document.getElementById('card-share').hidden = !navigator.canShare?.({ files: [cardFile] });
  const image = document.getElementById('card-image');
  const reader = new FileReader();
  reader.onload = () => { image.src = reader.result; };
  reader.readAsDataURL(blob);
  if (!dialog.open) dialog.showModal();
}

// ---------------------------------------------------------------- router

// `title` and `text` are i18n keys, so the message follows a language change; an unknown key is shown as it is.
function messageView(title, text) {
  redraw = () => messageView(title, text);
  show(h('section', { class: 'card narrow' }, h('h2', {}, t(title)), h('p', {}, t(text)), h('a', { class: 'btn block', href: '#/' }, t('message.home'))));
}

function route() {
  if (!globalThis.crypto?.subtle) return messageView('error.insecureTitle', 'error.insecure');
  const [, section, code, master] = location.hash.split('/');
  if (section === 'crea') return createView();
  if (section === 'g' && /^[A-Za-z2-9]{6}$/.test(code ?? '')) {
    return joinView(code.toUpperCase(), master).catch((err) => messageView('message.error', err.message));
  }
  return homeView();
}

decorate();
languageSwitch();
window.addEventListener('hashchange', route);
route();
