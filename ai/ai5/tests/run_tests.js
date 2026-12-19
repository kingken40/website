// Dependency-free tests for the AI5 browser scripts. Run: node ai/ai5/tests/run_tests.js
// The scripts are classic browser files, so pieces are loaded into a vm sandbox with small stubs.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const scriptsDir = path.join(__dirname, '..', 'scripts');
const read = name => fs.readFileSync(path.join(scriptsDir, name), 'utf8').replace(/^\uFEFF/, '');

function slice(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = endMarker ? source.indexOf(endMarker, start) : source.length;
    assert.ok(start >= 0 && end > start, `markers not found: ${startMarker}`);
    return source.slice(start, end);
}

function load(code, extra = {}) {
    const sandbox = { console, window: {}, document: {}, ...extra };
    vm.createContext(sandbox);
    vm.runInContext(code, sandbox);
    return sandbox;
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('secret unlock dialog handles both triggers, invalid words and storage failures', () => {
    const makeElement = () => ({
        listeners: {}, dataset: {}, isConnected: true,
        addEventListener(name, fn) { this.listeners[name] = fn; },
        focus() {},
        setAttribute() {}
    });
    const desktop = makeElement(), mobile = makeElement();
    const form = makeElement(), input = makeElement(), error = makeElement(), close = makeElement();
    const active = new Set();
    const dialog = Object.assign(makeElement(), {
        classList: { add: name => active.add(name), remove: name => active.delete(name) },
        querySelector(selector) {
            return { '#secretUnlockForm': form, '#secretUnlockCode': input, '#secretUnlockError': error, '.modal-close': close }[selector];
        },
        querySelectorAll: () => [close, input]
    });
    let created = false, toggles = 0;
    const document = {
        readyState: 'complete',
        querySelectorAll: () => [desktop, mobile],
        getElementById: () => created ? dialog : null,
        createElement: () => dialog,
        body: { appendChild() { created = true; } }
    };
    const window = { document };
    load(read('nova_secret_unlock.js'), { window, document, console: { error() {} }, setTimeout: () => 1, clearTimeout() {} });
    window.NovaSecrets.register('apply', () => { toggles++; });
    window.NovaSecrets.register('earn', () => { throw new Error('Storage unavailable'); });
    for (let i = 0; i < 3; i++) desktop.listeners.click();
    assert.strictEqual(active.has('active'), true);
    input.value = 'wrong';
    form.listeners.submit({ preventDefault() {} });
    assert.match(error.textContent, /not recognized/);
    input.value = ' APPLY ';
    form.listeners.submit({ preventDefault() {} });
    assert.strictEqual(toggles, 1);
    assert.strictEqual(active.has('active'), false);
    for (let i = 0; i < 3; i++) mobile.listeners.click();
    input.value = 'earn';
    form.listeners.submit({ preventDefault() {} });
    assert.match(error.textContent, /Could not save/);
    assert.strictEqual(active.has('active'), true);
});

test('growth requests send only the chosen focus and report provider errors', async () => {
    let response, sent;
    const root = {
        fetch: async (url, options) => { sent = { url, payload: JSON.parse(options.body) }; return response; }
    };
    const request = load(slice(read('nova_passive_income.js'), '    async function requestGrowthDraft', '    async function runGrowthWork'), {
        root, AbortController, setTimeout, clearTimeout,
        parseGrowthDraft: require('../scripts/nova_passive_income.js').parseGrowthDraft
    });
    const focus = { focus: 'Gardeners WEB SEARCH TASK: tips', assets: [{ title: 'Previous draft' }] };
    response = {
        ok: true, status: 200,
        json: async () => ({ choices: [{ message: { content: JSON.stringify({
            title: 'Garden plan', opportunity: 'A possible idea for new gardeners', content: 'Useful planning guidance. '.repeat(20)
        }) } }] })
    };
    assert.strictEqual((await request.requestGrowthDraft(focus)).title, 'Garden plan');
    assert.strictEqual(sent.url, '/api/chat');
    assert.strictEqual(sent.payload.messages.length, 1);
    assert.ok(sent.payload.messages[0].content.includes('Gardeners'));
    assert.ok(sent.payload.messages[0].content.includes('Previous draft'));
    assert.ok(!sent.payload.messages[0].content.includes('WEB SEARCH TASK:'));
    response = { ok: false, status: 503, json: async () => ({ error: 'No AI key configured' }) };
    await assert.rejects(request.requestGrowthDraft(focus), /503.*No AI key configured/);
    response = { ok: true, status: 200, json: async () => null };
    await assert.rejects(request.requestGrowthDraft(focus), /invalid data/);
});

test('growth worker respects locking, daily cadence, cancellation and storage failure', async () => {
    let state = {
        growth: { enabled: true, focus: 'Gardeners', lastAttempt: 0, runId: 'first', assets: [], completed: 0 },
        settings: { paused: false }, activity: [], ledger: []
    };
    let requests = 0, lockAvailable = true, failSave = false, finish;
    const root = {
        navigator: { locks: { request: async (name, options, callback) => callback(lockAvailable ? {} : null) } }
    };
    const worker = load(`
        let growthRunning = false, growthTimer = null, modal = null, view = 'dashboard';
        const GROWTH_INTERVAL_MS = 86400000, GROWTH_MAX_ASSETS = 30;
        ${slice(read('nova_passive_income.js'), '    async function runGrowthWork()', '    // Asks the connector')}
    `, {
        root, console: { error() {} },
        isUnlocked: () => true,
        loadState: () => JSON.parse(JSON.stringify(state)),
        mutate: fn => {
            if (failSave) return false;
            const copy = JSON.parse(JSON.stringify(state));
            fn(copy);
            state = copy;
            return true;
        },
        requestGrowthDraft: () => { requests++; return new Promise(resolve => { finish = resolve; }); },
        uid: () => 'draft-1',
        pushActivity: (s, text) => s.activity.push({ text })
    });
    const draft = { title: 'Garden plan', opportunity: 'An unverified idea for gardeners', content: 'Practical material' };

    lockAvailable = false;
    await worker.runGrowthWork();
    assert.strictEqual(requests, 0);
    lockAvailable = true;
    const first = worker.runGrowthWork();
    await worker.runGrowthWork();
    assert.strictEqual(requests, 1);
    finish(draft);
    await first;
    assert.strictEqual(state.growth.assets.length, 1);
    assert.strictEqual(state.growth.completed, 1);
    assert.strictEqual(state.ledger.length, 0);
    await worker.runGrowthWork();
    assert.strictEqual(requests, 1);

    state.growth.lastAttempt = 0;
    const stale = worker.runGrowthWork();
    state.growth.runId = 'changed-after-stop';
    finish({ ...draft, title: 'Stale draft' });
    await stale;
    assert.strictEqual(state.growth.assets.length, 1);
    assert.strictEqual(state.growth.completed, 1);

    state.growth.lastAttempt = 0;
    failSave = true;
    await worker.runGrowthWork();
    assert.strictEqual(requests, 2);
});

// ---------- Audio transcription and lecture mode ----------
const filesSrc = read('nova_runtime_files.js');
const audio = load(slice(filesSrc, 'function formatAudioTimestamp', 'function encodeMonoWav'));
const formatter = load(
    `function escapeHtml(text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }\n${slice(filesSrc, 'function stripHtmlTags', '// Generate continuation prompt')}`
);
const voiceSrc = read('nova_voice.js');
const voiceAlternatives = load(slice(voiceSrc, 'function pickBestTranscript', '// Joins result fragments'), { IS_TOUCH_PHONE: true });
const voiceTranscript = load(
    slice(voiceSrc, 'function joinTranscriptParts', '// Mobile browsers sometimes re-send'),
    { pendingTranscript: 'final words', lastInterimTranscript: 'unfinished ending' }
);

test('voice recognition selects a close Hey Nova alternative without rewriting other speech', () => {
    const pick = voiceAlternatives.pickBestTranscript;
    assert.strictEqual(pick([
        { transcript: 'Heading over, can you help?', confidence: 0.8 },
        { transcript: 'Hey Nova, can you help?', confidence: 0.74 }
    ]), 'Hey Nova, can you help?');
    assert.strictEqual(pick([
        { transcript: 'Heading over', confidence: 0 },
        { transcript: 'Hey Nova', confidence: 0 }
    ]), 'Hey Nova');
    assert.strictEqual(pick([{ transcript: 'Heading over to the store', confidence: 0.9 }]), 'Heading over to the store');
    assert.strictEqual(pick([
        { transcript: 'Heading over to the store', confidence: 0.9 },
        { transcript: 'Hey Nova to the store', confidence: 0.4 }
    ]), 'Heading over to the store');
    assert.strictEqual(pick([
        { transcript: 'Heading over to the store', confidence: 0.8 },
        { transcript: 'Hey Nova open the door', confidence: 0.74 }
    ]), 'Heading over to the store');
    assert.strictEqual(pick([
        { transcript: 'Heading over', confidence: 0.8 },
        { transcript: 'Hey Nova', confidence: 0 }
    ]), 'Heading over');
    const desktop = load(slice(voiceSrc, 'function pickBestTranscript', '// Joins result fragments'), { IS_TOUCH_PHONE: false });
    assert.strictEqual(desktop.pickBestTranscript([
        { transcript: 'Heading over', confidence: 0.8 },
        { transcript: 'Hey Nova', confidence: 0.74 }
    ]), 'Heading over');
});

test('consumeVoiceTurnTranscript preserves final and interim speech exactly once', () => {
    assert.strictEqual(voiceTranscript.consumeVoiceTurnTranscript(), 'final words unfinished ending');
    assert.strictEqual(voiceTranscript.consumeVoiceTurnTranscript(), '');
});

test('mobile recognition submits captured words on end or error without sending them twice', () => {
    const submissions = [];
    const timers = [];
    let speechBusy = false;
    const sandbox = load(`
        let recognition = {}, isListening = false, hotkeyListening = false, hotkeyReleasePendingStart = false;
        let alwaysListeningHotkeyMode = true, alwaysListeningTurnActive = true, isWakeListening = false;
        let wakeWordEnabled = false, pttReleaseMode = false, speechInterruptListeningMode = false;
        let interruptListeningEnabled = false, isWakeWordSession = false, pendingTranscript = '', lastInterimTranscript = '';
        let hasVoicePermission = true, IS_TOUCH_PHONE = true, IS_IOS_SPEECH = false, isSpeechOutputActive = false;
        ${slice(voiceSrc, 'function joinTranscriptParts', 'function recreateRecognition')}
        setupSpeechRecognition();
        window.testRecognition = recognition;
        window.nextTurn = () => { alwaysListeningHotkeyMode = true; alwaysListeningTurnActive = true; };
        window.enableIOS = () => { IS_IOS_SPEECH = true; };
    `, {
        navigator: { language: 'en-US' }, console: { log() {}, warn() {}, error() {} },
        updateVoiceUI() {}, updateVoiceStatus() {}, showVoiceNotification() {},
        pickBestTranscript: result => result[0].transcript,
        handleInterruptCaptureResult: () => false,
        isSpeechOutputBusy: () => speechBusy,
        isMicMutedForSpeech: () => false, isAssistantEchoTranscript: () => false,
        getAlwaysListeningStatus: () => 'Listening',
        submitVoiceTranscript: text => submissions.push(text),
        setTimeout: fn => timers.push(fn)
    });
    const recognition = sandbox.window.testRecognition;
    const say = (text, isFinal) => {
        const result = [{ transcript: text }];
        result.isFinal = isFinal;
        recognition.onresult({ resultIndex: 0, results: [result] });
    };
    recognition.onstart();
    say('Can you hear me clearly?', true);
    recognition.onend();
    assert.deepStrictEqual(submissions, ['Can you hear me clearly?']);

    sandbox.window.nextTurn();
    recognition.onstart();
    say('Please explain this', false);
    recognition.onerror({ error: 'no-speech' });
    recognition.onend();
    assert.deepStrictEqual(submissions, ['Can you hear me clearly?', 'Please explain this']);
    assert.strictEqual(timers.length, 0);

    sandbox.window.nextTurn();
    recognition.onstart();
    say('Words before the error', true);
    recognition.onerror({ error: 'network' });
    recognition.onend();
    assert.deepStrictEqual(submissions, ['Can you hear me clearly?', 'Please explain this', 'Words before the error']);
    assert.strictEqual(sandbox.window.voiceRecognitionError, 'network');
    assert.strictEqual(sandbox.window.alwaysListeningHotkeyMode, false);

    sandbox.window.nextTurn();
    recognition.onstart();
    const first = [{ transcript: 'This is very', confidence: 1 }];
    const second = [{ transcript: 'very important', confidence: 1 }];
    first.isFinal = true;
    second.isFinal = false;
    recognition.onresult({ resultIndex: 0, results: [first, second] });
    second[0].transcript = 'very important to me';
    recognition.onresult({ resultIndex: 1, results: [first, second] });
    recognition.onend();
    assert.deepStrictEqual(submissions, [
        'Can you hear me clearly?', 'Please explain this', 'Words before the error',
        'This is very very important to me'
    ]);

    sandbox.window.nextTurn();
    recognition.onstart();
    const repeated = [{ transcript: 'very', confidence: 1 }];
    first[0].transcript = 'very';
    repeated.isFinal = true;
    recognition.onresult({ resultIndex: 0, results: [first] });
    recognition.onresult({ resultIndex: 1, results: [first, repeated] });
    recognition.onend();
    assert.strictEqual(submissions[submissions.length - 1], 'very very');

    sandbox.window.nextTurn();
    recognition.onstart();
    say('outdated draft', false);
    say('', false);
    recognition.onend();
    assert.strictEqual(submissions.length, 5, 'a withdrawn interim result must not be sent');

    sandbox.window.enableIOS();
    sandbox.window.nextTurn();
    recognition.onstart();
    say('words before playback', false);
    let aborted = 0;
    recognition.abort = () => { aborted++; };
    speechBusy = true;
    recognition.onstart();
    recognition.onend();
    assert.strictEqual(aborted, 1, 'a late recognizer start is stopped during playback');
    assert.strictEqual(submissions[submissions.length - 1], 'words before playback');
});

test('desktop continuous listening joins recognition segments and waits for a pause', () => {
    const submissions = [];
    const timers = [];
    let now = 0;
    let nextTimer = 0;
    let restart;
    let stops = 0;
    let recreations = 0;
    const sandbox = load(`
        let recognition = {}, isListening = false, hotkeyListening = false, hotkeyReleasePendingStart = false;
        let alwaysListeningHotkeyMode = true, alwaysListeningTurnActive = true, isWakeListening = false;
        let wakeWordEnabled = false, pttReleaseMode = false, speechInterruptListeningMode = false;
        let interruptListeningEnabled = false, isWakeWordSession = false, pendingTranscript = '', lastInterimTranscript = '';
        let hasVoicePermission = true, IS_TOUCH_PHONE = false, IS_IOS_SPEECH = false, isSpeechOutputActive = false;
        ${slice(voiceSrc, 'function joinTranscriptParts', 'function recreateRecognition')}
        setupSpeechRecognition();
        window.testRecognition = recognition;
        window.nextTurn = () => { alwaysListeningHotkeyMode = true; alwaysListeningTurnActive = true; pendingTranscript = ''; lastInterimTranscript = ''; };
        window.disable = () => { alwaysListeningHotkeyMode = false; clearDesktopTurnTimers(); desktopTurnText = ''; pendingTranscript = ''; lastInterimTranscript = ''; };
    `, {
        navigator: { language: 'en-US' }, console: { log() {}, warn() {}, error() {} },
        updateVoiceUI() {}, updateVoiceStatus() {}, showVoiceNotification() {},
        pickBestTranscript: result => result[0].transcript,
        handleInterruptCaptureResult: () => false,
        isSpeechOutputBusy: () => false,
        isMicMutedForSpeech: () => false, isAssistantEchoTranscript: () => false,
        getAlwaysListeningStatus: () => 'Listening',
        submitVoiceTranscript: text => submissions.push(text),
        recreateRecognition: () => { recreations++; },
        startAlwaysListeningTurn: () => restart(),
        setTimeout: (fn, delay) => { const timer = { id: ++nextTimer, fn, at: now + delay }; timers.push(timer); return timer.id; },
        clearTimeout: id => { const timer = timers.find(item => item.id === id); if (timer) timer.cancelled = true; }
    });
    const recognition = sandbox.window.testRecognition;
    recognition.stop = () => { stops++; };
    recognition.abort = () => {};
    restart = () => { sandbox.window.nextTurn(); recognition.onstart(); };
    const advance = ms => {
        const target = now + ms;
        while (true) {
            const timer = timers.filter(item => !item.cancelled && item.at <= target).sort((a, b) => a.at - b.at)[0];
            if (!timer) break;
            timer.cancelled = true;
            now = timer.at;
            timer.fn();
        }
        now = target;
    };
    const say = (text, isFinal) => {
        const result = [{ transcript: text }];
        result.isFinal = isFinal;
        recognition.onresult({ resultIndex: 0, results: [result] });
    };
    recognition.onstart();
    say('Can you hear me', true);
    recognition.onend();
    advance(1000);
    assert.deepStrictEqual(submissions, []);
    recognition.onspeechstart();
    say('very very clearly', false);
    advance(3000);
    assert.deepStrictEqual(submissions, [], 'speech in progress must not be sent');
    say('very very clearly please', true);
    recognition.onspeechend();
    advance(2199);
    assert.strictEqual(stops, 0);
    advance(1);
    assert.strictEqual(stops, 1);
    say('very very clearly please now', true);
    recognition.onend();
    assert.deepStrictEqual(submissions, ['Can you hear me very very clearly please now']);
    advance(5000);
    assert.strictEqual(submissions.length, 1);

    sandbox.window.nextTurn();
    recognition.onstart();
    say('Keep the earlier words', false);
    recognition.onerror({ error: 'no-speech' });
    recognition.onend();
    advance(2200);
    recognition.onend();
    assert.strictEqual(submissions[1], 'Keep the earlier words');

    sandbox.window.nextTurn();
    recognition.onstart();
    say('words before the error', false);
    recognition.onerror({ error: 'network' });
    recognition.onend();
    assert.strictEqual(submissions[2], 'words before the error');
    sandbox.window.nextTurn();
    recognition.onstart();
    say('do not send when disabled', false);
    sandbox.window.disable();
    advance(5000);
    assert.strictEqual(submissions.length, 3);

    sandbox.window.nextTurn();
    recognition.onstart();
    say('finish even if the browser stalls', true);
    recognition.onerror({ error: 'no-speech' });
    advance(3700);
    assert.strictEqual(submissions[3], 'finish even if the browser stalls');
    assert.strictEqual(recreations, 1);
    assert.strictEqual(recognition.onend, null);
});

test('desktop continuous listening recovers when the browser omits speechend', () => {
    const submissions = [];
    const timers = [];
    let now = 0;
    let nextTimer = 0;
    const sandbox = load(`
        let recognition = {}, isListening = false, hotkeyListening = false, hotkeyReleasePendingStart = false;
        let alwaysListeningHotkeyMode = true, alwaysListeningTurnActive = true, isWakeListening = false;
        let wakeWordEnabled = false, pttReleaseMode = false, speechInterruptListeningMode = false;
        let interruptListeningEnabled = false, isWakeWordSession = false, pendingTranscript = '', lastInterimTranscript = '';
        let hasVoicePermission = true, IS_TOUCH_PHONE = false, IS_IOS_SPEECH = false, isSpeechOutputActive = false;
        ${slice(voiceSrc, 'function joinTranscriptParts', 'function recreateRecognition')}
        setupSpeechRecognition();
        window.testRecognition = recognition;
        window.nextTurn = () => { alwaysListeningTurnActive = true; };
    `, {
        navigator: { language: 'en-US' }, console: { log() {}, warn() {}, error() {} },
        updateVoiceUI() {}, updateVoiceStatus() {}, showVoiceNotification() {},
        pickBestTranscript: result => result[0].transcript,
        handleInterruptCaptureResult: () => false,
        isMicMutedForSpeech: () => false, isAssistantEchoTranscript: () => false,
        submitVoiceTranscript: text => submissions.push(text),
        setTimeout: (fn, delay) => { const timer = { id: ++nextTimer, fn, at: now + delay }; timers.push(timer); return timer.id; },
        clearTimeout: id => { const timer = timers.find(item => item.id === id); if (timer) timer.cancelled = true; }
    });
    const recognition = sandbox.window.testRecognition;
    recognition.stop = () => sandbox.setTimeout(() => recognition.onend(), 0);
    const advance = ms => {
        const target = now + ms;
        while (true) {
            const timer = timers.filter(item => !item.cancelled && item.at <= target).sort((a, b) => a.at - b.at)[0];
            if (!timer) break;
            timer.cancelled = true;
            now = timer.at;
            timer.fn();
        }
        now = target;
    };
    const say = (text, isFinal = false) => {
        const result = [{ transcript: text }];
        result.isFinal = isFinal;
        recognition.onresult({ resultIndex: 0, results: [result] });
    };
    recognition.onstart();
    recognition.onspeechstart();
    say('First words');
    advance(5000);
    assert.deepStrictEqual(submissions, []);
    say('First words and more');
    advance(7999);
    assert.deepStrictEqual(submissions, []);
    advance(1);
    assert.deepStrictEqual(submissions, ['First words and more']);

    sandbox.window.nextTurn();
    recognition.onstart();
    recognition.onspeechstart();
    say('Can you hear me?', true);
    advance(2000);
    recognition.onspeechstart();
    advance(3000);
    assert.strictEqual(submissions.length, 1, 'new speech must postpone the previous final result');
    say('Can you hear me? Are you able to hear me?', true);
    advance(2199);
    assert.strictEqual(submissions.length, 1);
    advance(1);
    assert.strictEqual(submissions[1], 'Can you hear me? Are you able to hear me?');
});

test('R+T ignores late push-to-talk events while starting continuous listening', async () => {
    const listeners = {};
    const timers = [];
    const submissions = [];
    let now = 0;
    let nextTimer = 0;
    class FakeRecognition {
        start() { this.starts = (this.starts || 0) + 1; if (this.onstart) this.onstart(); }
        abort() {
            setTimer(() => { if (this.onerror) this.onerror({ error: 'aborted' }); }, 400);
            setTimer(() => { if (this.onend) this.onend(); }, 500);
        }
        stop() { setTimer(() => { if (this.onend) this.onend(); }, 0); }
    }
    const setTimer = (fn, delay) => {
        const timer = { id: ++nextTimer, fn, at: now + delay };
        timers.push(timer);
        return timer.id;
    };
    const sandbox = load(`
        let recognition = new window.SpeechRecognition();
        let isVoiceSupported = true, isListening = false, hasVoicePermission = true;
        let alwaysListeningHotkeyMode = false, alwaysListeningTurnActive = false, alwaysListeningTurnStartedAt = 0;
        let isWakeListening = false, wakeWordEnabled = false, isWakeWordSession = false;
        let speechInterruptListeningMode = false, interruptListeningEnabled = false;
        let pendingTranscript = '', lastInterimTranscript = '', isSpeaking = false, isSpeechOutputActive = false;
        let groqRecordingActive = false, IS_TOUCH_PHONE = false, IS_IOS_SPEECH = false;
        function startVoiceRecognition() { recognition.start(); }
        ${slice(voiceSrc, 'function joinTranscriptParts', 'function startWakeListening')}
        ${slice(voiceSrc, "let hotkeyActive = false;", '// Initialize hotkey on load')}
        setupSpeechRecognition();
        setupPushToTalkHotkey();
        window.currentRecognition = () => recognition;
        window.turnActive = () => alwaysListeningTurnActive;
    `, {
        window: {
            SpeechRecognition: FakeRecognition,
            addEventListener: (name, fn) => { listeners[name] = fn; }
        },
        document: { getElementById: () => null, querySelector: () => null },
        navigator: { language: 'en-US' }, console: { log() {}, warn() {}, error() {} },
        updateVoiceUI() {}, updateVoiceStatus() {}, showVoiceNotification() {},
        isWithinEchoTail: () => false, isMicMutedForSpeech: () => false,
        isAssistantEchoTranscript: () => false, handleInterruptCaptureResult: () => false,
        pickBestTranscript: result => result[0].transcript,
        submitVoiceTranscript: text => submissions.push(text),
        processVoiceCommand: text => submissions.push(text),
        setTimeout: setTimer,
        clearTimeout: id => { const timer = timers.find(item => item.id === id); if (timer) timer.cancelled = true; },
        setInterval: () => 1, clearInterval() {}
    });
    const advance = ms => {
        const target = now + ms;
        while (true) {
            const timer = timers.filter(item => !item.cancelled && item.at <= target).sort((a, b) => a.at - b.at)[0];
            if (!timer) break;
            timer.cancelled = true;
            now = timer.at;
            timer.fn();
        }
        now = target;
    };
    const key = value => ({ key: value, target: { tagName: 'BODY' }, preventDefault() {} });
    await listeners.keydown(key('r'));
    const heldResult = [{ transcript: 'Hold R works' }];
    heldResult.isFinal = true;
    sandbox.window.currentRecognition().onresult({ resultIndex: 0, results: [heldResult] });
    listeners.keyup(key('r'));
    advance(0);
    assert.deepStrictEqual(submissions, ['Hold R works']);
    await listeners.keydown(key('r'));
    await listeners.keydown(key('t'));
    advance(250);
    const continuousRecognition = sandbox.window.currentRecognition();
    const result = [{ transcript: 'Please help me' }];
    result.isFinal = true;
    continuousRecognition.onresult({ resultIndex: 0, results: [result] });
    continuousRecognition.onspeechend();
    advance(500);
    assert.strictEqual(sandbox.window.turnActive(), true, 'late PTT events must not stop the continuous turn');
    assert.strictEqual(continuousRecognition.starts, 1, 'late PTT events must not restart the continuous recognizer');
    advance(1700);
    assert.deepStrictEqual(submissions, ['Hold R works', 'Please help me']);
});

test('continuous recognition stays enabled on desktop and unchanged on mobile', () => {
    const source = slice(voiceSrc, 'function startAlwaysListeningTurn()', 'function setupPushToTalkHotkey()');
    for (const isPhone of [false, true]) {
        const recognition = { start() {} };
        const sandbox = load(`
            let alwaysListeningHotkeyMode = true, hasVoicePermission = true, alwaysListeningTurnActive = false;
            let isListening = false, isSpeaking = false, isSpeechOutputActive = false;
            let pendingTranscript = '', lastInterimTranscript = '', speechInterruptListeningMode = false;
            let alwaysListeningTurnStartedAt = 0, isWakeWordSession = false;
            ${source}
        `, {
            recognition, IS_TOUCH_PHONE: isPhone,
            hasUsableVoiceRecognition: () => true,
            isWithinEchoTail: () => false,
            setupSpeechRecognition() {}, updateVoiceStatus() {},
            getAlwaysListeningStatus: () => 'Listening'
        });
        sandbox.startAlwaysListeningTurn();
        assert.strictEqual(recognition.continuous, !isPhone);
    }
});

test('mobile microphone shows permission failure and starts on a retry tap', async () => {
    const listeners = {};
    const timers = [];
    let updateStatus;
    let permissionGranted = false;
    let permissionCalls = 0;
    let speechUnlocks = 0;
    const status = { textContent: '' };
    const icon = {};
    const label = {};
    const button = {
        querySelector: selector => selector === 'i' ? icon : label,
        setAttribute() {},
        addEventListener: (name, fn) => { listeners[name] = fn; }
    };
    const windowStub = {
        innerWidth: 390, SpeechRecognition: function() {},
        alwaysListeningHotkeyMode: false, isListening: false,
        matchMedia: () => ({ matches: true }),
        addEventListener: (name, fn) => { listeners['window-' + name] = fn; },
        requestVoicePermission: async () => { permissionCalls++; return permissionGranted; },
        unlockMobileSpeech: () => { speechUnlocks++; }
    };
    const mobileSrc = read('nova_page_mobile_call.js');
    load(mobileSrc, {
        window: windowStub,
        document: {
            getElementById: id => ({
                mobileStatusText: status,
                mobileMuteBtn: button,
                mobileCallUI: { addEventListener: (name, fn) => { listeners['call-' + name] = fn; } }
            })[id] || null,
            querySelector: () => null
        },
        toggleAlwaysListeningMode: async () => { windowStub.alwaysListeningHotkeyMode = true; },
        setInterval: fn => { updateStatus = fn; },
        setTimeout: (fn, delay) => { timers.push({ fn, delay }); },
        console: { log() {}, warn() {} }
    });
    listeners['call-touchend']({ isTrusted: true, target: { closest: () => null } });
    listeners['call-touchend']({ isTrusted: false, target: { closest: () => null } });
    listeners['call-touchend']({ isTrusted: true, target: { closest: () => ({}) } });
    assert.strictEqual(speechUnlocks, 1, 'only trusted non-message taps unlock speech');
    listeners['window-load']();
    await timers.find(timer => timer.delay === 2000).fn();
    updateStatus();
    assert.strictEqual(status.textContent, 'Microphone permission needed - tap mic to retry');
    assert.strictEqual(label.textContent, 'Start mic');
    await timers.find(timer => timer.delay === 5000).fn();
    assert.strictEqual(permissionCalls, 1, 'automatic retries must not repeatedly request denied permission');
    permissionGranted = true;
    listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    windowStub.isListening = true;
    updateStatus();
    assert.strictEqual(status.textContent, 'Always listening...');
    assert.strictEqual(label.textContent, 'Mute');
    assert.strictEqual(permissionCalls, 2);
    windowStub.alwaysListeningHotkeyMode = false;
    windowStub.isListening = false;
    windowStub.voiceRecognitionError = 'network';
    updateStatus();
    assert.strictEqual(status.textContent, 'Speech service unavailable - tap mic to retry');
    assert.strictEqual(label.textContent, 'Start mic');
    listeners.click();
    await new Promise(resolve => setImmediate(resolve));
    windowStub.isListening = true;
    updateStatus();
    assert.strictEqual(status.textContent, 'Always listening...');
});

test('mobile transcript retains its nodes during reading highlights but updates for real changes', () => {
    const source = read('nova_page_mobile_call.js');
    let markup = '<div>hello world</div>';
    let replacements = 0;
    let scrolled = 0;
    const srcMsgs = {
        cloneNode: () => {
            let snapshot = markup;
            return {
                querySelectorAll: () => snapshot.includes('<span class="speech-current-word">')
                    ? [{ textContent: 'world', replaceWith: () => {
                        snapshot = snapshot.replace('<span class="speech-current-word">world</span>', 'world');
                    } }]
                    : [],
                get innerHTML() { return snapshot; }
            };
        }
    };
    const transcriptMsgs = {
        set innerHTML(value) { this.markup = value; replacements++; },
        scrollHeight: 5
    };
    const sandbox = load(`
        ${slice(source, '        var lastSyncedMarkup = null;', '\n        if (srcMsgs) {')}
        window.syncMessages = syncMessages;
    `, {
        srcMsgs, transcriptMsgs,
        document: { createTextNode: value => value },
        scrollOverlayToBottom: () => { scrolled++; }
    });
    sandbox.window.syncMessages();
    markup = '<div>hello <span class="speech-current-word">world</span></div>';
    sandbox.window.syncMessages();
    markup = '<div>hello world</div>';
    sandbox.window.syncMessages();
    assert.strictEqual(replacements, 1);
    assert.strictEqual(scrolled, 1);
    markup += '<div>another reply</div>';
    sandbox.window.syncMessages();
    assert.strictEqual(replacements, 2);
    assert.ok(transcriptMsgs.markup.includes('another reply'));
});

test('iPhone defaults to browser speech without overriding an explicit bridge setting', () => {
    const code = slice(voiceSrc, 'const IS_IOS_SPEECH =', 'let localVoiceBridgeUrl');
    const bridgeEnabled = (ua, setting) => vm.runInContext(
        `${code}\nlocalVoiceBridgeEnabled`,
        vm.createContext({ navigator: { userAgent: ua }, localStorage: { getItem: () => setting } })
    );
    assert.strictEqual(bridgeEnabled('iPhone', null), false);
    assert.strictEqual(bridgeEnabled('iPhone', 'true'), true);
    assert.strictEqual(bridgeEnabled('desktop', null), true);
});

test('push-to-talk buttons handle pointer cancellation and permission-release races', () => {
    assert.ok(voiceSrc.includes("button.addEventListener('pointercancel', stopListening)"));
    assert.ok(voiceSrc.includes("button.addEventListener('lostpointercapture', stopListening)"));
    assert.ok(voiceSrc.includes('shouldContinue: pressIsActive'));
    assert.ok(voiceSrc.includes('const transcript = consumeVoiceTurnTranscript();'));
    assert.ok(!voiceSrc.includes("newVoiceBtn.addEventListener('touchstart', startListening)"));
});

function makePlaybackHarness(isIOS = false) {
    const timers = [];
    const utterances = [];
    const audioSession = { type: 'auto' };
    const synth = {
        paused: false,
        speaking: false,
        getVoices: () => [],
        cancel() { this.speaking = false; },
        pause() { this.paused = true; },
        resume() { this.paused = false; },
        speak(utterance) { utterances.push(utterance); this.speaking = true; }
    };
    const sandbox = load(`
        let speechPlaybackGeneration = 0, speechPlaybackState = 'idle', pendingSpeechContinuation = null;
        let bridgeRequestController = null, currentBridgeAudio = null, currentPackAudio = null, readingTracker = null;
        let synthesis = window.speechSynthesis, isSpeaking = false, isSpeechOutputActive = false;
        let wakeWordEnabled = false, isWakeListening = false, isWakeWordSession = false;
        let recognition = null, isListening = false, alwaysListeningHotkeyMode = false;
        let interruptListeningEnabled = false, hasVoicePermission = false, isVoiceSupported = true;
        let restartPending = false, selectedVoiceMode = 'tts', selectedJarvisPackId = null;
        let currentVoiceSettings = { rate: 1, pitch: 1, volume: 1 }, speechOutputWatchdog = null;
        let activeSpeechOutputText = '', speechInterruptTriggered = false;
        const IS_IOS_SPEECH = ${isIOS};
        ${slice(voiceSrc, 'let assistantSpeechQueue =', '// Voice Sampling and Selection Functions')}
    `, {
        console: { log() {}, warn() {}, error() {} },
        navigator: { audioSession },
        window: { speechSynthesis: synth },
        document: {},
        localStorage: { getItem: () => null },
        SpeechSynthesisUtterance: function(text) { this.text = text; },
        setTimeout: (fn, delay) => { const timer = { fn, delay, cancelled: false }; timers.push(timer); return timer; },
        clearTimeout: timer => { if (timer) timer.cancelled = true; },
        clearSpeechOutputState() { vm.runInContext('isSpeaking = false; isSpeechOutputActive = false;', sandbox); },
        clearReadingHighlight() {},
        startReadingTracker() {},
        findReadingMessage: () => null,
        markReadingWord(chunk, index) { sandbox.boundaries.push([chunk, index]); },
        setSpeechPlaybackState(state) { vm.runInContext(`speechPlaybackState = '${state}'`, sandbox); },
        stopSpeechInterruptListening() {},
        updateSpeakingUI() {},
        isUsableSpeechVoice: () => false,
        normalizeVoiceTranscript: text => text,
        rememberSpokenText() {},
        showVoiceNotification(message) { sandbox.notifications.push(message); }
    });
    sandbox.boundaries = [];
    sandbox.notifications = [];
    return {
        sandbox, synth, utterances, audioSession,
        runTimer(delay) {
            const timer = timers.find(item => !item.cancelled && item.delay === delay);
            assert.ok(timer, `missing ${delay}ms timer`);
            timer.cancelled = true;
            return timer.fn();
        }
    };
}

test('iPhone speech releases the microphone and restores the audio session afterward', async () => {
    const { sandbox, utterances, audioSession, runTimer } = makePlaybackHarness(true);
    let aborts = 0;
    let interrupts = 0;
    sandbox.recognizer = { abort: () => { aborts++; } };
    sandbox.startSpeechInterruptListening = () => { interrupts++; };
    vm.runInContext(`
        recognition = recognizer;
        isListening = true;
        alwaysListeningHotkeyMode = true;
        interruptListeningEnabled = true;
        hasVoicePermission = true;
    `, sandbox);
    sandbox.speakText('Hello there', null, 'other');
    assert.strictEqual(aborts, 1);
    assert.strictEqual(interrupts, 0);
    assert.strictEqual(audioSession.type, 'playback');
    assert.strictEqual(vm.runInContext('isListening', sandbox), false);
    await runTimer(600);
    utterances[0].onstart();
    utterances[0].onend();
    assert.strictEqual(audioSession.type, 'auto');

    sandbox.speakText('Another reply', null, 'other');
    assert.strictEqual(audioSession.type, 'playback');
    sandbox.stopSpeech();
    assert.strictEqual(audioSession.type, 'auto');
});

test('iPhone treats preparing and paused speech as busy, unlike desktop', () => {
    const code = slice(voiceSrc, 'function isSpeechOutputBusy()', '// True while the mic');
    const busy = (isIOS, state) => load(code, {
        IS_IOS_SPEECH: isIOS, speechPlaybackState: state,
        isSpeechOutputActive: false, isSpeaking: false, currentPackAudio: null
    }).isSpeechOutputBusy();
    assert.strictEqual(busy(true, 'preparing'), true);
    assert.strictEqual(busy(true, 'paused'), true);
    assert.strictEqual(busy(true, 'idle'), false);
    assert.strictEqual(busy(false, 'preparing'), false);
});

test('iPhone watchdog and barge-in monitor do not reopen the mic during playback', async () => {
    let tick;
    let restarts = 0;
    let captures = 0;
    const watchdog = load(`
        let alwaysListeningHotkeyMode = true, alwaysListeningTurnActive = true;
        let isListening = false, alwaysListeningTurnStartedAt = 0;
        ${slice(voiceSrc, 'let alwaysListeningWatchdog =', 'function startAlwaysListeningTurn()')}
    `, {
        IS_IOS_SPEECH: true, IS_TOUCH_PHONE: true,
        isSpeechOutputBusy: () => true,
        setInterval: fn => { tick = fn; return 1; },
        startAlwaysListeningTurn: () => { restarts++; }
    });
    watchdog.startAlwaysListeningWatchdog();
    tick();
    assert.strictEqual(restarts, 0);

    const monitor = load(slice(voiceSrc, 'async function startVoiceBargeInMonitor()', 'function stopVoiceBargeInMonitor('), {
        IS_IOS_SPEECH: true,
        navigator: { mediaDevices: { getUserMedia: () => { captures++; } } }
    });
    await monitor.startVoiceBargeInMonitor();
    assert.strictEqual(captures, 0);
});

test('iPhone playback failures eventually release the audio session', async () => {
    const { sandbox, utterances, audioSession, runTimer } = makePlaybackHarness(true);
    sandbox.speakText('hello', null, 'other');
    await runTimer(600);
    for (let attempt = 0; attempt < 4; attempt++) {
        utterances[attempt].onerror({ error: 'synthesis-failed' });
        runTimer(attempt === 1 ? 500 : 250);
    }
    utterances[4].onerror({ error: 'synthesis-failed' });
    assert.strictEqual(audioSession.type, 'auto');
    assert.strictEqual(vm.runInContext('speechPlaybackState', sandbox), 'idle');
    assert.ok(sandbox.notifications[0].includes('Speech could not play'));
});

test('iPhone speech unlock happens once and can be retried after rejection', () => {
    const { sandbox, utterances } = makePlaybackHarness(true);
    sandbox.unlockMobileSpeech();
    sandbox.unlockMobileSpeech();
    assert.strictEqual(utterances.length, 1);
    assert.strictEqual(utterances[0].volume, 0);
    utterances[0].onerror({ error: 'not-allowed' });
    sandbox.unlockMobileSpeech();
    assert.strictEqual(utterances.length, 2);
    const desktop = makePlaybackHarness();
    desktop.sandbox.unlockMobileSpeech();
    assert.strictEqual(desktop.utterances.length, 0);
});

test('iPhone word tap queues the requested text synchronously and reports blocked speech', () => {
    const { sandbox, utterances } = makePlaybackHarness(true);
    sandbox.speakTextFrom('first second third', 6, 'nova');
    assert.strictEqual(utterances.length, 1);
    assert.strictEqual(utterances[0].text, 'second third');
    utterances[0].onerror({ error: 'not-allowed' });
    assert.ok(sandbox.notifications[0].includes('Tap the microphone'));
    assert.strictEqual(vm.runInContext('speechPlaybackState', sandbox), 'idle');
});

test('word tap falls back to character geometry for an element caret', () => {
    const source = read('nova_runtime_ui_events.js');
    const code = slice(source, '    const speakFromPoint =', "\n    document.addEventListener('click'");
    const textNode = { nodeValue: 'first second', nodeType: 3 };
    const content = {
        textContent: textNode.nodeValue,
        contains: node => node === textNode || node === content,
        closest: () => ({ dataset: { sender: 'Nova' } })
    };
    const calls = [];
    const sandbox = load(`${code}\nwindow.tap = speakFromPoint;`, {
        Node: { TEXT_NODE: 3 },
        NodeFilter: { SHOW_TEXT: 4 },
        window: { speakTextFrom: (...args) => calls.push(args) },
        document: {
            caretRangeFromPoint: () => ({ startContainer: content, startOffset: 0 }),
            createTreeWalker: () => {
                let used = false;
                return { nextNode: () => used ? null : (used = true, textNode) };
            },
            createRange: () => {
                let index = 0;
                return {
                    setStart: (node, value) => { index = value; },
                    setEnd() {},
                    getBoundingClientRect: () => ({ left: index * 10, right: index * 10 + 9, top: 0, bottom: 10 })
                };
            }
        }
    });
    sandbox.window.tap(content, { clientX: 75, clientY: 5 });
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0][1], 6);
});

