# Daily Discipline

Daily Discipline is a personal habit tracker that runs in your browser and works offline after setup. It starts empty. Add your own habits or select examples individually under **Manage habits → Starter habits**.

## Record a day

- **Build** tracks a behavior you want to do. Choose **Done** or **Missed**.
- **Avoid** tracks a behavior you want to skip. Choose **Avoided** or **Slipped**.
- Tap a result in the habit row. Pick the other result to correct it or use **Clear** to return it to unmarked. Use the date controls to correct past records.
- Under **Manage habits**, edit names, rules, and schedules or change display order. The type is fixed when you create a habit. Schedule changes and archiving take effect the following local day. Restore a habit from **Archive** to resume tracking today. Export a backup before permanently deleting a habit you may want back.

## How the numbers work

Daily completion is successes divided by all habits scheduled on the selected date. An unmarked scheduled day is **pending** today and **missed** once that local day has passed. Explicit failures retain their own status. Future dates, rest days, and inactive dates are read-only.

The weekly overview runs Monday through Sunday. Weekly and lifetime consistency count all past scheduled opportunities, including unmarked misses, plus today's recorded results. Today's pending habits, future dates, rest days, and inactive dates are excluded. Combined consistency divides total successes by total opportunities across habits. A dash means there are zero eligible opportunities.

Streaks count consecutive successful scheduled opportunities. An explicit failure or a past unmarked scheduled day breaks the streak. A pending day, a rest day, and a schedule change preserve any preceding streak. A full archived day resets the current streak and preserves the historical best. Historical corrections update the totals and streaks.

## Publish and use offline

1. In the GitHub repository, open **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
3. Choose **main** and **/(root)**, then click **Save**.
4. Open the site after GitHub finishes deploying. [Daily Discipline on GitHub Pages](https://bharath130606.github.io/daily-discipline/)

Load the site online once and check **Data & backup → Offline access** for **Ready on this browser**. Bookmark the same address and reopen it in that browser offline. Optional installation is available through **Install app** or **Add to Home Screen** on supported desktop and Android browsers. On iPhone, open the site in Safari and use **Share → Add to Home Screen**. Open the installed copy online once to check offline readiness and use import if it has a separate save.

A new app version takes over after existing tracker tabs or app windows close. Reload online to check for updates. Your save remains in browser storage.

## Back up, transfer, and recover

- In **Data & backup**, choose **Export JSON** and keep the dated file somewhere separate from the browser. Backups include habit order, schedules, archive history, and recorded results.
- To transfer to another device, move the JSON file there and choose **Import JSON**. Review the habit and result counts before you confirm replacement. Export first from the destination if you want a separate copy of its data.
- **Restore previous save** swaps back the save preserved by the most recent import, reset, or restore. **Reset all data** requires typing `RESET`. Each replacement and its rollback are saved together. If the browser cannot store both, the app keeps the existing save.
- If a save is unreadable, download its raw contents and keep the file. Use **Recover previous save** if available, **Import backup** with a valid JSON export, or **Start fresh** to replace the unreadable save with an empty tracker.

Data belongs to the current browser profile and site origin. Clearing site data, private browsing, storage eviction, or losing the device can remove the save and the offline copy. The browser sets the storage quota, which also applies to the rollback snapshot. Devices are independent and use manual JSON transfer. Dates follow the device's local clock and timezone.

## Develop locally

Use a current Node.js release to run the dependency-free tests from the repository root.

```sh
node --test
```

Run a static server from the parent directory of the `daily-discipline` checkout to exercise the same project path as GitHub Pages.

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

Open the project path over localhost. Service workers require a secure context such as HTTPS or localhost. [Local tracker](http://localhost:4173/daily-discipline/)

When changing shipped assets, bump the offline cache version in `sw.js`.
