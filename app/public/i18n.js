// Italian for Italian browsers, English for everybody else; the IT/EN switch in the header overrides it.
// A string is either plain text or a function of its parameters.
const STRINGS = {
  it: {
    'lang.label': 'Lingua',
    'meta.title': 'Secret Santa – estrazione online gratis per lo scambio dei regali',
    'meta.description': 'Organizza un Secret Santa in un minuto: scrivi i nomi, condividi un link e ognuno scopre a chi fare il regalo. Gratis, senza registrazione, con estrazioni cifrate nel tuo browser.',
    'footer': 'Le estrazioni sono cifrate nel tuo browser: sul server non c’è nulla di leggibile.',

    'home.title': 'Pesca un nome.',
    'home.titleAccent': 'Il resto è un segreto.',
    'home.lead': 'Crea un gruppo, condividi il link e ognuno scopre a chi fare il regalo.',
    'home.create': 'Crea un nuovo gruppo',
    'home.invited': 'Ti hanno invitato? Apri il link che hai ricevuto.',
    'steps.title': 'Come funziona',
    'steps.1.title': 'Crea il gruppo',
    'steps.1.text': 'Nome e partecipanti. L’estrazione avviene subito: nessuno pesca se stesso.',
    'steps.2.title': 'Condividi il link',
    'steps.2.text': 'Chi lo apre entra direttamente nel gruppo: mandalo solo ai partecipanti.',
    'steps.3.title': 'Scopri il tuo nome',
    'steps.3.text': 'Ognuno sceglie il proprio nome e riceve il suo bigliettino. Si vede una volta sola.',

    'back': '‹ Indietro',
    'create.title': 'Nuovo gruppo',
    'create.name': 'Nome del gruppo',
    'create.namePlaceholder': 'Natale in famiglia',
    'create.description': 'Descrizione ',
    'create.optional': '(facoltativa)',
    'create.descriptionPlaceholder': 'Budget massimo 20 €, scambio dei regali alla cena del 24…',
    'create.descriptionHint': 'I partecipanti la vedono quando scelgono il proprio nome.',
    'create.names': 'Partecipanti',
    'create.namesPlaceholder': 'Un nome per riga\nAnna\nLuca\nGiulia',
    'create.namesHint': ({ min, max }) => `Un nome per riga, da ${min} a ${max}.`,
    'create.count': ({ n }) => `${n} nomi`,
    'create.missing': ({ n }) => (n === 1 ? 'ne manca 1' : `ne mancano ${n}`),
    'create.submit': 'Crea gruppo ed estrai',
    'create.busy': 'Mescolo i bigliettini…',
    'create.preview': 'Chi partecipa',
    'create.previewEmpty': 'I nomi che scrivi compaiono qui, uno per bigliettino.',
    'create.needName': 'Dai un nome al gruppo',
    'create.nameTooLong': 'Nome del gruppo troppo lungo',
    'create.descriptionTooLong': 'Descrizione troppo lunga',
    'create.tooFew': ({ min }) => `Servono almeno ${min} partecipanti`,
    'create.tooMany': ({ max }) => `Al massimo ${max} partecipanti`,
    'create.personTooLong': ({ name }) => `Nome troppo lungo: «${name}»`,
    'create.duplicate': ({ name }) => `«${name}» compare due volte: rendi i nomi distinguibili`,

    'created.eyebrow': 'Estrazioni fatte',
    'created.title': ({ name }) => `«${name}» è pronto`,
    'created.link': 'Link di invito',
    'created.copy': 'Copia link',
    'created.copied': 'Copiato ✓',
    'created.copyFailed': 'Seleziona il testo a mano',
    'created.share': 'Condividi…',
    'created.shareTitle': ({ name }) => `Secret Santa – ${name}`,
    'created.shareText': ({ name }) => `Entra nel Secret Santa «${name}» e scopri a chi fare il regalo:`,
    'created.hint': 'Chi apre il link entra nel gruppo: mandalo solo ai partecipanti.',
    'created.notice': 'Salva il link adesso: questa pagina non si può riaprire, e senza link il gruppo è perso.',
    'created.enter': 'Entra nel gruppo e scegli il tuo nome',

    'join.loading': 'Carico il gruppo…',
    'join.badLinkTitle': 'Link non valido',
    'join.badLink': 'Il link di invito è incompleto o sbagliato. Chiedi a chi ha creato il gruppo di rimandartelo.',
    'join.notFoundTitle': 'Gruppo non trovato',
    'join.notFound': 'Questo gruppo non esiste più, oppure il link è sbagliato.',
    'message.home': 'Torna all’inizio',
    'message.error': 'Errore',

    'group.who': 'Chi sei?',
    'group.hint': 'Tocca il tuo nome per scoprire a chi fare il regalo. Ogni nome si può scegliere una volta sola.',
    'group.hintDone': 'Tutti hanno già scoperto il proprio bigliettino. Buon Natale!',
    'group.taken': 'già scelto',
    'group.done': ({ claimed, total }) => `${claimed} di ${total} hanno già pescato`,
    'group.left': ({ n }) => (n === 1 ? 'ne manca 1' : `ne mancano ${n}`),
    'group.all': 'tutti!',

    'confirm.title': ({ name }) => `Sei davvero ${name}?`,
    'confirm.text': 'Dopo la conferma questo nome non potrà più essere scelto, nemmeno da te.',
    'confirm.yes': 'Sì, sono io',
    'confirm.no': 'Annulla',

    'reveal.hello': ({ name }) => `Ciao ${name}!`,
    'reveal.arriving': 'Babbo Natale sta arrivando…',
    'reveal.giftFor': 'Devi fare il regalo a',
    'reveal.warning': 'Questa schermata si vede una volta sola: scarica il bigliettino prima di chiuderla.',
    'reveal.download': 'Scarica il bigliettino',
    'reveal.replay': 'Rivedi l’animazione',
    'reveal.rotateTitle': 'Gira il telefono in verticale',
    'reveal.rotateText': 'Babbo Natale ha bisogno di spazio per atterrare.',
    'card.hush': 'Acqua in bocca!',
    'card.file': 'bigliettino',
    'card.saveTitle': 'Il tuo bigliettino',
    'card.saveText': 'Tieni premuta l’immagine e scegli «Salva immagine».',
    'card.saveClose': 'Fatto',
    'card.share': 'Condividi',
    'card.download': 'Scarica',
    'card.saveTextButtons': 'Salvalo con i pulsanti qui sotto.',

    'error.network': 'Connessione assente, riprova',
    'error.generic': 'Qualcosa è andato storto',
    'error.badLink': 'Link di invito non valido',
    'error.notFound': 'Gruppo non trovato',
    'error.taken': 'Questo nome è già stato scelto',
    'error.tooMany': 'Troppi tentativi, riprova tra qualche minuto',
    'error.insecureTitle': 'Connessione non sicura',
    'error.insecure': 'Questa app funziona solo su HTTPS (o su localhost).',
  },

  en: {
    'lang.label': 'Language',
    'meta.title': 'Secret Santa – free online gift exchange generator',
    'meta.description': 'Organise a Secret Santa in a minute: add the names, share one link and everyone finds out who their gift goes to. Free, no sign-up, draws encrypted in your browser.',
    'footer': 'Draws are encrypted in your browser: nothing readable is stored on the server.',

    'home.title': 'Draw a name.',
    'home.titleAccent': 'The rest is a secret.',
    'home.lead': 'Create a group, share the link and everyone finds out who to buy a gift for.',
    'home.create': 'Create a new group',
    'home.invited': 'Been invited? Open the link you received.',
    'steps.title': 'How it works',
    'steps.1.title': 'Create the group',
    'steps.1.text': 'A name and the participants. The draw happens right away: nobody draws themselves.',
    'steps.2.title': 'Share the link',
    'steps.2.text': 'Whoever opens it joins the group directly: send it only to the participants.',
    'steps.3.title': 'Find out your name',
    'steps.3.text': 'Everyone picks their own name and gets their card. It is shown only once.',

    'back': '‹ Back',
    'create.title': 'New group',
    'create.name': 'Group name',
    'create.namePlaceholder': 'Family Christmas',
    'create.description': 'Description ',
    'create.optional': '(optional)',
    'create.descriptionPlaceholder': 'Budget up to €20, gifts exchanged at dinner on the 24th…',
    'create.descriptionHint': 'Participants see it when they pick their name.',
    'create.names': 'Participants',
    'create.namesPlaceholder': 'One name per line\nAnna\nLuca\nGiulia',
    'create.namesHint': ({ min, max }) => `One name per line, from ${min} to ${max}.`,
    'create.count': ({ n }) => `${n} names`,
    'create.missing': ({ n }) => `${n} more needed`,
    'create.submit': 'Create group and draw',
    'create.busy': 'Shuffling the names…',
    'create.preview': 'Who’s in',
    'create.previewEmpty': 'The names you type show up here, one per card.',
    'create.needName': 'Give the group a name',
    'create.nameTooLong': 'The group name is too long',
    'create.descriptionTooLong': 'The description is too long',
    'create.tooFew': ({ min }) => `At least ${min} participants are needed`,
    'create.tooMany': ({ max }) => `No more than ${max} participants`,
    'create.personTooLong': ({ name }) => `Name too long: “${name}”`,
    'create.duplicate': ({ name }) => `“${name}” appears twice: make the names distinguishable`,

    'created.eyebrow': 'Draw done',
    'created.title': ({ name }) => `“${name}” is ready`,
    'created.link': 'Invite link',
    'created.copy': 'Copy link',
    'created.copied': 'Copied ✓',
    'created.copyFailed': 'Select the text by hand',
    'created.share': 'Share…',
    'created.shareTitle': ({ name }) => `Secret Santa – ${name}`,
    'created.shareText': ({ name }) => `Join the Secret Santa “${name}” and find out who your gift goes to:`,
    'created.hint': 'Whoever opens the link joins the group: send it only to the participants.',
    'created.notice': 'Save the link now: this page cannot be reopened, and without the link the group is lost.',
    'created.enter': 'Enter the group and pick your name',

    'join.loading': 'Loading the group…',
    'join.badLinkTitle': 'Invalid link',
    'join.badLink': 'The invite link is incomplete or wrong. Ask whoever created the group to send it again.',
    'join.notFoundTitle': 'Group not found',
    'join.notFound': 'This group no longer exists, or the link is wrong.',
    'message.home': 'Back to the start',
    'message.error': 'Error',

    'group.who': 'Who are you?',
    'group.hint': 'Tap your name to find out who your gift goes to. Each name can be picked only once.',
    'group.hintDone': 'Everyone has already opened their card. Merry Christmas!',
    'group.taken': 'taken',
    'group.done': ({ claimed, total }) => `${claimed} of ${total} have drawn`,
    'group.left': ({ n }) => `${n} to go`,
    'group.all': 'everyone!',

    'confirm.title': ({ name }) => `Are you really ${name}?`,
    'confirm.text': 'Once you confirm, this name cannot be picked again, not even by you.',
    'confirm.yes': 'Yes, that’s me',
    'confirm.no': 'Cancel',

    'reveal.hello': ({ name }) => `Hi ${name}!`,
    'reveal.arriving': 'Santa is on his way…',
    'reveal.giftFor': 'Your gift goes to',
    'reveal.warning': 'This screen is shown only once: download the card before closing it.',
    'reveal.download': 'Download the card',
    'reveal.replay': 'Replay the animation',
    'reveal.rotateTitle': 'Turn your phone upright',
    'reveal.rotateText': 'Santa needs room to land.',
    'card.hush': 'Keep it secret!',
    'card.file': 'card',
    'card.saveTitle': 'Your card',
    'card.saveText': 'Press and hold the image, then choose “Save image”.',
    'card.saveClose': 'Done',
    'card.share': 'Share',
    'card.download': 'Download',
    'card.saveTextButtons': 'Save it with the buttons below.',

    'error.network': 'No connection, try again',
    'error.generic': 'Something went wrong',
    'error.badLink': 'Invalid invite link',
    'error.notFound': 'Group not found',
    'error.taken': 'This name has already been taken',
    'error.tooMany': 'Too many attempts, try again in a few minutes',
    'error.insecureTitle': 'Insecure connection',
    'error.insecure': 'This app only works over HTTPS (or on localhost).',
  },
};

