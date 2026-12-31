# GGT Extra Board Schedule

This file is the master source of truth for the project. When the owner decides something new, update this file in the same change. If code and this file disagree, stop and ask.

Labels: **Decided** comes from the owner. **Proposed** is a default that stands until the owner changes it. **Open** needs an answer before the work that depends on it.

## Purpose (Decided)

A website for Golden Gate Transit extra board (XB) drivers, the backup drivers. It shows which runs exist, which are open, and each driver's show-up time and days off, so that a driver can plan one step ahead before the dispatcher assigns the work.

Today XB drivers get this by reading several PDFs every day. The site replaces that reading. It is not for public use. It shows the planned schedule and assignments, not live bus positions.

## Rules that always apply

- **This repository is public.** Never commit source PDFs, data extracted from them, driver names, pay amounts, leave details, database credentials, or login credentials. This covers fixtures, screenshots, commit messages, issues and pull requests. Use invented data in tests.
- Never put the PostgreSQL URI in browser code or in the built site. Read it from the `DATABASE_URL` environment variable.
- Leave reasons in the source files are private. Store and show only "unavailable" and the return date.
- All times are Pacific (`America/Los_Angeles`), whatever the visitor's device says.
- Never show a value the parser was unsure about as if it were certain. Flag it for review.

## Words used here

| Term | Meaning |
| --- | --- |
| Run (or duty) | One driver's work for one day. The runbook says "Run", the mark-up says "Duty"; same number. |
| Block | One bus's work for the day. A run can use several blocks. In the UI, call the drawn shape a "run box" to avoid confusion. |
| Sign-up (shake-up) | The period one runbook covers. It starts on a Sunday. |
| Mark-up | The daily sheet with XB show-up times and open runs. |
| Hold-down | An XB driver covering one run for a set period. |
| Show-up | Reporting at a set time to be available, without a run yet. |
| Group relief | Rosters 99xx: a different run on each day of the week. |
| Coordinator | A trusted person, the owner for now, who checks and corrects the uploaded files. |
| Division | D1 San Rafael, D2 Novato, D3 Santa Rosa, D4 San Francisco. |
| Spread | Time from first report to final sign-off, including unpaid breaks. |

## Source files

**When files disagree, the bid result (seniority list) wins over the runbook (Decided).** The runbook still supplies the times and trips.

Every source changes over time, each on its own cycle. Store each import as a new dated version, never overwrite history, and choose the version by the date being viewed.

### Sign-up (shake-up) dates
- **Decided:** everything is organized by sign-up: runbook, bids, hold-down lists and mark-ups. A sign-up has a start date, always a Sunday, and an end date. The end date can also follow from the start of the next sign-up.
- The runbook and the seniority list print the start as their effective date. None of the files read so far prints an end date.
- Proposed: a sign-up ends the day before the next one starts, or on a last day the coordinator enters on the upload page, whichever comes first. Without either, it goes on.
- Proposed: a day after the end shows no runs. A runbook, seniority list or hold-down list never counts outside its own sign-up. If the new seniority list arrives before the new runbook, the old runbook still stops.
- A mark-up or hold-down list belongs to the sign-up that covers its date. If none does, the upload page refuses it.
- A file whose effective date is not a Sunday is refused.