test('playback pause and stop prevent delayed starts and chunk retries', async () => {
    const { sandbox, synth, utterances, runTimer } = makePlaybackHarness();
    sandbox.speakText('First second third fourth.', null, 'other');
    sandbox.pauseSpeech();
    await runTimer(600);
    assert.strictEqual(utterances.length, 0, 'pause blocks pending start');
    sandbox.resumeSpeech();
    assert.strictEqual(utterances.length, 1, 'play resumes the pending start');
    const first = utterances[0];
    first.onstart();
    first.onboundary({ name: 'word', charIndex: 6 });
    assert.deepStrictEqual(sandbox.boundaries[0], ['First second third fourth.', 6]);
    sandbox.pauseSpeech();
    assert.strictEqual(synth.paused, true);
    sandbox.stopSpeech();
    first.onerror({ error: 'interrupted' });
    assert.strictEqual(utterances.length, 1, 'stale errors cannot restart after stop');
    sandbox.resumeSpeech();
    await runTimer(600);
    assert.strictEqual(utterances.length, 2, 'play after stop starts the response again');
});

test('pause defers the next speech chunk and stop invalidates a delayed start', async () => {
    const { sandbox, utterances, runTimer } = makePlaybackHarness();
    sandbox.speakText('word '.repeat(60), null, 'other');
    await runTimer(600);
    utterances[0].onend();
    sandbox.pauseSpeech();
    runTimer(150);
    assert.strictEqual(utterances.length, 1);
    sandbox.resumeSpeech();
    assert.strictEqual(utterances.length, 2);
    sandbox.speakText('A new response', null, 'other');
    sandbox.stopSpeech();
    await runTimer(600);
    assert.strictEqual(utterances.length, 2, 'stopped preparation cannot start later');
});

