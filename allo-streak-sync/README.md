# Allo → Streak call sync

A small Google Apps Script that runs inside **info@idealorganizers.com** every 15 minutes and makes sure every call on the business line (757-512-7427) ends up in Streak.

Allo's built-in Streak integration already logs calls for people who are on a Streak box. This script covers the calls it misses:

| Situation | What the script does |
|---|---|
| Allo already logged the call in Streak | Nothing. |
| Caller is on a box, but Allo didn't log the call within 3 hours | Adds the call note (summary, who handled it, recording link) to every box the caller is on, in the same layout Allo uses. |
| **New caller, not on any box (inbound)** | Creates a Streak contact and a box in **NEW PIPELINE**, stage *New Lead / Initial Outreach Sent*, Lead Source *Phone Call*, with Inquiry Date, Caller Phone and Lead Summary filled in, plus a **"Call this lead"** task (due an hour later, or 9 AM the next weekday after hours). The call note follows on the next run. |
| Outbound call to someone not on any box | No box is created. The call is listed on the Google Sheet **"Allo calls with no Streak box"** (in info@'s Drive) for someone to review. |
| Outbound calls that never connected (no answer) | Ignored, as Allo does. |
| Team phones and test lines | Ignored (list in `SKIP_NUMBERS`). |

There is only ever one call note per call: before writing, the script checks whether Allo (or the script itself) already put one there.

## Setup (about 10 minutes, signed in as info@)

1. Go to **script.google.com** › **New project**. Name it *Allo → Streak call sync*.
2. Replace the contents of `Code.gs` with the `Code.gs` in this folder. Save.
3. **Project Settings** (gear icon) › **Script Properties** › add two properties:
   - `ALLO_API_KEY`: create one in Allo at Settings › API › *Create API key*, with the **Conversations: read** scope. It's shown only once.
   - `STREAK_API_KEY`: in Gmail (as info@) › Streak › Settings › Integrations › *API key*.
4. Back in the editor, choose `dryRun` in the function menu and click **Run**. Approve the permissions Google asks for. Open **Execution log**: it lists what the script *would* do and changes nothing.
5. If the log looks right, choose `installTrigger` and click **Run** once. The sync is now live every 15 minutes.

## Day to day

- New phone leads appear in NEW PIPELINE named **"Phone lead – [name or number] – [date, time]"**. Rename the box once you know who it is, or delete it if it's spam or personal.
- Glance at the **"Allo calls with no Streak box"** sheet now and then. Add a box for anyone who should be in Streak.
- Calls the script wrote are marked *"Added by the Allo-to-Streak sync"* at the bottom of the note.

## Changing it

All settings are in the `CONFIG` block at the top of `Code.gs`: the line to watch, the pipeline and stage, field keys, the numbers to ignore, the wait times, and the task text. Set `DRY_RUN: true` to test a change without writing anything.

**To pause it:** Triggers (clock icon) › delete the `syncAlloToStreak` trigger. **To restart:** run `installTrigger` again.

## Troubleshooting

- **Executions** (list icon) shows every run and any error.
- `Missing Script Property ...`: step 3 wasn't finished.
- `401` from Allo or Streak: the API key was revoked or mistyped. Create a new one and replace the Script Property.
- A new team member's phone keeps creating boxes: add their number to `SKIP_NUMBERS`.
- Deleting or merging a "Phone lead" box is fine. The script notices the box is gone and leaves that call alone. (Before December 10 a deleted box made every run fail with `404 Entity not found`.)
- If one call errors, the others still sync. The run still shows as Failed in Executions, with the call's error in the message, so it gets noticed.

## How it was tested (December 2, 2026)

- Dry run against the previous 48 hours of real calls: 39 calls; 18 already logged by Allo (left alone), 4 test-line calls ignored, 2 call notes and 4 new-caller boxes it would add, and 11 outbound calls for the review sheet. None of the 6 additions already had an Allo note anywhere in Streak, so there were no duplicates.
- Full write test on the ZZ SANDBOX pipeline with a made-up caller: box, fields, contact, task and call note all created; a re-check then recognised the note and wouldn't write it again. The test box and contact were deleted afterwards.
- December 3, before going live: the first dry run in info@'s Apps Script wanted to add 8 notes for outbound calls nobody answered. Allo leaves those out on purpose, so the script now ignores them. The re-run (36 calls, 13 already logged, 1 note, 2 new boxes, 4 review rows) was approved and the trigger installed.
- December 10: the sync had failed every run since December 9, 11:35 AM MT. The team had deleted or merged a Phone lead box the script remembered, and Streak answered 404. Fixed by checking that a remembered box still exists and by isolating each call's errors. Tested with a deleted-box case against live data (dry run).
