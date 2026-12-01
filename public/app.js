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

function confirmDialog(text) {
  const dialog = document.getElementById('confirm');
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

function copyButton(label, text) {
  const button = h('button', { type: 'button', class: 'secondary', onclick: async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copiato ✓';
    } catch {
      button.textContent = 'Copia non riuscita: seleziona il testo a mano';
    }
    setTimeout(() => { button.textContent = label; }, 2000);
  } }, label);
  return button;
}

const inviteLink = (code, master) => `${location.origin}/#/g/${code}/${toBase64Url(master)}`;

// ---------------------------------------------------------------- home

function homeView() {
  const joinForm = h('form', {},
    h('label', { for: 'code' }, 'Codice gruppo'),
    h('input', { id: 'code', name: 'code', class: 'code-input', required: true, maxlength: 6, autocomplete: 'off', autocapitalize: 'characters', placeholder: 'ABC234' }),
    h('button', { type: 'submit' }, 'Entra'),
  );
  submitter(joinForm, 'Cerco il gruppo…', async (data) => {
    const code = String(data.get('code')).trim().toUpperCase();
    if (!/^[A-Z2-9]{6}$/.test(code)) throw new Error('Il codice è di 6 caratteri (lettere e cifre)');
    await api(`/api/groups/${code}/salt`);
    location.hash = `#/g/${code}`;
  });
  show(
    h('section', { class: 'card' },
      h('h1', {}, 'Crea un gruppo'),
      h('p', { class: 'muted' }, 'Scegli nome, password e partecipanti: avrai un link di invito da condividere.'),
      h('a', { class: 'button', href: '#/crea' }, 'Crea un nuovo gruppo'),
    ),
    h('section', { class: 'card' },
      h('h1', {}, 'Entra in un gruppo'),
      h('p', { class: 'muted' }, 'Hai ricevuto un codice? Inseriscilo qui. Se hai il link di invito, aprilo direttamente.'),
      joinForm,
    ),
  );
}

// ---------------------------------------------------------------- create