test('pause defers a failed speech chunk retry', async () => {
    const { sandbox, utterances, runTimer } = makePlaybackHarness();
    sandbox.speakText('retry this sentence', null, 'other');
    await runTimer(600);
    utterances[0].onerror({ error: 'network' });
    sandbox.pauseSpeech();
    runTimer(250);
    assert.strictEqual(utterances.length, 1);
    sandbox.resumeSpeech();
    assert.strictEqual(utterances.length, 2);
    sandbox.stopSpeech();
    utterances[1].onerror({ error: 'interrupted' });
    assert.strictEqual(utterances.length, 2);
});

test('stale bridge responses cannot create or play audio after stop', async () => {
    let resolveFetch;
    let createdAudio = 0;
    const sandbox = load(`
        let localVoiceBridgeEnabled = true, localVoiceBridgeUrl = 'http://localhost';
        let speechPlaybackGeneration = 1, bridgeRequestController = null, currentBridgeAudio = null;
        let speechPlaybackState = 'preparing', lastBridgeFailureNoticeMs = 0;
        let currentVoiceSettings = { rate: 1, volume: 1 }, isSpeaking, isSpeechOutputActive;
        let activeSpeechOutputText, speechInterruptTriggered;
        ${slice(voiceSrc, 'async function playViaLocalVoiceBridge', '// Wake phrase detection')}
    `, {
        window: {}, AbortController,
        fetch: () => new Promise(resolve => { resolveFetch = resolve; }),
        normalizeBridgeUrl: value => value,
        getBridgeVoiceName: () => null,
        Audio: function() { createdAudio++; },
        URL: { createObjectURL: () => 'blob:test', revokeObjectURL() {} },
        console,
        clearSpeechOutputState() {},
        showVoiceNotification() {}
    });
    const pending = sandbox.playViaLocalVoiceBridge('hello', null, 1);
    vm.runInContext('speechPlaybackGeneration++; bridgeRequestController.abort();', sandbox);
    resolveFetch({ ok: true, blob: async () => ({ size: 10 }) });
    assert.strictEqual(await pending, true);
    assert.strictEqual(createdAudio, 0);
});

test('voice-pack errors retry only once when both media error paths fire', async () => {
    const audios = [];
    let rejectFirst;
    const sandbox = load(`
        let speechPlaybackGeneration = 1, speechPlaybackState = 'preparing', currentPackAudio = null;
        let lastJarvisPackClipByPack = {}, isSpeaking, isSpeechOutputActive;
        let pendingSpeechContinuation = null;
        ${slice(voiceSrc, 'function playJarvisPackSample', 'window.JARVIS_AUDIO_PACKS =')}
    `, {
        window: {},
        console: { log() {}, warn() {} },
        getSelectedJarvisPack: () => ({ id: 'test', name: 'Test', basePath: 'pack' }),
        chooseJarvisPackClip: () => ['first.wav', 'second.wav', 'third.wav'],
        Audio: function(src) {
            this.src = src;
            this.pause = () => {};
            this.play = () => audios.length === 1
                ? new Promise((resolve, reject) => { rejectFirst = reject; })
                : Promise.resolve();
            audios.push(this);
        },
        setSpeechPlaybackState() {},
        clearSpeechOutputState() {},
        clearReadingHighlight() {},
        updateSpeakingUI() {},
        showVoiceNotification() {}
    });
    assert.strictEqual(sandbox.playJarvisPackSample('test'), true);
    audios[0].onerror(new Error('media error'));
    rejectFirst(new Error('play rejected'));
    await Promise.resolve();
    assert.strictEqual(audios.length, 2, 'the first clip advances to only one replacement');
});

test('reading tracker follows boundaries without jumping to distant repeated words', () => {
    const nodes = [];
    const content = {
        isConnected: true,
        replaceChild(replacement, old) {
            const index = nodes.indexOf(old);
            nodes.splice(index, 1, replacement);
        },
        normalize() {
            const text = nodes.map(node => node.nodeValue === undefined ? node.textContent : node.nodeValue).join('');
            nodes.splice(0, nodes.length, { nodeValue: text, parentNode: content });
        }
    };
    nodes.push({ nodeValue: 'Dr. Smith said hello one two three hello.', parentNode: content });
    let rangeStart, rangeEnd, rangeNode;
    const document = {
        createTextNode: text => ({ nodeValue: text, parentNode: content }),
        createTreeWalker: () => {
            let i = 0;
            return { nextNode: () => nodes[i++] || null };
        },
        createElement: () => ({ parentNode: content }),
        createRange: () => ({
            setStart(node, offset) { rangeNode = node; rangeStart = offset; },
            setEnd(node, offset) { rangeEnd = offset; },
            surroundContents(mark) {
                const index = nodes.indexOf(rangeNode);
                const text = rangeNode.nodeValue;
                mark.textContent = text.slice(rangeStart, rangeEnd);
                nodes.splice(index, 1,
                    { nodeValue: text.slice(0, rangeStart), parentNode: content },
                    mark,
                    { nodeValue: text.slice(rangeEnd), parentNode: content });
            }
        })
    };
    const sandbox = load(slice(voiceSrc, 'let readingTracker = null;', 'function isUsableSpeechVoice'), {
        document, NodeFilter: { SHOW_TEXT: 4 },
        window: { makeSpeechFriendly: text => text.replace('Dr.', 'Doctor') }
    });
    sandbox.startReadingTracker(content);
    sandbox.markReadingWord('Doctor Smith', 0);
    assert.strictEqual(nodes.find(node => node.className)?.textContent, 'Dr.');
    sandbox.markReadingWord('Doctor Smith', 7);
    assert.strictEqual(nodes.find(node => node.className)?.textContent, 'Smith');
    sandbox.markReadingWord('hello', 0);
    assert.strictEqual(nodes.find(node => node.className)?.textContent, 'hello');
    sandbox.markReadingWord('hello', 0);
    assert.strictEqual(nodes.find(node => node.className), undefined, 'must not jump past unrelated words');
    assert.strictEqual(nodes.map(node => node.nodeValue || '').join(''), 'Dr. Smith said hello one two three hello.');
});

test('word tracker and playback controls are connected to both message interactions', () => {
    const voice = read('nova_voice.js');
    assert.ok(voice.includes('markReadingWord(chunk, event.charIndex)'));
    assert.ok(voice.includes("mark.className = 'speech-current-word'"));
    assert.ok(read('nova_runtime_ui_events.js').includes("sender === 'Avon' ? 'other' : 'nova', messageContent"));
    assert.ok(read('nova_runtime_chat.js').includes("messageDiv.querySelector('.message-content[data-speech-content=\"true\"]')"));
});

test('normalizeAudioTranscript keeps real speaker labels and normalizes ids', () => {
    const result = audio.normalizeAudioTranscript({
        text: 'hi there',
        segments: [
            { start: 0, end: 4, speaker: 'A', text: 'Hello class.' },
            { start: 4, end: 6, speaker: 'speaker_1', text: 'Question?' }
        ]
    });
    assert.strictEqual(result.segments[0].speaker, 'Speaker A');
    assert.strictEqual(result.segments[1].speaker, 'Speaker 1');
    assert.strictEqual(result.segments[0].line, '[00:00-00:04] Speaker A: Hello class.');
});

test('normalizeAudioTranscript does not invent speakers when none are given', () => {
    const result = audio.normalizeAudioTranscript({ segments: [{ start: 1, end: 2, text: 'Plain text.' }] });
    assert.strictEqual(result.segments[0].speaker, '');
    assert.ok(!/Speaker/.test(result.segments[0].line));
});

test('normalizeAudioTranscript handles a plain string and drops empty segments', () => {
    assert.strictEqual(audio.normalizeAudioTranscript('  hello ').transcript, 'hello');
    const result = audio.normalizeAudioTranscript({ segments: [{ text: '  ' }, { text: 'kept' }] });
    assert.strictEqual(result.segments.length, 1);
});

