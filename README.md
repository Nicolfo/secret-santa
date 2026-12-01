# Secret Santa

Web app per organizzare un Secret Santa a gruppi. Le estrazioni sono cifrate nel browser: il server
conserva solo dati illeggibili, quindi nemmeno chi amministra il database può sapere chi regala a chi.

**Provala:** <https://secret-santa.cloud>

## Come funziona

1. **Crea un gruppo**: scegli nome, password, lista dei partecipanti (da 3 a 100) e, se vuoi, una descrizione
   (budget, data dello scambio…) che i partecipanti leggono quando scelgono il proprio nome. L'estrazione avviene
   subito: ognuno riceve un regalo da una sola persona e nessuno pesca se stesso.
2. **Condividi**: ottieni un link di invito e un codice di 6 caratteri. Chi apre il link entra
   direttamente; chi usa il codice deve inserire anche la password.
3. **Scopri il tuo bigliettino**: ogni partecipante sceglie il proprio nome, Babbo Natale passa con la slitta
   e gli consegna il regalo che contiene il nome estratto. La schermata si vede una volta sola, ma si può
   scaricare il bigliettino come immagine.
4. Un nome già scelto non è più selezionabile da nessuno.

## Sicurezza

Tutta la crittografia gira nel browser ([`public/crypto.js`](public/crypto.js)):

```
password + salt --PBKDF2 (600.000 iterazioni)--> chiave master
chiave master --HKDF--> token di accesso   (dimostra che conosci la password)
chiave master --HKDF--> chiave AES-GCM     (cifra nomi ed estrazioni)
```

- Il server riceve solo testo cifrato: nome e descrizione del gruppo, nomi dei partecipanti ed estrazioni.
  Password e chiavi non lo raggiungono mai; del token di accesso conserva solo l'hash.
- Ogni testo è riempito a 64 byte prima della cifratura, così la lunghezza di un nome non rivela nulla.
  La descrizione è riempita a 1024 byte e salvata anche quando è vuota: il server non sa se un gruppo ne ha una.
- Il link di invito porta la chiave master dopo il `#`, la parte dell'URL che il browser non invia al server.
- Quando un partecipante legge la propria estrazione, il server la cancella (al più tardi dopo 10 minuti).
  Quando tutti hanno letto, le tabelle non contengono più alcuna estrazione.
- I gruppi vengono eliminati dopo 120 giorni (`GROUP_TTL_DAYS`).

Il server conosce solo quanti partecipanti ha un gruppo, quali posizioni sono già state scelte e quando.

Non esiste recupero: senza password e senza link di invito le estrazioni non lette sono perse.

### Limiti

- **Password debole**: chi ha una copia del database può provare password offline. Usa una password lunga.
- **Link di invito**: contiene la chiave. Chi lo possiede insieme a una copia del database può decifrare
  le estrazioni non ancora lette. Mandalo solo ai partecipanti.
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

Fuori da `localhost` l'app funziona solo su HTTPS: i browser non espongono le API di cifratura su HTTP.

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

Il chart crea Deployment, Service, Ingress con TLS e il cluster Postgres. I dati sopravvivono al riavvio dei
pod, ma il chart non configura backup: con uno storage locale al nodo (come `local-path`, il default) la
perdita del disco li cancella.

[`deploy/deploy.sh`](deploy/deploy.sh) esegue build, push e `helm upgrade --install` in un solo comando;
registry, contesto e namespace si impostano con variabili d'ambiente (vedi l'intestazione dello script).

### Migrazione dalla versione 1

La versione 1 salvava i dati in un file SQLite. Per portare i gruppi esistenti su Postgres:

```sh
DATABASE_URL=postgresql://... node scripts/migrate-from-sqlite.js secret-santa.db
```

Lo script copia solo testo cifrato e salta i gruppi già presenti. Password e chiavi restano valide; nei link di
invito già condivisi va sostituito l'hostname, se è cambiato.

## Licenza

[MIT](LICENSE)

I font in [`public/fonts`](public/fonts) (Bricolage Grotesque e DM Sans) sono distribuiti con licenza
SIL Open Font License 1.1: i testi sono nella stessa cartella.