const STORAGE_KEY = 'secret-santa-lang';

function initialLang() {
  // /?lang=it and /?lang=en are the addresses search engines index for each language.
  const asked = new URLSearchParams(location.search).get('lang');
  if (asked in STRINGS) return asked;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved in STRINGS) return saved;
  } catch {
    // Storage blocked (private window): fall back to the browser language.
  }
  const preferred = (navigator.languages?.[0] ?? navigator.language ?? '').toLowerCase();
  return preferred.startsWith('it') ? 'it' : 'en';
}

let lang = initialLang();
document.documentElement.lang = lang;

export const getLang = () => lang;

export function setLang(next) {
  if (!(next in STRINGS)) return;
  lang = next;
  document.documentElement.lang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Not saved: the choice lasts until the page is closed.
  }
  // A ?lang= in the address would win over the choice at the next reload: drop it, keep the invite link.
  if (location.search) history.replaceState(null, '', location.pathname + location.hash);
}

export function t(key, params = {}) {
  const text = STRINGS[lang][key] ?? STRINGS.it[key] ?? key;
  return typeof text === 'function' ? text(params) : text;
}

// Fills the static markup of index.html: data-i18n sets the text, data-i18n-label the aria-label.
export function translate(root) {
  if (root === document) {
    document.title = t('meta.title');
    document.querySelector('meta[name=description]')?.setAttribute('content', t('meta.description'));
  }
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-label]')) el.setAttribute('aria-label', t(el.dataset.i18nLabel));
}