test('formatAudioTimestamp formats minutes and hours', () => {
    assert.strictEqual(audio.formatAudioTimestamp(75), '01:15');
    assert.strictEqual(audio.formatAudioTimestamp(3725), '01:02:05');
    assert.strictEqual(audio.formatAudioTimestamp(-5), '00:00');
});

const lectureTranscript = audio.normalizeAudioTranscript({
    text: 'Welcome to the lecture today we cover recursion.',
    segments: [
        { start: 0, end: 5, speaker: 'A', text: 'Welcome to the lecture today we cover recursion.' },
        { start: 5.5, end: 9, speaker: 'A', text: 'Recursion needs a base case.' },
        { start: 16, end: 18, speaker: 'B', text: 'Is that confusing?' }
    ]
});

test('buildAudioStudyPacket merges same-speaker turns and marks long pauses', () => {
    const packet = audio.buildAudioStudyPacket({ name: 'cs101.mp3' }, lectureTranscript);
    const body = packet.content.split('\nTRANSCRIPT\n')[1];
    assert.ok(body.includes('Speaker A: Welcome to the lecture today we cover recursion. Recursion needs a base case.'));
    assert.ok(body.includes('[pause 7s]'));
    assert.ok(body.includes('Speaker B: Is that confusing?'));
});

test('buildAudioStudyPacket auto-detects lectures and puts the protocol before the transcript', () => {
    const packet = audio.buildAudioStudyPacket({ name: 'cs101.mp3' }, lectureTranscript);
    assert.strictEqual(packet.isLecture, true);
    assert.ok(packet.content.includes('LECTURE MODE: ACTIVE'));
    assert.ok(packet.content.indexOf('LECTURE MODE PROTOCOL') < packet.content.indexOf('\nTRANSCRIPT\n'));
    ['Recording and speakers', 'Segment summaries', 'Key concepts', 'Instructor examples', 'Visual examples and useful videos', 'Study guide']
        .forEach(section => assert.ok(packet.content.includes(section), section));
});

test('formatMessageContent separates inline audio headings and preserves readable point lists', () => {
    const formatted = formatter.formatMessageContent(
        'Recording summary --- ## 1. Overview **Topic:** Discovery --- ## 2. Key points\n- Retrieval finds papers\n- The agent applies equations'
    );
    assert.ok(formatted.includes('Recording summary<br><br><strong>1. Overview</strong>'));
    assert.ok(formatted.includes('<strong>Topic:</strong> Discovery'));
    assert.ok(formatted.includes('Key points'));
    assert.ok(formatted.includes('• Retrieval finds papers<br>• The agent applies equations'));
});

test('buildAudioStudyPacket stays in standby for non-lecture audio, and activateLectureMode flips it', () => {
    const plain = audio.normalizeAudioTranscript({ text: 'hello there', segments: [] });
    const packet = audio.buildAudioStudyPacket({ name: 'voice-note.mp3' }, plain);
    assert.strictEqual(packet.isLecture, false);
    assert.ok(packet.content.includes('LECTURE MODE: STANDBY'));
    const activated = audio.activateLectureMode(packet.content);
    assert.ok(activated.includes('LECTURE MODE: ACTIVE (the user said this is a lecture)'));
    assert.ok(!activated.includes('LECTURE MODE: STANDBY'));
});

test('buildAudioStudyPacket marks block boundaries and does not invent speakers', () => {
    const result = {
        transcript: 'First block. Second block.',
        segments: [
            { start: 0, end: 3, speaker: 'Speaker A', text: 'First block.' },
            { start: 3, end: 6, speaker: 'Speaker A', text: 'Second block.', blockStart: 2 }
        ]
    };
    const packet = audio.buildAudioStudyPacket({ name: 'x.mp3' }, result);
    assert.ok(packet.content.includes('audio block 2 begins'));
    assert.ok(packet.content.includes('do not invent speakers'));
});

// ---------- Image generation detection ----------
const artifactsSrc = read('nova_runtime_artifacts.js');
const artifacts = load(slice(artifactsSrc, 'const startedArtifactRequests', 'const IMAGE_MODELS'));
const videoGeneratorSrc = slice(artifactsSrc, 'function videoDurationRequest', 'function resolveVideoArtifactRequest') + slice(artifactsSrc, 'async function generateVideo', 'function showArtifactError');

test('folder requests require an unambiguous safe single name', () => {
    const folders = load(slice(artifactsSrc, 'function validFolderName', 'function addArtifactDownload'));
    assert.strictEqual(folders.requestedFolderName('Nova, create a folder named Projects'), 'Projects');
    assert.strictEqual(folders.requestedFolderName('make a new folder called "My Work"'), 'My Work');
    for (const request of ['create a folder named ../secrets', 'create a folder named CON',
        'create a folder named Projects in Downloads', 'how do I create a folder named Test?']) {
        assert.strictEqual(folders.requestedFolderName(request), null, request);
    }
});

test('folder action requests permission, avoids existing folders, and reports cancellation', async () => {
    const elements = [];
    const chat = { appendChild: element => elements.push(element), scrollHeight: 1 };
    const createElement = () => ({
        children: [], isConnected: true, dataset: {},
        appendChild(child) { this.children.push(child); },
        querySelector() { return this.status || (this.status = {}); },
        addEventListener(type, fn) { this[type] = fn; }
    });
    const calls = [];
    let mode = 'new';
    const parent = {
        name: 'Documents',
        async getDirectoryHandle(name, options) {
            calls.push([name, options && options.create]);
            if (!options && mode === 'new') throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
            return {};
        }
    };
    const sandbox = load(slice(artifactsSrc, 'function validFolderName', 'function addArtifactDownload'), {
        document: { getElementById: () => chat, createElement },
        window: { showDirectoryPicker: async options => {
            assert.strictEqual(options.mode, 'readwrite');
            if (mode === 'cancel') throw Object.assign(new Error('cancelled'), { name: 'AbortError' });
            return parent;
        } },
        xmlEscape: value => value, conversationHistory: [], nextFileActionId: 0
    });
    sandbox.offerFolderCreation('Projects');
    const card = elements[0], button = card.children[0];
    assert.strictEqual(calls.length, 0, 'no permission or filesystem access before click');
    await button.click();
    assert.deepStrictEqual(calls, [['Projects', undefined], ['Projects', true]]);
    assert.ok(card.status.textContent.includes('ready in "Documents"'));
    assert.ok(sandbox.conversationHistory[0].content.includes('ready'));
    mode = 'existing';
    await button.click();
    assert.strictEqual(calls.length, 3);
    assert.ok(card.status.textContent.includes('already exists'));
    mode = 'cancel';
    await button.click();
    assert.ok(card.status.textContent.includes('cancelled'));
    assert.strictEqual(button.disabled, false);
});

test('generated file saving waits for permission and reports write success or failure', async () => {
    const item = { children: [], isConnected: true, appendChild(child) { this.children.push(child); } };
    const calls = [];
    let fail = false;
    const sandbox = load(slice(artifactsSrc, 'function validFolderName', 'function addArtifactDownload'), {
        document: { createElement: () => ({
            dataset: {}, setAttribute() {}, addEventListener(type, fn) { this[type] = fn; }
        }) },
        window: { showSaveFilePicker: async () => ({
            name: 'result.txt', createWritable: async () => ({
                write: async blob => { calls.push(blob); if (fail) throw new Error('disk full'); },
                close: async () => calls.push('closed'),
                abort: async () => calls.push('aborted')
            })
        }) },
        conversationHistory: [], nextFileActionId: 0, console: { error() {} }
    });
    const blob = { content: 'hello' };
    sandbox.addArtifactSaveButton(item, { blob }, 'result.txt');
    assert.deepStrictEqual(calls, []);
    await item.children[0].click();
    assert.deepStrictEqual(calls, [blob, 'closed']);
    assert.ok(item.children[1].textContent.includes('Saved'));
    fail = true;
    await item.children[0].click();
    assert.strictEqual(calls[calls.length - 1], 'aborted');
    assert.ok(item.children[1].textContent.includes('disk full'));
    assert.strictEqual(item.children[0].disabled, false);
});

test('mobile file action buttons forward to the matching original action', () => {
    const mobileSource = read('nova_page_mobile_call.js');
    let handler;
    let clicks = 0;
    load(slice(mobileSource, '        if (transcriptMsgs && srcMsgs) {', '        if (mobileMessageInput && mobileSendBtn) {'), {
        transcriptMsgs: { addEventListener: (_event, fn) => { handler = fn; } },
        srcMsgs: { querySelector: selector => selector === '[data-file-action-id="5"]' ? { click: () => clicks++ } : null }
    });
    const click = id => handler({ target: { closest: () => ({ getAttribute: () => id }) } });
    click('5');
    click('6');
    click('5"]');
    assert.strictEqual(clicks, 1);
});

test('folder chat asks for the name and offers a permission-based action', () => {
    const flow = read('nova_conversation_flow.js');
    const messages = [], history = [], offered = [];
    const input = { value: 'make a folder in the downloads directory', style: {} };
    const fileActions = load(slice(artifactsSrc, 'function validFolderName', 'function recordFileActionOutcome'));
    const sandbox = load(slice(flow, 'var pendingLocalFileAction', 'const SUGGESTION_STOP_WORDS'), {
        window: { showDirectoryPicker() {} },
        document: { getElementById: () => input },
        console: { log() {}, warn() {}, error() {} },
        currentPersonality: 'Nova', isResponseInFlight: false, activeResponseRunId: 0,
        groupChatEnabled: false, conversationHistory: history,
        isModeQuestion: () => false, updateContinuationButtonState() {},
        getExplicitGroupMessageTarget: () => null, getModeChangeAssistant: () => 'nova',
        handleReminderRequest: () => false, parseLocalFileAction: fileActions.parseLocalFileAction, validFolderName: fileActions.validFolderName,
        addMessage: (text, sender) => messages.push({ text, sender }),
        offerLocalFileAction: action => offered.push(action)
    });
    sandbox.processUserMessage(input.value);
    assert.strictEqual(offered.length, 0);
    assert.strictEqual(messages[0].sender, 'user');
    assert.match(messages[1].text, /name the folder/i);
    assert.strictEqual(history.length, 2);
    assert.strictEqual(input.value, '');
    sandbox.processUserMessage('Projects');
    assert.strictEqual(offered[0].name, 'Projects');
    assert.strictEqual(offered[0].startIn, 'downloads');
    assert.strictEqual(offered[0].type, 'create');
    assert.strictEqual(sandbox.isResponseInFlight, false);
});

test('file actions distinguish commands from questions and validate names', () => {
    const actions = load(slice(artifactsSrc, 'function validFolderName', 'function recordFileActionOutcome'));
    const parse = actions.parseLocalFileAction;
    assert.strictEqual(parse('How do I make a folder in Downloads?'), null);
    assert.strictEqual(parse('make a video file about the moon'), null);
    assert.strictEqual(parse('make a folder in the downloads directory').missing, 'name');
    assert.strictEqual(parse('make a folder in my Downloads').startIn, 'downloads');
    assert.strictEqual(parse('create a folder named Projects in Downloads').name, 'Projects');
    assert.strictEqual(parse('create folder Projects').name, 'Projects');
    assert.strictEqual(parse('make Research folder').name, 'Research');
    const located = parse('create a folder named Projects in C:\\Users\\Synthetic\\Documents');
    assert.strictEqual(located.name, 'Projects');
    assert.strictEqual(located.startIn, 'documents');
    assert.strictEqual(located.locationHint, 'C:\\Users\\Synthetic\\Documents');
    assert.strictEqual(parse('create a word file named plan').name, 'plan.docx');
    assert.strictEqual(parse('make a docx file called report.docx in Downloads').startIn, 'downloads');
    assert.strictEqual(parse('rename file old.txt to new.txt').type, 'rename');
    assert.strictEqual(parse('move file old.txt to folder Archive').type, 'move');
    assert.strictEqual(parse('delete folder Archive').type, 'delete');
    assert.strictEqual(parse('create a folder named ../secrets').type, 'invalid');
    assert.strictEqual(parse('create a folder named Projects in Documents').type, 'invalid');
    assert.strictEqual(parse('delete folder Projects and folder Archive').type, 'invalid');
    assert.strictEqual(parse('organize my files in Downloads').type, 'unsupported');
});

test('file actions require confirmation and report actual filesystem outcomes', async () => {
    const actions = load(slice(artifactsSrc, 'function validFolderName', 'function recordFileActionOutcome'));
    const missing = () => Object.assign(new Error('missing'), { name: 'NotFoundError' });
    const files = new Map(), directories = new Map();
    const parent = {
        name: 'Downloads',
        async getFileHandle(name, options) {
            if (directories.has(name)) throw Object.assign(new Error('directory'), { name: 'TypeMismatchError' });
            if (!files.has(name)) {
                if (!options?.create) throw missing();
                files.set(name, { name });
            }
            return files.get(name);
        },
        async getDirectoryHandle(name, options) {
            if (files.has(name)) throw Object.assign(new Error('file'), { name: 'TypeMismatchError' });
            if (!directories.has(name)) {
                if (!options?.create) throw missing();
                directories.set(name, { name });
            }
            return directories.get(name);
        },
        async removeEntry(name, options) {
            assert.strictEqual(options.recursive, false);
            if (name === 'Full') throw Object.assign(new Error('not empty'), { name: 'InvalidModificationError' });
            files.delete(name); directories.delete(name);
        }
    };
    const run = (action, confirmation = true) => actions.performLocalFileAction(parent, action, () => confirmation);
    assert.match(await run({ type: 'create', kind: 'directory', name: 'Projects' }), /Folder "Projects" is ready/);
    assert.match(await run({ type: 'create', kind: 'directory', name: 'Projects' }), /already exists/);
    assert.match(await run({ type: 'create', kind: 'file', name: 'demo.txt' }), /File "demo.txt" is ready/);
    const docxBlob = { type: 'docx' };
    const originalDocxFactory = actions.createDocumentArtifact;
    actions.createDocumentArtifact = (format, title, content) => {
        assert.strictEqual(format, 'docx');
        assert.strictEqual(title, 'report');
        assert.strictEqual(content, '');
        return { blob: docxBlob };
    };
    let docxWritten = false;
    files.set('report.docx', {
        name: 'report.docx',
        async createWritable() {
            return {
                async write(blob) { assert.strictEqual(blob, docxBlob); docxWritten = true; },
                async close() {},
                async abort() {}
            };
        }
    });
    assert.match(await run({ type: 'create', kind: 'file', name: 'report.docx' }), /already exists/);
    files.delete('report.docx');
    const originalGetFileHandle = parent.getFileHandle;
    parent.getFileHandle = async (name, options) => {
        const handle = await originalGetFileHandle(name, options);
        if (name === 'report.docx' && options?.create) {
            handle.createWritable = async () => ({
                async write(blob) { assert.strictEqual(blob, docxBlob); docxWritten = true; },
                async close() {},
                async abort() {}
            });
        }
        return handle;
    };
    assert.match(await run({ type: 'create', kind: 'file', name: 'report.docx' }), /File "report\.docx" is ready/);
    assert.strictEqual(docxWritten, true);
    parent.getFileHandle = originalGetFileHandle;
    actions.createDocumentArtifact = originalDocxFactory;
    assert.match(await run({ type: 'delete', kind: 'file', name: 'demo.txt' }, false), /cancelled/);
    assert.ok(files.has('demo.txt'));
    assert.match(await run({ type: 'delete', kind: 'file', name: 'demo.txt' }), /Deleted/);
    directories.set('Full', { name: 'Full' });
    await assert.rejects(run({ type: 'delete', kind: 'directory', name: 'Full' }), /not empty/);
    files.set('old.txt', { name: 'old.txt' });
    await assert.rejects(run({ type: 'rename', kind: 'file', name: 'old.txt', destinationName: 'new.txt' }), /does not support/);
    let moved = 0;
    files.get('old.txt').move = async (target, name) => { moved++; assert.strictEqual(target, parent); assert.strictEqual(name, 'new.txt'); };
    assert.match(await run({ type: 'rename', kind: 'file', name: 'old.txt', destinationName: 'new.txt' }, false), /cancelled/);
    assert.strictEqual(moved, 0);
    files.set('new.txt', {});
    await assert.rejects(run({ type: 'rename', kind: 'file', name: 'old.txt', destinationName: 'new.txt' }), /already exists/);
    files.delete('new.txt');
    assert.match(await run({ type: 'rename', kind: 'file', name: 'old.txt', destinationName: 'new.txt' }), /Renamed/);
    assert.strictEqual(moved, 1);
});

