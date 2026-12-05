/**
 * YouTube Session Timer - Background Service Worker
 * Manages the core 3-state machine: IDLE, ACTIVE, COOLDOWN.
 * Enforces focus-based countdown (FR-2.1, FR-2.2) and toolbar badge visibility (FR-2.4).
 */

const DEFAULT_GLOBAL_COOLDOWN_MINUTES = 30;
const DEFAULT_HIDE_LONG_VIDEOS = true;
const COOLDOWN_ALARM_NAME = 'cooldown_expiry_alarm';
const COOLDOWN_BADGE_ALARM_NAME = 'cooldown_badge_tick_alarm';
const INACTIVITY_ALARM_NAME = 'inactivity_reset_alarm';

// In-memory ticker interval reference & alarm schedule cache
let activeTimerInterval = null;
let cooldownBadgeInterval = null;
let scheduledInactivityAlarmWhen = null;
let scheduledCooldownBadgeAlarmWhen = null;

/**
 * Get current state object from storage.
 */
async function getStoredState() {
  const data = await chrome.storage.local.get([
    'state',
    'remainingTime',
    'cooldownEndTime',
    'globalCooldownDuration',
    'lastEngagedAt',
    'hideLongVideos'
  ]);

  return {
    state: data.state || 'IDLE',
    remainingTime: typeof data.remainingTime === 'number' ? data.remainingTime : 0,
    cooldownEndTime: typeof data.cooldownEndTime === 'number' ? data.cooldownEndTime : null,
    globalCooldownDuration: typeof data.globalCooldownDuration === 'number'
      ? data.globalCooldownDuration
      : DEFAULT_GLOBAL_COOLDOWN_MINUTES,
    lastEngagedAt: typeof data.lastEngagedAt === 'number' ? data.lastEngagedAt : null,
    hideLongVideos: typeof data.hideLongVideos === 'boolean'
      ? data.hideLongVideos
      : DEFAULT_HIDE_LONG_VIDEOS
  };
}

/**
 * Initialize default settings if missing.
 */
async function initializeDefaults() {
  const data = await chrome.storage.local.get([
    'state',
    'remainingTime',
    'cooldownEndTime',
    'globalCooldownDuration',
    'lastEngagedAt',
    'hideLongVideos'
  ]);

  const updates = {};
  if (!data.state) {
    updates.state = 'IDLE';
  }
  if (typeof data.remainingTime !== 'number') {
    updates.remainingTime = 0;
  }
  if (typeof data.cooldownEndTime === 'undefined') {
    updates.cooldownEndTime = null;
  }
  if (typeof data.globalCooldownDuration !== 'number') {
    updates.globalCooldownDuration = DEFAULT_GLOBAL_COOLDOWN_MINUTES;
  }
  if (typeof data.lastEngagedAt === 'undefined') {
    updates.lastEngagedAt = null;
  }
  if (typeof data.hideLongVideos !== 'boolean') {
    updates.hideLongVideos = DEFAULT_HIDE_LONG_VIDEOS;
  }

  if (Object.keys(updates).length > 0) {
    await chrome.storage.local.set(updates);
  }
}

/**
 * Check whether a given URL is a YouTube page.
 */
function isYouTubeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase();
    return (
      hostname === 'www.youtube.com' ||
      hostname === 'youtube.com' ||
      hostname === 'm.youtube.com' ||
      hostname.endsWith('.youtube.com')
    );
  } catch {
    return false;
  }
}

/**
 * Evaluate whether the user is engaged with YouTube content in any way (FR-2.1, FR-2.2):
 * 1. Audio is playing in any YouTube tab (background audio tracking via tab.audible).
 * 2. A YouTube tab is the active tab in an open, non-minimized browser window
 *    (supporting watching while working in another window/app, side-by-side, or multi-monitor).
 * Returns true if the user can be engaged; false only if it is not possible to be engaged.
 */
