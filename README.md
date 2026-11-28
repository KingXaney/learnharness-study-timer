# Study Timer

A community plugin for [LearnHarness](https://github.com/amosblomqvist/learnharness).
It counts how long you study, reminds you to take breaks, and keeps a total for
every day. It makes no model calls and sends nothing over the network.

- **Counts by itself.** Time counts while the LearnHarness window is in focus and you
  are active in it. Nothing to start, nothing to forget.
- **Break reminders.** After 25 minutes of study a dialog offers a 5-minute break.
  Every fourth break is a long one. Take it, snooze it or skip it.
- **Daily totals.** Today, the last 7 days and all time, a 14-day chart, a daily goal
  and a streak.

Requires LearnHarness 0.7.0 or newer.

## Install

Plugins are trusted local code. Install only code you trust.

Open **Settings → Community plugins** in LearnHarness and copy the plugins directory
shown there. It is called `<plugins-directory>` below.

### From a built copy

Put the built files into `<plugins-directory>/study-timer/dist/`, so that
`<plugins-directory>/study-timer/dist/manifest.json` exists. The folder must be named
`study-timer`.

### From source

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

### Enable it

Back in **Settings → Community plugins**, press Refresh and switch **Study Timer** on.
New plugins start switched off. After updating a plugin that is already switched on,
restart LearnHarness.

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
**Open history** leads to the plugin's page with the totals, the chart and one row
per day.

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

With break reminders off, time is still counted and **Take a break now** still works.

## Your data

Everything is stored on your computer, in `<plugins-directory>/study-timer/data/`:

| File | Content |
| --- | --- |
| `log.jsonl` | The history: one line per study stretch, break, skipped break and goal change. Lines are only ever added. |
| `state.json` | The working state: the open stretch, the round count, a running break, the pause. |
| `settings.json` | Your settings. |

All times are stored in UTC. No time zone is stored; days are worked out in your local
time when you look at them.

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

## Development

```sh
npm ci
npm test         # all tests, with Node's built-in test runner
npm run build    # writes dist/
```

| Path | Content |
| --- | --- |
| `src/core/` | The rules, as pure functions: stretches, breaks, rounds, what to show, per-day totals. Shared by the backend and the page. |
| `src/backend/` | The data files and the operations the page can call. |
| `src/frontend/` | Activity sensing, the button, the dialogs, the page, the settings rows. |
| `src/styles.css` | Scoped styles that use only the app's theme variables. |
| `tests/` | One test file per module. Page code is tested against a stand-in for the plugin host with the real backend behind it. |

The plugin uses only the documented plugin API of LearnHarness and standard browser
APIs (focus and input events, Web Audio). It imports no app code.
`scripts/install-plugin-local.mjs` is the local-install helper from the LearnHarness
repository, copied unchanged.

## Licence

AGPL-3.0-only, the same licence as LearnHarness. See [LICENSE](LICENSE).