test('file action picker opens only on user click and reports its actual location', async () => {
    const cards = [];
    const chat = { appendChild: card => cards.push(card), scrollHeight: 0 };
    const createElement = () => ({
        children: [], dataset: {}, isConnected: true, disabled: false, textContent: '',
        setAttribute() {}, appendChild(child) { this.children.push(child); },
        addEventListener(type, fn) { this[type] = fn; }
    });
    let options, calls = 0;
    const parent = {
        name: 'Selected folder',
        async getDirectoryHandle(name, settings) {
            calls++;
            if (!settings) throw Object.assign(new Error('missing'), { name: 'NotFoundError' });
            return { name };
        }
    };
    const sandbox = load(slice(artifactsSrc, 'function validFolderName', 'function addArtifactDownload'), {
        document: { getElementById: () => chat, createElement },
        window: { showDirectoryPicker: async opts => { options = opts; return parent; }, confirm: () => true },
        conversationHistory: [], nextFileActionId: 0
    });
    sandbox.offerLocalFileAction({ type: 'create', kind: 'directory', name: 'Projects', startIn: 'downloads' });
    assert.strictEqual(calls, 0);
    const card = cards[0];
    assert.match(card.children[1].textContent, /Choose your Downloads/);
    await card.children[2].click();
    assert.strictEqual(options.startIn, 'downloads');
    assert.strictEqual(options.mode, 'readwrite');
    assert.match(card.children[1].textContent, /ready in "Selected folder"/);
    assert.match(sandbox.conversationHistory[0].content, /Selected folder/);
    assert.strictEqual(card.children[2].disabled, true);
    sandbox.offerLocalFileAction({
        type: 'create', kind: 'directory', name: 'Plans',
        startIn: 'documents', locationHint: 'C:\\Users\\Synthetic\\Documents'
    });
    const locatedCard = cards[1];
    assert.match(locatedCard.children[1].textContent, /C:\\Users\\Synthetic\\Documents/);
    await locatedCard.children[2].click();
    assert.strictEqual(options.startIn, 'documents');
});

test('detectRequestedArtifactFormats recognizes image requests', () => {
    ['Nova, generate an image', 'one of the sun', 'draw a bumblebee picture', 'show me a picture of the moon']
        .forEach(text => assert.ok(artifacts.detectRequestedArtifactFormats(text).includes('png'), text));
    assert.ok(artifacts.detectRequestedArtifactFormats('show me a visual example of an inverted pendulum').includes('png'));
});

test('video creation is distinguished from searching for existing videos', () => {
    ['nova create a short video', 'make a short vid', 'generate an MP4 of the moon'].forEach(text =>
        assert.deepStrictEqual([...artifacts.detectRequestedArtifactFormats(text)], ['mp4']));
    assert.deepStrictEqual([...artifacts.detectRequestedArtifactFormats('find useful videos about pendulums')], []);
    assert.deepStrictEqual([...artifacts.detectRequestedArtifactFormats('make a downloadable video')], ['mp4']);
});

test('video clarification uses the answer without triggering unrelated follow-ups', () => {
    const history = [
        { sender: 'user', text: 'make a short vid' },
        { sender: 'Nova', text: 'What theme or focus would you like?' },
        { sender: 'user', text: 'something funny' },
        { sender: 'Nova', text: 'I will prepare that.' }
    ];
    assert.strictEqual(artifacts.resolveVideoArtifactRequest(history[0].text, history[1].text, history.slice(0, 2)), null);
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('something funny', history[3].text, history),
        'make a short vid\n\nVideo idea: something funny');
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('something funny', 'What scene would you like?', history), null);
    for (const text of ['cancel', 'what is the weather?', 'tell me a joke', 'thanks']) {
        const turns = history.slice(0, 2).concat([{ sender: 'user', text }, { sender: 'Nova', text: 'Certainly.' }]);
        assert.strictEqual(artifacts.resolveVideoArtifactRequest(text, 'Certainly.', turns), null);
    }
    const unrelated = [{ sender: 'user', text: 'hello' }, history[1], history[2], history[3]];
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('something funny', history[3].text, unrelated), null);
});

test('longer follow-up uses a recent successful video without losing its subject', () => {
    const original = 'nova, generate a short funny video';
    const history = [
        { sender: 'user', text: original, videoArtifact: { prompt: original, numFrames: 81 } },
        { sender: 'Nova', text: 'I will attempt the video.' },
        { sender: 'user', text: 'a longer one' }
    ];
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('a longer one', '', history), `${original}\n\nNew video duration request: a longer one (10 seconds)`);
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('a longer one', '', history.map(({videoArtifact, ...item}) => item)), null);
    history[0].videoArtifact.numFrames = 161;
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('a longer one', '', history), `${original}\n\nNew video duration request: a longer one (20 seconds)`);
    history[0].videoArtifact.numFrames = 81;
    history.splice(2, 0, { sender: 'user', text: 'tell me a joke' }, { sender: 'Nova', text: 'Sure.' });
    assert.strictEqual(artifacts.resolveVideoArtifactRequest('a longer one', '', history), `${original}\n\nNew video duration request: a longer one (10 seconds)`);
});

test('longer videos submit 161 frames without changing the default short video', async () => {
    for (const [prompt, frames] of [['make a funny video', 81], ['make a longer video', 161], ['make a 10-second video', 161]]) {
        const calls = [];
        const sandbox = load(videoGeneratorSrc, {
            URL, sessionStorage: { getItem: () => 'test-key' }, setTimeout: fn => fn(),
            fetch: async (_url, options) => {
                const body = JSON.parse(options.body);
                calls.push(body);
                const payload = body.action === 'create' ? { request_id: '764cabcf-b745-4b3e-ae38-1200304cf45b' }
                    : body.action === 'status' ? { status: 'COMPLETED' } : { video: { url: 'https://storage.example/video.mp4' } };
                return { ok: true, json: async () => payload };
            }
        });
        const result = await sandbox.generateVideo(prompt, { querySelector: () => ({}) });
        assert.strictEqual(calls[0].num_frames, frames);
        assert.strictEqual(result.numFrames, frames);
    }
});

test('natural duration requests and follow-ups keep the requested length', () => {
    for (const [text, expected] of [
        ['generate a 20 second video about earth', 20],
        ['make it twenty seconds long', 20],
        ['generate one thats 10 seconds actually', 10],
        ['thats only 5 seconds, make it 20', 20],
        ['make a video lasting half a minute', 30],
        ['make it longer', 10]
    ]) assert.strictEqual(artifacts.videoDurationRequest(text), expected, text);
    const history = [
        { sender: 'user', text: 'generate a 10 second video about earth', videoArtifact: { prompt: 'generate a 10 second video about earth', numFrames: 161 } },
        { sender: 'Nova', text: 'Done.' },
        { sender: 'user', text: 'thats a great vid there' },
        { sender: 'Nova', text: 'Thank you.' },
        { sender: 'user', text: 'make one thats 20 seconds' }
    ];
    const resolved = artifacts.resolveVideoArtifactRequest(history[4].text, '', history);
    assert.ok(resolved.includes('about earth'));
    assert.strictEqual(artifacts.videoDurationRequest(resolved), 20);
});

test('20-second requests submit once to the long model after confirmation and poll that model', async () => {
    const calls = [];
    const confirms = [];
    const sandbox = load(videoGeneratorSrc, {
        URL, window: { confirm: message => { confirms.push(message); return true; } },
        sessionStorage: { getItem: () => 'test-key' }, setTimeout: fn => fn(),
        fetch: async (_url, options) => {
            const body = JSON.parse(options.body); calls.push(body);
            return { ok: true, json: async () => body.action === 'create'
                ? { request_id: '764cabcf-b745-4b3e-ae38-1200304cf45b' }
                : body.action === 'status' ? { status: 'COMPLETED' } : { video: { url: 'https://storage.example/v.mp4' } } };
        }
    });
    const result = await sandbox.generateVideo('generate a 20 second video about earth', { querySelector: () => ({}) });
    assert.strictEqual(result.duration, 20);
    assert.strictEqual(calls[0].duration, 20);
    assert.deepStrictEqual(calls.map(call => call.model), ['ltx', 'ltx', 'ltx']);
    assert.ok(confirms[0].includes('$1.20'));
});

test('unsupported and declined durations do not submit a provider request', async () => {
    for (const [prompt, confirm] of [['make a 30 second video', true], ['make a 15 second video', true], ['make a 20 second video', false]]) {
        let calls = 0;
        const sandbox = load(videoGeneratorSrc, {
            window: { confirm: () => confirm }, sessionStorage: { getItem: () => 'test-key' },
            fetch: async () => { calls++; }
        });
        await assert.rejects(sandbox.generateVideo(prompt, {}), /no job was submitted/i);
        assert.strictEqual(calls, 0);
    }
});

test('download reports measured duration and warns when provider returns a short clip', () => {
    const listeners = {};
    const status = {};
    const video = { duration: 5.1, addEventListener: (name, fn) => { listeners[name] = fn; } };
    const item = { querySelector: selector => selector === 'video' ? video : status };
    const list = { appendChild() {} };
    const card = { querySelector: () => list, setAttribute: (name, value) => { card[name] = value; } };
    const sandbox = load(slice(artifactsSrc, 'function addArtifactDownload', 'async function generateVideo'), {
        document: { createElement: () => item }, xmlEscape: value => value, addArtifactSaveButton() {}
    });
    sandbox.addArtifactDownload(card, { url: 'https://storage.example/v.mp4', extension: 'mp4', duration: 20 }, 'earth.mp4');
    listeners.loadedmetadata();
    assert.ok(status.textContent.includes('5.1s (requested 20s)'));
    assert.ok(status.textContent.includes('different duration'));
    assert.strictEqual(card.role, 'alert');
});

test('descriptive video requests expand the tone while respecting specific prompts', async () => {
    const expectations = [
        ['generate a funny video', 'visual gag', 'Suggested scene: '],
        ['nova, generate a short funny video', 'visual gag', 'Suggested scene: '],
        ['generate a funny video not just someone laughing', 'visual gag', 'Suggested scene: '],
        ["create a short video that's funny", 'visual gag', 'Suggested scene: '],
        ['make a short vid\n\nVideo idea: something funny', 'visual gag', 'Suggested scene: '],
        ['make a scary video', 'suspense', 'Suggested scene: In a dim hallway'],
        ['make an epic video', 'scale and dramatic momentum', 'Suggested scene: A lone traveler'],
        ['make a chaotic video', 'escalating chaos', 'Suggested scene: A gust'],
        ['make a sad video', 'poignant visual moment', 'Suggested scene: A small paper boat'],
        ['make a wholesome video', 'kind action', 'Suggested scene: A small robot'],
        ['make a funny video of a cat wearing a red hat, no robots', 'visual gag', null],
        ['make a funny video of a person laughing and smiling', 'visual gag', null],
        ['make a funny video not just someone laughing, no robots', 'visual gag', null],
        ['make a video of a cat that is not scary', null, null],
        ['create a short video of a moon', null, null]
    ];
    for (const [prompt, direction, scene] of expectations) {
        const calls = [];
        const sandbox = load(videoGeneratorSrc, {
            URL, sessionStorage: { getItem: () => 'test-key' }, setTimeout: fn => fn(),
            fetch: async (_url, options) => {
                const body = JSON.parse(options.body);
                calls.push(body);
                const payload = body.action === 'create' ? { request_id: '764cabcf-b745-4b3e-ae38-1200304cf45b' }
                    : body.action === 'status' ? { status: 'COMPLETED' } : { video: { url: 'https://storage.example/video.mp4' } };
                return { ok: true, json: async () => payload };
            }
        });
        await sandbox.generateVideo(prompt, { querySelector: () => ({}) });
        const sent = calls[0].prompt;
        assert.ok(sent.startsWith(prompt), prompt);
        assert.strictEqual(direction ? sent.includes(direction) : sent.includes('Creative direction:'), !!direction, prompt);
        assert.strictEqual(sent.includes('Suggested scene:'), !!scene, prompt);
        if (scene) assert.ok(sent.includes(scene), prompt);
        if (direction === 'visual gag') {
            assert.ok(sent.includes('Do not rely on laughter, smiling or reactions alone'));
            assert.ok(sent.includes('retain any expressions the user explicitly requests'));
        }
        assert.ok(sent.length <= 12000);
    }
});

test('video prompt rejects requests too long to preserve along with the creative direction', async () => {
    let called = false;
    const sandbox = load(videoGeneratorSrc, {
        sessionStorage: { getItem: () => 'test-key' },
        fetch: async () => { called = true; throw new Error('unexpected submission'); }
    });
    await assert.rejects(sandbox.generateVideo(`make a funny video ${'x'.repeat(11990)} do not use robots`, {}),
        /too long to include its creative direction/);
    assert.strictEqual(called, false);
});

test('artifact deduplication is scoped to the user turn, not the chat position', async () => {
    const history = [{ sender: 'user', text: 'make a funny video' }, { sender: 'Nova', text: 'Starting.' }];
    const cards = [];
    const sandbox = load(artifactsSrc, {
        chatHistory: history,
        document: { getElementById: () => ({ appendChild: card => cards.push(card), scrollHeight: 0 }),
            createElement: () => ({ setAttribute() {} }) },
        showNotification() {}
    });
    sandbox.mockVideo = () => new Promise(() => {});
    vm.runInContext('generateVideo = mockVideo;', sandbox);
    sandbox.window.maybeCreateRequestedArtifact('make a funny video', 'Starting.');
    sandbox.window.maybeCreateRequestedArtifact('make a funny video', 'Starting.');
    assert.strictEqual(cards.length, 1);
    sandbox.chatHistory = [{ sender: 'user', text: 'make a funny video' }, { sender: 'Nova', text: 'Starting.' }];
    sandbox.window.maybeCreateRequestedArtifact('make a funny video', 'Starting.');
    assert.strictEqual(cards.length, 2);
});

test('completed video enables a single contextual longer follow-up after chat failure', async () => {
    const original = 'nova, generate a short funny video';
    const history = [{ sender: 'user', text: original }, { sender: 'Nova', text: 'Starting.' }];
    const prompts = [];
    const sandbox = load(artifactsSrc, {
        chatHistory: history,
        document: { getElementById: () => ({ appendChild() {}, scrollHeight: 0 }),
            createElement: () => ({ setAttribute() {} }) },
        showNotification() {}
    });
    sandbox.mockVideo = async prompt => {
        prompts.push(prompt);
        return { url: 'https://storage.example/video.mp4', extension: 'mp4', numFrames: prompt.includes('longer') ? 161 : 81 };
    };
    vm.runInContext('generateVideo = mockVideo; addArtifactDownload = () => {};', sandbox);
    sandbox.window.maybeCreateRequestedArtifact(original, 'Starting.');
    await new Promise(resolve => setImmediate(resolve));
    assert.strictEqual(history[0].videoArtifact.numFrames, 81);
    history.push({ sender: 'user', text: 'a longer one' }, { sender: 'Nova', text: 'Starting.' });
    sandbox.window.maybeCreateRequestedArtifact('a longer one', 'Starting.');
    sandbox.window.maybeCreateRequestedArtifact('a longer one', 'Starting.');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepStrictEqual(prompts, [original, `${original}\n\nNew video duration request: a longer one (10 seconds)`]);
    assert.strictEqual(history[2].videoArtifact.numFrames, 161);
});

test('video clarification starts one job and immediately shows a generating status', async () => {
    const cards = [];
    const requests = [];
    const chat = { appendChild: card => cards.push(card), scrollHeight: 1 };
    const history = [
        { sender: 'user', text: 'make a short vid' },
        { sender: 'Nova', text: 'What theme would you like?' },
        { sender: 'user', text: 'something funny' },
        { sender: 'Nova', text: 'One moment.' }
    ];
    const sandbox = load(artifactsSrc, {
        chatHistory: history,
        document: {
            getElementById: () => chat,
            createElement: () => ({ setAttribute() {}, querySelector: () => ({}) })
        },
        sessionStorage: { getItem: () => 'test-key' },
        fetch: (_url, options) => {
            requests.push(JSON.parse(options.body));
            return new Promise(() => {});
        }
    });
    sandbox.window.maybeCreateRequestedArtifact('something funny', 'One moment.');
    sandbox.window.maybeCreateRequestedArtifact('something funny', 'One moment.');
    assert.strictEqual(cards.length, 1);
    assert.ok(cards[0].innerHTML.includes('Generating video'));
    assert.ok(cards[0].innerHTML.includes('several minutes'));
    assert.strictEqual(requests.length, 1);
    assert.ok(requests[0].prompt.startsWith('make a short vid\n\nVideo idea: something funny'));
    assert.ok(requests[0].prompt.includes('visual gag'));
});

test('video-only requests can start when the chat proxy is out of credits', async () => {
    const source = read('nova_runtime_ai.js');
    const messages = [];
    const requests = [];
    const history = [{ sender: 'user', text: 'nova, generate a short funny video' }];
    const sandbox = load(slice(source, 'function isAreYouUpCheck', 'async function _retryWithJinaFallback'), {
        chatHistory: history,
        conversationHistory: [],
        detectRequestedArtifactFormats: artifacts.detectRequestedArtifactFormats,
        resolveVideoArtifactRequest: artifacts.resolveVideoArtifactRequest,
        getSlyTriggeredReply: () => null,
        isAvonIdentityRequest: () => false,
        isCurrentTimeRequest: () => false,
        isPromptLimitErrorMessage: () => false,
        OPENROUTER_API_KEY: '', OPENAI_API_KEY: '',
        generateViaServerProxy: async () => { throw new Error('429 insufficient_quota'); },
        removeThinkingIndicator() {},
        addMessage: (text, sender) => { messages.push(text); history.push({ text, sender }); }
    });
    sandbox.window.maybeCreateRequestedArtifact = (text, reply) => requests.push({ text, reply });
    await sandbox.generateAIResponse(history[0].text, 'Nova', { assistant: 'nova' });
    assert.strictEqual(requests.length, 1);
    assert.strictEqual(requests[0].text, history[0].text);
    assert.ok(messages[0].includes('chat service is unavailable'));
    assert.strictEqual(sandbox.conversationHistory.length, 1);
});