### Runbook: changes each sign-up
- Known: June 2025 (effective 2025-06-08), December 2025 (effective 2025-12-14), April 2026 (effective 2026-04-12), June 2026 (effective 2026-06-14), September 2026 (effective 2026-09-13), December 2026 (effective 2026-12-13) and January 2027 (effective 2027-01-10).
- PDF with real text; `pdftotext -layout` reads it.
- Holds the days each run operates, holiday service, and for each run and day type: blocks, routes, trips, places, times, on-duty time, spread, paid hours, and pay at four rate steps.
- The books from September 2026 on have 94 or 95 weekday runs, 48 Saturday and 48 Sunday/holiday; the older ones 89 to 93, and 51 to 54. Of the weekday runs, 11 (1 to 5 in the older books) are marked "OPERATED BY EXTRA BOARD" and have no pay figures. The site shows them like any other run, without a filter or a mark (Decided).
- Traps:
  - "MONDAY THROUGH FRIDAY EXCEPT HOLIDAY EXCEPT FRIDAY" means Monday to Thursday. Ten of the 11 extra board runs are like this, so Friday has 85 runs.
  - An `x` after a time means after midnight: `1253x` is 12:53 a.m. the next day.
  - The place list can wrap onto the next line.
  - Typed remarks such as "DH @ 9:15am has 1 DHP" (September 2026) or "@1:00pm Block #901 has 1 DHP D1-R7" (June 2026) can sit beside a trip. They are not part of the run and are not stored.
  - A book can be printed at another size (April 2026). The parser finds the size from the "Between" heading.
  - One DHP line can hold two rides, with or without "WAIT" between them. They are stored as two rides with their own times.
  - TAXI (June 2025) and DHCar (June 2026) are stored as a deadhead by car.
  - "PtTime" (run 199, June 2025) is paid time after the driving. The book does not explain it. It is stored as duties as assigned and flagged.
  - Only the first and last time of each trip is given, not the times between.
  - Holidays can run Sunday/holiday service or weekday service. Take it from the book's holiday table, not from the calendar, and from the words there: the letter in front (A, B, C) means the service in some books and only numbers the lines in others.
  - Ordinary workdays can run Sunday service too, listed in a table of their own (December 26, 2025 and January 2, 2026). They are stored like holidays. A roster with DAS on such a day works without a known run.
  - A run can be in the book although no roster works it (33 on weekends in December 2025, 308 on weekends in June 2025). It is flagged, not refused, when the roster of that number was read.

### Mark-up: changes daily
- Known samples: Sunday 2026-12-20 (times with letters) and Wednesday 2026-12-30 (24-hour times), each printed the day before.
- It comes every day as a scan, from the coordinator or any driver (Decided). It is an image with no text, so it needs OCR and a check by a person.
- Tested: `tesseract.js` read all times, run numbers and codes on the sample correctly, in about 4 seconds for 3 pages. It made small name errors, such as a capital I read as a lowercase l.
- Times can be printed with a letter (`437a`, `7:00a`) or in 24-hour notation (`13:00`, `23:00`). Read both (Decided). In 24-hour notation, an end that is earlier than the start is after midnight. In a mark-up that also uses letters, a time such as `7:00` is flagged for review, because its letter may have been missed. An end can also be printed past 24: `24:53`.
- "Rotation list result", one page per division: driver, show-up time, show-up code, end time, or OFF.
- The two samples differ: codes are D1WP1 and D1WN1 on the Sunday, D1P01 and D1NP1 on the Wednesday, not always in order, and the Duty column can come before Start. A small x under "Em..." means unavailable.
- "Workdays to Cover": the open runs, with start and end.
- An open run may be missing from the runbook (9881 in the Sunday sample, 9701 to 9704 in the Wednesday one). Show it with the mark-up's times and "no detail available".
- Checked: the sample's run numbers, start times and end times for all six other open runs match the December runbook.
- The order of the list is the order in which open runs are assigned (Decided). It looks alphabetical with a rotating starting point.

### Extra board (hold-down) seniority: dated, seems weekly
- Known sample: 2026-12-27. Scanned image, needs OCR and a check by a person.
- Tested: `tesseract.js` on the whole page misread many names and lost most of the colored text. Cut the table into cells and raise the contrast first, and expect the coordinator to correct more by hand.
- One table per division, plus a night board: seniority number, name, days off, and a status or hold-down.
- Days off are two-letter pairs: SS Sat/Sun, SM Sun/Mon, MT Mon/Tue, TW Tue/Wed, WT Wed/Thu, TF Thu/Fri, FS Fri/Sat. SSH is Sat/Sun and holidays.
- A hold-down reads as run, days off, until: `<run> SSH TFN` means that run, off Sat/Sun/holidays, until further notice.
- NOVX and SROX appear to mean the driver is on the Novato or Santa Rosa extra board. Those drivers also appear in that division's table, so do not count them twice.
- **Its numbers are not the agency seniority numbers.** They are positions on that board, and the same position can be a different driver in another division. Match drivers to the seniority list by name.
- Names are written differently from the mark-up (middle names, comma order). Match them through a reviewed alias list, never by a silent guess.

