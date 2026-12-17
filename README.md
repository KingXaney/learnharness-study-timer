# Study Timer

A community plugin for [LearnHarness](https://github.com/amosblomqvist/learnharness).
It counts how long you study, reminds you to take breaks, and keeps a total for
every day. It makes no model calls and sends nothing over the network.

<img src="docs/images/quick-panel.png" width="560" alt="The quick panel: 18 minutes since the last break, next break in under 7 minutes, today's total, the time of this session, and buttons to pause, take a break or open the history">

<img src="docs/images/history.png" width="800" alt="The history page: today, the last 7 days, all time and the streak, a 14-day chart with the daily goal, and the time of each session">

*The quick panel and the history page, with example data.*

- **Counts by itself.** Time counts while the LearnHarness window is in focus and you
  are active in it. Nothing to start, nothing to forget.
- **Break reminders.** After 25 minutes of study a dialog offers a 5-minute break.
  Every fourth break is a long one. Take it, snooze it or skip it.
- **Daily totals.** Today, the last 7 days and all time, a 14-day chart, a daily goal
  and a streak.
- **Time per session.** How much of that time went into each teaching or practice
  session (version 0.2.0 and newer).

Requires LearnHarness 0.7.0 or newer.

## Install

Plugins are trusted local code. Install only code you trust.

### From the community catalog

LearnHarness 0.8.0 and newer list Study Timer in their community catalog.

1. Open **Settings → Community plugins**. If it says that community plugins are off,
   press **Exit restricted mode**.
2. Press **Browse community plugins**, open **Study Timer** and install it.
3. Under **Installed plugins**, switch **Study Timer** on.

The catalog checks the download against the checksum it has on record and installs
the plugin switched off.

#### Updating from the catalog

Your history and settings are kept.

- **LearnHarness 0.9.0 and newer:** open Study Timer's settings with the button next to
  it under **Installed plugins**, press **Update now**, then restart LearnHarness. Study
  Timer can stay switched on. To have this done for you, switch on **Automatic updates**
  there; it is off by default, and an update finishes the next time LearnHarness starts.
- **LearnHarness 0.8.0:** switch Study Timer off, open it under **Browse community
  plugins** and press **Update**. Restart LearnHarness, then switch it on again.

The catalog only installs into a `study-timer` folder it created itself. If you
installed Study Timer by hand, keep updating it by hand.

### By hand

You need the plugins directory, called `<plugins-directory>` below. In LearnHarness
0.7.0, **Settings → Community plugins** shows its path. In 0.8.0 and newer, exit
restricted mode there; then the folder button next to **Installed plugins** opens it in
the desktop app, or find `plugins/` inside your LearnHarness data folder.

#### From a built copy

Put the built files into `<plugins-directory>/study-timer/dist/`, so that
`<plugins-directory>/study-timer/dist/manifest.json` exists. The folder must be named
`study-timer`.

A release archive, `study-timer-<version>.zip`, unpacks to exactly this layout. If you
have one, extract it into `<plugins-directory>`. To upgrade, delete the old
`study-timer/dist/` folder first, so no file from the old version stays behind. Leave
`study-timer/data/` alone: it holds your history.

#### From source

You need Node.js 22 or newer.

```sh
git clone <repository-url> study-timer
cd study-timer
npm ci
npm run install:local -- "<plugins-directory>"
```

`install:local` builds the plugin and copies it into
`<plugins-directory>/study-timer/dist/`. It replaces only that `dist/` folder; your
recorded data next to it is left alone.

You can also clone straight into `<plugins-directory>/study-timer` and run
`npm ci && npm run build` there.

#### Enable it

Back in **Settings → Community plugins**, press Refresh and switch **Study Timer** on.
New plugins start switched off. After updating a plugin that is already switched on,
restart LearnHarness.

### Restricted mode

LearnHarness 0.8.0 and newer start in restricted mode, where no community plugin runs. This
also applies to plugins you installed and switched on before updating LearnHarness.
Exiting restricted mode in **Settings → Community plugins** resumes them, and your
history is kept either way.

## Using it

A **Study Timer** button appears in the sidebar and in the top bar of teaching and
practice sessions. Its label follows what is going on:

| Label | Meaning |
| --- | --- |
| `Study 24m` | 24 minutes of study since your last break |
| `Paused` | You paused the timer |
| `Break due` | The reminder is waiting for your answer |
| `Break 4m` | On a break, 4 minutes left |
| `Break over` | The break has ended |

Click the button for the quick panel: the clock to the second, the time until the
next break, today's total, **Pause**, **Take a break now** and **Open history**.
Opened on a session's page, the panel has one more line, **This session**, with that
session's time today and in all. **Open history** leads to the plugin's page with the
totals, the chart, the time by session and one row per day.

When a break is due, a dialog opens:

- **Take a break** starts a countdown. Study time is not counted during a break. You
  can end the break early.
- **Snooze** asks again after 5 more minutes of study. Closing the dialog with the X
  or Escape, or clicking outside it, does the same.
- **Skip** drops this break and starts the next round.

A short chime plays when a break comes due and when a break ends.

## How time is counted

- Time counts while the window is in focus and visible, and you pressed a key, clicked,
  moved the pointer, used the wheel or touched the screen within the idle limit
  (5 minutes by default). Every page of the app counts.
- When the idle limit passes without input, the stretch ends at your last input. The
  idle time itself is not counted. When the window loses focus, the stretch ends at
  that moment.
- Only the time of an input event is used. Which key you pressed, what you typed and
  where the pointer is are never read or stored.
- Time away counts as a break. If you come back after at least one short break length,
  the clock since your last break restarts. After at least one long break length, the
  round count restarts too.
- A day is your local calendar day, midnight to midnight. A stretch that crosses
  midnight is split between the two days.
- The streak counts days in a row on which you reached the daily goal. It ends today
  if today already reached it, and yesterday otherwise. Each day is judged against the
  goal that was set at the end of that day.

### Time per session

- Time is credited to the session whose page is open while it is counted. Time on any
  other page (home, settings, the plugin's own page, the page where a new session is
  started) is counted as **outside sessions**.
- When you move to another session or page, the running stretch ends at your last input
  and the next one starts there for the new place. The window looks at where it is once
  a second, so up to about a second can go to the place you just left.
- A move changes nothing else. The clock since your last break, the reminder, the round
  count and every total are the same as without it.

The plugin's page lists the time **By session** for **Today**, **Last 7 days** or
**All time**: the session's title, **Teaching** or **Practice**, and the time, longest
first. With more than 20 sessions, **Show all** shows the rest. Up to three more rows
follow when they have time in the range:

| Row | Time that |
| --- | --- |
| Outside sessions | was counted on a page that is not a session |
| Deleted sessions | belongs to sessions that no longer exist, all of them together |
| Not recorded | has no session: counted before version 0.2.0, or while **Time per session** was off |

The rows of a range add up to the total of that range. Every time is shown in whole
minutes, rounded down, so the minutes you see in the rows can come to a little less
than the total the page shows.

## Settings

The plugin has its own page in Settings.

| Setting | Default | Range |
| --- | --- | --- |
| Break reminders | on | on or off |
| Study interval | 25 min | 1 to 180 |
| Short break | 5 min | 1 to 60 |
| Long break | 15 min | 1 to 120 |
| Rounds before a long break | 4 | 2 to 12 |
| Snooze | 5 min | 1 to 30 |
| Idle limit | 5 min | 1 to 60 |
| Sound | on | on or off |
| Daily goal | 60 min | 0 to 1440 (0 turns the goal and the streak off) |
| Time per session | on | on or off |

With break reminders off, time is still counted and **Take a break now** still works.

With time per session off, the plugin does not note which session is open. The
**By session** list and the **This session** line are hidden, and new time is stored
without a session. What was recorded before stays in the history and shows again when
you switch it back on.

## Your data

Everything is stored on your computer, in `<plugins-directory>/study-timer/data/`:

| File | Content |
| --- | --- |
| `log.jsonl` | The history: one line per study stretch, break, skipped break and goal change. Lines are only ever added. |
| `state.json` | The working state: the open stretch, the round count, a running break, the pause. |
| `settings.json` | Your settings. |

All times are stored in UTC. No time zone is stored; days are worked out in your local
time when you look at them.

With **Time per session** on, a study stretch also carries the id of the session it was
counted in, for example `chat_mb2k1x9q_1a2b3c4d`, or a mark for outside sessions. The id
is all that is stored about a session. Titles and kinds are read from the app's session
list at the moment the **By session** list is shown and are never written to these
files. The plugin never reads a conversation.

Switching the plugin off or updating it does not delete data. To reset only the working
state, delete `state.json` while LearnHarness is closed; the history stays. If a file
is damaged, or was written by a newer version of the plugin, the plugin shows the
error and does not overwrite anything.

## Limits

- Reminders appear only inside the LearnHarness window. The plugin API offers no
  system notifications.
- The button label changes about once a minute, not every second. The quick panel has
  the live clock.
- In a narrow window LearnHarness moves the top-bar button into its
  **More plugin actions** menu.
- Reading for longer than the idle limit without touching the keyboard or pointer
  counts as being away. Raise the idle limit if that happens to you.
- Input inside an embedded demo frame is not visible to the plugin, so a long stretch
  spent only inside a demo looks idle.
- In a minimised window the end-of-break chime can be up to a minute late, because
  browsers slow timers in hidden windows.
- With two windows open, both show the same state and time is counted once; both play
  the chime.
- One LearnHarness server at a time should use a data directory.
- The session is taken from the address of the page. If a later LearnHarness version
  changes that address, time is counted as before, but all of it goes to outside
  sessions.
- With two windows on different sessions, time goes to the session of the window you
  are working in.
- When you open another session by loading the page anew (a bookmark, an address you
  type in) instead of moving inside the app, the plugin may notice the move only at
  your first input on the new page. The time until then can go to the place you left.
- A session you rename or delete shows in the **By session** list at once. A title that
  the app changes by itself during a turn shows the next time the list is read: when a
  stretch ends or the page is opened again.
- Switching **Time per session** off does not remove the session ids that are already
  in the history.
- Version 0.1.0 can read the files of version 0.2.0 and shows the same totals. If you go
  back to it and change a setting there, it saves the settings without
  **Time per session**, and a later 0.2.0 starts with it switched on again.

## Why this exists

### People asked for it

These are open requests in the LearnHarness repository, read again on 2026-11-27.

| Request | What it asks for, in its own words | Covered here |
| --- | --- | --- |
| [#195 Study Session Timer](https://github.com/amosblomqvist/learnharness/issues/195) | A timer that "should only count time when the app is actively in focus" | Yes, per day and per session |
| [#344 Pomodoro Timer and Background Noise](https://github.com/amosblomqvist/learnharness/issues/344) | "focus/break presets, such as 25/5, 50/10, and custom durations" | The timer and the lengths, not the noise |
| [#923 learning breaks in teaching lessons](https://github.com/amosblomqvist/learnharness/issues/923) | "Long study sessions in LearnHarness run without pauses." | Breaks, but the tutor does not suggest them |
| [#931 Time awareness, directed study blocks](https://github.com/amosblomqvist/learnharness/issues/931) | A way to tell the tutor how much time you have | No |
| [#640](https://github.com/amosblomqvist/learnharness/issues/640) and [#752](https://github.com/amosblomqvist/learnharness/issues/752) | "Native desktop notifications" and "System notifications" | No, see Limits |

A pull request that adds study time tracking to the app itself is also open
([#272](https://github.com/amosblomqvist/learnharness/pull/272)). The counting rule here
is close to the one it proposes. The project's owner wrote that "Features specific to a
learner’s needs, subject, or workflow belong in optional plugins"
([comment](https://github.com/amosblomqvist/learnharness/issues/197#issuecomment-6441976164)),
so this is a plugin.

### What research says about breaks

In short: breaks make people feel less tired. Whether they make you learn more is not
established, and no rhythm has been shown to be the best one. That is why the reminder
is optional and every length is a setting.

- **Short breaks reduce fatigue, a little.** A meta-analysis of 22 experiments with
  2,335 participants, half of the samples students, looked at breaks of up to 10
  minutes. Vigor went up (d = 0.36) and fatigue went down (d = 0.35); both effects are
  small. Performance did not reliably improve overall (d = 0.16, not significant), and
  not at all for cognitively demanding tasks. Longer breaks did more for performance
  than shorter ones. The authors call what this means for students "only presumed". [1]
- **Fixed rhythm or breaks when you feel like it: the two studies disagree.** In 87
  university students, breaks at fixed times (6 minutes after every 24, or 3 after
  every 12) went with less fatigue and distraction and more concentration and
  motivation than self-chosen breaks, with "similar task completion in shorter time".
  [2] A follow-up in 94 students with the classic 25 and 5 reports that "no differences
  were found in productivity levels, task completion, and flow", and no overall
  difference in fatigue or motivation, although fatigue rose faster with the fixed
  rhythm. [3] The two studies share an author, each covers a single day or session,
  and what they report is how students felt and how much of their planned work they
  finished. Neither reports a test of what was learned.
- **Tests go slightly better after a break.** In about two million school tests in
  Denmark, scores fell by 0.9% of a standard deviation for every hour later in the day
  and rose by 1.7% after a break of 20 to 30 minutes. The data are observational and
  the pupils were children and early adolescents. [4]

What the plugin takes from this: a break reminder is worth offering, because feeling
less tired over a long session is a real effect, even if a small one. The plugin does
not claim that a break rhythm improves grades. Because the evidence does not favour one
rhythm, the lengths are adjustable, reminders can be switched off, and time away from
the app counts as a break you chose yourself.

1. Albulescu, Macsinga, Rusu, Sulea, Bodnaru and Tulbure (2022). "Give me a break!" A
   systematic review and meta-analysis on the efficacy of micro-breaks for increasing
   well-being and performance. *PLOS ONE* 17(8), e0272460.
   <https://doi.org/10.1371/journal.pone.0272460>
2. Biwer, Wiradhany, oude Egbrink and de Bruin (2023). Understanding effort regulation:
   Comparing 'Pomodoro' breaks and self-regulated breaks. *British Journal of
   Educational Psychology* 93(S2), 353–367. <https://doi.org/10.1111/bjep.12593>
   (Only the abstract was read; the full text was not accessible.)
3. Smits, Wenzel and de Bruin (2025). Investigating the Effectiveness of Self-Regulated,
   Pomodoro, and Flowtime Break-Taking Techniques Among Students. *Behavioral Sciences*
   15(7), 861. <https://doi.org/10.3390/bs15070861>
4. Sievertsen, Gino and Piovesan (2016). Cognitive fatigue influences students'
   performance on standardized tests. *PNAS* 113(10), 2621–2624.
   <https://doi.org/10.1073/pnas.1516947113>

## Development

```sh
npm ci
npm test         # all tests, with Node's built-in test runner
npm run build    # writes dist/
npm run package  # builds, then writes release/study-timer-<version>.zip
```

| Path | Content |
| --- | --- |
| `src/core/` | The rules, as pure functions: stretches, breaks, rounds, what to show, totals per day and per session. Shared by the backend and the page. |
| `src/backend/` | The data files, the operations the page can call, and the titles from the app's session list. |
| `src/frontend/` | Activity sensing, the button, the dialogs, the page, the settings rows. |
| `src/styles.css` | Scoped styles that use only the app's theme variables. |
| `tests/` | One test file per module. Page code is tested against a stand-in for the plugin host with the real backend behind it. |

The plugin uses only the documented plugin API of LearnHarness and standard browser
APIs (focus and input events, Web Audio). It imports no app code. About sessions it
uses two calls: the address of the open page and the session list. It never asks for
a session's record.
`scripts/install-plugin-local.mjs` is the local-install helper from the LearnHarness
repository, copied unchanged.

### Release archive

`npm run package` writes the archive for a release and prints its size and SHA-256.
The archive holds the built files under `study-timer/dist/`: what the local-install
helper would put into a plugins directory, and nothing else. `scripts/zip.mjs` writes
it with Node's built-ins. The files are stored uncompressed, sorted by path, with one
fixed date, so the archive depends only on the built files. The version comes from
`manifest.json`, and packaging stops if `package.json` names a different one.

## Licence

AGPL-3.0-only, the same licence as LearnHarness. See [LICENSE](LICENSE).