test('proxy errors report their real cause and restore mobile listening after speech', async () => {
    const messages = [];
    const spoken = [];
    let restores = 0;
    let failure = new Error('Server proxy error (503): {"error":"No AI API key configured on server."}');
    const sandbox = load(slice(read('nova_runtime_ai.js'), 'function isAreYouUpCheck', 'async function _retryWithJinaFallback'), {
        OPENROUTER_API_KEY: '', OPENAI_API_KEY: '',
        getSlyTriggeredReply: () => null,
        isAvonIdentityRequest: () => false,
        isCurrentTimeRequest: () => false,
        isPromptLimitErrorMessage: () => false,
        generateViaServerProxy: async () => { throw failure; },
        removeThinkingIndicator() {},
        addMessage: (text, sender) => messages.push({ text, sender }),
        speakAssistantResponse: (text, sender, callback) => spoken.push({ text, sender, callback })
    });
    sandbox.window.speakText = () => {};
    sandbox.window.isWakeWordSession = true;
    sandbox.window.restoreWakeListeningAfterResponse = () => { restores++; };
    await sandbox.generateAIResponse('hello', 'Nova', { assistant: 'other' });
    assert.ok(messages[0].text.includes('No AI API key is configured'));
    assert.strictEqual(messages[0].sender, 'Avon');
    spoken[0].callback();
    assert.strictEqual(restores, 1);

    failure = new Error('Could not retrieve source pages to verify this answer. Please try again.');
    await sandbox.generateAIResponse('hello', 'Nova');
    assert.ok(messages[1].text.includes('Source search is unavailable'));

    failure = new Error('Server proxy error (503): service overloaded');
    await sandbox.generateAIResponse('hello', 'Nova');
    assert.ok(messages[2].text.includes('service overloaded'));
    assert.ok(!messages[2].text.includes('API key is configured'));
});

test('chat failure video fallback excludes searches, mixed formats, and proactive requests', () => {
    const source = read('nova_runtime_ai.js');
    const requests = [];
    const sandbox = load(slice(source, 'function tryVideoAfterChatFailure', '// Enhanced AI integration'), {
        chatHistory: [], conversationHistory: [],
        detectRequestedArtifactFormats: artifacts.detectRequestedArtifactFormats,
        resolveVideoArtifactRequest: artifacts.resolveVideoArtifactRequest,
        removeThinkingIndicator() {},
        addMessage() {}
    });
    sandbox.window.maybeCreateRequestedArtifact = (...args) => requests.push(args);
    for (const text of ['find videos about cats', 'make a video and a pdf']) {
        assert.strictEqual(sandbox.tryVideoAfterChatFailure(text, 'Nova', 'Nova', {}), false);
    }
    assert.strictEqual(sandbox.tryVideoAfterChatFailure('make a video', 'Nova', 'Nova', { proactiveEvaluation: true }), false);
    assert.strictEqual(requests.length, 0);
    sandbox.chatHistory.push(
        { sender: 'user', text: 'make a video' },
        { sender: 'Avon', text: 'What theme would you like?' },
        { sender: 'user', text: 'something funny' }
    );
    assert.strictEqual(sandbox.tryVideoAfterChatFailure('something funny', 'Nova', 'Avon', {}), true);
    assert.strictEqual(requests.length, 1);
});

test('video generation submits, polls, and returns a playable provider URL', async () => {
    const calls = [];
    const id = '764cabcf-b745-4b3e-ae38-1200304cf45b';
    const sandbox = load(videoGeneratorSrc, {
        URL, sessionStorage: { getItem: () => 'test-key' },
        setTimeout: fn => fn(),
        fetch: async (_url, options) => {
            const body = JSON.parse(options.body);
            calls.push(body);
            const payload = body.action === 'create' ? { request_id: id }
                : body.action === 'status' ? { status: calls.length === 2 ? 'IN_QUEUE' : 'COMPLETED' }
                : { video: { url: 'https://storage.example/video.mp4' } };
            return { ok: true, json: async () => payload };
        }
    });
    const label = {};
    const result = await sandbox.generateVideo('create a short video of a moon', { querySelector: () => label });
    assert.strictEqual(result.url, 'https://storage.example/video.mp4');
    assert.deepStrictEqual(calls.map(call => call.action), ['create', 'status', 'status', 'result']);
    assert.strictEqual(calls[0].prompt, 'create a short video of a moon');
});

test('video generation reports missing keys and provider failures', async () => {
    const missing = load(videoGeneratorSrc, {
        sessionStorage: { getItem: () => null }
    });
    await assert.rejects(missing.generateVideo('create a video', {}), /fal.ai video API key/);
    const failing = load(videoGeneratorSrc, {
        sessionStorage: { getItem: () => 'test-key' },
        fetch: async () => ({ ok: false, status: 402, json: async () => ({ error: 'No credits' }) })
    });
    await assert.rejects(failing.generateVideo('create a video', {}), /No credits/);
});

test('ambiguous video submissions warn before retrying', async () => {
    for (const fetch of [
        async () => { throw new TypeError('network failure'); },
        async () => ({ ok: true, status: 200, json: async () => ({}) })
    ]) {
        const sandbox = load(videoGeneratorSrc, {
            sessionStorage: { getItem: () => 'test-key' }, fetch
        });
        await assert.rejects(sandbox.generateVideo('create a video', {}), /check fal\.ai before retrying/i);
    }
});

test('video errors retain the job ID after submission', async () => {
    const id = '764cabcf-b745-4b3e-ae38-1200304cf45b';
    const label = {};
    const sandbox = load(videoGeneratorSrc, {
        URL, sessionStorage: { getItem: () => 'test-key' }, setTimeout: fn => fn(),
        fetch: async (_url, options) => {
            const action = JSON.parse(options.body).action;
            return { ok: true, json: async () => action === 'create' ? { request_id: id }
                : action === 'status' ? { status: 'COMPLETED' } : {} };
        }
    });
    await assert.rejects(sandbox.generateVideo('create a video', { querySelector: () => label }),
        error => error.message.includes(id) && /check fal\.ai/i.test(error.message));
    assert.ok(label.textContent.includes(id));
});

test('video generation reports empty and non-JSON endpoint failures with their HTTP status', async () => {
    for (const status of [404, 405, 500, 200]) {
        const sandbox = load(videoGeneratorSrc, {
            sessionStorage: { getItem: () => 'test-key' },
            fetch: async () => ({
                ok: status === 200,
                status,
                json: async () => { throw new SyntaxError('Unexpected end of JSON input'); }
            }),
            SyntaxError
        });
        await assert.rejects(sandbox.generateVideo('create a video', {}), error => {
            assert.ok(error.message.includes(`HTTP ${status}`));
            if (status === 404 || status === 405) assert.ok(error.message.includes('restart the AI5 dev server'));
            else assert.ok(error.message.includes('check fal.ai before retrying'));
            return true;
        });
    }
});

test('video generation settings and creation intent are available across AI5 pages', () => {
    ['AI_v5_nova.html', 'AI_v5_JARVIS.html', 'AI_v5_JARVIS_CLEAN.html'].forEach(page => {
        const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
        assert.ok(html.includes('id="falVideoApiKey"'), page);
        const artifactScript = html.indexOf('<script src="../scripts/nova_runtime_artifacts.js');
        assert.ok(artifactScript >= 0 && artifactScript < html.indexOf('<script src="../scripts/nova_runtime_ai.js'),
            `${page}: artifact generation must load before the AI runtime`);
        const apiStyle = id => html.match(new RegExp(`<input[^>]*id="${id}"[^>]*style="([^"]+)"`))?.[1];
        assert.ok(apiStyle('falVideoApiKey'), `${page}: video key input has styling`);
        assert.strictEqual(apiStyle('falVideoApiKey'), apiStyle('openaiApiKey'), `${page}: video key matches other API inputs`);
    });
    const sources = `${slice(read('nova_runtime_ai.js'), 'const _WEB_URL_RE', 'function prepareOpenAIMessages')}`;
    const tools = load(sources, { detectRequestedArtifactFormats: artifacts.detectRequestedArtifactFormats, persistentMaterial: [] });
    assert.strictEqual(tools._resolveWebIntent('make a downloadable video tutorial'), null);
    assert.strictEqual(tools._resolveWebIntent('find videos about sunsets').type, 'search');
});

test('detectRequestedArtifactFormats handles documents and ignores normal chat', () => {
    assert.deepStrictEqual([...artifacts.detectRequestedArtifactFormats('make a pdf of this')], ['pdf']);
    ['how are you', 'what is the weather', 'tell me about the sun'].forEach(text =>
        assert.deepStrictEqual([...artifacts.detectRequestedArtifactFormats(text)], [], text));
});

test('normalizeImageReply replaces refusals only for image requests', () => {
    assert.strictEqual(artifacts.normalizeImageReply('one of the sun', "I'm afraid generating images isn't within my current capabilities."),
        'Right away. Generating your image now.');
    const good = 'Absolutely, here it is.';
    assert.strictEqual(artifacts.normalizeImageReply('one of the sun', good), good);
    const refusal = "I can't generate images of that.";
    assert.strictEqual(artifacts.normalizeImageReply('what is the sun', refusal), refusal);
});

// ---------- "You up?" check and task offers ----------
const aiSrc = read('nova_runtime_ai.js');
const ai = load(slice(aiSrc, 'function isAreYouUpCheck', '// Enhanced AI integration'));
const webTools = load(`${slice(aiSrc, 'const _WEB_URL_RE', 'function prepareOpenAIMessages')}\n${slice(aiSrc, 'function buildWebTaskMessage', 'function extractResponseText')}`, {
    persistentMaterial: [],
    shortResponseModeEnabled: false,
    URL
});
const mainSrc = read('nova_main.js');

test('isAreYouUpCheck matches the greeting forms only', () => {
    ['Nova you up?', 'Avon, you up', 'hey nova are you up?', 'you up?', 'A.V.O.N., are you up'].forEach(text =>
        assert.strictEqual(ai.isAreYouUpCheck(text), true, text));
    ['what is up', 'Nova, are you up for a story', 'you upgrade it', 'hello'].forEach(text =>
        assert.strictEqual(ai.isAreYouUpCheck(text), false, text));
});

test('prompt carries task-offer and you-up guidance and the reply is not hardcoded', () => {
    assert.ok(aiSrc.includes('const solutionOfferNote'));
    assert.ok(aiSrc.includes('Never claim an action succeeded without app confirmation'));
    assert.ok(aiSrc.includes('options.youUpCheck'));
    assert.ok(!aiSrc.includes("'For you sir, always.'"), 'reply must come from the model, not a fixed string');
});

test('web answers reject invented or missing citations instead of attaching unrelated sources', () => {
    const sources = [
        { title: 'Evidence', url: 'https://example.org/study' },
        { title: 'Further reading', url: 'https://example.org/more' }
    ];
    const valid = webTools._ensureWebSourcesInReply('Result [Evidence](https://example.org/study)', sources, true);
    assert.ok(valid.includes('Where to get more'));
    assert.ok(valid.includes('[Further reading](https://example.org/more)'));
    for (const reply of [
        'An unsupported claim.',
        'An unsupported claim.\n\n**Sources & References**\n[Evidence](https://example.org/study)',
        'A claim [Invented](https://example.org/fake)',
        'A claim [Evidence](https://example.org/study) [1]'
    ]) {
        assert.ok(webTools._ensureWebSourcesInReply(reply, sources, true).includes('could not produce'), reply);
    }
    assert.strictEqual(webTools._ensureWebSourcesInReply('Hello!', [], false), 'Hello!');
});

test('web research uses fetched pages, not search snippets or unrelated outbound links', async () => {
    const sandbox = load(slice(aiSrc, 'const _WEB_URL_RE', 'function prepareOpenAIMessages'), {
        persistentMaterial: [], URL, AbortController,
        console: { log() {}, warn() {} }
    });
    sandbox._jinaSearch = async () => 'Title: Study\nURL: https://example.org/study\nDescription: misleading snippet\n\nTitle: Missing\nURL: https://example.org/missing';
    sandbox._jinaFetch = async url => url.endsWith('/study')
        ? 'Title: Real Study\nURL Source: https://example.org/study\nMarkdown Content:\nEvidence from the page. [Other](https://example.org/unread)'
        : null;
    const bundle = await sandbox.getWebSearchContext('compare research methods');
    assert.strictEqual(bundle.sources.length, 1);
    assert.strictEqual(bundle.sources[0].url, 'https://example.org/study');
    assert.ok(bundle.context.includes('Evidence from the page.'));
    assert.ok(!bundle.context.includes('misleading snippet'));
    assert.ok(!bundle.sources.some(source => source.url.includes('unread')));
    sandbox._jinaFetch = async () => null;
    assert.strictEqual(await sandbox.getWebSearchContext('compare research methods'), null);
    assert.strictEqual(sandbox._resolveWebIntent('How do vaccines work?').type, 'auto');
    assert.strictEqual(sandbox._resolveWebIntent('Describe photosynthesis').type, 'auto');
    assert.strictEqual(sandbox._resolveWebIntent('Summarize this file'), null);
    assert.strictEqual(sandbox._resolveWebIntent('nova how do you like it'), null);
    assert.strictEqual(sandbox._resolveWebIntent('what do you think of this picture?'), null);
});

test('ordinary factual search can use fetched encyclopedia pages when search is unavailable', async () => {
    let searchRequests = 0;
    const sandbox = load(slice(aiSrc, 'const _WEB_URL_RE', 'function prepareOpenAIMessages'), {
        persistentMaterial: [], URL, URLSearchParams, AbortController, setTimeout, clearTimeout,
        console: { log() {}, warn() {} },
        fetch: async url => {
            assert.ok(url.startsWith('https://en.wikipedia.org/w/api.php?'));
            searchRequests++;
            return { ok: true, json: async () => ({ query: { search: [{ title: 'Photosynthesis' }] } }) };
        }
    });
    sandbox._jinaSearch = async () => null;
    sandbox._jinaFetch = async () =>
        'Title: Photosynthesis\nURL Source: https://en.wikipedia.org/wiki/Photosynthesis\nMarkdown Content:\nVerified page text.';
    const result = await sandbox.getWebSearchContext('What is photosynthesis?');
    assert.strictEqual(result.sources[0].url, 'https://en.wikipedia.org/wiki/Photosynthesis');
    assert.ok(result.context.includes('Verified page text.'));
    assert.strictEqual(await sandbox.getWebSearchContext('Search the web for current news'), null);
    assert.strictEqual(await sandbox.getWebSearchContext('What is the forecast for 2027?'), null);
    assert.strictEqual(searchRequests, 1, 'explicit and current searches must not use the limited fallback');
    sandbox._jinaFetch = async () => null;
    assert.strictEqual(await sandbox.getWebSearchContext('What is photosynthesis?'), null);
});

test('server proxy returns only answers citing retrieved pages and stops when retrieval fails', async () => {
    let responseText = 'Supported claim [Study](https://example.org/study).';
    let requests = 0;
    const sandbox = load(slice(aiSrc, 'async function generateViaServerProxy', 'function isAreYouUpCheck'), {
        _resolveWebIntent: () => ({ type: 'search' }),
        getWebSearchContext: async () => ({
            context: 'Retrieved page content',
            sources: [{ title: 'Study', url: 'https://example.org/study' }]
        }),
        buildWebTaskMessage: (message, context) => `${message}\n${context}`,
        prepareOpenAIMessages: message => [{ role: 'user', content: message }],
        currentModel: 'test-model',
        assistantPresetSelections: {},
        resolveActivePersonalityPreset: () => null,
        AbortController, setTimeout, clearTimeout,
        fetch: async () => {
            requests++;
            return { ok: true, json: async () => ({ choices: [{ message: { content: responseText } }] }) };
        },
        setLastResponseModel() {},
        extractResponseText: choice => choice.message.content,
        needsResponseCompletion: () => false,
        _ensureWebSourcesInReply: webTools._ensureWebSourcesInReply
    });
    const good = await sandbox.generateViaServerProxy('explain research', 'nova');
    assert.ok(good.reply.includes('Supported claim'));
    responseText = 'Claim [Fake](https://example.org/fake).';
    const bad = await sandbox.generateViaServerProxy('explain research', 'nova');
    assert.ok(bad.reply.includes('could not produce'));
    sandbox.getWebSearchContext = async () => null;
    await assert.rejects(() => sandbox.generateViaServerProxy('explain research', 'nova'), /Could not retrieve source pages/);
    assert.strictEqual(requests, 2);
});

test('audio video requests search for links grounded in the uploaded transcript', () => {
    const packet = 'AUDIO ANALYSIS PACKET\nWhen the user asks for video resources, explain this clearly.\nTRANSCRIPT\nSpeaker A: Inverted pendulum control keeps a rod upright.\nEND AUDIO ANALYSIS PACKET';
    assert.strictEqual(webTools._resolveWebIntent(`${packet}\n\nGo over recording`), null);
    assert.ok(!webTools.buildWebTaskMessage(`${packet}\n\nGo over recording`).includes('actual watchable videos'));
    const intent = webTools._detectWebIntent(
        `${packet}\n\nFind relevant videos for this recording`
    );
    assert.strictEqual(intent.type, 'search');
    assert.ok(intent.query.includes('educational video tutorial'));
    assert.ok(intent.query.includes('Inverted pendulum control'));
    const videoPrompt = webTools.buildWebTaskMessage(`${packet}\n\nFind relevant videos for this recording`, 'YouTube result URL: https://www.youtube.com/watch?v=example');
    assert.ok(videoPrompt.includes('actual watchable videos'));
    assert.ok(videoPrompt.includes('direct verified video-page link'));
    assert.ok(aiSrc.includes('the app can submit a video-generation job'));
});