### Seniority list ("Final Results - Combined List"): changes each sign-up
- Known: December 2026 sign-up (effective 2026-12-13, "Day 6 Results", revised 2026-11-19) and January 2027 sign-up (effective 2027-01-10, "Final Results", revised 2026-12-28). The owner gave the December file as that sign-up's bid result.
- PDF with real text; `pdftotext -layout` reads it. Nine pages, two parts:
  - "Full-Time Seniority List": seniority number, name, seniority date, run number, days off. 154 drivers in December, 157 in January.
  - "Numeric List": the same bids ordered by run number, grouped by division into regular runs, group relief (99xx) and extra board.
- Extra board places use slot numbers in the run column: 10xx is D1, 20xx is D2, 30xx is D3. These are not runs in the runbook, and most have no days off listed.
- This list tells the site who is on the extra board for a sign-up: 46 drivers in D1, 6 in D2, 2 in D3 in January; 43, 6 and 2 in December. The hold-down list then gives their current status.
- Checked: the two parts agree, and the days off of all 102 regular and group relief rosters match the runbook, in both sign-ups.
- Run 199 is the one exception, in both sign-ups. A driver bid it as a regular run, but it is missing from the Numeric List, and the runbook marks it "OPERATED BY EXTRA BOARD". The bid result wins, so it is that driver's run, not extra board work.
- The seniority date is personal. Do not send it to the browser.

## What to build

### 1. PDF to database (Decided)
- A script converts each PDF into PostgreSQL 18 on the owner's cloud service.
- Every driver can upload every kind of file: runbook, mark-up, hold-down list and seniority list. When several drivers upload the same file, nothing goes wrong.
- The browser reads the PDF, not the server. The page tells the person not to close it until the file has been read.
- Only the coordinator can correct what was read, also in a file that a driver uploaded.

Proposed:
- TypeScript, one parser per file type, with steps: extract, validate, review, load. One language lets the same parsers run in the browser and on a computer. The `pdftotext` program is not available in a browser, so read text PDFs with a JavaScript library such as `pdfjs-dist`.
- The PDF never leaves the device. The browser sends only what was read, so the reason for an absence is not sent either. The reader's own files (`ocr/` in the built site) come from our address and are downloaded only for an upload.
- A driver sees the kind, date and counts that were read, and sends them. They count at once for all drivers. A scan with a line that cannot be read is not sent: the driver scans it again or gives it to the coordinator.
- Until the coordinator has checked a mark-up from a driver, Runs and Show-ups say so, and Show-ups gives the number of unclear points.
- Anybody with a login can send anything, so the API trusts nothing: it copies field by field and repeats the checks of the reader (`src/api/file-input.ts`).
- The same content is stored once. The API makes the fingerprint of a driver's file from what was read, so two scans of the same paper that read the same count as one file. A file that was here before never comes back by itself, also after the coordinator removed it.
- Before reading a PDF, the browser asks with its fingerprint whether the same file is already saved. If it is, the page says so with its date and time, and nothing is read, sent or changed, also not its checked time (Decided). This counts for the coordinator too, except for an older or removed version, which comes back when the coordinator sends it.
- A driver's file never replaces one that the coordinator has checked for the same day or shake-up. It waits under "Other versions from drivers", where the coordinator looks at it, uses it or ignores it. Everything loaded before drivers could upload counts as checked. Between drivers, the newest different version counts.
- The seniority list decides who can log in, so one from a driver must share 70% of its names with the list closest in time. Otherwise only the coordinator can upload it.
- Other limits for drivers: 15 new versions a day; a mark-up at most 7 days ahead, a hold-down list 14, a runbook or seniority list 150.
- The coordinator sees who sent a file, drivers do not. "Remove" takes a version away from drivers, and the version before it counts again. Nothing is deleted.
- The coordinator still compares a scan with the paper and corrects it before sending it, and can correct any stored mark-up or hold-down list later.
- An upload goes on while the person looks at another tab of the site. The screen is kept on where the browser allows it.
- Validation covers run counts, times in order, totals matching the book, and every open run looked up in the runbook. A failed check blocks the load.
- Core tables: `source_file`, `signup`, `holiday`, `run`, `run_day`, `run_segment`, `driver`, `driver_alias`, `board_status`, `markup_day`, `show_up`, `open_run`.
- The database URI is needed only once the parsers pass on the sample files. Ask for it then, to be stored as a secret and never sent in chat.

