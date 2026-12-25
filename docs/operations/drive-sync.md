# Drive sync and staff questions

Two-way sync between the app and the school's Google Sheets, run by the Worker (`worker/src/driveSync/`).
**Off until the principal connects a file in Zoki's settings (⋯ → "הגדרות וסנכרון" → "סנכרון עם הדרייב").**

## Turn it on (once)
1. Enable the Google Sheets API in the app's Google Cloud project.
2. The attendance file must be a native Google Sheet, not `.xlsx`.
3. Share each file, as Editor, with the service account shown on the settings screen (`FIREBASE_CLIENT_EMAIL`).
4. In the untracked `worker/wrangler.toml` set `crons = ["15 2 * * *", "* * * * *"]`, make sure `ZOKI_SCHOOL_IDS` lists the
   school, and run `wrangler deploy`. Without the second cron only saves in the app and "סנכרון עכשיו" start a run.
5. On the screen: paste the link → "בדיקה" (writes nothing) → connect one class, answer "who is this" → "בדיקה" again → "הפעלה".

## Rules
- Each value is compared with the last value both sides agreed on (`driveSync/{school}/state/*`). Only the side that moved is copied.
  When both moved, the file wins; the app's value stays in `driveSync/{school}/log` and in `attendanceHistory`.
- App → file: a few seconds after a save (`driveSyncChanged` → `/v1/drive-sync/ping`). File → app: every minute 06:00-22:00, else every ten.
  App changes that sent no ping are found within 10 minutes (attendance), 1 hour (grades) or 2 hours (gantt).
- Never: delete a pupil, overwrite a formula, write into the covered part of a merged cell, touch a column whose heading is not a date
  (or, in grades, not a component that exists in the app). Free text is kept word for word as a note.
- More than 25 attendance values, 15 grades or 10 events that vanish at once wait for the principal ("זה בכוונה").
- Before a cell is written the tab is read again; a cell that changed meanwhile is left for the next run.
- Switching on duplicates the tab into a hidden tab "גיבוי זוקי …" in the same file.
- Names decide who a row is. The hidden row id (developer metadata `zokiStudent`) only helps to recognise a renamed pupil.
- Gantt: only events visible to everyone, from two weeks back and on. An event removed from the file is archived in the app.
- Everything is under `driveSync/{school}/…` and `staffRoutines/{school}/…`, which `firestore.rules` denies to every client.

## Staff questions
`/v1/routines` (`worker/src/routines.js`): the principal, or whoever holds `tasks.assignMandatory`, sends a daily or weekly question;
homeroom teachers (or named staff) answer yes / partly / no on the dashboard. With `contact`, "yes" writes the contact note on the last
school day's absences of the teacher's own classes, and the sync carries it to the file. `/v1/principal-message` writes to the principal.
