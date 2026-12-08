/* Shared secret-unlock gate for the arc reactor and mobile avatar. */
(function (root) {
    'use strict';
    if (!root.document) return;
    const doc = root.document;
    const features = [];

    function register(password, toggle) {
        features.push({ password, toggle });
    }

    function handlePassword(entered) {
        if (entered == null) return false;
        const match = features.find(f => f.password === String(entered).trim().toLowerCase());
        if (!match) return false;
        match.toggle();
        return true;
    }

    function openUnlockDialog(trigger) {
        let dialog = doc.getElementById('secretUnlockModal');
        if (!dialog) {
            dialog = doc.createElement('div');
            dialog.id = 'secretUnlockModal';
            dialog.className = 'modal';
            dialog.setAttribute('role', 'dialog');
            dialog.setAttribute('aria-modal', 'true');
            dialog.setAttribute('aria-labelledby', 'secretUnlockTitle');
            dialog.innerHTML = `
                <div class="modal-content">
                    <div class="modal-header">
                        <h3 id="secretUnlockTitle">Unlock a button</h3>
                        <button class="modal-close" type="button" aria-label="Close">&times;</button>
                    </div>
                    <form id="secretUnlockForm" class="secret-unlock-form">
                        <label for="secretUnlockCode">Enter unlock word</label>
                        <input id="secretUnlockCode" type="text" autocomplete="off" autocapitalize="none" required>
                        <p id="secretUnlockError" role="status"></p>
                        <button type="submit">Show or hide button</button>
                    </form>
                </div>`;
            doc.body.appendChild(dialog);
            const form = dialog.querySelector('#secretUnlockForm');
            const input = dialog.querySelector('#secretUnlockCode');
            const error = dialog.querySelector('#secretUnlockError');
            const close = () => {
                dialog.classList.remove('active');
                if (dialog.returnFocus && dialog.returnFocus.isConnected) dialog.returnFocus.focus();
            };
            dialog.querySelector('.modal-close').addEventListener('click', close);
            dialog.addEventListener('click', event => { if (event.target === dialog) close(); });
            dialog.addEventListener('keydown', event => {
                if (event.key === 'Escape') close();
                if (event.key === 'Tab') {
                    const controls = Array.from(dialog.querySelectorAll('button, input'));
                    const first = controls[0], last = controls[controls.length - 1];
                    if (event.shiftKey && doc.activeElement === first) {
                        event.preventDefault();
                        last.focus();
                    } else if (!event.shiftKey && doc.activeElement === last) {
                        event.preventDefault();
                        first.focus();
                    }
                }
            });
            form.addEventListener('submit', event => {
                event.preventDefault();
                try {
                    if (handlePassword(input.value)) close();
                    else error.textContent = 'Unlock word not recognized. Please try again.';
                } catch (exception) {
                    console.error('Could not update button visibility:', exception);
                    error.textContent = 'Could not save button visibility. Check browser storage permissions.';
                }
            });
        }
        dialog.returnFocus = trigger;
        dialog.querySelector('#secretUnlockCode').value = '';
        dialog.querySelector('#secretUnlockError').textContent = '';
        dialog.classList.add('active');
        dialog.querySelector('#secretUnlockCode').focus();
    }

    function setup() {
        doc.querySelectorAll('.arc-reactor, #mobileAvatar').forEach(reactor => {
            if (reactor.dataset.secretTrigger) return;
            reactor.dataset.secretTrigger = '1';
            let clickCount = 0;
            let clickTimer = null;
            reactor.addEventListener('click', () => {
                clickCount++;
                if (clickCount === 1) {
                    clickTimer = setTimeout(() => { clickCount = 0; }, 1500);
                } else if (clickCount === 3) {
                    clearTimeout(clickTimer);
                    clickCount = 0;
                    openUnlockDialog(reactor);
                }
            });
        });
    }

    root.NovaSecrets = { register, handlePassword };
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', setup);
    else setup();
})(typeof window !== 'undefined' ? window : globalThis);