async function isUserEngagedWithYouTube() {
  try {
    if (!chrome.tabs || !chrome.tabs.query) return false;

    // Query all open YouTube tabs
    const allTabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
    if (!allTabs || allTabs.length === 0) return false;
    const ytTabs = allTabs.filter((tab) => isYouTubeUrl(tab.url));
    if (ytTabs.length === 0) return false;

    // 1. Background audio check: If any YouTube tab is playing audio, the timer must tick
    const isPlayingAudio = ytTabs.some((tab) => Boolean(tab.audible));
    if (isPlayingAudio) {
      return true;
    }

    // 2. Visible tab check: If a YouTube tab is the active tab in an open, non-minimized window,
    // the user can see and watch the content (even if input focus is in another window/app).
    if (chrome.windows && chrome.windows.getAll) {
      const windows = await chrome.windows.getAll({ windowTypes: ['normal', 'popup'] });
      const windowMap = new Map();
      for (const w of windows) {
        windowMap.set(w.id, w);
      }

      for (const tab of ytTabs) {
        if (tab.active) {
          const win = windowMap.get(tab.windowId);
          // If window is open and not minimized, the user can see YouTube
          if (win && win.state !== 'minimized') {
            return true;
          }
        }
      }
    } else {
      // Fallback: check if any YouTube tab is active
      const isAnyActive = ytTabs.some((tab) => Boolean(tab.active));
      if (isAnyActive) return true;
    }

    // Neither playing audio nor visible in an active, non-minimized window
    return false;
  } catch {
    return false;
  }
}

// Alias for backwards compatibility
const isYouTubeActiveAndFocused = isUserEngagedWithYouTube;

/**
 * Update the extension toolbar action badge (FR-2.4).
 */
async function updateBadge(stateData, isFocusedOverride) {
  if (!chrome.action || !chrome.action.setBadgeText) return;

  const data = stateData || await getStoredState();
  const state = data.state || 'IDLE';

  if (state === 'IDLE') {
    await chrome.action.setBadgeText({ text: '' });
    return;
  }

  if (state === 'COOLDOWN') {
    const remainingSec = data.cooldownEndTime
      ? Math.max(0, Math.ceil((data.cooldownEndTime - Date.now()) / 1000))
      : 0;
    const text = remainingSec >= 60 ? `${Math.ceil(remainingSec / 60)}m` : `${remainingSec}s`;
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color: '#ef4444' }); // Red
    return;
  }

  if (state === 'ACTIVE') {
    const remainingSec = data.remainingTime || 0;
    const isFocused = typeof isFocusedOverride === 'boolean'
      ? isFocusedOverride
      : await isYouTubeActiveAndFocused();
    const text = remainingSec >= 60 ? `${Math.ceil(remainingSec / 60)}m` : `${remainingSec}s`;
    await chrome.action.setBadgeText({ text });
    // Blue when active & counting down on YouTube; Gray when paused
    await chrome.action.setBadgeBackgroundColor({ color: isFocused ? '#2563eb' : '#6b7280' });
  }
}

/**
 * Clear any scheduled inactivity reset alarm.
 */
async function clearInactivityAlarm() {
  if (scheduledInactivityAlarmWhen !== null) {
    scheduledInactivityAlarmWhen = null;
  }
  if (chrome.alarms && chrome.alarms.clear) {
    await chrome.alarms.clear(INACTIVITY_ALARM_NAME);
  }
}

/**
 * Schedule an inactivity reset alarm when an ACTIVE session is paused.
 */
async function ensureInactivityAlarm(stateData) {
  const current = stateData || await getStoredState();
  if (current.state !== 'ACTIVE' || typeof current.lastEngagedAt !== 'number') {
    return;
  }

  const cooldownMinutes = current.globalCooldownDuration || DEFAULT_GLOBAL_COOLDOWN_MINUTES;
  const targetWhen = current.lastEngagedAt + cooldownMinutes * 60 * 1000;

  if (scheduledInactivityAlarmWhen === targetWhen) {
    return;
  }

  scheduledInactivityAlarmWhen = targetWhen;
  if (chrome.alarms && chrome.alarms.create) {
    await chrome.alarms.create(INACTIVITY_ALARM_NAME, { when: targetWhen });
  }
}

/**
 * Evaluate if an ACTIVE session has been unaccessed longer than the cooldown duration.
 * If so, reset the state machine from ACTIVE to IDLE.
 */
