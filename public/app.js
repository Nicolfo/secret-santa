import {
  MAX_DESCRIPTION_BYTES, MAX_TEXT_BYTES, buildGroup, byteLength, deriveMasterKey, fromBase64Url, keysFromMaster, open, randomBytes, toBase64Url,
} from './crypto.js';

const app = document.getElementById('app');
const MIN_PASSWORD = 8;
const MIN_PARTICIPANTS = 3;
const MAX_PARTICIPANTS = 100;
let refreshTimer = null;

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

async function api(path, { method = 'GET', auth, body } = {}) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: { ...(auth && { Authorization: `Bearer ${auth}` }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('Connessione assente, riprova'), { network: true });
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error ?? 'Qualcosa è andato storto'), { status: response.status });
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

function copyButton(label, text, variant = '') {
  const button = h('button', { type: 'button', class: `btn ${variant}`, onclick: async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copiato ✓';
    } catch {
      button.textContent = 'Seleziona il testo a mano';
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  } }, label);
  return button;
}

const inviteLink = (code, master) => `${location.origin}/#/g/${code}/${toBase64Url(master)}`;
const backLink = () => h('a', { class: 'btn-link', href: '#/' }, '‹ Indietro');
const template = (id) => document.getElementById(id).content.firstElementChild.cloneNode(true);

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

// ---------------------------------------------------------------- home

function homeView() {
  const joinForm = h('form', { class: 'panel' },
    h('label', { for: 'code' }, 'Hai un codice?'),
    h('div', { class: 'row' },
      h('input', { id: 'code', name: 'code', class: 'code-input', required: true, maxlength: 6, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'ABC234' }),
      h('button', { type: 'submit', class: 'btn white' }, 'Entra'),
    ),
    h('p', { class: 'muted' }, 'Se hai il link di invito, aprilo direttamente: entri senza password.'),
  );
  submitter(joinForm, 'Cerco…', async (data) => {
    const code = String(data.get('code')).trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) throw new Error('Il codice è di 6 caratteri (lettere e cifre)');
    await api(`/api/groups/${code}/salt`);
    location.hash = `#/g/${code}`;
  });
  const step = (number, title, text) => h('li', {}, h('b', { 'aria-hidden': 'true' }, number), h('h3', {}, title), h('p', {}, text));
  show(
    h('section', { class: 'hero' },
      h('div', { class: 'hero-text' },
        h('h1', { class: 'display' }, 'Pesca un nome. ', h('em', {}, 'Il resto è un segreto.')),
        h('p', { class: 'lead' }, 'Crea un gruppo, condividi il link e ognuno scopre a chi fare il regalo. Glielo consegna Babbo Natale in persona.'),
        h('a', { class: 'btn', href: '#/crea' }, 'Crea un nuovo gruppo'),
      ),
      joinForm,
    ),
    h('section', { class: 'steps' },
      h('h2', {}, 'Come funziona'),
      h('ol', {},
        step('1', 'Crea il gruppo', 'Nome, password e partecipanti. L’estrazione avviene subito: nessuno pesca se stesso.'),
        step('2', 'Condividi il link', 'Chi lo apre entra direttamente. In alternativa bastano il codice di 6 caratteri e la password.'),
        step('3', 'Scopri il tuo nome', 'Ognuno sceglie il proprio nome e riceve il suo bigliettino. Si vede una volta sola.'),
      ),
    ),
  );
}

// ---------------------------------------------------------------- create

const splitNames = (text) => text.split(/[\n,;]/).map((name) => name.trim().replace(/\s+/g, ' ')).filter(Boolean);

function parseNames(text) {
  const names = splitNames(text);
  if (names.length < MIN_PARTICIPANTS) throw new Error(`Servono almeno ${MIN_PARTICIPANTS} partecipanti`);
  if (names.length > MAX_PARTICIPANTS) throw new Error(`Al massimo ${MAX_PARTICIPANTS} partecipanti`);
  const seen = new Set();
  for (const name of names) {
    if (byteLength(name) > MAX_TEXT_BYTES) throw new Error(`Nome troppo lungo: «${name}»`);
    const key = name.toLocaleLowerCase('it');
    if (seen.has(key)) throw new Error(`«${name}» compare due volte: rendi i nomi distinguibili`);
    seen.add(key);
  }
  return names;
}

