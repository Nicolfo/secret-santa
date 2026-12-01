# Secret Santa

**English** · [Italiano](README.it.md)

A web app to organise a Secret Santa in groups. Draws are encrypted in the browser: the server only
stores unreadable data, so not even whoever runs the database can tell who gives a gift to whom.

**Try it:** <https://secret-santa.cloud>

![The home page: “Draw a name. The rest is a secret.”](docs/screenshots/en/home.png)

| Pick your name | Santa arrives | The gift opens |
| --- | --- | --- |
| ![Group page with the names to pick from](docs/screenshots/en/group.png) | ![Santa on his sleigh drops the gift](docs/screenshots/en/sleigh.png) | ![The open gift shows the drawn name](docs/screenshots/en/gift.png) |

<p align="center">
  <img src="docs/screenshots/en/mobile-home.png" alt="Home page on a phone" width="240">
  <img src="docs/screenshots/en/mobile-group.png" alt="Picking a name on a phone" width="240">
  <img src="docs/screenshots/en/mobile-gift.png" alt="Drawn name on a phone" width="240">
</p>

## How it works

1. **Create a group**: choose a name, the list of participants (3 to 100) and, if you like, a description
   (budget, date of the exchange…) that participants read when they pick their name. The draw happens right
   away: everyone receives a gift from exactly one person and nobody draws themselves.
2. **Share**: you get an invite link. Whoever opens it joins the group directly: there are no passwords or
   codes to remember.
3. **Find out your name**: each participant picks their own name, Santa flies by on his sleigh and delivers
   the gift that holds the drawn name. The screen is shown only once, but the card can be saved as an
   image: it opens in a dialog with *Download* and *Share* buttons where the browser supports them. On the
   iPhone and in in-app browsers (Telegram, Instagram…), where downloads do not work, it is saved with a
   long press on the image.
4. A name that has been picked can no longer be selected by anyone.

The interface is in Italian and English: it starts in Italian when the browser is in Italian, in English for
any other language, and the IT / EN switch at the top changes it ([`public/i18n.js`](public/i18n.js)).

## Security

All the cryptography runs in the browser ([`public/crypto.js`](public/crypto.js)):

```
master key: 32 random bytes, generated when the group is created
master key --HKDF--> access token   (proves you have the invite link)
master key --HKDF--> AES-GCM key    (encrypts names and draws)
```

There is no password: the key is random and travels only in the invite link, so it cannot be guessed or
brute-forced.

- The server receives only ciphertext: group name and description, participant names and draws.
  The keys never reach it; of the access token it keeps only the hash.
- Every text is padded to 64 bytes before encryption, so the length of a name reveals nothing.
  The description is padded to 1024 bytes and stored even when empty: the server cannot tell whether a group
  has one.
- The invite link carries the master key after the `#`, the part of the URL browsers never send to the server.
- When a participant reads their draw, the server deletes it (after 10 minutes at the latest).
  Once everyone has read theirs, the tables hold no draw at all.
- Groups are deleted after 120 days (`GROUP_TTL_DAYS`).
- Creating a group needs no account: the only brake on someone filling the database is a limit of 30 groups
  per hour per address (`CREATE_LIMIT_PER_HOUR`).
- After 20 wrong tokens in 10 minutes a group refuses further attempts, but whoever has the right link always
  gets in: a stranger who knows a group's code cannot shut its participants out.

The server only knows how many participants a group has, which positions have been picked and when.

There is no recovery: without the invite link the group cannot be opened again and unread draws are lost.

### Limits

- **Invite link**: it holds the key and it is the only way in. Whoever has it joins the group like a
  participant and, with a copy of the database, can decrypt the draws not yet read. Send it only to the
  participants and keep it: if it is lost there is no way to generate it again.
- **Served code**: whoever controls the server can ship modified JavaScript. This is a limit of every web app
  that encrypts in the browser.
- **Trust among participants**: nothing stops a participant from picking somebody else's name.
  Whoever has the group key, starting with its creator, can pick every name and read every draw, but those
  names then show as already taken to everyone else.
