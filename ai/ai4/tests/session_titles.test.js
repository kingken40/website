const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'ai_v4_main.js'), 'utf8');
const slice = (start, end) => {
    const first = source.indexOf(start);
    const last = source.indexOf(end, first);
    assert(first >= 0 && last > first);
    return source.slice(first, last);
};
const sessions = [
    { id: 'legacy', title: 'Session 1', lastUpdated: 1700000000000, messages: [{ isUser: true, text: '**Research** <img src=x> ideas' }] },
    { id: 'custom', title: 'My saved title', timestamp: '2024-01-02T10:00:00Z', messages: [{ isUser: true, text: 'Different first message' }] },
    { id: 'missing', messages: [], timestamp: 'bad-date' },
    { id: 'unsafe', messages: [{ isUser: true, text: 'A & B "notes"' }] }
];
let saved = JSON.stringify(sessions);
let writes = 0;
const contextList = { innerHTML: '' };
const contextModal = { classList: { add() {} }, addEventListener() {} };
const sandbox = {
    console, Date,
    localStorage: { getItem: () => saved, setItem: (_key, value) => { saved = value; writes++; } },
    document: { getElementById: id => id === 'contextSessionsModal' ? contextModal : contextList },
    personalities: { assistant: { name: 'Assistant' } },
    window: { selectedPastSessions: [] },
    currentSessionId: null
};
vm.createContext(sandbox);
vm.runInContext(
    slice('const sessionDisplayTitle', 'const saveCurrentSession') +
    slice('const loadChatHistory', 'const loadSession') +
    slice('const showContextSessions', 'const hideContextSessions') +
    '\nthis.renderHistory = loadChatHistory; this.renderContext = showContextSessions; this.title = sessionDisplayTitle;',
    sandbox
);

assert.strictEqual(sandbox.title(sessions[0]), 'Research ideas');
assert.strictEqual(sandbox.title(sessions[1]), 'My saved title');
assert.strictEqual(sandbox.title(sessions[2]), 'Untitled conversation');
assert.strictEqual(sandbox.title({ messages: [{ isUser: true, text: 'x'.repeat(60) }] }), 'x'.repeat(47) + '...');
const history = { innerHTML: '' };
sandbox.renderHistory(history);
sandbox.renderContext();
for (const html of [history.innerHTML, contextList.innerHTML]) {
    assert(html.includes('Research ideas'));
    assert(html.includes('My saved title'));
    assert(html.includes('Date unavailable'));
    assert(html.includes('A &amp; B &quot;notes&quot;'));
    assert(!html.includes('Invalid Date'));
    assert(!html.includes('<img src=x>'));
}
assert.strictEqual(saved, JSON.stringify(sessions));
assert.strictEqual(writes, 0);
console.log('AI4 SESSION TITLES PASS');
