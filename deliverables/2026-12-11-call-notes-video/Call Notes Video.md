# Call notes video for Tria (December 11, 2026)

A 1:12 narrated walkthrough, in Ty's cloned voice, showing Tria that Allo's call summaries land in Streak on their own, where to type her own free notes, and which Streak buttons spend AI credits. Made because she bought the Streak credits add-on after using Streak AI to "generate notes" that Allo already writes.

Delivered to Ty as two MP4s (captioned and clean). The videos and the screenshots are not in this repo: they show a real customer's call, so they live with Ty and in IOD's Drive.

## How it was filmed

- Six screenshots of the live screens, taken by Cowork in Ty's Chrome on December 10, 2026 (Allo and info@'s Streak, 894 × 521). The call is a December 9 inbound inquiry, chosen because it has no personal or sensitive content. The caller's phone number was blurred; the screenshots' own mouse arrows were painted out, and the comment shot's left sidebar was matched to the box shot.
- `site/index.html` shows the screenshots in a 1280 × 720 frame with transparent hotspot boxes that the rings target. `scenes.js` and `script.json` drive the hub's demo-video skill (`record.js`, `build.py`).
- Re-record: put the six PNGs (a1, a2, s1 to s4) in `site/`, serve that folder on port 8091, and follow the skill from step 4.

## Script

| # | On screen | Narration |
|---|---|---|
| 1 | Title card, then the Allo call | Hi Tria, it's Ty. This is a quick look at how your phone calls get into Streak, without you doing a thing. |
| 2 | Allo call title, then Details | When you talk to someone on the Allo line, Allo writes a short summary of the call for you. It covers who called, what they needed, and what's next. |
| 3 | Streak box, call log, note | A few minutes later, that summary shows up in the person's Streak box. Just open the box. The call note is right here. |
| 4 | Summary, then Recording link | You can read the summary, and there's a link to the recording if you want to listen again. |
| 5 | Card: new callers get their own box | If someone new calls, Streak makes them their own box in the New Pipeline. It's named Phone lead and comes with a task to call them back. If it turns out to be spam, just delete it. |
| 6 | Comment field, typed note, arrow | Want to add your own note? Click here, type it, and click the arrow to save it. That's free, every time. |
| 7 | Ask, Summary, Autofill ringed | Streak's AI buttons are the ones that use credits, like Ask, Summary and Autofill. For your calls, you don't need them. Allo already wrote the notes. |
| 8 | Closing card | If anything looks different, just call or text me. |

## What differs from the live app

- Scene 5 is a text card: no "Phone lead" box existed to film on December 10.
- Scene 3's "a few minutes later" holds when Allo logs the call itself; a call Allo misses is added by the call sync within about 3 hours.
- The pointer and rings are drawn over still screenshots; nothing was clicked in the real apps.
