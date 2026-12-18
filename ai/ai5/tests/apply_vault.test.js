const assert = require('assert');
const { webcrypto } = require('crypto');

Object.defineProperty(global, 'crypto', { value: webcrypto, configurable: true });
global.isSecureContext = true;
const storage = Object.create(null);
const original = {
  nova_auto_apply_profile_v1: '{"synthetic":"legacy profile"}',
  nova_auto_apply_tracker_v1: '{"synthetic":"legacy history"}',
  nova_auto_apply_search_profile_v2: '{"synthetic":"current filters"}',
  nova_auto_apply_search_tracker_v2: '{"synthetic":"current history"}',
  nova_auto_apply_paused_v1: 'true'
};
Object.assign(storage, original);
let failWrite = false;
global.localStorage = {
  getItem: key => Object.prototype.hasOwnProperty.call(storage, key) ? storage[key] : null,
  setItem: (key, value) => {
    if (failWrite) throw new Error('simulated quota');
    storage[key] = String(value);
  }
};
let queue = Promise.resolve();
Object.defineProperty(global, 'navigator', { configurable: true, value: {
  locks: {
    request: (name, options, callback) => {
      const next = queue.then(callback);
      queue = next.catch(() => {});
      return next;
    }
  }
} });
let requests = 0;
global.fetch = async () => { requests++; throw new Error('Network forbidden in tests'); };

const { createVault, MAX_RESUME } = require('../scripts/nova_apply_vault.js');
const key = 'nova_auto_apply_encrypted_vault_v1';
const passphrase = 'synthetic passphrase for test only';
const profile = { name: 'Synthetic Applicant', email: 'person@example.invalid', phone: '555-0100', notes: 'Synthetic notes' };
const resume = { name: 'synthetic-resume.txt', bytes: new TextEncoder().encode('Synthetic resume content 12345') };

(async () => {
  const vault = createVault();
  assert.strictEqual(vault.exists(), false);
  await assert.rejects(vault.create('too short'));
  await vault.create(passphrase);
  const initial = JSON.parse(storage[key]);
  assert(vault.isUnlocked());
  await vault.save(profile, resume);
  const saved = storage[key];
  const encrypted = JSON.parse(saved);
  assert.notStrictEqual(initial.iv, encrypted.iv);
  assert(!saved.includes(profile.name));
  assert(!saved.includes(profile.email));
  assert(!saved.includes(resume.name));
  assert(!saved.includes('Synthetic resume content'));
  assert(!saved.includes(passphrase));
  assert.deepStrictEqual(vault.getProfile(), profile);
  assert.deepStrictEqual(vault.getResume(), resume);
  await assert.rejects(vault.save(profile, { name: 'large', bytes: new Uint8Array(MAX_RESUME + 1) }));
  assert.strictEqual(storage[key], saved);
  vault.lock();
  assert.throws(() => vault.getProfile());
  assert.throws(() => vault.getResume());
  await assert.rejects(vault.unlock('incorrect test passphrase'), /wrong passphrase or damaged/);
  assert(!vault.isUnlocked());
  assert.strictEqual(storage[key], saved);
  await vault.unlock(passphrase);
  assert.deepStrictEqual(vault.getResume(), resume);
  const stale = createVault();
  await stale.unlock(passphrase);
  await vault.save(Object.assign({}, profile, { notes: 'New synthetic notes' }));
  const newest = storage[key];
  await assert.rejects(stale.save(profile), /changed in another tab/);
  assert.strictEqual(storage[key], newest);
  stale.lock();
  await assert.rejects(stale.create(passphrase), /already exists/);
  assert.strictEqual(storage[key], newest);
  failWrite = true;
  await assert.rejects(vault.save(profile), /could not be saved/);
  failWrite = false;
  assert.strictEqual(storage[key], newest);
  assert.strictEqual(vault.getProfile().notes, 'New synthetic notes');
  vault.lock();

  const tampered = JSON.parse(newest);
  const bytes = Buffer.from(tampered.ciphertext, 'base64');
  bytes[0] ^= 1;
  tampered.ciphertext = bytes.toString('base64');
  storage[key] = JSON.stringify(tampered);
  await assert.rejects(vault.unlock(passphrase), /wrong passphrase or damaged/);
  assert(!vault.isUnlocked());
  storage[key] = newest;

  const pending = vault.unlock(passphrase);
  vault.lock();
  await assert.rejects(pending, /locked/);
  assert(!vault.isUnlocked());
  await vault.unlock(passphrase);
  const pendingSave = vault.save(Object.assign({}, profile, { notes: 'cancelled synthetic save' }));
  vault.lock();
  await assert.rejects(pendingSave, /locked/);
  assert.strictEqual(storage[key], newest);
  assert(!vault.isUnlocked());
  delete storage[key];
  const first = createVault();
  const second = createVault();
  const results = await Promise.allSettled([first.create(passphrase), second.create(passphrase)]);
  assert.strictEqual(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.strictEqual(results.filter(result => result.status === 'rejected').length, 1);
  const secondVault = JSON.parse(storage[key]);
  assert.notStrictEqual(initial.salt, secondVault.salt);
  assert.notStrictEqual(initial.iv, secondVault.iv);
  first.lock();
  second.lock();
  const savedLocks = global.navigator.locks;
  delete global.navigator.locks;
  assert.throws(() => createVault().exists(), /Web Locks/);
  global.navigator.locks = savedLocks;
  global.isSecureContext = false;
  assert.throws(() => createVault().exists(), /secure context/);
  global.isSecureContext = true;
  const originalGetItem = global.localStorage.getItem;
  global.localStorage.getItem = () => { throw new Error('simulated denial'); };
  assert.throws(() => createVault().exists(), /storage is unavailable/);
  global.localStorage.getItem = originalGetItem;
  for (const [oldKey, value] of Object.entries(original)) assert.strictEqual(storage[oldKey], value);
  assert.strictEqual(requests, 0);
  console.log('VAULT PASS');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
