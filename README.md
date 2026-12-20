# Daily Discipline

Daily Discipline is a private, offline habit tracker. Open **Today** to see what is scheduled and record each result in one tap. Open **Progress** to review patterns and correct past entries.

## Track your habits

- Choose **Add Habit** to create a **Build** habit such as Exercise or an **Avoid** habit such as Instagram Reels. Set a daily, weekday, weekend or custom schedule. Use **More → Starter Habits** to choose several suggestions at once.
- Organize habits into **Morning**, **Daytime**, **Evening** or **Anytime**. Use **Manage Habits** to reorder them or **Preferences** for one ungrouped list. Editing a schedule applies to future days starting tomorrow.
- Add a success rule, an action cue for a Build habit or a replacement action for an Avoid habit under **Additional details**. Tap a habit name for its full plan and statistics. **Show alternative** opens the replacement action.
- Tap **Done** or **Missed** for a Build habit, or **Avoided** or **Slipped** for an Avoid habit. Tap the opposite outcome to correct it, choose **Clear result** from the row menu to unmark it, or use **Undo** for your latest check-in.
- **Remaining** shows unmarked habits. **Rest Today** lists unscheduled habits separately. A pending habit may show what happened on its previous scheduled opportunity so you can pick up where you left off.
- Use **Daily Summary** to copy the selected date’s results and streaks as plain text.

## Review your progress

Use the weekly matrix or monthly calendar to inspect results. Open a scheduled date or matrix cell to correct its result. Future dates are read-only. The overview supports any individual habit, including archived habits, and periods from one week to lifetime.

**Daily completion** divides successes by everything scheduled for the date. **Consistency** divides successes by eligible opportunities across the selected period. Today’s unmarked results are excluded from consistency until you record them or the day passes. Past unmarked opportunities and explicit failures count separately. A perfect day requires at least one scheduled habit and an explicit success for every scheduled habit.

## Backups, upgrades and offline use

Open **More → Data & Backup** to export JSON, preview and import a backup, or restore the previous save. Export periodically because your records live in this browser. Import and reset preserve one previous save for rollback. Reset requires typing `RESET`. If a save is unreadable, download its raw data from the recovery screen before replacing it.

v1.1 upgrades the original save and rollback in place and accepts v1.0 JSON backups. Existing habits start in **Anytime**, with empty additional action fields. If an older tab reports an unreadable save after an upgrade, close older Daily Discipline tabs and reopen the app. If an upgrade cannot be written, the original save remains available for export.

After **Data & Backup** reports offline readiness, you can reopen the app without a network connection. Installation is optional. Use your browser’s **Install app** or **Add to Home Screen** option when available.

## An everyday routine

- **Morning** – Check today’s schedule and work through your morning habits.
- **Throughout the day** – Record successful and unsuccessful outcomes as they happen.
- **Before sleeping** – Open **Remaining** and review unfinished habits.
- **Once a week** – Open **Progress** and adjust a routine, cue or environment where you see repeated difficulty.

## Run and deploy

Run `node --test` from the repository root. For local use, serve the repository over HTTP, for example with `python3 -m http.server 3000`. To verify GitHub Pages behavior, serve its parent directory and open `/daily-discipline/`.

Deploy the static files from the repository root through GitHub Pages. All runtime URLs are relative to `/daily-discipline/`. No build step, account or external service is required.