- **Database copies**: a backup taken before a draw is read still holds its ciphertext. Postgres also does not
  overwrite what it deletes right away: the ciphertext stays in the data files until `VACUUM` runs and in the
  WAL until it is recycled. Reading it still takes the group key.

## Development

You need Node.js 24 or later and a Postgres database.

```sh
npm install
docker run -d --name secret-santa-db -p 5432:5432 -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=secret_santa postgres:17-alpine
DATABASE_URL=postgresql://postgres:dev@localhost:5432/secret_santa npm start   # http://localhost:8080
npm test
```

The tests need no database: they use an in-process Postgres ([PGlite](https://pglite.dev)).
Tables are created at startup.

| Variable         | Default       | Meaning                                                |
|------------------|---------------|--------------------------------------------------------|
| `DATABASE_URL`   | required      | Postgres connection string                             |
| `PORT`           | `8080`        | HTTP port                                              |
| `GROUP_TTL_DAYS` | `120`         | Days after which a group is deleted (`0` = never)      |
| `PUBLIC_URL`     | empty         | Public address, e.g. `https://secret-santa.cloud`: used by the sitemap and link previews |
| `CREATE_LIMIT_PER_HOUR` | `30`   | Groups one address may create in an hour (`0` = no limit) |

Outside `localhost` the app only works over HTTPS: browsers do not expose the encryption APIs over HTTP.

The group limit reads the client address from the last value of `X-Forwarded-For`, the one written by the
reverse proxy. The app must not be reachable directly, otherwise the header can be forged.

### Search engines

The page can be indexed. The server answers `/robots.txt` (which excludes `/api/`) and, when `PUBLIC_URL` is
set, `/sitemap.xml` with the two languages: `/?lang=it` and `/?lang=en`. With `PUBLIC_URL` the page also
declares the `hreflang` alternates and the preview image (`public/og.png`) for whoever shares the link.

Groups do not end up in search engines: code and key sit after the `#`, which crawlers do not read, and
`/api/` is excluded.

## Deploy

Docker:

```sh
docker build -t secret-santa .
docker run -p 8080:8080 -e DATABASE_URL=postgresql://... secret-santa
```

Kubernetes, with the chart in [`helm/`](helm). The cluster must already have:

- the [CloudNativePG](https://cloudnative-pg.io) operator: the chart creates a dedicated Postgres cluster;
- [cert-manager](https://cert-manager.io) with an HTTP-01 `ClusterIssuer`: the Ingress refers to it with the
  `cert-manager.io/cluster-issuer` annotation, and the hostname must already point to the cluster.

```sh
helm dependency update ./helm
helm upgrade --install secret-santa ./helm -n secret-santa --create-namespace \
  --set app.imageName=<registry>/secret-santa \
  --set app.imageTag=<tag> \
  --set ingress.externalName=<hostname> \
  --set ingress.ingressClassName=<class> \
  --set 'ingress.annotations.cert-manager\.io/cluster-issuer=<issuer>'
```

The chart creates the Deployment, Service, Ingress with TLS and the Postgres cluster, and sets `PUBLIC_URL` to
`https://<hostname>`. Data survives pod restarts, but the chart configures no backups: with node-local storage
(such as `local-path`, the default) losing the disk erases it.

[`deploy/deploy.sh`](deploy/deploy.sh) runs build, push and `helm upgrade --install` in one command;
registry, context and namespace are set with environment variables (see the header of the script).

### Migrating from version 1

Version 1 stored its data in an SQLite file. To bring existing groups over to Postgres:

```sh
DATABASE_URL=postgresql://... node scripts/migrate-from-sqlite.js secret-santa.db
```

The script copies only ciphertext and skips groups that already exist. Keys stay valid; in invite links
already shared the hostname must be replaced, if it changed. Groups created with a password open only from
their invite link: access with code and password no longer exists.

## Licence

[MIT](LICENSE)

The fonts in [`public/fonts`](public/fonts) (Bricolage Grotesque and DM Sans) are distributed under the
SIL Open Font License 1.1: the texts are in the same folder.