async function checkInactivityStatus(now = Date.now(), stateData = null) {
  const current = stateData || await getStoredState();
  if (current.state !== 'ACTIVE') {
    return false;
  }

  if (typeof current.lastEngagedAt !== 'number') {
    await chrome.storage.local.set({ lastEngagedAt: now });
    return false;
  }

  const cooldownMinutes = current.globalCooldownDuration || DEFAULT_GLOBAL_COOLDOWN_MINUTES;
  const cooldownMs = cooldownMinutes * 60 * 1000;
  if (now - current.lastEngagedAt >= cooldownMs) {
    await transitionToIdle();
    return true;
  }

  return false;
}

/**
 * Evaluate if current cooldown has expired.
 */
async function checkCooldownStatus(stateData = null) {
  const current = stateData || await getStoredState();
  if (current.state === 'COOLDOWN') {
    const now = Date.now();
    if (current.cooldownEndTime && now >= current.cooldownEndTime) {
      await transitionToIdle();
      return true;
    }
  }
  return false;
}

/**
 * Stop the in-memory cooldown badge ticker.
 */
function stopCooldownBadgeTimer() {
  if (cooldownBadgeInterval !== null) {
    clearInterval(cooldownBadgeInterval);
    cooldownBadgeInterval = null;
  }
}

/**
 * Clear cooldown badge ticker and scheduled badge alarm.
 */
async function clearCooldownBadgeUpdates() {
  stopCooldownBadgeTimer();
  scheduledCooldownBadgeAlarmWhen = null;
  if (chrome.alarms && chrome.alarms.clear) {
    await chrome.alarms.clear(COOLDOWN_BADGE_ALARM_NAME);
  }
}

/**
 * Compute the next wall-clock timestamp when the cooldown badge should update.
 */
function getNextCooldownBadgeAlarmTime(cooldownEndTime, now = Date.now()) {
  if (typeof cooldownEndTime !== 'number' || cooldownEndTime <= now) {
    return null;
  }

  const remainingMs = cooldownEndTime - now;
  const remainingSec = Math.ceil(remainingMs / 1000);

  if (remainingSec > 60) {
    const currentMins = Math.ceil(remainingSec / 60);
    // Fire 50ms after crossing below currentMins - 1 minutes so Math.ceil drops cleanly
    const nextDrop = cooldownEndTime - (currentMins - 1) * 60 * 1000 + 50;
    return Math.min(cooldownEndTime, Math.max(nextDrop, now + 30 * 1000));
  }

  // Within final minute: schedule a safety wakeup around 30s left if > 35s remain
  if (remainingMs > 35 * 1000) {
    return cooldownEndTime - 29 * 1000 - 950;
  }

  return null;
}

/**
 * Schedule the next cooldown badge alarm if needed.
 */
async function ensureCooldownBadgeAlarm(stateData) {
  const current = stateData || await getStoredState();
  if (current.state !== 'COOLDOWN' || typeof current.cooldownEndTime !== 'number') {
    await clearCooldownBadgeUpdates();
    return;
  }

  const targetWhen = getNextCooldownBadgeAlarmTime(current.cooldownEndTime);
  if (targetWhen === null) {
    if (scheduledCooldownBadgeAlarmWhen !== null) {
      scheduledCooldownBadgeAlarmWhen = null;
      if (chrome.alarms && chrome.alarms.clear) {
        await chrome.alarms.clear(COOLDOWN_BADGE_ALARM_NAME);
      }
    }
    return;
  }

  if (scheduledCooldownBadgeAlarmWhen === targetWhen) {
    return;
  }

  scheduledCooldownBadgeAlarmWhen = targetWhen;
  if (chrome.alarms && chrome.alarms.create) {
    await chrome.alarms.create(COOLDOWN_BADGE_ALARM_NAME, { when: targetWhen });
  }
}

/**
 * Start a 1-second ticker while awake during COOLDOWN so the badge decrements smoothly.
 */