### 2. Main page: the day's runs (Decided)
- A calendar view of all runs for the day, placed by start time on a timeline.
- A filter by start division, the division where the run begins. Several divisions can be chosen together.
- A line marks the current time, live to the second.
- Each run box shows run number, start, end, total work hours and cost.
- Cost is the highest of the runbook's four pay rates for that run and day type (the "4th" column), from the runbook in effect that day.
- The run box shows the cost in whole dollars. The run detail keeps the cents.
- Below the text, a bar of five parts fills up with the cost, like a battery. The five steps are equal, between the lowest and the highest run cost of the shake-up on the screen.
- A small arrow before the cost means that the run pays more than the average of its shake-up, the average of a normal week as in the analysis. The bar alone does not show that: the average is in the second of the five steps, because a few runs cost much more than the others. Runs of all day types count together.
- A run whose total work hours are not known, because it is only on the mark-up, shows no hours in its box, and "N/A" in the run detail.
- A run with no pay in the runbook shows no cost and no bar in its box, and "N/A" in the run detail. This covers the 11 extra board runs and runs that are only on the mark-up.
- Only the start time has a place on the timeline. A box begins there and is just wide enough for its text; its width says nothing about the end.
- Each run has its own row, sorted by start time.
- Only runs whose box fits completely in the part of the timeline on the screen are clear. The others are blurred and dimmed, and become clear smoothly when they come back into view.
- A run box always stays at its start time on the timeline. It never slides along to stay in view.
- The timeline is wide enough that runs starting a few minutes apart are easy to tell apart.
- The day navigation and the filters stay at the bottom of the screen and never cover the runs.
- The buttons for the day before and the day after are big and have a border, with a gap to the date, so that a tap meant for them does not open the calendar.
- Clicking a box opens the detail: the summary, then only the routes, deadheads, layovers and breaks with their times. No places, trips or blocks.
- DH (deadhead) is driving a bus or a car while not in service, such as back to the yard. DHP (deadhead passenger) is riding along. The detail shows both.
- In the detail, breaks are highlighted, and layovers in a dimmer shade of the same colour.
- A run that starts at 11:00 a.m. or later is a night run, driven by the night extra board: the drivers whose show-up is at 11:00 a.m. or later. The timeline must tell day and night runs apart.
- Moving the timeline sideways smoothly brings the first run of that time to the top left, right below the hours and never under them, from above or from below. This also works for the last runs of the day, so there is empty room below them.
- While the present time is not on the screen, a button leads back to it: an arrow in the strip above the hours, at the right edge when the present is later than the time on the screen, at the left edge when it is earlier. It shows the present time, live to the second, and never covers the hours. A day without the line for the current time has no button.
- Closing the run detail returns to the page where it was opened, such as Show-ups.
- Changing the day never moves the date buttons or the rest of the layout.
- What the API answered for a day (runs and show-ups), a run and the analysis is kept in the browser, and the site asks the server as little as possible.
- While something loads, the page shows placeholders in the shape of what is coming, which blink softly, not the word "Loading". A long task, such as uploading a PDF, has a bar that fills up while the time left counts down, written like `1m15s`.
- The run list and run detail also work without a connection, from a copy saved on the device, because a runbook does not change during a sign-up.

Proposed:
- Make open runs stand out, with an "open only" filter.
- "Total work hours" is the runbook's ON DUTY TIME. Spread and paid hours go in the detail.
- The lowest, highest and average cost come from `GET /api/analysis`, are read at most once a day and are kept on the device until logout.
- Night runs have a violet box with a small moon, on a tinted part of the timeline that begins at 11:00 a.m. A strip above the hours says "Day runs" or "Night runs". An open night run stays orange, with the moon.
- A line every 15 minutes, with 5 minutes about 20 pixels wide. The timeline opens at the present time. The rows follow once the sideways scrolling stops, also when the movement was slanted. Scrolling down the rows leaves the timeline where it is, unless that leaves no clear run on the screen: then it moves to the start of the first row.
- Runs that have started have a paler box, with text as clear as the others, so that they do not look out of view.
- A layover is a wait with the same bus. A break is 30 minutes or more between two buses. Checked: with this rule the breaks add up to the runbook's unpaid time in 368 of the 382 runs by day type in both books. Other work, such as reporting and turning in, is not listed.
- The saved copy (`GET /api/schedule`) covers yesterday and the next 130 days, as far as a sign-up covers them. It includes the open runs known when it was saved, but no show-ups, because those name drivers. It is saved after login, again when it is over six hours old or a new mark-up is seen, and removed at logout or when the login ends. The page says when it shows the saved copy.
- How long an answer is used without asking again (`web/src/answers.ts`): 5 minutes for today or tomorrow while there is no mark-up, 15 minutes while the coordinator has not checked it, 1 hour after that, and for later days; 24 hours for past days, run details and the analysis. A newer saved schedule that shows another mark-up ends it earlier. Show-ups and Analysis say when they were last checked and have a "Check again" button.
- These answers include the names on the show-ups of the days a driver looked at. Like the saved copy, they are removed at logout or when the login ends. Without a connection they are shown as a saved copy.
- The time left of reading or sending is an estimate (`web/src/upload-time.ts`), from the size of the file and how long earlier ones in the same browser took. The very first one is a guess. The bar stops just short of the end until the answer is there, and says so when that takes longer.
- Runs past midnight stay on the day they started.
- Show which mark-up is in use and its date, and say so clearly when the day has none yet.
- Design for phones first.

