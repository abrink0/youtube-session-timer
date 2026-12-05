# YouTube Session Timer

A minimal, focused browser extension built on **Manifest V3**. It enforces intentional YouTube consumption by requiring a time budget before browsing, hiding feed videos that exceed the remaining budget, tracking background audio and active engagement, and imposing a mandatory cooldown when time expires.

Tested on Brave and Firefox.

Inspired by [Clockwise TV](https://www.clockwisetv.com/), created with Antigravity.

---

## Features

- **Forced Session Initialization (`IDLE` state)**: Intercepts YouTube upon arrival with a modal requiring you to set a session duration in minutes before browsing.
- **Scoped Feed Hiding**: When enabled, hides videos exceeding your remaining session time—plus livestreams, premieres, playlists, and mixes—on the **Home page** (`/`) and **Watch Next sidebar** (`/watch`). Search, channel pages, and subscriptions are never filtered. Can be toggled off in Options while `IDLE`.
- **Flexible Watch-Page Policy**: Videos opened directly can be watched, paused, and resumed freely, bounded by the active session timer.
- **Smart Engagement & Background Audio Tracking**:
  - Counts down when YouTube is visible in an open, non-minimized window (including multi-monitor/side-by-side work) or playing background audio (`tab.audible`).
  - Pauses automatically when disengaged (silent and not visible).
- **Inactivity Auto-Reset**: If an `ACTIVE` session goes unaccessed (paused) longer than the cooldown duration, it automatically resets to `IDLE`.
- **Mandatory Wall-Clock Cooldown (`COOLDOWN` state)**: When your session expires, all media halts across open tabs and YouTube locks behind a cooldown timer backed by `chrome.alarms`.
- **Lockout Rules**: Cooldown duration can only be decreased in `IDLE` (can be increased anytime). Video filtering can only be disabled in `IDLE` (can be enabled anytime). Remaining time can only be decreased while `ACTIVE`.
- **Dynamic Toolbar Badge**:
  - 🟦 **Blue (`15m` / `45s`)**: Active session, counting down on YouTube.
  - ⬜ **Gray (`15m`)**: Active session, paused (disengaged).
  - 🟥 **Red (`30m`)**: Cooldown in progress.
  - **Empty**: Idle state (no active session).

---

## Installation & Setup 

### Chrome / Brave

1. Open your browser and navigate to the extensions page:
   - **Chrome**: `chrome://extensions`
   - **Brave**: `brave://extensions`
2. Enable **Developer mode** (toggle in the top-right corner).
3. Click **Load unpacked** (top-left corner).
4. Select the project directory:
   ```text
   The repository root directory (e.g. ./youtube-session-timer)
   ```
5. Pin **YouTube Session Timer** to your browser toolbar for quick visibility of remaining session time.

### Firefox

Navigate to `about:debugging#/runtime/this-firefox` in the browser.
Use **Load Temporary Add-on** and select `manifest.json`.

---

## Configuration

Open the extension's **Options** page to:
1. Set **Cooldown** duration in minutes (default: 30; decreases require `IDLE`).
2. Toggle **Hide long videos on Home & Up Next** (disabling requires `IDLE`).
3. Reduce **Remaining Time** during an `ACTIVE` session (`0` starts cooldown immediately).

---

## Automated Testing

Run the Node.js unit test suite (`node:test`):

```bash
npm test
```

All 34 unit tests cover:
- Core 3-state machine transitions (`IDLE`, `ACTIVE`, `COOLDOWN`) and inactivity auto-reset.
- Timestamp and aria-label duration parsing.
- Engagement, multi-monitor, and background audio tracking.
- Multi-tab synchronization and cooldown broadcast interruption.
- Cooldown, remaining time, and filtering lockout enforcement.
- Page-scoped filtering (Home and Watch Next sidebar only) and filter toggle behavior.

---

## Documentation

- [REQUIREMENTS_AND_DESIGN.md](REQUIREMENTS_AND_DESIGN.md): Detailed functional requirements, design decisions, and architectural rationale.
- [CODE_STRUCTURE.md](CODE_STRUCTURE.md): Component-by-component code structure, messaging schema, and DOM observation strategies.
- [AGENTS.md](AGENTS.md): File structure overview, architectural context, and development guidelines for agents and maintainers.
