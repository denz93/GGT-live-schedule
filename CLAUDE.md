# GGT Extra Board Schedule

This file is the master source of truth for the project. When the owner decides something new, update this file in the same change. If code and this file disagree, stop and ask.

Labels: **Decided** comes from the owner. **Proposed** is a default that stands until the owner changes it. **Open** needs an answer before the work that depends on it.

## Purpose (Decided)

A website for Golden Gate Transit extra board (XB) drivers, the backup drivers. It shows which runs exist, which are open, and each driver's show-up time and days off, so that a driver can plan one step ahead before the dispatcher assigns the work.

Today XB drivers get this by reading several PDFs every day. The site replaces that reading. It shows the planned schedule and assignments, not live bus positions.

## Rules that always apply

- **This repository is public.** Never commit source PDFs, data extracted from them, driver names, pay amounts, leave details, database credentials, or the questions and answers used for the access gate. This covers fixtures, screenshots, commit messages, issues and pull requests. Use invented data in tests.
- Never put the PostgreSQL URI in browser code or in the built site. Read it from the `DATABASE_URL` environment variable.
- Leave reasons in the source files are private. Store and show only "unavailable" and the return date.
- All times are Pacific (`America/Los_Angeles`), whatever the visitor's device says.
- Never show a value the parser was unsure about as if it were certain. Flag it for review.

## Words used here

| Term | Meaning |
| --- | --- |
| Run (or duty) | One driver's work for one day. The runbook says "Run", the mark-up says "Duty"; same number. |
| Block | One bus's work for the day. A run can use several blocks. In the UI, call the drawn shape a "run box" to avoid confusion. |
| Sign-up (shake-up) | The period one runbook covers. |
| Mark-up | The daily sheet with XB show-up times and open runs. |
| Hold-down | An XB driver covering one run for a set period. |
| Show-up | Reporting at a set time to be available, without a run yet. |
| Group relief | Rosters 99xx: a different run on each day of the week. |
| Coordinator | A trusted person, the owner for now, who uploads the new files. |
| Division | D1 San Rafael, D2 Novato, D3 Santa Rosa, D4 San Francisco. |
| Spread | Time from first report to final sign-off, including unpaid breaks. |

## Source files

Every source changes over time, each on its own cycle. Store each import as a new dated version, never overwrite history, and choose the version by the date being viewed.

### Runbook: changes each sign-up
- Known: December 2026 (effective 2026-12-13) and January 2027 (effective 2027-01-10).
- PDF with real text; `pdftotext -layout` reads it.
- Holds the days each run operates, holiday service, and for each run and day type: blocks, routes, trips, places, times, on-duty time, spread, paid hours, and pay at four rate steps.
- Each book has 95 weekday runs, 48 Saturday and 48 Sunday/holiday. Of the weekday runs, 11 are marked "OPERATED BY EXTRA BOARD" and have no pay figures. Highlight these as XB work, except when the seniority list shows a driver has bid one (run 199 in January 2027).
- Traps:
  - "MONDAY THROUGH FRIDAY EXCEPT HOLIDAY EXCEPT FRIDAY" means Monday to Thursday. Ten of the 11 extra board runs are like this, so Friday has 85 runs.
  - An `x` after a time means after midnight: `1253x` is 12:53 a.m. the next day.
  - The place list can wrap onto the next line.
  - Only the first and last time of each trip is given, not the times between.
  - Holidays can run Sunday/holiday service or weekday service. Take it from the book's holiday table, not from the calendar.

### Mark-up: changes daily
- Known sample: Sunday 2026-12-20, printed the evening before.
- The coordinator provides it every day as a scan (Decided). It is an image with no text, so it needs OCR and a check by a person.
- "Rotation list result", one page per division: driver, show-up time, show-up code, end time, or OFF.
- "Workdays to Cover": the open runs, with start and end.
- An open run may be missing from the runbook (9881 in the sample). Show it with the mark-up's times and "no detail available".
- Checked: the sample's run numbers, start times and end times for all six other open runs match the December runbook.
- Likely, not confirmed: the show-up order is alphabetical with a rotating starting point, not seniority order.

### Extra board (hold-down) seniority: dated, seems weekly
- Known sample: 2026-12-27. Scanned image, needs OCR and a check by a person.
- One table per division, plus a night board: seniority number, name, days off, and a status or hold-down.
- Days off are two-letter pairs: SS Sat/Sun, SM Sun/Mon, MT Mon/Tue, TW Tue/Wed, WT Wed/Thu, TF Thu/Fri, FS Fri/Sat. SSH is Sat/Sun and holidays.
- A hold-down reads as run, days off, until: `<run> SSH TFN` means that run, off Sat/Sun/holidays, until further notice.
- NOVX and SROX appear to mean the driver is on the Novato or Santa Rosa extra board. Those drivers also appear in that division's table, so do not count them twice.
- **Its numbers are not the agency seniority numbers.** They are positions on that board, and the same position can be a different driver in another division. Match drivers to the seniority list by name.
- Names are written differently from the mark-up (middle names, comma order). Match them through a reviewed alias list, never by a silent guess.