function startCooldownBadgeTimer() {
  if (cooldownBadgeInterval !== null) {
    return;
  }

  cooldownBadgeInterval = setInterval(async () => {
    if (await checkCooldownStatus()) {
      return;
    }

    const current = await getStoredState();
    if (current.state !== 'COOLDOWN') {
      await clearCooldownBadgeUpdates();
      return;
    }

    await updateBadge(current);
    await ensureCooldownBadgeAlarm(current);
  }, 1000);

  if (cooldownBadgeInterval && typeof cooldownBadgeInterval.unref === 'function') {
    cooldownBadgeInterval.unref();
  }
}

/**
 * Ensure both the in-memory ticker and alarm wakeup are active during COOLDOWN.
 */
async function ensureCooldownBadgeUpdates(stateData) {
  const current = stateData || await getStoredState();
  if (current.state !== 'COOLDOWN') {
    await clearCooldownBadgeUpdates();
    return;
  }
  await ensureCooldownBadgeAlarm(current);
  startCooldownBadgeTimer();
}

/**
 * Transition state machine to IDLE.
 */
async function transitionToIdle() {
  stopCountdownTimer();
  await chrome.alarms.clear(COOLDOWN_ALARM_NAME);
  await clearCooldownBadgeUpdates();
  await clearInactivityAlarm();

  const updates = {
    state: 'IDLE',
    remainingTime: 0,
    cooldownEndTime: null,
    lastEngagedAt: null
  };

  await chrome.storage.local.set(updates);
  await updateBadge(updates);
  notifyTabsStateChanged('IDLE', updates);
}

/**
 * Transition state machine to ACTIVE.
 */
async function transitionToActive(durationMinutes) {
  await clearCooldownBadgeUpdates();
  await clearInactivityAlarm();
  const durationSeconds = Math.round(durationMinutes * 60);
  const updates = {
    state: 'ACTIVE',
    remainingTime: durationSeconds,
    cooldownEndTime: null,
    lastEngagedAt: Date.now()
  };

  await chrome.storage.local.set(updates);
  startCountdownTimer();
  await updateBadge(updates);
  notifyTabsStateChanged('ACTIVE', updates);
}

/**
 * Transition state machine to COOLDOWN.
 */
async function transitionToCooldown() {
  stopCountdownTimer();
  await clearInactivityAlarm();

  const current = await getStoredState();
  const cooldownDurationMinutes = current.globalCooldownDuration || DEFAULT_GLOBAL_COOLDOWN_MINUTES;
  const cooldownMs = cooldownDurationMinutes * 60 * 1000;
  const cooldownEndTime = Date.now() + cooldownMs;

  const updates = {
    state: 'COOLDOWN',
    remainingTime: 0,
    cooldownEndTime: cooldownEndTime,
    lastEngagedAt: null
  };

  await chrome.storage.local.set(updates);

  // Set persistent alarm to fire at wall-clock cooldown end
  await chrome.alarms.create(COOLDOWN_ALARM_NAME, {
    when: cooldownEndTime
  });

  await updateBadge(updates);
  await ensureCooldownBadgeUpdates(updates);
  notifyTabsStateChanged('COOLDOWN', updates);
}

/**
 * Starts focus-aware 1-second countdown ticker for ACTIVE state (FR-2.1, FR-2.2).
 */
function startCountdownTimer() {
  stopCountdownTimer();
  activeTimerInterval = setInterval(async () => {
    if (await checkInactivityStatus()) {
      return;
    }

    const current = await getStoredState();
    if (current.state !== 'ACTIVE') {
      stopCountdownTimer();
      await updateBadge(current);
      return;
    }

    // FR-2.1: Count down ONLY when engaged with YouTube (visible active tab or playing audio)
    const isFocused = await isYouTubeActiveAndFocused();
    await updateBadge(current, isFocused);

    if (!isFocused) {
      // Automatic pause (FR-2.2): ensure inactivity alarm is scheduled for cooldown expiry
      await ensureInactivityAlarm(current);
      return;
    }

    if (scheduledInactivityAlarmWhen !== null) {
      await clearInactivityAlarm();
    }

    const now = Date.now();
    const nextRemaining = current.remainingTime - 1;
    if (nextRemaining <= 0) {
      await transitionToCooldown();
    } else {
      await chrome.storage.local.set({
        remainingTime: nextRemaining,
        lastEngagedAt: now
      });
    }
  }, 1000);
}

/**
 * Stops countdown ticker.
 */
