/**
 * YouTube Session Timer - Options Page Logic
 */

document.addEventListener('DOMContentLoaded', async () => {
  const form = document.getElementById('settings-form');
  const cooldownInput = document.getElementById('cooldown-input');
  const feedbackMsg = document.getElementById('feedback-msg');
  const saveBtn = document.getElementById('save-btn');

  const decreaseForm = document.getElementById('decrease-time-form');
  const decreaseInput = document.getElementById('decrease-time-input');
  const decreaseBtn = document.getElementById('decrease-time-btn');
  const decreaseHint = document.getElementById('decrease-hint');
  const currentRemainingMins = document.getElementById('current-remaining-mins');
  const decreaseFeedbackMsg = document.getElementById('decrease-feedback-msg');

  const hideLongVideosToggle = document.getElementById('hide-long-videos-toggle');
  const filterFeedbackMsg = document.getElementById('filter-feedback-msg');

  const currentStateVal = document.getElementById('current-state-val');
  const remainingTimeVal = document.getElementById('remaining-time-val');
  const cooldownRemainingVal = document.getElementById('cooldown-remaining-val');

  let isSavingFilterSetting = false;
  let currentSettings = {
    state: 'IDLE',
    globalCooldownDuration: 30,
    remainingTime: 0,
    cooldownEndTime: null,
    hideLongVideos: true
  };

  /**
   * Format seconds to HH:MM:SS or MM:SS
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
   * Update the status display and control states in the UI
   */
  function updateStatusDisplay() {
    currentStateVal.textContent = currentSettings.state;
    if (currentSettings.state === 'IDLE') {
      currentStateVal.style.color = '#60a5fa';
      remainingTimeVal.textContent = '--';
      cooldownRemainingVal.textContent = '--';
    } else if (currentSettings.state === 'ACTIVE') {
      currentStateVal.style.color = '#34d399';
      remainingTimeVal.textContent = formatSeconds(currentSettings.remainingTime);
      cooldownRemainingVal.textContent = '--';
    } else if (currentSettings.state === 'COOLDOWN') {
      currentStateVal.style.color = '#f87171';
      remainingTimeVal.textContent = '--';
      const cooldownSec = currentSettings.cooldownEndTime
        ? Math.max(0, Math.ceil((currentSettings.cooldownEndTime - Date.now()) / 1000))
        : 0;
      cooldownRemainingVal.textContent = formatSeconds(cooldownSec);
    }

    // Cooldown duration rule:
    // Can be increased at any time (IDLE, ACTIVE, COOLDOWN), but only decreased in IDLE mode.
    cooldownInput.disabled = false;
    saveBtn.disabled = false;
    if (currentSettings.state === 'ACTIVE' || currentSettings.state === 'COOLDOWN') {
      cooldownInput.min = String(currentSettings.globalCooldownDuration);
    } else {
      cooldownInput.min = '1';
    }

    // Active session controls rule:
    // Only available when state === 'ACTIVE'. Zero (0) is allowed for immediate cooldown.
    if (currentSettings.state === 'ACTIVE') {
      decreaseInput.disabled = false;
      decreaseBtn.disabled = false;
      decreaseHint.style.display = 'block';
      currentRemainingMins.textContent = formatSeconds(currentSettings.remainingTime);
    } else {
      decreaseInput.disabled = true;
      decreaseBtn.disabled = true;
      decreaseHint.style.display = 'none';
    }

    // Video filtering rule:
    // Can be enabled at any time, but only disabled in IDLE mode.
    if (!isSavingFilterSetting) {
      hideLongVideosToggle.checked = currentSettings.hideLongVideos;
    }
    if (currentSettings.state !== 'IDLE') {
      hideLongVideosToggle.disabled = isSavingFilterSetting || currentSettings.hideLongVideos === true;
    } else {
      hideLongVideosToggle.disabled = isSavingFilterSetting;
    }
  }

  /**
   * Load initial state from background
   */
  function loadSettings() {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
      if (chrome.runtime.lastError || !response || !response.success) {
        return;
      }
      currentSettings = {
        state: response.state,
        globalCooldownDuration: response.globalCooldownDuration,
        remainingTime: response.remainingTime,
        cooldownEndTime: response.cooldownEndTime,
        hideLongVideos: typeof response.hideLongVideos === 'boolean' ? response.hideLongVideos : true
      };

      if (document.activeElement !== cooldownInput) {
        cooldownInput.value = currentSettings.globalCooldownDuration;
      }
      updateStatusDisplay();
    });
  }

  loadSettings();

  // Periodically refresh the status display every 1 second
  setInterval(() => {
    chrome.runtime.sendMessage({ type: 'GET_STATE' }, (response) => {
      if (!chrome.runtime.lastError && response && response.success) {
        currentSettings = {
          state: response.state,
          globalCooldownDuration: response.globalCooldownDuration,
          remainingTime: response.remainingTime,
          cooldownEndTime: response.cooldownEndTime,
          hideLongVideos: typeof response.hideLongVideos === 'boolean' ? response.hideLongVideos : true
        };
        updateStatusDisplay();
      }
    });
  }, 1000);

  // Handle settings form submit (cooldown duration)
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    feedbackMsg.style.display = 'none';

    const newDuration = parseInt(cooldownInput.value, 10);
    if (isNaN(newDuration) || newDuration <= 0) {
      feedbackMsg.className = 'feedback-msg error';
      feedbackMsg.textContent = 'Enter a positive number.';
      feedbackMsg.style.display = 'block';
      return;
    }

    if (currentSettings.state !== 'IDLE' && newDuration < currentSettings.globalCooldownDuration) {
      feedbackMsg.className = 'feedback-msg error';
      feedbackMsg.textContent = `Minimum ${currentSettings.globalCooldownDuration} min while ${currentSettings.state}.`;
      feedbackMsg.style.display = 'block';
      return;
    }

    chrome.runtime.sendMessage(
      { type: 'SET_COOLDOWN_DURATION', durationMinutes: newDuration },
      (response) => {
        if (chrome.runtime.lastError || !response || !response.success) {
          feedbackMsg.className = 'feedback-msg error';
          feedbackMsg.textContent = response?.error || 'Update failed.';
          feedbackMsg.style.display = 'block';
        } else {
          feedbackMsg.className = 'feedback-msg success';
          feedbackMsg.textContent = 'Saved.';
          feedbackMsg.style.display = 'block';
          loadSettings();
        }
      }
    );
  });

  // Handle video filtering toggle change
  hideLongVideosToggle.addEventListener('change', () => {
    filterFeedbackMsg.style.display = 'none';
    const desiredEnabled = hideLongVideosToggle.checked;

    if (currentSettings.state !== 'IDLE' && !desiredEnabled) {
      hideLongVideosToggle.checked = currentSettings.hideLongVideos;
      filterFeedbackMsg.className = 'feedback-msg error';
      filterFeedbackMsg.textContent = `Locked while ${currentSettings.state}.`;
      filterFeedbackMsg.style.display = 'block';
      return;
    }

    isSavingFilterSetting = true;
    updateStatusDisplay();

    chrome.runtime.sendMessage(
      { type: 'SET_HIDE_LONG_VIDEOS', enabled: desiredEnabled },
      (response) => {
        isSavingFilterSetting = false;
        if (chrome.runtime.lastError || !response || !response.success) {
          hideLongVideosToggle.checked = currentSettings.hideLongVideos;
          filterFeedbackMsg.className = 'feedback-msg error';
          filterFeedbackMsg.textContent = response?.error || 'Update failed.';
          filterFeedbackMsg.style.display = 'block';
          updateStatusDisplay();
        } else {
          currentSettings.hideLongVideos = response.hideLongVideos;
          filterFeedbackMsg.className = 'feedback-msg success';
          filterFeedbackMsg.textContent = response.hideLongVideos ? 'Enabled.' : 'Disabled.';
          filterFeedbackMsg.style.display = 'block';
          loadSettings();
        }
      }
    );
  });

  // Handle decrease remaining time submit
  decreaseForm.addEventListener('submit', (e) => {
    e.preventDefault();
    decreaseFeedbackMsg.style.display = 'none';

    if (currentSettings.state !== 'ACTIVE') {
      decreaseFeedbackMsg.className = 'feedback-msg error';
      decreaseFeedbackMsg.textContent = 'Session not active.';
      decreaseFeedbackMsg.style.display = 'block';
      return;
    }

    const newMinutes = parseFloat(decreaseInput.value);
    if (isNaN(newMinutes) || newMinutes < 0) {
      decreaseFeedbackMsg.className = 'feedback-msg error';
      decreaseFeedbackMsg.textContent = 'Enter 0 or more.';
      decreaseFeedbackMsg.style.display = 'block';
      return;
    }

    const newSeconds = Math.round(newMinutes * 60);
    if (newSeconds >= currentSettings.remainingTime) {
      decreaseFeedbackMsg.className = 'feedback-msg error';
      decreaseFeedbackMsg.textContent = `Must be under ${formatSeconds(currentSettings.remainingTime)}.`;
      decreaseFeedbackMsg.style.display = 'block';
      return;
    }

    chrome.runtime.sendMessage(
      { type: 'DECREASE_REMAINING_TIME', durationMinutes: newMinutes },
      (response) => {
        if (chrome.runtime.lastError || !response || !response.success) {
          decreaseFeedbackMsg.className = 'feedback-msg error';
          decreaseFeedbackMsg.textContent = response?.error || 'Update failed.';
          decreaseFeedbackMsg.style.display = 'block';
        } else {
          decreaseFeedbackMsg.className = 'feedback-msg success';
          decreaseFeedbackMsg.textContent =
            newMinutes === 0 || response.state === 'COOLDOWN'
              ? 'Cooldown started.'
              : `Set to ${newMinutes}m.`;
          decreaseFeedbackMsg.style.display = 'block';
          decreaseInput.value = '';
          loadSettings();
        }
      }
    );
  });
});
