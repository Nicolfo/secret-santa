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
altra lingua, e si cambia con il selettore IT / EN in alto ([`public/i18n.js`](public/i18n.js)).

## Sicurezza

Tutta la crittografia gira nel browser ([`public/crypto.js`](public/crypto.js)):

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
- I gruppi vengono eliminati dopo 120 giorni (`GROUP_TTL_DAYS`).
- Creare un gruppo non richiede un account: l'unico freno a chi volesse riempire il database è un limite di
  30 gruppi all'ora per indirizzo (`CREATE_LIMIT_PER_HOUR`).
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

## Sviluppo

Servono Node.js 24 o superiore e un database Postgres.

```sh
npm install
docker run -d --name secret-santa-db -p 5432:5432 -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=secret_santa postgres:17-alpine
DATABASE_URL=postgresql://postgres:dev@localhost:5432/secret_santa npm start   # http://localhost:8080
npm test
```

I test non hanno bisogno di un database: usano un Postgres in-process ([PGlite](https://pglite.dev)).
Le tabelle vengono create all'avvio.

| Variabile        | Default       | Significato                                            |
|------------------|---------------|--------------------------------------------------------|
| `DATABASE_URL`   | obbligatoria  | Stringa di connessione Postgres                        |
| `PORT`           | `8080`        | Porta HTTP                                             |
| `GROUP_TTL_DAYS` | `120`         | Giorni dopo cui un gruppo viene eliminato (`0` = mai)  |
| `PUBLIC_URL`     | vuota         | Indirizzo pubblico, es. `https://secret-santa.cloud`: serve a sitemap e anteprime dei link |
| `CREATE_LIMIT_PER_HOUR` | `30`   | Gruppi che un indirizzo può creare in un'ora (`0` = nessun limite) |

Fuori da `localhost` l'app funziona solo su HTTPS: i browser non espongono le API di cifratura su HTTP.

Il limite sui gruppi legge l'indirizzo del client dall'ultimo valore di `X-Forwarded-For`, quello scritto dal
reverse proxy. L'app non deve essere raggiungibile direttamente, altrimenti l'header si può falsificare.

### Motori di ricerca

La pagina si può indicizzare. Il server risponde a `/robots.txt` (esclude `/api/`) e, se `PUBLIC_URL` è
impostata, a `/sitemap.xml` con le due lingue: `/?lang=it` e `/?lang=en`. Con `PUBLIC_URL` la pagina dichiara
anche le alternative `hreflang` e l'immagine di anteprima (`public/og.png`) per chi condivide il link.

I gruppi non finiscono nei motori di ricerca: codice e chiave stanno dopo il `#`, che i crawler non leggono, e
`/api/` è escluso.

## Deploy

Docker:

```sh
docker build -t secret-santa .
docker run -p 8080:8080 -e DATABASE_URL=postgresql://... secret-santa
```

Kubernetes, con il chart in [`helm/`](helm). Il cluster deve già avere:

- l'operatore [CloudNativePG](https://cloudnative-pg.io): il chart crea un cluster Postgres dedicato;
- [cert-manager](https://cert-manager.io) con un `ClusterIssuer` HTTP-01: l'Ingress lo richiama con
  l'annotation `cert-manager.io/cluster-issuer`, e l'hostname deve già puntare al cluster.

```sh
helm dependency update ./helm
helm upgrade --install secret-santa ./helm -n secret-santa --create-namespace \
  --set app.imageName=<registry>/secret-santa \
  --set app.imageTag=<tag> \
  --set ingress.externalName=<hostname> \
  --set ingress.ingressClassName=<classe> \
  --set 'ingress.annotations.cert-manager\.io/cluster-issuer=<issuer>'
```

Il chart crea Deployment, Service, Ingress con TLS e il cluster Postgres, e imposta `PUBLIC_URL` a
`https://<hostname>`. I dati sopravvivono al riavvio dei
pod, ma il chart non configura backup: con uno storage locale al nodo (come `local-path`, il default) la
perdita del disco li cancella.

[`deploy/deploy.sh`](deploy/deploy.sh) esegue build, push e `helm upgrade --install` in un solo comando;
registry, contesto e namespace si impostano con variabili d'ambiente (vedi l'intestazione dello script).

### Migrazione dalla versione 1

La versione 1 salvava i dati in un file SQLite. Per portare i gruppi esistenti su Postgres:

```sh
DATABASE_URL=postgresql://... node scripts/migrate-from-sqlite.js secret-santa.db
```

Lo script copia solo testo cifrato e salta i gruppi già presenti. Le chiavi restano valide; nei link di
invito già condivisi va sostituito l'hostname, se è cambiato. I gruppi creati con una password si aprono
solo dal link di invito: l'accesso con codice e password non esiste più.

## Licenza

[MIT](LICENSE)

I font in [`public/fonts`](public/fonts) (Bricolage Grotesque e DM Sans) sono distribuiti con licenza
SIL Open Font License 1.1: i testi sono nella stessa cartella.
