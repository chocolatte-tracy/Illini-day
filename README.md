# Illini Day

Illini Day is a responsive UIUC calendar, task planner, Canvas calendar importer, walking-time planner, and schedule-aware assistant. The optional browser helper reads the visible Canvas Modules or Announcements page without requesting a Canvas token, password, or cookie. The same source works in Chrome and Safari Web Extensions.

## Deployment

- The canonical live address is [Illini Day on Sites](https://illini-day-planner.xdfvvb7ymf.chatgpt.site/). The static browser app is also mirrored from `public/` with GitHub Pages.
- The existing server remains responsible for secure sign-in, per-user schedule storage, Canvas feed retrieval, walking estimates, and live searches.
- GitHub Pages talks only to the allowlisted API origin. Account exchange tokens are random, stored only as hashes on the server, expire after 30 days, and can be revoked by signing out.
- Canvas browser imports use a five-minute, one-use connection code. The helper sends only sanitized page items to `/api/canvas/page-import`; the user reviews the preview before anything is saved to Canvas Tasks or scheduled.

## Browser Canvas helper

1. Open `chrome://extensions`, enable Developer mode, and choose **Load unpacked**.
2. Select the repository root (the folder containing `manifest.json`) or select its `extension/` folder.
3. Sign in to Illini Day, open Canvas Modules or Announcements in another tab, and choose `C Canvas` → `Read current Canvas page`.
4. Review the detected items and select **Add selected to Canvas Tasks**. Items without a clear date remain flexible tasks.

### Safari Web Extension

The browser source is kept in `extension/` so Chrome and Safari do not drift apart. With the full Xcode command-line tools installed, run:

```bash
npm run build:safari
```

Open the generated `safari/IlliniDaySafari/` Xcode project, select a development signing team, build the macOS app, and enable **Illini Day Canvas Reader** in Safari → Settings → Extensions. For a long-term release, archive the app in Xcode and distribute it through TestFlight/App Store Connect rather than relying on a temporary unpacked extension.

## Local checks

```bash
npm run build
node test-core.js
node test-live.mjs
npm run validate
```

The GitHub Pages mirror is `https://chocolatte-tracy.github.io/Illini-day/`; use the Sites address above for the signed-in production experience and browser-bridge connection.


## Couples calendars

Open **♡ Our calendars** after signing in. Create a calendar, enter your partner's sign-in email, choose editor/viewer permission, then copy the seven-day invitation link and send it yourself. Your partner opens it and accepts while signed into that email. One active two-person calendar is supported per account.

Each person chooses **Share my categories** independently; all are off initially. **Keep private** on an event or task overrides its category (including a task's scheduled sessions). Sharing reveals only titles, dates/times, places and category appearance—not notes, memos, links, preferences or private IDs of linked tasks. Unscheduled dated assignments appear as deadline reminders, not busy blocks.

Mine, Partner and Ours can be toggled independently. Mine uses stronger translucent category colors; Partner uses pale colors and a dashed border; Ours uses teal. Overlapping blocks are placed beside each other. Add/edit shared events through Our calendars or by opening an existing shared event. Partner personal events are read only. Shared edits require a connection and reject outdated versions while keeping the draft. Shared data is held in memory and refreshes every 30 seconds while visible, on focus and on reconnect. It is hidden after a failed refresh or when the page is backgrounded; it is excluded from personal backups and exports. Disconnecting deletes the shared calendar and its shared events for both people, after confirmation, and preserves both personal calendars.

### Backend rollout and checks

Apply `drizzle/0003_couples_calendar.sql` to the existing `DB` database before deploying the updated Worker. The migration adds only new tables, indexes and a two-member constraint. It does not alter `user_state`. The migration journal now includes the existing 0001/0002 migrations and new 0003; installations with prior tables can apply these idempotent SQL migrations safely. Build with `npm run build` and deploy the generated Worker through the existing hosting pipeline. The GitHub Pages workflow only publishes browser files; it does not update the backend or migrate the database. Deploy the backend first, then the browser assets.

With Node 24 or newer (the integration tests use built-in SQLite):

```sh
npm run build
npm test
npm run validate
```

The shared-calendar tests execute actual SQL with foreign keys enabled: recipient binding, expiry/revocation/reuse, two-member capacity, default-deny sharing, per-item overrides, allowlisted projection, editor/viewer permissions, stale connection IDs, concurrent edits, disconnection and layout partitioning. Existing core and backend checks remain included. Local browser QA uses synthetic accounts only.

The existing `public/app.js` contained a literal truncated-output banner and a missing section in commit `2f93f02`. The damaged control-wiring section was restored from `8e92959`, keeping the current recovery controls; syntax checks now cover the browser entry points.
