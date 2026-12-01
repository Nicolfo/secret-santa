# Secret Santa

Web app per organizzare un Secret Santa a gruppi. Le estrazioni sono cifrate nel browser: il server
conserva solo dati illeggibili, quindi nemmeno chi amministra il database può sapere chi regala a chi.

## Come funziona

1. **Crea un gruppo**: scegli nome, password, lista dei partecipanti (da 3 a 100) e, se vuoi, una descrizione
   (budget, data dello scambio…) che i partecipanti leggono quando scelgono il proprio nome. L'estrazione avviene
   subito: ognuno riceve un regalo da una sola persona e nessuno pesca se stesso.
2. **Condividi**: ottieni un link di invito e un codice di 6 caratteri. Chi apre il link entra
   direttamente; chi usa il codice deve inserire anche la password.
3. **Scopri il tuo bigliettino**: ogni partecipante sceglie il proprio nome e vede a chi fare il regalo.
   La schermata si vede una volta sola, ma si può scaricare il bigliettino come immagine.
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
- I gruppi vengono eliminati dopo 120 giorni (`GROUP_TTL_DAYS`).

Il server conosce solo quanti partecipanti ha un gruppo e quali posizioni sono già state scelte.

### Limiti

- **Password debole**: chi ha una copia del database può provare password offline. Usa una password lunga.
- **Link di invito**: contiene la chiave. Chi lo possiede insieme a una copia del database può decifrare
  le estrazioni non ancora lette. Mandalo solo ai partecipanti.
- **Codice servito**: chi controlla il server può distribuire JavaScript modificato. È un limite di ogni
  web app che cifra nel browser.
- **Fiducia tra partecipanti**: niente impedisce a un partecipante di scegliere il nome di un altro.

## Sviluppo

Serve Node.js 24 o superiore. Non ci sono dipendenze npm.

```sh
npm start        # http://localhost:8080
npm test
```

| Variabile        | Default                 | Significato                                            |
|------------------|-------------------------|--------------------------------------------------------|
| `PORT`           | `8080`                  | Porta HTTP                                             |
| `DB_PATH`        | `data/secret-santa.db`  | File SQLite                                            |
| `GROUP_TTL_DAYS` | `120`                   | Giorni dopo cui un gruppo viene eliminato (`0` = mai)  |

Fuori da `localhost` l'app funziona solo su HTTPS: i browser non espongono le API di cifratura su HTTP.

## Deploy

Docker:

```sh
docker build -t secret-santa .
docker run -p 8080:8080 -v secret-santa-data:/data secret-santa
```

Kubernetes, con il chart in [`helm/`](helm):

```sh
helm upgrade --install secret-santa ./helm -n secret-santa --create-namespace \
  --set app.imageName=<registry>/secret-santa \
  --set app.imageTag=<tag> \
  --set ingress.externalName=<hostname>
```

Il chart crea Deployment, Service, Ingress e un PVC per il file SQLite. Il database è un singolo file su
un volume `ReadWriteOnce`: non scalare oltre una replica.

[`deploy/deploy.sh`](deploy/deploy.sh) esegue build, push e `helm upgrade --install` in un solo comando;
registry, contesto e namespace si impostano con variabili d'ambiente (vedi l'intestazione dello script).

## Licenza

[MIT](LICENSE)