### Seniority list ("Final Results - Combined List"): changes each sign-up
- Known: January 2027 sign-up, effective 2027-01-10, revised 2026-12-28. No list received for the December 2026 sign-up.
- PDF with real text; `pdftotext -layout` reads it. Nine pages, two parts:
  - "Full-Time Seniority List": seniority number, name, seniority date, run number, days off. 157 drivers.
  - "Numeric List": the same bids ordered by run number, grouped by division into regular runs, group relief (99xx) and extra board.
- Extra board places use slot numbers in the run column: 10xx is D1, 20xx is D2, 30xx is D3. These are not runs in the runbook, and most have no days off listed.
- This list tells the site who is on the extra board for a sign-up: 46 drivers in D1, 6 in D2, 2 in D3. The hold-down list then gives their current status.
- Checked: the two parts agree, and the days off of all 102 regular and group relief rosters match the January runbook.
- Run 199 is the one exception. A driver bid it as a regular run, but it is missing from the Numeric List, and the runbook marks it "OPERATED BY EXTRA BOARD".
- The seniority date is personal. Do not send it to the browser.

## What to build

### 1. PDF to database (Decided)
- A script converts each PDF into PostgreSQL 18 on the owner's cloud service.
- An upload API lets a coordinator send in the daily mark-up scan. The system then runs the script and stores the result.

Proposed:
- Python, one parser per file type, with steps: extract, validate, review, load.
- The same API accepts the other file types too. Only a coordinator can upload, with their own credential, separate from the drivers' gate.
- After an upload, the coordinator sees what was read next to the scan, fixes mistakes and confirms. Drivers see the new mark-up only after that.
- Loading the same file twice changes nothing.
- Validation covers run counts, times in order, totals matching the book, and every open run looked up in the runbook. A failed check blocks the load.
- Core tables: `source_file`, `signup`, `holiday`, `run`, `run_day`, `run_segment`, `driver`, `driver_alias`, `board_status`, `markup_day`, `show_up`, `open_run`.
- The database URI is needed only once the parsers pass on the sample files. Ask for it then, to be stored as a secret and never sent in chat.

### 2. Main page: the day's runs (Decided)
- A calendar view of all runs for the day, placed by start time on a timeline.
- A filter by start division, the division where the run begins.
- A line marks the current time, live to the second.
- Each run box shows run number, start, end, total work hours and cost.
- Cost is the highest of the runbook's four pay rates for that run and day type (the "4th" column), from the runbook in effect that day.
- Clicking a box opens the detail: routes, trips, places and times, blocks, breaks.

Proposed:
- Make open runs stand out, with an "open only" filter.
- The 11 extra board runs have no pay in the runbook. Show "not listed" instead of a cost.
- "Total work hours" is the runbook's ON DUTY TIME. Spread and paid hours go in the detail.
- Runs past midnight stay on the day they started.
- Show which mark-up is in use and its date, and say so clearly when the day has none yet.
- Design for phones first.

### 3. Access gate (Decided in principle)
Only insiders (drivers) may open the site, possibly by answering something only drivers know. How it is enforced is **Open**, see below.

### 4. Personal view (Decided)
- A driver identifies themselves by name and seniority number. No email, no password.
- The site collects no real input from drivers. It uses the name only to customize the view.
- Preferences stay in the browser's local storage.
- The driver sees a personal calendar: days off, hold-down, show-up times.
- Proposed: use the number from the full-time seniority list (1 to 157 in January 2027). It is unique, while hold-down list positions repeat across divisions. It changes each sign-up, so check it against the list in effect.

### 5. Hosting (Decided)
A single page application on GitHub Pages. Use hash routing or a 404 fallback, because Pages serves only static files.

## Open questions

**Protecting the data and hosting the server.** The upload API and the database need a server, because GitHub Pages is static and cannot hold the database URI. A check done only in the page can be bypassed, so the server must check access before it sends names or cost. Where the server and the site are hosted is still open. Do not build the gate, or publish any real data, until this is decided.
Assumption, not confirmed by the owner: the site shows all runs, open runs and show-up times, and does not estimate which run a driver will get.

## Order of work (Proposed)

1. Runbook parser, checked against both books.
2. Seniority list parser, then mark-up and hold-down parsers with the review step.
3. Database schema and load. The URI is needed here.
4. Server with the upload API, coordinator review and driver access, once the open question is settled.
5. Main page, then run detail.
6. Personal view and calendar.
7. Publish to GitHub Pages.

Nothing has been built yet. Add build, test and run commands here when they exist.
