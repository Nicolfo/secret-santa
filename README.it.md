# Secret Santa

[English](README.md) · **Italiano**

Web app per organizzare un Secret Santa a gruppi. Le estrazioni sono cifrate nel browser: il server
conserva solo dati illeggibili, quindi nemmeno chi amministra il database può sapere chi regala a chi.

**Provala:** <https://secret-santa.cloud>

![La home: «Pesca un nome. Il resto è un segreto.»](docs/screenshots/it/home.png)

| Scegli il tuo nome | Arriva Babbo Natale | Il regalo si apre |
| --- | --- | --- |
| ![Pagina del gruppo con i nomi da scegliere](docs/screenshots/it/group.png) | ![Babbo Natale in slitta lascia cadere il regalo](docs/screenshots/it/sleigh.png) | ![Il regalo aperto mostra il nome estratto](docs/screenshots/it/gift.png) |

<p align="center">
  <img src="docs/screenshots/it/mobile-home.png" alt="Home su telefono" width="240">
  <img src="docs/screenshots/it/mobile-group.png" alt="Scelta del nome su telefono" width="240">
  <img src="docs/screenshots/it/mobile-gift.png" alt="Nome estratto su telefono" width="240">
</p>

## Come funziona

1. **Crea un gruppo**: scegli nome, lista dei partecipanti (da 3 a 100) e, se vuoi, una descrizione
   (budget, data dello scambio…) che i partecipanti leggono quando scelgono il proprio nome. L'estrazione avviene
   subito: ognuno riceve un regalo da una sola persona e nessuno pesca se stesso.
2. **Condividi**: ottieni un link di invito. Chi lo apre entra direttamente nel gruppo: non ci sono
   password né codici da ricordare.
3. **Scopri il tuo bigliettino**: ogni partecipante sceglie il proprio nome, Babbo Natale passa con la slitta
   e gli consegna il regalo che contiene il nome estratto. La schermata si vede una volta sola, ma il
   bigliettino si può salvare come immagine: si apre in un riquadro con i pulsanti *Scarica* e *Condividi*
   dove il browser li supporta. Su iPhone e nei browser interni delle app (Telegram, Instagram…), dove il
   download non funziona, si salva tenendo premuta l'immagine.
4. Un nome già scelto non è più selezionabile da nessuno.

L'interfaccia è in italiano e in inglese: parte in italiano se il browser è in italiano, in inglese per ogni
altra lingua, e si cambia con il selettore IT / EN in alto ([`app/public/i18n.js`](app/public/i18n.js)).

## Sicurezza

Tutta la crittografia gira nel browser ([`app/public/crypto.js`](app/public/crypto.js)):

```
chiave master: 32 byte casuali, generati alla creazione del gruppo
chiave master --HKDF--> token di accesso   (dimostra che hai il link di invito)
chiave master --HKDF--> chiave AES-GCM     (cifra nomi ed estrazioni)
```

Non c'è nessuna password: la chiave è casuale e viaggia solo nel link di invito, quindi non si può indovinare
né provare per tentativi.

- Il server riceve solo testo cifrato: nome e descrizione del gruppo, nomi dei partecipanti ed estrazioni.
  Le chiavi non lo raggiungono mai; del token di accesso conserva solo l'hash.
- Ogni testo è riempito a 64 byte prima della cifratura, così la lunghezza di un nome non rivela nulla.
  La descrizione è riempita a 1024 byte e salvata anche quando è vuota: il server non sa se un gruppo ne ha una.
- Il link di invito porta la chiave master dopo il `#`, la parte dell'URL che il browser non invia al server.
- Quando un partecipante legge la propria estrazione, il server la cancella (al più tardi dopo 10 minuti).
  Quando tutti hanno letto, le tabelle non contengono più alcuna estrazione.
- I gruppi vengono eliminati dopo 120 giorni.
- Creare un gruppo non richiede un account: l'unico freno a chi volesse riempire il database è un limite di
  30 gruppi all'ora per indirizzo.
- Dopo 20 token sbagliati in 10 minuti un gruppo rifiuta altri tentativi, ma chi ha il link giusto entra
  sempre: un estraneo che conosce il codice di un gruppo non può chiuderne fuori i partecipanti.

Il server conosce solo quanti partecipanti ha un gruppo, quali posizioni sono già state scelte e quando.

Non esiste recupero: senza link di invito il gruppo non si può più aprire e le estrazioni non lette sono perse.

### Limiti

- **Link di invito**: contiene la chiave ed è l'unico modo per entrare. Chi lo possiede entra nel gruppo come
  un partecipante e, con una copia del database, può decifrare le estrazioni non ancora lette. Mandalo solo ai
  partecipanti e conservalo: se va perso non c'è modo di rigenerarlo.
- **Codice servito**: chi controlla il server può distribuire JavaScript modificato. È un limite di ogni
  web app che cifra nel browser.
- **Fiducia tra partecipanti**: niente impedisce a un partecipante di scegliere il nome di un altro.
  Chi ha la chiave del gruppo, a partire da chi lo crea, può scegliere tutti i nomi e leggere ogni estrazione,
  ma i nomi risultano poi già scelti agli occhi degli altri.
- **Copie del database**: un backup fatto prima della lettura contiene ancora le estrazioni cifrate. Inoltre
  Postgres non sovrascrive subito ciò che cancella: il testo cifrato resta nei file di dati finché non passa
  il `VACUUM` e nel WAL finché non viene riciclato. Per leggerlo serve comunque la chiave del gruppo.

## Avvio

Node.js 24 e Postgres: `DATABASE_URL=postgresql://... npm start`, test con `npm test` (senza database).
Fuori da `localhost` va servita in HTTPS, altrimenti i browser non espongono le API di cifratura.
Il sito pubblico gira su Google Cloud Run con un database Neon: [`deploy/cloudrun.sh`](deploy/cloudrun.sh)
lo configura, e la sua intestazione elenca le impostazioni. Ogni push esegue i test; pubblicare una release
GitHub `vX.Y.Z` (uguale alla versione in `package.json`) la mette online ([`.github/workflows`](.github/workflows)).

## Licenza

[MIT](LICENSE)

I font in [`app/public/fonts`](app/public/fonts) (Bricolage Grotesque e DM Sans) sono distribuiti con licenza
SIL Open Font License 1.1: i testi sono nella stessa cartella.
