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
any other language, and the IT / EN switch at the top changes it ([`app/public/i18n.js`](app/public/i18n.js)).

## Security

All the cryptography runs in the browser ([`app/public/crypto.js`](app/public/crypto.js)):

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
- Groups are deleted after 120 days.
- Creating a group needs no account: the only brake on someone filling the database is a limit of 30 groups
  per hour per address.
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

## Running it

Node.js 24 and Postgres: `DATABASE_URL=postgresql://... npm start`, tests with `npm test` (no database
needed). Outside `localhost` it must be served over HTTPS, or browsers do not expose the encryption APIs.
The public site runs on Google Cloud Run with a Neon database: [`deploy/cloudrun.sh`](deploy/cloudrun.sh)
sets it up, and its header lists the settings. Every push runs the tests; publishing a GitHub release
`vX.Y.Z` (matching the version in `package.json`) deploys it ([`.github/workflows`](.github/workflows)).

## Licence

[MIT](LICENSE)

The fonts in [`app/public/fonts`](app/public/fonts) (Bricolage Grotesque and DM Sans) are distributed under the
SIL Open Font License 1.1: the texts are in the same folder.