test('Sly personality guides occasional, understated, mischievous wit for Nova and Avon', () => {
    const slyInstructions = mainSrc.match(/sly:\s*\{\s*name:\s*'Sly',\s*instructions:\s*'([^']+)'/);
    assert.ok(slyInstructions, 'Sly personality instructions should exist');
    assert.ok(slyInstructions[1].includes('Let intelligent, understated wit surface naturally'));
    assert.ok(slyInstructions[1].includes('a gentle tease, or a sly implication'));
    assert.ok(slyInstructions[1].includes('do not add sass to every reply'));
    assert.ok(slyInstructions[1].includes('never cruel'));
});

// ---------- AI Vision ----------
function makeFakeElement() {
    const handlers = {};
    const el = {
        id: '',
        className: '',
        hidden: false,
        style: {},
        classList: { contains: () => false, toggle() {} },
        addEventListener: (type, fn) => { (handlers[type] = handlers[type] || []).push(fn); },
        setPointerCapture() {},
        insertAdjacentHTML() {},
        appendChild() {},
        getBoundingClientRect() {
            const px = key => parseFloat(el.style[key]) || 0;
            const width = px('width') || 168;
            return { left: px('left'), top: px('top'), width, height: width * 0.75 };
        },
        fire(type, event) { (handlers[type] || []).forEach(fn => fn({ preventDefault() {}, button: 0, target: el, ...event })); }
    };
    return el;
}

function loadVision() {
    const preview = makeFakeElement();
    const windowStub = { innerWidth: 1000, innerHeight: 800, addEventListener() {} };
    const sandbox = load(read('nova_runtime_vision.js'), {
        window: windowStub,
        document: {
            getElementById: () => null,
            createElement: () => preview,
            body: { appendChild() {} },
            addEventListener() {}
        },
        showNotification() {},
        navigator: {}
    });
    return { sandbox, preview, windowStub };
}

test('AI Vision is off by default and returns no frame', () => {
    const { windowStub } = loadVision();
    assert.strictEqual(windowStub.isAiVisionActive(), false);
    assert.strictEqual(windowStub.getVisionFrame(), null);
    assert.strictEqual(typeof windowStub.getVisionSignature, 'function');
});

test('AI Vision hover text matches the spec', () => {
    assert.ok(read('nova_runtime_vision.js').includes("'Allow AI5 to see through your camera for visual assistance.'"));
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'AI_v5_JARVIS.html'), 'utf8');
    assert.ok(html.includes('id="aiVisionBtn"') && html.includes('nova_runtime_vision.js'));
});

test('AI Vision preview can be dragged and stays on screen', () => {
    const { sandbox, preview } = loadVision();
    sandbox.ensureAiVisionPreview();
    preview.style.left = '100px';
    preview.style.top = '100px';
    preview.fire('pointerdown', { pointerId: 1, clientX: 110, clientY: 110 });
    preview.fire('pointermove', { pointerId: 1, clientX: 210, clientY: 160 });
    assert.strictEqual(preview.style.left, '200px');
    assert.strictEqual(preview.style.top, '150px');
    preview.fire('pointermove', { pointerId: 1, clientX: 5000, clientY: 5000 });
    assert.ok(parseFloat(preview.style.left) <= 1000 - 168, 'clamped to the right edge');
    assert.ok(parseFloat(preview.style.top) + 168 * 0.75 <= 800.01, 'clamped to the bottom edge');
    preview.fire('pointerup', { pointerId: 1 });
});

test('AI Vision preview resizes from the corner handle within limits', () => {
    const { sandbox, preview } = loadVision();
    sandbox.ensureAiVisionPreview();
    preview.style.left = '100px';
    preview.style.top = '100px';
    const handle = { classList: { contains: name => name === 'ai-vision-resize' } };
    preview.fire('pointerdown', { pointerId: 1, clientX: 268, clientY: 200, target: handle });
    preview.fire('pointermove', { pointerId: 1, clientX: 368, clientY: 200 });
    assert.strictEqual(preview.style.width, '268px');
    preview.fire('pointermove', { pointerId: 1, clientX: -500, clientY: 200 });
    assert.strictEqual(preview.style.width, '100px', 'minimum width');
    preview.fire('pointerup', { pointerId: 1 });
});

test('AI Vision preview pinch-resizes with two fingers', () => {
    const { sandbox, preview } = loadVision();
    sandbox.ensureAiVisionPreview();
    preview.style.left = '100px';
    preview.style.top = '100px';
    preview.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
    preview.fire('pointerdown', { pointerId: 2, clientX: 200, clientY: 100 });
    preview.fire('pointermove', { pointerId: 2, clientX: 300, clientY: 100 });
    assert.strictEqual(preview.style.width, '336px', 'pinch distance doubled -> width doubled');
    preview.fire('pointerup', { pointerId: 1 });
    preview.fire('pointerup', { pointerId: 2 });
});

// ---------- Auto Mode + screen share timing ----------
const flowSrc = read('nova_conversation_flow.js');
const flow = load(slice(flowSrc, '// Auto Mode coordinates screen', 'async function runAutoModeLoop'), {
    document: { addEventListener() {} },
    setTimeout,
    clearTimeout
});

test('Auto Mode timing adapts to screen motion', () => {
    const low = flow.getAutoModeTiming(0.005);
    const high = flow.getAutoModeTiming(0.1);
    assert.strictEqual(low.level, 'low');
    assert.strictEqual(high.level, 'high');
    assert.ok(low.minChange < high.minChange, 'quiet screens react to smaller changes');
    assert.ok(low.quietPolls < high.quietPolls, 'busy screens must settle longer');
    assert.ok(low.cooldownMs < high.cooldownMs);
    assert.strictEqual(flow.getAutoModeTiming(0.03).level, 'medium');
});

test('shared proactive gate allows one evaluation at a time and spaces remarks', () => {
    const gate = flow.window.proactiveGate;
    assert.strictEqual(gate.canStart(), true);
    assert.strictEqual(gate.begin(), true);
    assert.strictEqual(gate.begin(), false, 'second feature cannot start while one is running');
    assert.strictEqual(gate.canStart(), false);
    gate.end(true);
    assert.strictEqual(gate.canStart(), false, 'cooldown after speaking');
    assert.strictEqual(gate.canStart(Date.now() + gate.MIN_GAP_MS + 1), true);
    gate.lastSpokeAt = 0;
    gate.begin();
    gate.end(false);
    assert.strictEqual(gate.canStart(), true, 'a silent check does not start a cooldown');
});

test('isRepeatedRemark blocks rephrased repeats but allows new remarks', () => {
    const recent = ['That error says the variable is undefined on line forty.'];
    assert.strictEqual(flow.isRepeatedRemark('The error says the variable is undefined on line forty.', recent), true);
    assert.strictEqual(flow.isRepeatedRemark('Your build finished with no warnings.', recent), false);
    assert.strictEqual(flow.isRepeatedRemark('anything', []), false);
});

test('Auto Mode coordinates screen and camera through one proactive gate', () => {
    assert.ok(flowSrc.includes('window.proactiveGate.begin()') && flowSrc.includes('window.proactiveGate.end(spoke)'));
    assert.ok(flowSrc.includes('window.getScreenShareSignature?.(assistant)'));
    assert.ok(flowSrc.includes('window.getVisionSignature?.()'));
    const visionSrc = read('nova_runtime_vision.js');
    assert.ok(!visionSrc.includes('runAiVisionLoop'), 'camera vision should not launch a separate evaluator');
    assert.ok(visionSrc.includes('window.watchAutoModeVideoFrames?.(aiVisionVideo)'));
    assert.ok(flowSrc.includes('reading, coding, watching, working, studying, troubleshooting, stuck, or inactive'));
});

test('Auto Mode prompt treats stillness as ambiguous and retains recent visual context', () => {
    assert.ok(flowSrc.includes('A static screen alone does not mean the user is inactive'));
    assert.ok(flowSrc.includes('autoModeVisualMemory.filter(item => Date.now() - item.at >= 3000).slice(-2)'));
    assert.ok(flowSrc.includes('window.getAutoModeVisualContext ='));
    assert.ok(flowSrc.includes('activeMotionReviewDue'));
    assert.ok(read('nova_runtime_ai.js').includes('options.autoModeEvaluation'));
});

test('90-second idle check-in always produces a spoken prompt, including NO_ACTION or failed model responses', () => {
    assert.ok(flowSrc.includes('const AUTO_MODE_CHECKIN_IDLE_MS = 90000'));
    assert.strictEqual(
        flow.resolveAutoModeCheckInReply('NO_ACTION'),
        "It's been quiet for a little while. Would you like a hand with anything?"
    );
    assert.strictEqual(
        flow.resolveAutoModeCheckInReply(''),
        "It's been quiet for a little while. Would you like a hand with anything?"
    );
    assert.strictEqual(flow.resolveAutoModeCheckInReply('Would you like to continue?'), 'Would you like to continue?');
    assert.ok(flowSrc.includes('using a brief fallback'));
    assert.ok(read('nova_runtime_ai.js').includes('Do not return NO_ACTION just because the screen is static'));
});

test('ongoing visual activity keeps idle check-ins from interrupting indefinitely', async () => {
    class Clock extends Date { static now() { return 300000; } }
    let evaluations = 0;
    const sandbox = load(slice(flowSrc, '// Auto Mode coordinates screen', 'async function runAutoModeLoop'), {
        Date: Clock,
        document: { hidden: false, addEventListener() {}, getElementById: () => ({ value: '' }) },
        window: { getScreenShareTarget: () => 'both' },
        isResponseInFlight: false,
        generateAIResponse: async () => { evaluations++; return { reply: 'Hello' }; },
        setTimeout, clearTimeout
    });
    const state = { startedAt: 1000, nextEvaluationAt: 0, lastVisualChangeAt: 299000, lastSpokeAt: 0, unanswered: 0 };
    assert.strictEqual(await sandbox.runAutoModeCheckIn(1, state), false);
    assert.strictEqual(evaluations, 0);
    assert.strictEqual(state.nextEvaluationAt, 330000);
});

test('Auto Mode keeps only a short in-memory window of recent visual frames', () => {
    let now = 100000;
    class Clock extends Date { static now() { return now; } }
    let target = 'nova';
    const memory = load(slice(flowSrc, '// Auto Mode coordinates screen', 'async function runAutoModeLoop'), {
        Date: Clock, document: { addEventListener() {} }, setTimeout, clearTimeout
    });
    memory.window.getScreenShareTarget = () => target;
    memory.window.isAiVisionActive = () => true;
    memory.window.getScreenShareFrame = (_assistant, width) => `screen-${width}`;
    memory.window.getVisionFrame = width => `camera-${width}`;
    memory.rememberAutoModeVisualContext('nova');
    now += 1000;
    memory.rememberAutoModeVisualContext('nova');
    now += 4000;
    memory.rememberAutoModeVisualContext('nova');
    now += 5000;
    memory.rememberAutoModeVisualContext('nova');
    const recent = memory.window.getAutoModeVisualContext('nova');
    assert.strictEqual(recent.length, 2);
    assert.strictEqual(recent[0].screen, 'screen-320');
    assert.strictEqual(recent[0].camera, 'camera-320');
    target = 'both';
    assert.strictEqual(memory.window.getAutoModeVisualContext('other')[0].screen, null, 'do not expose a frame captured for another assistant');
    memory.window.clearAutoModeVisualMemory('screen');
    assert.strictEqual(memory.window.getAutoModeVisualContext('nova')[0].screen, null);
    memory.window.clearAutoModeVisualMemory();
    assert.strictEqual(memory.window.getAutoModeVisualContext('nova').length, 0);
});

test('Auto Mode samples changing shared video in the background without narrating every frame', async () => {
    let now = 100000, polls = 0, evaluations = 0, samples = 0;
    const replies = [];
    class Clock extends Date { static now() { return now; } }
    const windowStub = {
        getScreenShareTarget: () => 'both',
        getScreenShareSignature: () => new Uint8Array(32 * 18 * 3).fill(polls % 2 ? 0 : 15),
        getScreenShareFrame: () => `frame-${++samples}`,
        isAiVisionActive: () => false,
        isSpeaking: false
    };
    const sandbox = load(slice(flowSrc, '// Auto Mode coordinates screen', 'function toggleAutoMode()'), {
        Date: Clock, window: windowStub,
        document: { hidden: true, addEventListener() {}, getElementById: () => ({ value: '' }) },
        setTimeout, clearTimeout, console: { log() {}, error() {} },
        screenShareStream: {}, screenShareVideo: null,
        groupChatEnabled: false, mutedGroupAssistant: 'both',
        currentPersonality: 'Nova', isResponseInFlight: false,
        conversationHistory: [], getLastAssistantMessage: () => null,
        generateAIResponse: async () => {
            evaluations++;
            return { reply: evaluations === 1 ? 'NO_ACTION' : 'That was an unexpected turn.' };
        },
        addMessage: text => replies.push(text), speakAssistantResponse() {}
    });
    vm.runInContext(`
        autoModeActive = true; autoModeRunId = 1;
        runAutoModeCheckIn = async () => false;
        waitForAutoModeSample = async () => { tick(); };
    `, sandbox);
    sandbox.tick = () => {
        now += 1000;
        if (++polls > 75) vm.runInContext('autoModeActive = false', sandbox);
    };
    await sandbox.runAutoModeLoop(1);
    assert.ok(evaluations >= 2, 'continuous motion is periodically evaluated');
    assert.ok(samples > evaluations, 'frames are sampled independently of model evaluations');
    assert.ok(replies.length >= 1 && replies.length <= 2, 'remarks remain selective and spaced');
});

test('Auto Mode discards an in-flight reaction when sharing stops or the user requests quiet', async () => {
    for (const event of ['share-stopped', 'snooze', 'interaction']) {
        let now = 100000, polls = 0, replies = 0, evaluations = 0;
        class Clock extends Date { static now() { return now; } }
        const windowStub = {
            getScreenShareTarget: () => 'both',
            getScreenShareSignature: () => new Uint8Array(32 * 18 * 3),
            getScreenShareFrame: () => 'frame',
            isAiVisionActive: () => false
        };
        let sandbox;
        sandbox = load(slice(flowSrc, '// Auto Mode coordinates screen', 'function toggleAutoMode()'), {
            Date: Clock, window: windowStub,
            document: { hidden: false, addEventListener() {}, getElementById: () => ({ value: '' }) },
            setTimeout, clearTimeout, console: { log() {}, error() {} },
            screenShareStream: {}, screenShareVideo: null,
            groupChatEnabled: false, mutedGroupAssistant: 'both',
            currentPersonality: 'Nova', isResponseInFlight: false,
            conversationHistory: [], getLastAssistantMessage: () => null,
            generateAIResponse: async () => {
                evaluations++;
                if (event === 'share-stopped') sandbox.screenShareStream = null;
                if (event === 'snooze') windowStub.proactiveGate.snooze(60000);
                if (event === 'interaction') sandbox.noteAutoModeUserActivity();
                return { reply: 'A notable moment.' };
            },
            addMessage: () => { replies++; }, speakAssistantResponse() {}
        });
        sandbox.tick = () => {
            now += 1000;
            if (++polls > 3) vm.runInContext('autoModeActive = false', sandbox);
        };
        vm.runInContext(`
            autoModeActive = true; autoModeRunId = 1;
            runAutoModeCheckIn = async () => false;
            waitForAutoModeSample = async () => { tick(); };
        `, sandbox);
        await sandbox.runAutoModeLoop(1);
        assert.strictEqual(evaluations, 1, `${event}: a model evaluation was started`);
        assert.strictEqual(replies, 0, `${event}: no stale reaction is emitted`);
    }
});

test('Auto Mode attaches each visual frame with the correct adjacent label', () => {
    const ai = read('nova_runtime_ai.js');
    const block = slice(ai, '    const screenFrame = window.getScreenShareFrame?', '    // Save user message to history');
    const sandbox = load(`
        let isAvon = false, options = { autoModeEvaluation: true }, messages = [];
        let userMessage = 'evaluate', addresseeNote = '', styleReminder = 'NO_ACTION';
        ${block}
        window.result = messages[0].content;
    `, { window: {
        getScreenShareFrame: () => 'current',
        getScreenShareTarget: () => 'both',
        getVisionFrame: () => null,
        getAutoModeVisualContext: () => [{ secondsAgo: 5, screen: 'older', camera: null }]
    } });
    const parts = sandbox.window.result;
    assert.ok(parts[1].text.includes('current screen'));
    assert.strictEqual(parts[2].image_url.url, 'current');
    assert.ok(parts[3].text.includes('5 seconds ago'));
    assert.strictEqual(parts[4].image_url.url, 'older');
});