function stopCountdownTimer() {
  if (activeTimerInterval !== null) {
    clearInterval(activeTimerInterval);
    activeTimerInterval = null;
  }
  stopCooldownBadgeTimer();
  scheduledInactivityAlarmWhen = null;
  scheduledCooldownBadgeAlarmWhen = null;
}

/**
 * Set cooldown duration with permission checks.
 * Cooldown duration can be increased at any time (IDLE, ACTIVE, COOLDOWN),
 * but can only be decreased when in IDLE mode.
 */
async function setCooldownDuration(durationMinutes) {
  const minutes = Number(durationMinutes);
  if (!Number.isInteger(minutes) || minutes <= 0) {
    return {
      success: false,
      error: 'Cooldown duration must be a positive integer.'
    };
  }

  await checkCooldownStatus();
  await checkInactivityStatus();
  const current = await getStoredState();

  // Can only decrease cooldown duration when in IDLE mode
  if (current.state !== 'IDLE' && minutes < current.globalCooldownDuration) {
    return {
      success: false,
      error: `Cannot decrease cooldown duration while session is ${current.state}. (Only allowed in IDLE mode).`
    };
  }

  const updates = {
    globalCooldownDuration: minutes
  };

  // If currently in COOLDOWN, extend the current active cooldown end time by the difference
  if (current.state === 'COOLDOWN' && current.cooldownEndTime) {
    const addedMs = (minutes - current.globalCooldownDuration) * 60 * 1000;
    const newCooldownEndTime = current.cooldownEndTime + addedMs;
    updates.cooldownEndTime = newCooldownEndTime;
    await chrome.alarms.create(COOLDOWN_ALARM_NAME, {
      when: newCooldownEndTime
    });
  }

  await chrome.storage.local.set(updates);

  const updated = { ...current, ...updates };
  if (updated.state === 'ACTIVE') {
    const engaged = await isUserEngagedWithYouTube();
    if (!engaged) {
      await ensureInactivityAlarm(updated);
    }
  }

  await updateBadge(updated);
  if (current.state === 'COOLDOWN') {
    await ensureCooldownBadgeUpdates(updated);
    notifyTabsStateChanged('COOLDOWN', updated);
  }

  return {
    success: true,
    ...updates
  };
}

/**
 * Enable or disable video filtering on the YouTube Home page and Watch Next sidebar.
 * Can be enabled (true) at any time, but can only be disabled (false) in IDLE mode.
 */
async function setHideLongVideos(enabled) {
  if (typeof enabled !== 'boolean') {
    return {
      success: false,
      error: 'hideLongVideos must be a boolean.'
    };
  }

  await checkCooldownStatus();
  await checkInactivityStatus();
  const current = await getStoredState();

  if (current.state !== 'IDLE' && !enabled) {
    return {
      success: false,
      error: `Cannot disable video hiding while session is ${current.state}. (Only allowed in IDLE mode).`
    };
  }

  const updates = {
    hideLongVideos: enabled
  };

  await chrome.storage.local.set(updates);
  const updated = { ...current, ...updates };
  notifyTabsStateChanged(updated.state, updated);

  return {
    success: true,
    ...updates
  };
}

/**
 * Decrease remaining session time when in ACTIVE mode.
 * Zero (0) is allowed to trigger immediate cooldown.
 * Increases are rejected.
 */
async function decreaseRemainingTime(options) {
  let newSeconds;
  if (typeof options === 'number') {
    newSeconds = Math.round(options * 60);
  } else if (typeof options?.remainingSeconds === 'number') {
    newSeconds = Math.round(options.remainingSeconds);
  } else if (typeof options?.durationMinutes === 'number' || typeof options?.remainingMinutes === 'number') {
    const mins = Number(options.durationMinutes ?? options.remainingMinutes);
    newSeconds = Math.round(mins * 60);
  } else {
    return {
      success: false,
      error: 'Invalid duration specified.'
    };
  }

  if (!Number.isFinite(newSeconds) || newSeconds < 0) {
    return {
      success: false,
      error: 'Remaining time must be a non-negative number.'
    };
  }

  await checkCooldownStatus();
  await checkInactivityStatus();
  const current = await getStoredState();

  if (current.state !== 'ACTIVE') {
    return {
      success: false,
      error: `Cannot decrease remaining time while in state: ${current.state}`
    };
  }

  if (newSeconds >= current.remainingTime) {
    return {
      success: false,
      error: `New remaining time must be less than current remaining time (${Math.ceil(current.remainingTime / 60)}m).`
    };
  }

  if (newSeconds === 0) {
    await transitionToCooldown();
    const updated = await getStoredState();
    return {
      success: true,
      ...updated
    };
  }

  const updates = { remainingTime: newSeconds };
  await chrome.storage.local.set(updates);
  const updated = { ...current, ...updates };
  await updateBadge(updated);
  notifyTabsStateChanged('ACTIVE', updated);

  return {
    success: true,
    ...updated
  };
}