function createView() {
  const password = h('input', { id: 'password', name: 'password', type: 'password', required: true, minlength: MIN_PASSWORD, autocomplete: 'new-password' });
  const toggle = h('button', { type: 'button', class: 'btn-link', onclick: () => {
    const hidden = password.type === 'password';
    password.type = hidden ? 'text' : 'password';
    toggle.textContent = hidden ? 'Nascondi' : 'Mostra';
  } }, 'Mostra');
  const names = h('textarea', { id: 'names', name: 'names', required: true, placeholder: 'Un nome per riga\nAnna\nLuca\nGiulia' });
  const counter = h('span', { class: 'chip warn', 'aria-live': 'polite' });
  const previewList = h('ul', { class: 'tags' });
  const previewEmpty = h('p', { class: 'preview-empty' }, 'I nomi che scrivi compaiono qui, uno per bigliettino.');

  const count = () => {
    const list = splitNames(names.value);
    const missing = MIN_PARTICIPANTS - list.length;
    counter.className = `chip ${missing > 0 || list.length > MAX_PARTICIPANTS ? 'warn' : ''}`;
    counter.textContent = missing > 0 ? `ne ${missing === 1 ? 'manca' : 'mancano'} ${missing}` : `${list.length} nomi`;
    previewList.replaceChildren(...list.slice(0, MAX_PARTICIPANTS).map((name) => h('li', { class: 'tag static' }, h('span', {}, name))));
    previewEmpty.hidden = list.length > 0;
  };
  names.addEventListener('input', count);
  count();

  const form = h('form', { class: 'card' },
    h('div', { class: 'field' },
      h('label', { for: 'name' }, 'Nome del gruppo'),
      h('input', { id: 'name', name: 'name', required: true, maxlength: 40, placeholder: 'Natale in famiglia' }),
    ),
    h('div', { class: 'field' },
      h('label', { for: 'description' }, 'Descrizione ', h('small', {}, '(facoltativa)')),
      h('textarea', { id: 'description', name: 'description', class: 'short', maxlength: 500, placeholder: 'Budget massimo 20 €, scambio dei regali alla cena del 24…' }),
      h('p', { class: 'muted' }, 'I partecipanti la vedono quando scelgono il proprio nome.'),
    ),
    h('div', { class: 'field' },
      h('label', { for: 'password' }, 'Password del gruppo'),
      h('div', { class: 'with-toggle' }, password, toggle),
      h('p', { class: 'muted' }, `Almeno ${MIN_PASSWORD} caratteri. Serve a chi entra con il codice; più è lunga, più le estrazioni sono al sicuro.`),
    ),
    h('div', { class: 'field' },
      h('div', { class: 'field-head' }, h('label', { for: 'names' }, 'Partecipanti'), counter),
      names,
      h('p', { class: 'muted' }, `Un nome per riga, da ${MIN_PARTICIPANTS} a ${MAX_PARTICIPANTS}.`),
    ),
    h('button', { type: 'submit', class: 'btn block' }, 'Crea gruppo ed estrai'),
  );
  submitter(form, 'Mescolo i bigliettini…', async (data) => {
    const groupName = String(data.get('name')).trim();
    const password = String(data.get('password'));
    if (!groupName) throw new Error('Dai un nome al gruppo');
    if (byteLength(groupName) > MAX_TEXT_BYTES) throw new Error('Nome del gruppo troppo lungo');
    if (password.length < MIN_PASSWORD) throw new Error(`La password deve avere almeno ${MIN_PASSWORD} caratteri`);
    const description = String(data.get('description')).trim();
    if (byteLength(description) > MAX_DESCRIPTION_BYTES) throw new Error('Descrizione troppo lunga');
    const names = parseNames(String(data.get('names')));
    const { master, body } = await buildGroup(groupName, password, names, description);
    const { code } = await api('/api/groups', { method: 'POST', body });
    createdView(groupName, code, master);
  });
  show(
    h('div', { class: 'page-head' }, backLink(), h('h1', {}, 'Nuovo gruppo')),
    h('div', { class: 'split' },
      form,
      h('aside', { class: 'panel preview' }, h('h3', {}, 'Chi partecipa'), previewEmpty, previewList),
    ),
  );
}