### 2b. Possible assignments (Decided)
- The site shows XB drivers which open run they could get. This replaces the earlier assumption that it makes no estimate.
- Open runs go to the drivers in the order of the mark-up's list, top to bottom.
- A run that starts before a driver's show-up goes to the next driver on the list. The driver who was passed over is first in line for the next run.
- Each division's open runs go to its own drivers first. When a division has no driver left for a run, a driver of another division can be relocated there.
- The timeline marks the show-up time of the driver who is logged in, once the day's mark-up is in. It marks only the start, with an arrow and the word "You", not the time until the show-up ends.

Proposed (`src/assign.ts`):
- The runs of a division are handed out by start time, which is also their order on both sample mark-ups. A start equal to the show-up counts as in time.
- Night runs go only to drivers who show up from 11:00 a.m. on, and day runs only to the others, also when drivers are relocated.
- Relocation comes after every division has covered its own runs. Drivers come from the nearest division first, in list order. Travel time is not counted.
- Every driver gets at most one run. The runs x51 to x55 to and from San Francisco count as separate runs.
- When no driver is left for a run, the site says so. It never shows an estimate as certain: the words are "possible run", and the page says that the dispatcher decides.
- The driver's own line above the timeline gives the show-up and the possible run. The run's box has a green frame, and a green line runs down the rows from the show-up arrow. While the show-up is earlier than the time on the screen, the arrow waits at the left edge and points that way. A day other than today opens there.
- The Show-ups page lists every driver's possible run, and the detail of an open run says who may get it.
- The saved copy of the schedule names no drivers, so without a connection this works only for days that the driver has already looked at.

### 3. Login (Decided)
- The whole site is for drivers only. A driver logs in with their name and seniority number. No email, no password.
- The site collects no real input from drivers. It uses the name to customize the view.
- The login only has to keep outsiders out. Seniority numbers are already posted at work, so coworkers knowing each other's number is not a concern.

Proposed:
- This login is also the access gate, so there is no extra question to answer.
- Use the number from the full-time seniority list (1 to 157 in January 2027). It is unique, while hold-down list positions repeat across divisions. Most numbers change with each sign-up, so accept the number from the list in effect or from the next list, if it has been loaded. That also lets in new drivers who are only on the next list.
- The API checks the login and returns a signed token that expires. Every request for data needs that token. The page alone never decides who gets in.
- An outsider who knows a driver's name could try all the numbers, since there are only about 157. Netlify limits tries per visitor, and the API allows 10 wrong tries an hour for one name. The error is the same for a wrong name and a wrong number.
- A driver login lasts 30 days, a coordinator login 12 hours.
- Treat everything behind this login as visible to every driver.
- The coordinator uses a separate, strong credential. A driver login can upload, but never correct, approve or remove.

### 3b. Agreement (Decided)
- Before using the site, a driver goes through every point of an agreement, one at a time, and agrees to each.
- The points: the site uses the District's information and only shows it in another way, without altering it; and reading PDF files can lead to errors, so drivers use the site at their own risk; and the site is only for Golden Gate Transit drivers in the Bus Division and must not be shared with outsiders; and possible runs are the site's own estimate, while the dispatcher decides. The wording is formal.
- A driver who does not agree sees a screen that says they cannot use the site, with a button to open the agreement again.
- The text appears letter by letter, so that drivers read it.
- A progress bar, not text, shows which point the driver is at. It has one part for each point.