/**
 * End an ACTIVE session immediately and transition to COOLDOWN.
 */
async function endSession() {
  await checkCooldownStatus();
  await checkInactivityStatus();
  const current = await getStoredState();

  if (current.state !== 'ACTIVE') {
    return {
      success: false,
      error: `Cannot end session while in state: ${current.state}`
    };
  }

  await transitionToCooldown();
  const updated = await getStoredState();
  return {
    success: true,
    ...updated
  };
}

/**
 * Notify all open tabs about a state change.
 */
function notifyTabsStateChanged(state, data) {
  if (chrome.tabs && chrome.tabs.query) {
    chrome.tabs.query({ url: '*://*.youtube.com/*' }, (tabs) => {
      if (chrome.runtime.lastError || !tabs) return;
      for (const tab of tabs) {
        if (tab.id) {
          chrome.tabs.sendMessage(tab.id, {
            type: 'STATE_CHANGED',
            state: state,
            data: data
          }).catch(() => {
            // Tab may not have content script ready or is inactive
          });
        }
      }
    });
  }
}

/**
 * Focus and tab change handler to immediately update paused/active badge visual
 * and manage inactivity reset tracking.
 */
async function onFocusOrTabChanged() {
  await checkCooldownStatus();
  if (await checkInactivityStatus()) {
    return;
  }

  const current = await getStoredState();
  if (current.state === 'ACTIVE') {
    const engaged = await isUserEngagedWithYouTube();
    if (engaged) {
      await clearInactivityAlarm();
      await chrome.storage.local.set({ lastEngagedAt: Date.now() });
      if (activeTimerInterval === null && current.remainingTime > 0) {
        startCountdownTimer();
      }
    } else {
      await ensureInactivityAlarm(current);
    }
    await updateBadge(current, engaged);
  } else if (current.state === 'COOLDOWN') {
    await updateBadge(current);
    await ensureCooldownBadgeUpdates(current);
  }
}

// Tab & Window Focus Event Listeners (FR-2.1, FR-2.2)
if (chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(onFocusOrTabChanged);
}

if (chrome.tabs && chrome.tabs.onUpdated) {
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url || changeInfo.status === 'complete' || typeof changeInfo.audible === 'boolean') {
      onFocusOrTabChanged();
    }
  });
}

if (chrome.tabs && chrome.tabs.onRemoved) {
  chrome.tabs.onRemoved.addListener(onFocusOrTabChanged);
}

if (chrome.windows && chrome.windows.onFocusChanged) {
  chrome.windows.onFocusChanged.addListener(onFocusOrTabChanged);
}

// Handle keepalive port connection from active YouTube tabs (TC-1)
if (chrome.runtime && chrome.runtime.onConnect) {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'yt_active_keepalive') {
      port.onDisconnect.addListener(() => {
        onFocusOrTabChanged();
      });
    }
  });
}

// Extension Lifecycle Listeners
chrome.runtime.onInstalled.addListener(async () => {
  await initializeDefaults();
  await checkCooldownStatus();
  await checkInactivityStatus();
  const current = await getStoredState();
  if (current.state === 'ACTIVE' && current.remainingTime > 0) {
    startCountdownTimer();
  } else if (current.state === 'COOLDOWN') {
    await ensureCooldownBadgeUpdates(current);
  }
  await updateBadge(current);
});