function createdView(groupName, code, master) {
  const link = inviteLink(code, master);
  const shareData = { title: `Secret Santa – ${groupName}`, text: `Entra nel Secret Santa «${groupName}» e scopri a chi fare il regalo:`, url: link };
  show(
    h('div', { class: 'page-head' },
      h('span', { class: 'eyebrow' }, 'Estrazioni fatte'),
      h('h1', {}, `«${groupName}» è pronto`),
    ),
    h('div', { class: 'split created' },
      h('section', { class: 'card' },
        h('h3', {}, 'Link di invito'),
        h('div', { class: 'share-box' }, link),
        h('div', { class: 'row even' },
          copyButton('Copia link', link),
          navigator.share && h('button', { type: 'button', class: 'btn outline', onclick: () => navigator.share(shareData).catch(() => {}) }, 'Condividi…'),
        ),
        h('p', { class: 'muted' }, 'Chi apre il link entra senza password: mandalo solo ai partecipanti.'),
      ),
      h('section', { class: 'panel' },
        h('h3', {}, 'Oppure codice + password'),
        h('div', { class: 'code-tiles', 'aria-label': `Codice ${code}` }, [...code].map((char) => h('span', {}, char))),
        copyButton('Copia codice', code, 'ghost'),
        h('p', { class: 'muted' }, 'Con il codice serve anche la password che hai scelto.'),
      ),
      h('p', { class: 'notice wide', role: 'alert' }, 'Salva link o codice adesso: questa pagina non si può riaprire.'),
      h('a', { class: 'btn white wide', href: `#/g/${code}/${toBase64Url(master)}` }, 'Entra nel gruppo e scegli il tuo nome'),
    ),
  );
}

// ---------------------------------------------------------------- join

async function joinView(code, masterText) {
  show(h('p', { class: 'loading' }, 'Carico il gruppo…'));
  let salt;
  try {
    ({ salt } = await api(`/api/groups/${code}/salt`));
  } catch (err) {
    return messageView('Gruppo non trovato', err.status === 404 ? `Nessun gruppo con codice ${code}.` : err.message);
  }
  if (masterText) {
    try {
      const session = { code, salt, ...(await keysFromMaster(fromBase64Url(masterText))) };
      return await groupView(session);
    } catch {
      // Broken or truncated link: fall back to the password.
    }
  }
  const form = h('form', { class: 'card narrow' },
    h('div', { class: 'stack tight' }, h('span', { class: 'eyebrow' }, 'Secret Santa'), h('h2', {}, `Gruppo ${code}`)),
    masterText && h('p', { class: 'error' }, 'Il link di invito non è valido o è incompleto. Entra con la password.'),
    h('div', { class: 'field' },
      h('label', { for: 'password' }, 'Password del gruppo'),
      h('input', { id: 'password', name: 'password', type: 'password', required: true, autocomplete: 'off', autofocus: true }),
    ),
    h('button', { type: 'submit', class: 'btn block' }, 'Entra'),
  );
  submitter(form, 'Verifico…', async (data) => {
    const master = await deriveMasterKey(String(data.get('password')), fromBase64Url(salt));
    await groupView({ code, salt, ...(await keysFromMaster(master)) });
  });
  show(form);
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
      h('button', { type: 'button', class: 'tag', disabled: p.claimed, onclick: () => choose(p) },
        h('span', {}, p.name),
        p.claimed && h('span', { class: 'badge' }, 'già scelto'),
      ),
    )));
    done.textContent = `${claimed} di ${total} hanno già pescato`;
    left.textContent = claimed === total ? 'tutti!' : `${total - claimed === 1 ? 'manca' : 'mancano'} in ${total - claimed}`;
    bar.style.width = `${(claimed / total) * 100}%`;
    hint.textContent = claimed === total
      ? 'Tutti hanno già scoperto il proprio bigliettino. Buon Natale!'
      : 'Tocca il tuo nome per scoprire a chi fare il regalo. Ogni nome si può scegliere una volta sola.';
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
    const sure = await confirmDialog(`Sei davvero ${participant.name}?`, 'Dopo la conferma questo nome non potrà più essere scelto, nemmeno da te.');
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
      h('div', { class: 'stack tight' }, h('span', { class: 'eyebrow' }, `Gruppo ${session.code}`), h('h1', {}, group.name)),
      group.description && h('p', { class: 'note' }, group.description),
      h('div', { class: 'progress' }, h('div', { class: 'progress-labels' }, done, left), h('div', { class: 'bar' }, bar)),
    ),
    h('section', { class: 'stack' },
      h('div', { class: 'stack tight' }, h('h2', {}, 'Chi sei?'), hint),
      list, errorBox,
    ),
  ));
  render();
  refreshTimer = setInterval(refresh, 8000);
}