Proposed (`web/src/agreement.tsx`):
- It comes after the login, once for each driver on each device. The answer stays in the browser, also after logout, and is not sent to the server. The coordinator is not asked.
- "I agree" works only when the whole point is on the screen. A device set to reduce motion shows the text at once.
- Until the driver has agreed, the site asks the server for nothing and saves no schedule.
- When the meaning of a point changes, raise `VERSION` there, and every driver is asked again.

### 4. Personal view (Decided)
- Preferences stay in the browser's local storage, the filters included, tied to the driver who is logged in.
- The driver sees a personal calendar: days off, hold-down, show-up times.
- The calendar tab is switched off for now (`MY_CALENDAR` in `web/src/app.tsx`). The owner decides later what to do with it.

Proposed:
- Every choice is kept for each driver separately, so that two drivers on one device do not share them, and it stays after logout: divisions, "Open", the days counted in the analysis, the two shake-ups compared there, and whether its table is open. The run number search and a tapped chart column are not kept, because they are for one look only.
- For each day the mark-up wins, then the hold-down list in effect, then the bid result.
- A new sign-up ends the hold-downs of the one before. Until a new list arrives, the bid result counts.
- When the papers do not say, as for most holidays, show "not known" instead of a guess.
- A driver's name on a scan counts only when it is written as on the seniority list, or after the coordinator matched it on the upload page.

### 5. Shake-up analysis (Decided)
- A history chart of the total cost of all runs, and one of the average cost per run, for every shake-up.
- All run costs in five ranges between the lowest and the highest cost, with the number of runs in each range compared between shake-ups.
- Numbers are rounded so that they are easy to compare: the total cost to $100, the average cost per run and the range limits to whole dollars, the average break and drive time to 10 minutes. Every range begins and ends at a multiple of $5.
- Each history chart shows a trend line, so that a driver sees whether it goes up or down.
- History charts of the average break per run and the average drive time per run. Drive time leaves out deadheads by car.

Proposed:
- It is a tab for every driver, like the run costs themselves. It reads only runbooks: no mark-ups, no holidays.
- The default is a normal week, where a run counts once for every day it operates, because shake-ups differ in length and the last one has no known end. A choice at the bottom counts one weekday, Saturday or Sunday instead.
- Runs without pay in the runbook are left out of the costs and ranges, but count in the breaks and drive time.
- The ranges are equal steps over the costs of all shake-ups together, widened to multiples of $5. A cost exactly between two ranges counts in the higher one. A new runbook with a new lowest or highest cost can move them.
- Changes in percent, the trend and the line come from the exact values, not the rounded ones.
- A break is the same as in the run detail. A run without a break counts as 0. Drive time is trips and deadheads by bus, not DHP and not "duties as assigned".
- Columns start at zero, so that small changes do not look big. The change is written above them.
- Above the columns, the same values are a line over a narrow scale with a dashed trend line, the straight line closest to all shake-ups. Its change is written out. Below 0.5% it says "no clear trend".
- All shake-ups fit on the screen without scrolling sideways. When there is no room for every value, tapping a column shows its value.
- It needs a connection the first time, and then once a day. `GET /api/analysis` sends one line per run without its number.

### 6. Hosting (Decided)
- The site is a single page application on GitHub Pages. Use hash routing or a 404 fallback, because Pages serves only static files.
- The small backend API runs on Netlify.
- The database is the owner's PostgreSQL 18 cloud service.

## The API on Netlify

