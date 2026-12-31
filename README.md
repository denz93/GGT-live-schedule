# GGT Live Schedule

Schedule site for Golden Gate Transit extra board drivers. The plan is in CLAUDE.md.

This repository is public. Never commit the source PDFs, anything read from them, or the database address. `.gitignore` blocks the usual files.

## Reading the PDFs into the database

Needs Node.js 22.18 or newer.

```sh
npm install
npm run import -- check "January 2027 Final Runbook.pdf"   # reads and checks a file; needs no database
```

The script recognises the runbook, the seniority list ("Final Results - Combined List"), the daily mark-up scan and the hold-down seniority scan. Everything is read on your own computer; scans are not sent anywhere.

### Set up the database once

1. Copy `.env.example` to `.env` and put the database address in it. Git ignores `.env`.
2. Download the CA certificate from the database provider (on Aiven: the service's Overview page) and save it here as `ca.pem`.
3. Create the tables: `npm run import -- migrate`

### Load files

```sh
npm run import -- load "January 2027 Final Runbook.pdf" "January 2027 Final Results - Combined List.pdf"
npm run import -- load "Mark-up 12-20-26.pdf"
npm run import -- drafts        # what to compare with the paper
npm run import -- confirm 4     # make draft 4 visible
```

- A runbook or seniority list is live once loaded. A scan stays a draft until someone compares it with the paper and confirms it.
- A file with a problem is refused, and nothing from it is stored. Loading the same file twice changes nothing.
- To correct a scan by hand, run `extract <pdf> out/file.json`, edit the JSON, then `load --data out/file.json <pdf>`. If a draft of that file was already loaded, `discard <id>` it first.
- The hold-down list writes names differently. `names` lists the suggested matches, and `names --confirm all` accepts them. Until then they match nobody.

## How it is stored

Tables are in `db/migrations`. Each import is a new version and nothing is overwritten. `runs_on(date)` returns the runs of a day, using the sign-up in effect, its holiday table, the bid result and the confirmed mark-up. Times are minutes after midnight, so 1493 is 12:53 a.m. the next day.

## The site and its API

- `web/` is the site, a single page application for GitHub Pages.
- `src/api/` is the API, and `netlify/functions/` makes it available on Netlify.

To run both on your computer, fill in `.env`, then start these in two terminals and open http://localhost:5173:

```sh
npm run api
npm run dev
```

The service worker, which lets the site open without a connection, is only part of the built site (`npm run build`).

### Put it online

1. On Netlify, add a project from this repository. `netlify.toml` has the build settings.
2. In the project's environment variables, set these for the **production** context only, and mark them as secret:
   - `DATABASE_URL`: the address of the database
   - `DATABASE_CA_CERT`: the text of the database provider's CA certificate
   - `TOKEN_SECRET`: random text of at least 32 characters
   - `COORDINATOR_PASSWORD`: at least 16 characters, for the person who checks and corrects files
3. Deploy again, because new values only count from the next deploy.
4. On GitHub, under Settings > Pages, choose **GitHub Actions** as the source. Under Settings > Secrets and variables > Actions > Variables, add `API_URL` with the address of the Netlify project, such as `https://example.netlify.app`.
5. Under Actions, run **Publish site**. After that it runs by itself when the site changes.
6. Open the site, choose **Coordinator login**, and on the Upload page set up the database. Then upload the runbook, the seniority list, the hold-down list and the mark-up. Loading files from a computer, as above, is not needed then. After that, every driver can upload new files.

After an update that changes the tables, the coordinator opens the Upload page once and presses **Set up**. The rest of the site works meanwhile.

## Tests

```sh
npm run typecheck
npm test                                                   # skips the database tests
TEST_DATABASE_URL=postgres://localhost/empty_db npm test   # needs an empty PostgreSQL 18 database, new for each run
```