test('video awareness prompt preserves selected personality and does not invent audio', () => {
    const ai = read('nova_runtime_ai.js');
    assert.ok(flowSrc.includes('An occasional brief, context-specific reaction'));
    assert.ok(flowSrc.includes('never imply you heard video audio'));
    assert.ok(flowSrc.includes('including subtle, intelligent mischief if Sly is selected'));
    assert.ok(ai.includes('ACTIVE PERSONALITY (${presetConfig.name})'));
    assert.ok(ai.includes('If speaking, make one brief natural remark in your selected personality'));
});

test('video frame callbacks can wake Auto Mode without waiting for its fallback poll', async () => {
    const sample = flow.waitForAutoModeSample(1000);
    flow.notifyAutoModeVisualFrame();
    await sample;
});

test('parseSnoozeRequest understands quiet and resume requests', () => {
    assert.strictEqual(flow.parseSnoozeRequest('Nova, be quiet for 10 minutes'), 10 * 60000);
    assert.strictEqual(flow.parseSnoozeRequest('stop interrupting me for 2 hours'), 2 * 3600000);
    assert.strictEqual(flow.parseSnoozeRequest('please stop interrupting'), 15 * 60000);
    assert.strictEqual(flow.parseSnoozeRequest('you can talk again'), 0);
    assert.strictEqual(flow.parseSnoozeRequest('what is the weather'), null);
});

test('snoozing blocks the shared gate until it expires or is cancelled', () => {
    const gate = flow.window.proactiveGate;
    gate.lastSpokeAt = 0;
    gate.snooze(60000);
    assert.strictEqual(gate.canStart(), false);
    assert.strictEqual(gate.canStart(Date.now() + 61000), true);
    gate.snooze(0);
    assert.strictEqual(gate.canStart(), true);
});

test('describeScreenChangeRegion says where the screen changed', () => {
    const cols = 32, rows = 18;
    const blank = new Uint8Array(cols * rows * 3);
    const withChange = (x0, x1, y0, y1) => {
        const s = new Uint8Array(blank);
        for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) s[(y * cols + x) * 3] = 15;
        return s;
    };
    assert.strictEqual(flow.describeScreenChangeRegion(blank, withChange(0, 6, 0, 4)), 'top-left of the screen');
    assert.strictEqual(flow.describeScreenChangeRegion(blank, withChange(26, 32, 14, 18)), 'bottom-right of the screen');
    assert.strictEqual(flow.describeScreenChangeRegion(blank, withChange(13, 19, 7, 11)), 'center of the screen');
    assert.strictEqual(flow.describeScreenChangeRegion(blank, blank), '');
});

test('Auto Mode has stuck detection and the AI layer applies snooze requests', () => {
    assert.ok(flowSrc.includes('const stuckCheck'));
    assert.ok(read('nova_runtime_ai.js').includes('applyProactiveSnoozeRequest'));
});

// ---------- Natural voice interruption ----------
const voiceHelpers = load(slice(read('nova_voice.js'), 'function normalizeVoiceTranscript', 'function isWakePhraseOnlyTranscript'));

test('voice interruption captures natural short stop phrases and complete thoughts', () => {
    assert.strictEqual(voiceHelpers.getSpeechInterruptCandidate('wait', ''), 'wait');
    assert.strictEqual(voiceHelpers.getSpeechInterruptCandidate('stop', ''), 'stop');
    assert.strictEqual(voiceHelpers.getSpeechInterruptCandidate('', 'hold on'), 'hold on');
    assert.strictEqual(voiceHelpers.getSpeechInterruptCandidate('', 'hello there'), 'hello there');
    assert.strictEqual(voiceHelpers.getSpeechInterruptCandidate('', 'hello'), '');
    assert.strictEqual(voiceHelpers.getSpeechInterruptCandidate('Can you explain that again?', ''), 'Can you explain that again?');
});

test('voice recognition checks for interruption before applying the speech echo mute', () => {
    const voiceSrc = read('nova_voice.js');
    const resultHandler = voiceSrc.indexOf('recognition.onresult = function(event)');
    const interruptCheck = voiceSrc.indexOf('if (speechInterruptListeningMode) {', resultHandler);
    const echoMute = voiceSrc.indexOf('if (isMicMutedForSpeech()) return;', interruptCheck);
    assert.ok(interruptCheck >= 0 && echoMute > interruptCheck);
    assert.ok(!voiceSrc.includes("localStorage.setItem('nova_interrupts_enabled', 'false')"));
    const stopSpeechSource = slice(voiceSrc, 'function stopSpeech()', 'function pauseSpeech()');
    assert.ok(stopSpeechSource.includes('currentPackAudio.pause()'), 'voice-pack audio stops on interruption');
    ['AI_v5_nova.html', 'AI_v5_JARVIS.html', 'AI_v5_JARVIS_CLEAN.html'].forEach(page => {
        const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
        assert.ok(html.includes('id="interruptsEnabled"'), `${page} exposes the interruption setting`);
    });
    const flowSource = read('nova_conversation_flow.js');
    assert.ok(flowSource.includes('const lastAssistantMessage = getLastAssistantMessage();'));
    assert.ok(!flowSource.includes('getLastNovaMessageText()'), 'interruption must not call a missing history helper');
});

test('volume-based barge-in stops speech without relying on transcripts', () => {
    const voiceSrc = read('nova_voice.js');
    const body = voiceSrc.slice(voiceSrc.indexOf('function triggerVoiceBargeIn()'));
    assert.ok(voiceSrc.includes('echoCancellation: true') && voiceSrc.includes('createAnalyser()'));
    assert.ok(body.slice(0, 1600).includes('stopSpeech();'), 'barge-in stops speech');
    assert.ok(voiceSrc.slice(voiceSrc.indexOf('function updateSpeakingUI(speaking)')).slice(0, 400).includes('startVoiceBargeInMonitor()'));
});

test('screen share attaches a frame and tells the model it can see it', () => {
    const aiSrc = read('nova_runtime_ai.js');
    assert.ok(aiSrc.includes('You CAN see the user\\\'s shared screen'));
    assert.ok(aiSrc.includes('the attached image IS their current screen'));
    assert.ok(aiSrc.includes('Screen sharing is on but no frame could be captured'));
    const flow = read('nova_conversation_flow.js');
    assert.ok(flow.includes('document.body.appendChild(screenShareVideo)'));
});

test('Direct mode setting is exposed and applied to replies', () => {
    ['AI_v5_nova.html', 'AI_v5_JARVIS.html', 'AI_v5_JARVIS_CLEAN.html'].forEach(page => {
        const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
        assert.ok(html.includes('id="directModeEnabled"'), `${page} exposes direct mode`);
    });
    assert.ok(read('nova_voice.js').includes("'nova_direct_mode'"));
    const aiSrc = read('nova_runtime_ai.js');
    assert.ok(aiSrc.includes("localStorage.getItem('nova_direct_mode') === 'true'"));
    assert.ok(aiSrc.includes('${directModeNote}]'));
});

test('Music Mode analyzes audio and uses saved analyses and preferences in conversation', async () => {
    const elements = {};
    function element(id) {
        return elements[id] || (elements[id] = {
            id, listeners: {}, children: [], value: '', files: [], textContent: '', disabled: false,
            classList: { add() {}, remove() {} },
            addEventListener(type, fn) { this.listeners[type] = fn; },
            append(...items) { this.children.push(...items); },
            replaceChildren() { this.children = []; this.textContent = ''; },
            querySelectorAll() { return []; },
            focus() {}
        });
    }
    const document = { readyState: 'complete', activeElement: element('focus'), getElementById: element, createElement: () => element('created-' + Math.random()) };
    const store = {};
    const requests = [];
    const root = {
        document, localStorage: { getItem: key => store[key] || null, setItem: (key, value) => { store[key] = value; } },
        confirm: () => true,
        fetch: async (url, options) => {
            requests.push({ url, payload: JSON.parse(options.body) });
            return { ok: true, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: requests.length === 1 ? 'Warm synths and steady drums.' : 'Your saved track features warm synths.' }] }] }) };
        }
    };
    class Reader {
        readAsDataURL() { this.result = 'data:audio/mpeg;base64,YXVkaW8='; this.onload(); }
    }
    load(read('nova_music_mode.js'), { window: root, document, FileReader: Reader, OPENROUTER_API_KEY: 'test-key' });
    element('musicPreferences').value = 'I like warm synths';
    element('musicSavePreferences').listeners.click();
    element('musicDetail').value = 'technical';
    element('musicFiles').files = [{ name: 'demo.mp3', size: 5, type: 'audio/mpeg' }];
    await element('musicAnalyze').listeners.click();
    assert.strictEqual(requests[0].url, 'https://openrouter.ai/api/v1/responses');
    assert.strictEqual(requests[0].payload.model, 'google/gemini-3-flash-preview');
    assert.strictEqual(requests[0].payload.input[0].content[1].input_audio.data, 'YXVkaW8=');
    assert.strictEqual(requests[0].payload.input[0].content[1].input_audio.format, 'mp3');
    const stored = JSON.parse(store.nova_music_mode_v1);
    assert.strictEqual(stored.tracks[0].analysis, 'Warm synths and steady drums.');
    assert.strictEqual(stored.preferences, 'I like warm synths');
    assert.ok(!store.nova_music_mode_v1.includes('YXVkaW8='));
    assert.match(root.NovaMusic.getSavedMusicContext('What do you think about my song?', []), /Warm synths and steady drums/);
    assert.match(root.NovaMusic.getSavedMusicContext('What do you think about it?', []), /demo.mp3/);
    assert.match(root.NovaMusic.getSavedMusicContext('Who sings it?', []), /demo.mp3/);
    assert.match(root.NovaMusic.getSavedMusicContext('Tell me more about it', [{ content: 'My song' }]), /demo.mp3/);
    assert.strictEqual(root.NovaMusic.getSavedMusicContext('What is the weather?', []), '');
    assert.strictEqual(root.NovaMusic.getSavedMusicContext('Summarize my uploaded document', []), '');
    assert.strictEqual(root.NovaMusic.getSavedMusicContext('Tell me more about it', [{ content: 'The weather' }]), '');
    element('musicQuestion').value = 'Make a playlist';
    await element('musicSend').listeners.click();
    assert.match(requests[1].payload.input[0].content[0].text, /I like warm synths/);
    assert.match(requests[1].payload.input[0].content[0].text, /Warm synths and steady drums/);
    element('musicQuestion').value = 'Why?';
    await element('musicSend').listeners.click();
    assert.strictEqual(requests[2].payload.input[2].content[0].type, 'output_text');
    assert.match(requests[2].payload.input[2].content[0].text, /warm synths/);
    element('musicFiles').files = [{ name: 'big.wav', size: 11 * 1024 * 1024 }];
    await element('musicAnalyze').listeners.click();
    assert.match(element('musicStatus').textContent, /at most 10 MB/);
    assert.strictEqual(requests.length, 3);
    element('musicClearLibrary').listeners.click();
    assert.deepStrictEqual(JSON.parse(store.nova_music_mode_v1), { tracks: [], preferences: '' });
    assert.strictEqual(root.NovaMusic.getSavedMusicContext('What about my song?', []), '');
});

test('ordinary chat uses saved music across new chats and bypasses automatic web search', () => {
    const root = {
        localStorage: { getItem: () => JSON.stringify({ preferences: 'Warm synths', tracks: [{ name: 'demo.mp3', analysis: 'Soft drums and synths' }] }) }
    };
    const sandbox = load(read('nova_music_mode.js'), { window: root });
    const web = load(slice(aiSrc, 'const _WEB_URL_RE', 'function prepareOpenAIMessages'), {
        window: root, persistentMaterial: [], conversationHistory: []
    });
    assert.strictEqual(web._resolveWebIntent('What is the song I uploaded?'), null);
    assert.strictEqual(web._resolveWebIntent('What is the name of the song?'), null);
    assert.strictEqual(web._resolveWebIntent('Who sings it?'), null);
    assert.strictEqual(web._resolveWebIntent('Search the web for the song I uploaded').type, 'search');
    assert.strictEqual(web._resolveWebIntent('What is music?').type, 'auto');
    const aiChat = load(slice(aiSrc, 'function prepareOpenAIMessages', '// Note: Default responses removed'), {
        window: root, localStorage: { getItem: () => null }, console: { log() {} },
        personalities: { Nova: { name: 'Nova', style: 'assistant' } },
        conversationHistory: [], persistentMaterial: [],
        _resolveWebIntent: () => null, shouldInjectOwnerKnowledge: () => false,
        shouldInjectKnowledgeBaseContext: () => false, getIdentityKnowledgeBaseContext: () => '',
        getnovaStyleReferenceContext: () => '', getNoveltyMemoryContext: () => '',
        getUserProfileContext: () => '', getRealtimeContextString: () => '',
        assistantPresetSelections: {}, resolveActivePersonalityPreset: () => null,
        getPersonalityInfluence: () => 'default', PERSONALITY_INFLUENCE_LEVELS: { default: {} },
        ultraShortResponseModeEnabled: false, shortResponseModeEnabled: false, autoResponseLengthEnabled: false,
        assistantPersonalities: {}, groupChatEnabled: false, summarizeMessageForContext: content => content,
        CONTEXT_HISTORY_CHAR_LIMIT_SLIM: 1000, CONTEXT_HISTORY_CHAR_LIMIT: 2000,
        CONTEXT_HISTORY_TOTAL_CHARS_SLIM: 1000, CONTEXT_HISTORY_TOTAL_CHARS: 6000
    });
    const messages = aiChat.prepareOpenAIMessages('What is the song I uploaded?', 'Nova');
    const memory = messages.find(item => typeof item.content === 'string' && item.content.includes('SAVED MUSIC LIBRARY'));
    assert.ok(memory);
    assert.strictEqual(memory.role, 'user');
    assert.match(memory.content, /demo.mp3/);
    assert.match(memory.content, /Soft drums and synths/);
    assert.match(memory.content, /not audio attached/);
    aiChat.conversationHistory = [];
    assert.match(aiChat.prepareOpenAIMessages('Tell me about my track', 'Nova').map(item => item.content).join('\n'), /Soft drums and synths/);
    aiChat.conversationHistory = [];
    assert.ok(!aiChat.prepareOpenAIMessages('What is the weather?', 'Nova').map(item => item.content).join('\n').includes('SAVED MUSIC LIBRARY'));
    assert.ok(sandbox);
});

test('Music Mode reports unsupported formats and provider errors', async () => {
    const music = require('../scripts/nova_music_mode.js');
    assert.throws(() => music.formatForFile({ name: 'song.flac', type: 'audio/flac' }), /MP3 or WAV/);
    assert.throws(() => music.extractResponse({ status: 'failed', output: [] }), /did not complete/);
    await assert.rejects(music.requestMusic('', []), /OpenRouter API key/);
    const module = { exports: {} };
    load(read('nova_music_mode.js'), {
        module, window: { fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'Rate limit' } }) }) }
    });
    await assert.rejects(module.exports.requestMusic('key', []), /429.*Rate limit/);
});

test('Music Mode retries unavailable models without retrying account or policy errors', async () => {
    let responses = [];
    const calls = [];
    const module = { exports: {} };
    load(read('nova_music_mode.js'), {
        module, window: { fetch: async (url, options) => {
            calls.push(JSON.parse(options.body));
            const result = responses.shift();
            return { ok: result.status === 200, status: result.status, json: async () => result.body };
        } }
    });
    const error = (status, message) => ({ status, body: { error: { message } } });
    responses = [error(404, 'No endpoints found for google/gemini-3-flash-preview.'), {
        status: 200, body: { status: 'completed', output: [{ content: [{ type: 'output_text', text: 'Analysis' }] }] }
    }];
    const notices = [];
    const input = [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: 'audio', format: 'mp3' } }] }];
    assert.strictEqual(await module.exports.requestMusic('key', input, model => notices.push(model)), 'Analysis');
    assert.deepStrictEqual(calls.map(call => call.model), ['google/gemini-3-flash-preview', 'google/gemini-3.1-flash-lite-preview']);
    assert.deepStrictEqual(calls[0].input, calls[1].input);
    assert.deepStrictEqual(notices, ['google/gemini-3.1-flash-lite-preview']);
    for (const [status, message] of [[404, 'No endpoints found matching your data policy'], [404, 'No endpoints found for your data policy'], [402, 'Insufficient credits'], [500, 'Provider failed']]) {
        calls.length = 0;
        responses = [error(status, message)];
        await assert.rejects(module.exports.requestMusic('key', input), new RegExp(message));
        assert.strictEqual(calls.length, 1);
    }
    calls.length = 0;
    responses = [error(404, 'No endpoints found for google/gemini-3-flash-preview'), error(404, 'No endpoints found for fallback')];
    await assert.rejects(module.exports.requestMusic('key', input), /fallback/);
    assert.strictEqual(calls.length, 2);
});

// ---------- Run ----------
async function runTests() {
    let failed = 0;
    for (const { name, fn } of tests) {
        try {
            await fn();
            console.log(`  ok   ${name}`);
        } catch (error) {
            failed += 1;
            console.log(`  FAIL ${name}\n       ${error.message.split('\n')[0]}`);
        }
    }
    console.log(`\n${tests.length - failed}/${tests.length} passed`);
    process.exit(failed ? 1 : 0);
}

runTests().catch(error => {
    console.error(error);
    process.exit(1);
});