function parseNames(text) {
  const names = text.split(/[\n,;]/).map((name) => name.trim().replace(/\s+/g, ' ')).filter(Boolean);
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
  const form = h('form', { class: 'card' },
    h('h1', {}, 'Nuovo gruppo'),
    h('label', { for: 'name' }, 'Nome del gruppo'),
    h('input', { id: 'name', name: 'name', required: true, maxlength: 40, placeholder: 'Natale in famiglia' }),
    h('label', { for: 'description' }, 'Descrizione (facoltativa)'),
    h('textarea', { id: 'description', name: 'description', class: 'short', maxlength: 500, placeholder: 'Budget massimo 20 €, scambio dei regali alla cena del 24…' }),
    h('p', { class: 'muted' }, 'I partecipanti la vedono quando scelgono il proprio nome.'),
    h('label', { for: 'password' }, 'Password del gruppo'),
    h('input', { id: 'password', name: 'password', type: 'password', required: true, minlength: MIN_PASSWORD, autocomplete: 'new-password' }),
    h('p', { class: 'muted' }, `Almeno ${MIN_PASSWORD} caratteri. Serve a chi entra con il codice; più è lunga, più le estrazioni sono al sicuro.`),
    h('label', { for: 'names' }, 'Partecipanti'),
    h('textarea', { id: 'names', name: 'names', required: true, placeholder: 'Un nome per riga\nAnna\nLuca\nGiulia' }),
    h('button', { type: 'submit' }, 'Crea gruppo ed estrai'),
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
  show(form);
}

function createdView(groupName, code, master) {
  const link = inviteLink(code, master);
  const shareData = { title: `Secret Santa – ${groupName}`, text: `Entra nel Secret Santa «${groupName}» e scopri a chi fare il regalo:`, url: link };
  show(
    h('section', { class: 'card' },
      h('h1', {}, `«${groupName}» è pronto 🎁`),
      h('p', {}, 'Le estrazioni sono fatte. Condividi il link di invito con i partecipanti:'),
      h('div', { class: 'share-box' }, link),
      copyButton('Copia link di invito', link),
      navigator.share && h('button', { type: 'button', class: 'secondary', onclick: () => navigator.share(shareData).catch(() => {}) }, 'Condividi…'),
      h('p', { class: 'muted' }, 'Chi apre il link entra senza password: mandalo solo ai partecipanti.'),
    ),
    h('section', { class: 'card' },
      h('h2', {}, 'Oppure codice + password'),
      h('div', { class: 'share-box big-code' }, code),
      copyButton('Copia codice', code),
      h('p', { class: 'muted' }, 'Con il codice serve anche la password che hai scelto. Salvati link o codice: questa pagina non si può riaprire.'),
    ),
    h('a', { class: 'button', href: `#/g/${code}/${toBase64Url(master)}` }, 'Entra nel gruppo e scegli il tuo nome'),
  );
}

// ---------------------------------------------------------------- join

async function joinView(code, masterText) {
  show(h('section', { class: 'card' }, h('p', {}, 'Carico il gruppo…')));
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
  const form = h('form', { class: 'card' },
    h('h1', {}, `Gruppo ${code}`),
    masterText && h('p', { class: 'error' }, 'Il link di invito non è valido o è incompleto. Entra con la password.'),
    h('label', { for: 'password' }, 'Password del gruppo'),
    h('input', { id: 'password', name: 'password', type: 'password', required: true, autocomplete: 'off', autofocus: true }),
    h('button', { type: 'submit' }, 'Entra'),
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
  const list = h('ul', { class: 'names' });
  const errorBox = h('p', { class: 'error', role: 'alert', hidden: true });

  const render = () => {
    const everyoneDone = group.participants.every((p) => p.claimed);
    list.replaceChildren(...group.participants.map((p) => h('li', {},
      h('button', { type: 'button', disabled: p.claimed, onclick: () => choose(p) },
        h('span', {}, p.name),
        p.claimed && h('span', { class: 'tag' }, 'già scelto'),
      ),
    )));
    hint.textContent = everyoneDone
      ? 'Tutti hanno già scoperto il proprio bigliettino. Buon Natale! 🎄'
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
    const sure = await confirmDialog(`Sei davvero ${participant.name}? Dopo la conferma questo nome non potrà più essere scelto, nemmeno da te.`);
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

  const hint = h('p', { class: 'muted' });
  show(h('section', { class: 'card' }, 
    h('h1', {}, group.name),
    group.description && h('p', { class: 'description' }, group.description),
    h('h2', {}, 'Chi sei?'), hint, list, errorBox,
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

function revealView(groupName, giver, receiver) {
  show(
    h('section', { class: 'card reveal' },
      h('p', { class: 'muted' }, groupName),
      h('h1', {}, `Ciao ${giver}!`),
      h('p', {}, 'Devi fare il regalo a'),
      h('div', { class: 'receiver' }, receiver),
      h('p', { class: 'warning', role: 'alert' }, '⚠️ Attenzione: non potrai più vedere questa schermata. Scarica il bigliettino prima di chiuderla.'),
      h('button', { type: 'button', onclick: () => downloadCard(groupName, giver, receiver) }, 'Scarica il bigliettino'),
    ),
  );
}

function fitText(ctx, text, maxWidth, size, family) {
  do {
    ctx.font = `bold ${size}px ${family}`;
    size -= 4;
  } while (ctx.measureText(text).width > maxWidth && size > 24);
}

function downloadCard(groupName, giver, receiver) {
  const width = 1000;
  const height = 1300;
  const canvas = h('canvas', { width, height });
  const ctx = canvas.getContext('2d');
  const serif = 'Georgia, "Times New Roman", serif';

  ctx.fillStyle = '#b3202a';
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = '#fdf8ee';
  ctx.fillRect(50, 50, width - 100, height - 100);
  ctx.strokeStyle = '#f4d58d';
  ctx.lineWidth = 8;
  ctx.strokeRect(80, 80, width - 160, height - 160);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const centre = width / 2;
  const maxWidth = width - 260;

  ctx.font = '150px serif';
  ctx.fillText('🎁', centre, 240);

  ctx.fillStyle = '#14432f';
  ctx.font = `bold 76px ${serif}`;
  ctx.fillText('Secret Santa', centre, 410);
  ctx.fillStyle = '#66756d';
  fitText(ctx, groupName, maxWidth, 44, serif);
  ctx.fillText(groupName, centre, 490);

  ctx.fillStyle = '#23302a';
  fitText(ctx, `Ciao ${giver}!`, maxWidth, 56, serif);
  ctx.fillText(`Ciao ${giver}!`, centre, 660);
  ctx.font = `44px ${serif}`;
  ctx.fillText('Devi fare il regalo a', centre, 750);

  ctx.fillStyle = '#b3202a';
  fitText(ctx, receiver, maxWidth, 120, serif);
  ctx.fillText(receiver, centre, 920);

  ctx.fillStyle = '#66756d';
  ctx.font = `36px ${serif}`;
  ctx.fillText('Acqua in bocca! 🤫', centre, 1120);

  canvas.toBlob((blob) => {
    const url = URL.createObjectURL(blob);
    const safeName = giver.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'secret-santa';
    h('a', { href: url, download: `bigliettino-${safeName}.png` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }, 'image/png');
}

// ---------------------------------------------------------------- router

function messageView(title, text) {
  show(h('section', { class: 'card' }, h('h1', {}, title), h('p', {}, text), h('a', { class: 'button', href: '#/' }, 'Torna all’inizio')));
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

window.addEventListener('hashchange', route);
route();
