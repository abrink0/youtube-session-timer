/**
 * YouTube Session Timer - Toolbar Popup Logic
 */

const STATE_COLORS = {
  IDLE: '#60a5fa',
  ACTIVE: '#34d399',
  COOLDOWN: '#f87171'
};

/**
 * Format seconds to HH:MM:SS or MM:SS.
 */
function formatSeconds(seconds) {
  if (typeof seconds !== 'number' || seconds <= 0) return '00:00';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (h > 0) {
    return `${pad(h)}:${pad(m)}:${pad(sec)}`;
  }
  return `${pad(m)}:${pad(sec)}`;
}

/**
 * Derive popup display fields from state data.
 */
function getPopupViewModel(data, now = Date.now()) {
  const state = data?.state || 'IDLE';
  const stateColor = STATE_COLORS[state] || STATE_COLORS.IDLE;
  let remainingText = '--';

  if (state === 'ACTIVE') {
    remainingText = formatSeconds(data.remainingTime);
  } else if (state === 'COOLDOWN') {
    const cooldownSec = typeof data.cooldownEndTime === 'number'
      ? Math.max(0, Math.ceil((data.cooldownEndTime - now) / 1000))
      : 0;
    remainingText = formatSeconds(cooldownSec);
  }

  return {
    stateText: state,
    stateColor,
    remainingText,
    showEndButton: state === 'ACTIVE'
  };
}

/**
 * Apply view model to popup DOM elements.
 */
function renderPopupState(elements, data, now = Date.now()) {
  const view = getPopupViewModel(data, now);
  elements.stateVal.textContent = view.stateText;
  elements.stateVal.style.color = view.stateColor;
  elements.remainingVal.textContent = view.remainingText;
  elements.endSessionBtn.hidden = !view.showEndButton;
  return view;
}

/**
 * Open the extension options page and close the popup.
 */
function openOptions() {
  if (typeof chrome !== 'undefined' && chrome.runtime) {
    if (typeof chrome.runtime.openOptionsPage === 'function') {
      chrome.runtime.openOptionsPage();
    } else if (
      chrome.tabs &&
      typeof chrome.tabs.create === 'function' &&
      typeof chrome.runtime.getURL === 'function'
    ) {
      chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
    }
  }
  if (typeof window !== 'undefined' && typeof window.close === 'function') {
    window.close();
  }
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const stateVal = document.getElementById('state-val');
    const remainingVal = document.getElementById('remaining-val');
    const endSessionBtn = document.getElementById('end-session-btn');
    const optionsBtn = document.getElementById('options-btn');

    if (!stateVal || !remainingVal || !endSessionBtn) return;

    const elements = { stateVal, remainingVal, endSessionBtn };

    if (optionsBtn) {
      optionsBtn.addEventListener('click', openOptions);
    }

    function fetchState() {
      chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
        if (chrome.runtime.lastError || !response || !response.success) {
          return;
        }
        renderPopupState(elements, response);
      });
    }

    endSessionBtn.addEventListener('click', () => {
      endSessionBtn.disabled = true;
      chrome.runtime.sendMessage({ type: 'END_SESSION' }, (response) => {
        endSessionBtn.disabled = false;
        if (!chrome.runtime.lastError && response && response.success) {
          renderPopupState(elements, response);
        } else {
          fetchState();
        }
      });
    });

    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') {
          fetchState();
        }
      });
    }

    fetchState();
    const pollInterval = setInterval(fetchState, 1000);
    window.addEventListener('unload', () => clearInterval(pollInterval));
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    formatSeconds,
    getPopupViewModel,
    renderPopupState,
    openOptions
  };
}
