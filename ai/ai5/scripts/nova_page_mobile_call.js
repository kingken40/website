// Mobile call mode initializer extracted from AI_v5_nova.html

    (function initMobileCallMode() {
        // Only activate on mobile viewports
        if (window.innerWidth > 768) return;

        var avatarContainer  = document.getElementById('mobileAvatarContainer');
        var statusDot        = document.getElementById('mobileStatusDot');
        var statusText       = document.getElementById('mobileStatusText');
        var muteBtn          = document.getElementById('mobileMuteBtn');
        var continueBtn      = document.getElementById('mobileContinueBtn');
        var chatBtn          = document.getElementById('mobileChatBtn');
        var settingsBtn      = document.getElementById('mobileSettingsBtn');
        var topSettingsBtn   = document.getElementById('mobileTopSettingsBtn');
        var mobileCallUI     = document.getElementById('mobileCallUI');
        var transcript       = document.getElementById('mobileTranscript');
        var transcriptToggle = document.getElementById('mobileTranscriptToggle');
        var transcriptMsgs   = document.getElementById('mobileTranscriptMessages');
        var mobileMessageInput = document.getElementById('mobileMessageInput');
        var mobileSendBtn      = document.getElementById('mobileSendBtn');
        var srcMsgs          = document.getElementById('chatMessages');

        var muted              = false;
        var mobileAlwaysListeningEnabled = true;
        var mobileStartPending = false;
        var mobileStartError = '';
        var transcriptCollapsed = false;
        var holdToggleTimer = null;
        var holdToggleTriggered = false;
        var suppressNextMuteClick = false;
        var HOLD_TOGGLE_MS = 3000;

        mobileCallUI?.addEventListener('touchend', function(event) {
            if (!event.isTrusted || event.target.closest?.('.message-content[data-speech-content="true"]')) return;
            window.unlockMobileSpeech?.();
        }, { capture: true, passive: true });

        var lastMobileSettingsTapAt = 0;

        function openSettingsFromMobile(event) {
            if (event) {
                event.preventDefault();
                event.stopPropagation();

                // iOS can fire touch/pointer + click for a single tap.
                // Ignore the synthetic click that follows a real touch tap.
                if (event.type === 'click' && (Date.now() - lastMobileSettingsTapAt) < 500) {
                    return;
                }
                if (event.type === 'touchend' || event.type === 'pointerup') {
                    lastMobileSettingsTapAt = Date.now();
                }
            }

            if (typeof window.openSettings === 'function') {
                window.openSettings();
                return;
            }
            var modal = document.getElementById('settingsModal');
            if (!modal) return;
            modal.style.display = 'flex';
            modal.classList.add('active');
        }

        function bindMobileSettingsButton(button) {
            if (!button) return;
            button.addEventListener('click', openSettingsFromMobile);
            button.addEventListener('pointerup', openSettingsFromMobile);
            button.addEventListener('touchend', openSettingsFromMobile);
        }

        bindMobileSettingsButton(settingsBtn);
        bindMobileSettingsButton(topSettingsBtn);

        // â”€â”€ Sync desktop chatMessages â†’ mobile transcript â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        function scrollOverlayToBottom() {
            var overlay = document.querySelector('.mobile-call-ui');
            if (!overlay || transcriptCollapsed) return;
            setTimeout(function () { overlay.scrollTop = overlay.scrollHeight; }, 380);
        }

        var lastSyncedMarkup = null;
        function syncMessages() {
            if (!srcMsgs || !transcriptMsgs) return;
            var snapshot = srcMsgs.cloneNode(true);
            snapshot.querySelectorAll('.speech-current-word').forEach(function(mark) {
                mark.replaceWith(document.createTextNode(mark.textContent));
            });
            var markup = snapshot.innerHTML;
            if (markup === lastSyncedMarkup) return;
            lastSyncedMarkup = markup;
            transcriptMsgs.innerHTML = markup;
            transcriptMsgs.scrollTop = transcriptMsgs.scrollHeight;
            scrollOverlayToBottom();
        }

        if (srcMsgs) {
            new MutationObserver(syncMessages)
                .observe(srcMsgs, { childList: true, subtree: true, characterData: true });
            syncMessages();
        }

        if (transcriptMsgs && srcMsgs) {
            transcriptMsgs.addEventListener('click', function(event) {
                var button = event.target.closest('[data-file-action-id]');
                var id = button && button.getAttribute('data-file-action-id');
                if (!id || !/^\d+$/.test(id)) return;
                var original = srcMsgs.querySelector('[data-file-action-id="' + id + '"]');
                if (original) original.click();
            });
        }

        if (mobileMessageInput && mobileSendBtn) {
            mobileMessageInput.addEventListener('keydown', function(e) {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    mobileSendBtn.click();
                }
            });
        }

        // â”€â”€ Update avatar + status pill â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        function setCallState(state) {
            if (avatarContainer) {
                avatarContainer.className = 'mobile-avatar-container' + (state ? ' ' + state : '');
            }
            if (statusDot) {
                statusDot.className = 'mobile-status-dot' + (state ? ' ' + state : '');
            }
            if (statusText) {
                if (state === 'speaking')    statusText.textContent = 'N.O.V.A is speaking...';
                else if (state === 'processing') statusText.textContent = 'Processing...';
                else if (state === 'muted')  statusText.textContent = 'Microphone muted';
                else if (state === 'disabled') statusText.textContent = 'Always listening off';
                else if (state === 'listening') statusText.textContent = 'Always listening...';
                else if (state === 'starting') statusText.textContent = 'Starting microphone...';
                else statusText.textContent = mobileStartError || 'Tap microphone to start listening';
            }
        }

        // Poll voice/speaking flags exposed by nova_voice.js
        setInterval(function() {
            if (!mobileAlwaysListeningEnabled)                  { setCallState('disabled');   return; }
            if (muted)                                        { setCallState('muted');      return; }
            if (typeof window.reconcileSpeechOutputState === 'function') {
                window.reconcileSpeechOutputState();
            }
            if (window.isSpeaking || window.isSpeechOutputActive) { setCallState('speaking');   return; }
            if (document.querySelector('.thinking-indicator'))    { setCallState('processing'); return; }
            if (window.voiceRecognitionError) {
                mobileStartError = window.voiceRecognitionError === 'not-allowed' || window.voiceRecognitionError === 'service-not-allowed'
                    ? 'Speech permission denied - check settings and tap mic'
                    : window.voiceRecognitionError === 'network'
                        ? 'Speech service unavailable - tap mic to retry'
                        : 'Microphone unavailable - tap mic to retry';
                setCallState('ready');
            } else if (window.alwaysListeningHotkeyMode && window.isListening) {
                setCallState('listening');
            } else if (mobileStartPending || window.alwaysListeningHotkeyMode) {
                setCallState('starting');
            } else {
                setCallState('ready');
            }
            updateMuteButtonUI();
        }, 350);

        function updateMuteButtonUI() {
            if (!muteBtn) return;
            var icon = muteBtn.querySelector('i');
            var label = muteBtn.querySelector('span');
            var isOff = !mobileAlwaysListeningEnabled || muted || !window.alwaysListeningHotkeyMode;
            if (icon) icon.className = isOff ? 'fas fa-microphone-slash' : 'fas fa-microphone';
            if (label) {
                if (!mobileAlwaysListeningEnabled) {
                    label.textContent = 'Mic Off';
                } else {
                    label.textContent = muted ? 'Unmute' : isOff ? 'Start mic' : 'Mute';
                }
            }
            muteBtn.setAttribute('aria-label', isOff ? 'Start microphone' : 'Mute microphone');
            muteBtn.setAttribute('aria-pressed', String(isOff));
        }

        async function toggleMobileAlwaysListeningFromHold() {
            mobileAlwaysListeningEnabled = !mobileAlwaysListeningEnabled;

            if (!mobileAlwaysListeningEnabled) {
                muted = true;
                if (window.alwaysListeningHotkeyMode && typeof toggleAlwaysListeningMode === 'function') {
                    await toggleAlwaysListeningMode();
                } else if (window.recognition && window.isListening) {
                    try { window.recognition.abort(); } catch (e) {}
                    window.isListening = false;
                }
                if (statusText) statusText.textContent = 'Always listening off';
            } else {
                muted = false;
                await ensureMobileListeningEnabled(true);
            }

            updateMuteButtonUI();
        }

        function clearHoldToggleTimer() {
            if (holdToggleTimer) {
                clearTimeout(holdToggleTimer);
                holdToggleTimer = null;
            }
        }

        function startHoldToggleTimer(event) {
            if (!muteBtn) return;
            if (event && event.type === 'mousedown' && event.button !== 0) return;
            holdToggleTriggered = false;
            clearHoldToggleTimer();
            holdToggleTimer = setTimeout(function() {
                holdToggleTriggered = true;
                suppressNextMuteClick = true;
                toggleMobileAlwaysListeningFromHold();
            }, HOLD_TOGGLE_MS);
        }

        function stopHoldToggleTimer() {
            clearHoldToggleTimer();
        }

        // â”€â”€ Mute / unmute â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        if (muteBtn) {
            muteBtn.addEventListener('click', function() {
                if (suppressNextMuteClick || holdToggleTriggered) {
                    suppressNextMuteClick = false;
                    holdToggleTriggered = false;
                    return;
                }
                if (!mobileAlwaysListeningEnabled) {
                    if (statusText) statusText.textContent = 'Hold mic 3s to enable always listening';
                    return;
                }
                if (!muted && !window.alwaysListeningHotkeyMode) {
                    ensureMobileListeningEnabled(true);
                    return;
                }
                muted = !muted;
                updateMuteButtonUI();

                if (muted) {
                    // Pause recognition
                    if (window.alwaysListeningHotkeyMode && typeof toggleAlwaysListeningMode === 'function') {
                        toggleAlwaysListeningMode(); // turns it off
                    } else if (window.recognition && window.isListening) {
                        try { window.recognition.abort(); } catch(e) {}
                        window.isListening = false;
                    }
                } else {
                    // Resume always-listening
                    ensureMobileListeningEnabled(true);
                }
            });

            muteBtn.addEventListener('mousedown', startHoldToggleTimer);
            muteBtn.addEventListener('touchstart', startHoldToggleTimer, { passive: true });
            muteBtn.addEventListener('mouseup', stopHoldToggleTimer);
            muteBtn.addEventListener('mouseleave', stopHoldToggleTimer);
            muteBtn.addEventListener('touchend', stopHoldToggleTimer);
            muteBtn.addEventListener('touchcancel', stopHoldToggleTimer);
            muteBtn.addEventListener('pointercancel', stopHoldToggleTimer);
            muteBtn.addEventListener('contextmenu', function(event) { event.preventDefault(); });
        }

        // â”€â”€ Continue button â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        if (continueBtn) {
            continueBtn.addEventListener('click', function() {
                if (typeof continueConversation === 'function') continueConversation();
            });
        }

        // â”€â”€ Chat / transcript toggle â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        function toggleTranscript() {
            transcriptCollapsed = !transcriptCollapsed;
            if (transcript) transcript.classList.toggle('collapsed', transcriptCollapsed);
            if (transcriptToggle) {
                transcriptToggle.setAttribute('aria-expanded', String(!transcriptCollapsed));
            }
            if (transcriptCollapsed) {
                var ov = document.querySelector('.mobile-call-ui');
                if (ov) ov.scrollTo({ top: 0, behavior: 'smooth' });
            } else {
                scrollOverlayToBottom();
            }
        }

        if (chatBtn)          chatBtn.addEventListener('click', toggleTranscript);
        if (transcriptToggle) transcriptToggle.addEventListener('click', toggleTranscript);
        // Keyboard support for transcript header
        if (transcriptToggle) {
            transcriptToggle.addEventListener('keydown', function(e) {
                if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleTranscript(); }
            });
        }

        // â”€â”€ Auto-start always-listening after voice system is ready â”€â”€â”€â”€â”€â”€â”€â”€
        async function ensureMobileListeningEnabled(forceRetry) {
            if (!window.matchMedia('(max-width: 768px)').matches) return;
            if (muted || !mobileAlwaysListeningEnabled || mobileStartPending) return;
            if (!forceRetry && (mobileStartError || window.voiceRecognitionError)) return;
            mobileStartPending = true;
            mobileStartError = '';
            if (forceRetry) window.voiceRecognitionError = '';
            try {
                if (typeof toggleAlwaysListeningMode !== 'function' ||
                    (!window.SpeechRecognition && !window.webkitSpeechRecognition)) {
                    mobileStartError = 'Voice recognition not supported in this browser';
                    return;
                }
                if (typeof window.requestVoicePermission === 'function' && !window.hasVoicePermission) {
                    const granted = await window.requestVoicePermission();
                    if (!granted) {
                        mobileStartError = 'Microphone permission needed - tap mic to retry';
                        return;
                    }
                }

                if (!muted && mobileAlwaysListeningEnabled && !window.alwaysListeningHotkeyMode) {
                    await toggleAlwaysListeningMode();
                }
            } catch (error) {
                console.warn('ðŸ“± Mobile listening enable failed:', error);
            } finally {
                mobileStartPending = false;
                if (!muted && mobileAlwaysListeningEnabled && !window.alwaysListeningHotkeyMode && !mobileStartError) {
                    mobileStartError = 'Microphone unavailable - tap mic to retry';
                }
                updateMuteButtonUI();
            }
        }

        updateMuteButtonUI();

        window.addEventListener('load', function() {
            // First attempt at 2 s, retry at 5 s if voice hasn't initialised yet
            setTimeout(function() { return ensureMobileListeningEnabled(false); }, 2000);
            setTimeout(function() { return ensureMobileListeningEnabled(false); }, 5000);
            setTimeout(function() { return ensureMobileListeningEnabled(false); }, 9000);
        });

        console.log('ðŸ“± Mobile call mode initialised');
    })();