Facts were checked against [Netlify's documentation](https://docs.netlify.com/) on 2026-12-29. Add `.md` to a docs page address to get plain text. The design is **Proposed**.

### Limits
| Limit | Value | Effect here |
| --- | --- | --- |
| Normal function time | 60 seconds | Enough: files are read in the browser, and the API only checks and stores. |
| Memory | 1024 MB; more needs a Pro plan | Enough. |
| Request size | 6 MB | What is read from a runbook is about 0.4 MB. |
| Background function | 15 minutes, 256 KB request, included in the Free plan | Not needed. |
| Free plan | 300 credits a month: 15 per production deploy, 10 per hour of function time, 2 per 10,000 requests | When credits run out, all the account's projects stop until the next cycle. Deploy to production only when API code changes, using an `ignore` command. Preview deploys use no credits. |
| Region | Ohio; changing it needs a Pro plan | Fastest if the database is in the eastern US. |

These limits are for credit-based plans. An account made before 2025-09-04 may be on a legacy plan, which has no background functions.

Sources: [function configuration](https://docs.netlify.com/build/functions/configuration/), [background functions](https://docs.netlify.com/build/functions/background-functions/), [credit plans](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/), [pricing](https://www.netlify.com/pricing/).

### Design
- Use Netlify Functions in TypeScript, in `netlify/functions/`. Netlify Server is not needed: it is for connections that stay open.
- Endpoints: driver login, runs for a day, run detail, the schedule to save on the device, shake-up analysis, personal calendar, coordinator login, status of the files, upload, and opening, approving or removing a stored file.
- Upload flow: the browser reads the PDF, and the API checks what was read and stores it.
- The scan stays on the device. Do not send it to an outside OCR or AI service without the owner's approval, because it holds names.

### Database connection
- Read `DATABASE_URL` inside the function only, and connect with TLS.
- Use the provider's pooled connection address if it has one, with a very small pool per function. Give the pool a short idle timeout, and reconnect if a connection has closed.
- Netlify's outgoing addresses change and fixed ones ([Private Connectivity](https://docs.netlify.com/manage/security/private-connectivity/)) are an Enterprise add-on. The database must therefore accept connections from any address, protected by TLS and a strong password.
- The coordinator's "Set up" button creates the tables, so the database user must be allowed to create tables. A user with fewer rights works too if the tables are created from a computer.

### Secrets
- Set `DATABASE_URL`, the token signing key and the coordinator credential in Netlify's own settings, marked as secret. Values in `netlify.toml` do not reach functions, and that file is public here.
- A changed value takes effect only after a new deploy. See [environment variables](https://docs.netlify.com/build/functions/environment-variables/).
- This repository is public, so preview deploys must not get the real database. Set the real values for the production context only, and set the [untrusted deploys policy](https://docs.netlify.com/build/environment-variables/get-started/#untrusted-deploys-and-sensitive-variables) to "Build without sensitive variables".

### Calls from the GitHub Pages site
- The site and API are on different domains. Functions must send the CORS headers themselves, on errors too, and answer the browser's `OPTIONS` check first.
- Allow only the site's own origin, `https://denz93.github.io`, never `*`.
- Send the login token in the `Authorization` header, not a cookie, because browsers often block cookies between domains.
- Limit login attempts with the function's `rateLimit` setting, which counts per visitor address over at most 180 seconds. The Free plan allows [two such rules per project](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/): use them for driver login and coordinator login.

## Order of work (Proposed)

1. Runbook parser, checked against both books.
2. Seniority list parser, then mark-up and hold-down parsers with the review step.
3. Database schema and load. The URI is needed here.
4. API on Netlify: login, upload, coordinator review, data for the site.
5. Main page, then run detail.
6. Personal view and calendar.
7. Publish to GitHub Pages.

Steps 1 to 6 are built. Step 7 needs the owner's Netlify and GitHub settings; the steps are in README.md.

## Working on the code

- `npm run typecheck`, `npm test`, `npm run build`. The database tests need `TEST_DATABASE_URL`, an empty PostgreSQL 18 database. README.md has the rest.
- `src/import/` reads the files and loads them, `src/api/` answers the site, `netlify/functions/` only connects the API to Netlify, `web/` is the site. `web/sw.js` is the service worker that keeps the site's own files for use offline; `web/src/offline.ts` keeps the schedule and the answers of the API. When a page needs a field that older answers do not have, raise `FORMAT` there.
- Change tables with a new file in `db/migrations/`, never by editing one that was applied.
- The PDF and text readers run in the browser (`web/src/read-file.ts`, loaded only for an upload) and in `src/import/cli.ts`. The API must not import them. After changing `pdfjs-dist` or `tesseract.js`, build the site and read a scan in a real browser, because the ordinary tests do not do that.
- All pages share one stylesheet, `web/src/styles.css`, so a class name counts everywhere. Before adding a class, search `web/src` for that name. If it exists, choose another one that begins with the part it belongs to, such as `agreement-progress`. (On 2026-12-31 the agreement reused `steps`, and the rows of the run detail ended up side by side.)
- After any change to that stylesheet, look at every screen at phone size before merging, not only the one that was changed: agreement, runs, run detail, show-ups, analysis, login and upload. The ordinary tests do not see the layout.