chrome.runtime.onStartup.addListener(async () => {
  await checkCooldownStatus();
  await checkInactivityStatus();
  const current = await getStoredState();
  if (current.state === 'ACTIVE' && current.remainingTime > 0) {
    startCountdownTimer();
  } else if (current.state === 'COOLDOWN') {
    await ensureCooldownBadgeUpdates(current);
  }
  await updateBadge(current);
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === COOLDOWN_ALARM_NAME) {
    const current = await getStoredState();
    if (current.state === 'COOLDOWN') {
      await transitionToIdle();
    }
  } else if (alarm.name === COOLDOWN_BADGE_ALARM_NAME) {
    const expired = await checkCooldownStatus();
    if (!expired) {
      const current = await getStoredState();
      if (current.state === 'COOLDOWN') {
        await updateBadge(current);
        await ensureCooldownBadgeUpdates(current);
      } else {
        await clearCooldownBadgeUpdates();
      }
    }
  } else if (alarm.name === INACTIVITY_ALARM_NAME) {
    const didReset = await checkInactivityStatus();
    if (!didReset) {
      const current = await getStoredState();
      if (current.state === 'ACTIVE') {
        const engaged = await isUserEngagedWithYouTube();
        if (!engaged) {
          await ensureInactivityAlarm(current);
        }
      }
    }
  }
});

// Runtime Message Handling
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === 'GET_STATE') {
    (async () => {
      let state = await getStoredState();
      if (state.state === 'COOLDOWN') {
        if (await checkCooldownStatus(state)) {
          state = await getStoredState();
        }
      } else if (state.state === 'ACTIVE') {
        if (await checkInactivityStatus(Date.now(), state)) {
          state = await getStoredState();
        }
      }
      sendResponse({ success: true, ...state });
      if (state.state === 'COOLDOWN') {
        await updateBadge(state);
        await ensureCooldownBadgeUpdates(state);
      }
    })();
    return true; // Keep message channel open for async response
  }

  if (message.type === 'START_SESSION') {
    (async () => {
      await checkCooldownStatus();
      await checkInactivityStatus();
      const current = await getStoredState();

      if (current.state !== 'IDLE') {
        sendResponse({
          success: false,
          error: `Cannot start session while in state: ${current.state}`
        });
        return;
      }

      const durationMinutes = Number(message.durationMinutes);
      if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
        sendResponse({
          success: false,
          error: 'Session duration must be a positive number of minutes.'
        });
        return;
      }

      await transitionToActive(durationMinutes);
      const updated = await getStoredState();
      sendResponse({ success: true, ...updated });
    })();
    return true;
  }

  if (message.type === 'SET_COOLDOWN_DURATION') {
    (async () => {
      const result = await setCooldownDuration(message.durationMinutes);
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'SET_HIDE_LONG_VIDEOS') {
    (async () => {
      const result = await setHideLongVideos(message.enabled);
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'DECREASE_REMAINING_TIME' || message.type === 'SET_REMAINING_TIME') {
    (async () => {
      const result = await decreaseRemainingTime(message);
      sendResponse(result);
    })();
    return true;
  }

  if (message.type === 'END_SESSION') {
    (async () => {
      const result = await endSession();
      sendResponse(result);
    })();
    return true;
  }
});

// Export helper methods for testing environments if available
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DEFAULT_GLOBAL_COOLDOWN_MINUTES,
    DEFAULT_HIDE_LONG_VIDEOS,
    COOLDOWN_ALARM_NAME,
    COOLDOWN_BADGE_ALARM_NAME,
    INACTIVITY_ALARM_NAME,
    getStoredState,
    initializeDefaults,
    checkCooldownStatus,
    checkInactivityStatus,
    transitionToIdle,
    transitionToActive,
    transitionToCooldown,
    startCountdownTimer,
    stopCountdownTimer,
    getNextCooldownBadgeAlarmTime,
    ensureCooldownBadgeUpdates,
    isYouTubeUrl,
    isYouTubeActiveAndFocused,
    isUserEngagedWithYouTube,
    updateBadge,
    setCooldownDuration,
    setHideLongVideos,
    decreaseRemainingTime,
    endSession,
    onFocusOrTabChanged
  };
}
