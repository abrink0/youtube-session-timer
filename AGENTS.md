# AGENTS.md

A guide for AI agents and maintainers working on the **YouTube Session Timer** codebase.

---

## Repository Map

```text
youtube-session-timer/
├── manifest.json            # Chrome Manifest V3 configuration & permissions
├── background.js            # Background Service Worker: state machine, engagement tracking, alarms
├── content.js               # Content script: Shadow DOM overlays, feed filtering, media interception
├── options.html             # Extension configuration page UI
├── options.js               # Options page logic & lockout handling
├── options.css              # Options page dark-mode styling
├── popup.html               # Toolbar action dropdown popup UI
├── popup.js                 # Toolbar popup live status & end-session logic
├── popup.css                # Toolbar popup dark-mode styling
├── package.json             # NPM package definition & test runner scripts
├── tests/
│   └── state_machine.test.js # Automated unit tests (Node.js built-in test runner)
├── README.md                # Project overview, features, and setup
├── REQUIREMENTS_AND_DESIGN.md # Detailed requirements, design decisions, and state diagrams
├── CODE_STRUCTURE.md        # Architectural breakdown, functions, and messaging schema
└── AGENTS.md                # (This file) Guidelines, rules, and workflows for agents
```

---

## Critical Architectural Invariants

When modifying or extending this extension, you **must** preserve these invariants:

1. **State Persistence**:
   - Background service workers in MV3 terminate after ~30 seconds of inactivity.
   - **Never** rely on in-memory variables as the single source of truth for `state`, `remainingTime`, `cooldownEndTime`, `lastEngagedAt`, or `hideLongVideos`. All state must be read from and written to `chrome.storage.local`.
   - Cooldown and inactivity wakeups must use `chrome.alarms` (`COOLDOWN_ALARM_NAME` at `cooldownEndTime`, `INACTIVITY_ALARM_NAME` at `lastEngagedAt + cooldownMs`).

2. **DOM Safety & Page Scoping**:
   - When filtering videos out of YouTube feeds, **never** call `element.remove()`.
   - YouTube's Polymer virtualized renderer relies on DOM node presence for layout recycling. Removing nodes breaks infinite scroll and causes layout crashes.
   - Always hide cards using `card.style.display = 'none'` and tag them with `data-yt-limiter-hidden="true"`.
   - Only filter cards on the main Home page (`/`) and inside the Watch Next sidebar (`#related`, `ytd-watch-next-secondary-results-renderer`, `[section-identifier="related-items"]`) on `/watch`. Never hide cards on search, channel, subscription, or other pages. When `hideLongVideos` is `false`, disable all filtering (including livestreams, premieres, playlists, and mixes).

3. **Isolated Shadow DOM**:
   - All extension UI overlays injected into YouTube pages must live inside `#yt-session-limiter-host` under a closed Shadow DOM (`attachShadow({ mode: 'closed' })`).
   - Keep overlay styles self-contained inside `getOverlayStyles()`. Never inject unscoped global CSS into YouTube's DOM.

4. **Engagement & Inactivity Rule (FR-2.1 / FR-2.2 / FR-2.5)**:
   - The countdown decrements when:
     - Any YouTube tab is active in an open, non-minimized window (including multi-monitor and side-by-side work where another application has focus).
     - Any YouTube tab is playing audio (`tab.audible === true`).
   - The countdown pauses **only** when the user cannot be engaged in any way (no audio playing and no visible YouTube tab).
   - If an `ACTIVE` session goes unaccessed (paused) for at least `globalCooldownDuration`, it resets to `IDLE`.

5. **Settings & Session Lockout Rules (FR-5.3 / FR-5.5 / FR-1.4)**:
   - Cooldown duration can be increased anytime (extending an active cooldown), and decreased only in `IDLE`.
   - `hideLongVideos` can be enabled anytime, and disabled only in `IDLE`.
   - While in `ACTIVE`, remaining session time can be decreased (down to `0` for immediate cooldown), never increased.

6. **Keep Down the Slop (UI & Copy)**:
   - Keep UI copy minimal, direct, and utilitarian.
   - Do **not** add explanatory notices, warning banners, marketing subtitles, redundant labels, footer fluff, or wordy feedback messages. Let disabled inputs/toggles communicate lockouts visually.
   - Keep code comments and docs concise and factual.

---

## Development & Testing Workflow

### Running Automated Tests
The repository uses the Node.js built-in test runner. No external testing dependencies are required:

```bash
npm test
```

When adding new features or modifying behavior:
1. Update `tests/state_machine.test.js` to cover the new logic.
2. Run `npm test` and verify all tests pass.

### Browser Testing
1. Open `chrome://extensions` (or `brave://extensions`).
2. Ensure **Developer mode** is toggled ON.
3. Click **Load unpacked** and select the repository root directory (`youtube-session-timer`).
4. After making code edits, click the 🔄 **Reload** icon on the extension card.

### Quick DevTools Debugging Shortcuts
Open the DevTools Console on `chrome://extensions` by clicking **Inspect views: service worker**:

```javascript
// Check current stored state
await chrome.storage.local.get(null);

// Reset immediately to IDLE state
await chrome.storage.local.set({ state: 'IDLE', remainingTime: 0, cooldownEndTime: null });

// Fast-forward cooldown (expire immediately)
await chrome.storage.local.set({ cooldownEndTime: Date.now() - 1000 });
```