// Claims a name and returns the decrypted receiver. The one-time token lets this same browser
// repeat the request if the answer gets lost on a bad connection, without reopening the name to others.
async function claim(session, index) {
  const token = toBase64Url(randomBytes(32));
  const body = { index, token };
  const path = `/api/groups/${session.code}`;
  let assignment;
  for (let attempt = 1; ; attempt++) {
    try {
      ({ assignment } = await api(`${path}/claim`, { method: 'POST', auth: session.auth, body }));
      break;
    } catch (err) {
      if (!err.network || attempt === 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  const receiver = await open(session.key, assignment, `${session.salt}|draw|${index}`);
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
  const scene = template('tpl-scene');
  const slot = (name) => scene.querySelector(`[data-slot=${name}]`);
  slot('group').textContent = groupName;
  slot('hello').textContent = `Ciao ${giver}!`;
  slot('receiver').textContent = receiver;
  const length = [...receiver].length;
  if (length > 9) scene.querySelector('.reveal-name').classList.add(length > 22 ? 'xlong' : 'long');

  const deer = scene.querySelector('.deer');
  for (const extra of ['d3', 'd2']) {
    const clone = deer.cloneNode(true);
    clone.classList.add(extra);
    deer.after(clone);
  }

  scene.querySelector('[data-act=download]').addEventListener('click', () => downloadCard(groupName, giver, receiver));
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

async function downloadCard(groupName, giver, receiver) {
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
  fitText(ctx, groupName.toLocaleUpperCase('it'), maxWidth, 30, 700, sans);
  ctx.fillText(groupName.toLocaleUpperCase('it'), centre, 215);

  ctx.fillStyle = '#ffffff';
  fitText(ctx, `Ciao ${giver}!`, maxWidth, 80, 800, display);
  ctx.fillText(`Ciao ${giver}!`, centre, 400);
  ctx.fillStyle = '#dbe1f7';
  ctx.font = `500 42px ${sans}`;
  ctx.fillText('Devi fare il regalo a', centre, 500);

  ctx.fillStyle = '#ffc94d';
  fitText(ctx, receiver, maxWidth, 210, 800, display);
  ctx.fillText(receiver, centre, 690);

  ctx.fillStyle = '#33406b';
  ctx.font = `700 38px ${sans}`;
  ctx.fillText('Acqua in bocca!', centre, 1200);

  canvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const safeName = giver.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'secret-santa';
    h('a', { href: url, download: `bigliettino-${safeName}.png` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, 'image/png');
}

// ---------------------------------------------------------------- router

function messageView(title, text) {
  show(h('section', { class: 'card narrow' }, h('h2', {}, title), h('p', {}, text), h('a', { class: 'btn block', href: '#/' }, 'Torna all’inizio')));
}

function route() {
  if (!globalThis.crypto?.subtle) {
    return messageView('Connessione non sicura', 'Questa app funziona solo su HTTPS (o su localhost).');
  }
  const [, section, code, master] = location.hash.split('/');
  if (section === 'crea') return createView();
  if (section === 'g' && /^[A-Za-z2-9]{6}$/.test(code ?? '')) {
    return joinView(code.toUpperCase(), master).catch((err) => messageView('Errore', err.message));
  }
  return homeView();
}

decorate();
window.addEventListener('hashchange', route);
route();
