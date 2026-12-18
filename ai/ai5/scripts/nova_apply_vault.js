/* Local-only applicant vault. Never reads or modifies other Auto Apply keys. */
(function (root) {
    'use strict';

    const KEY = 'nova_auto_apply_encrypted_vault_v1';
    const LOCK = 'nova_auto_apply_encrypted_vault_v1_write';
    const ITERATIONS = 600000;
    const MAX_RESUME = 1024 * 1024;
    const MAX_RECORD = 2200000;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder('utf-8', { fatal: true });

    function encode(bytes) {
        let binary = '';
        for (let i = 0; i < bytes.length; i += 8192) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
        }
        return root.btoa(binary);
    }

    function decode(text, maxBytes) {
        if (typeof text !== 'string' || text.length > Math.ceil(maxBytes / 3) * 4 ||
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text)) {
            throw new Error('Invalid vault data.');
        }
        const binary = root.atob(text);
        const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
        if (bytes.length > maxBytes || encode(bytes) !== text) throw new Error('Invalid vault data.');
        return bytes;
    }

    function cleanProfile(profile) {
        if (!profile || typeof profile !== 'object') throw new Error('Invalid profile.');
        const result = {};
        for (const field of ['name', 'email', 'phone', 'notes']) {
            const value = profile[field] === undefined ? '' : profile[field];
            const limit = field === 'notes' ? 10000 : 500;
            if (typeof value !== 'string' || value.length > limit) throw new Error('A profile field is too long.');
            result[field] = value;
        }
        return result;
    }

    function validateData(data) {
        if (!data || typeof data !== 'object') throw new Error('Invalid vault data.');
        const profile = cleanProfile(data.profile);
        let resume = null;
        if (data.resume !== null) {
            if (!data.resume || typeof data.resume.name !== 'string' || !data.resume.name ||
                data.resume.name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(data.resume.name)) {
                throw new Error('Invalid resume filename.');
            }
            const bytes = decode(data.resume.bytes, MAX_RESUME);
            if (!bytes.length) throw new Error('Resume is empty.');
            resume = { name: data.resume.name, bytes: data.resume.bytes };
        }
        return { profile, resume };
    }

    function createVault() {
        let state = null;
        let generation = 0;
        let busy = false;
        const crypto = root.crypto;
        const locks = root.navigator && root.navigator.locks;

        function requireSupport() {
            if (root.isSecureContext !== true || !crypto || !crypto.subtle || !crypto.getRandomValues ||
                !locks || typeof locks.request !== 'function') {
                throw new Error('Vault requires Web Crypto, browser storage and Web Locks in a secure context.');
            }
        }
        function read() {
            try { return root.localStorage.getItem(KEY); }
            catch (error) { throw new Error('Vault storage is unavailable.'); }
        }
        function random(length) {
            return crypto.getRandomValues(new Uint8Array(length));
        }
        async function derive(passphrase, salt) {
            const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
            return crypto.subtle.deriveKey(
                { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
                material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
            );
        }
        function parse(raw) {
            if (typeof raw !== 'string' || raw.length > MAX_RECORD) throw new Error('Invalid vault data.');
            let record;
            try { record = JSON.parse(raw); } catch (error) { throw new Error('Invalid vault data.'); }
            if (!record || record.version !== 1 || record.iterations !== ITERATIONS) throw new Error('Unsupported or invalid vault.');
            const salt = decode(record.salt, 16);
            const iv = decode(record.iv, 12);
            const ciphertext = decode(record.ciphertext, 1600000);
            if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16) throw new Error('Invalid vault data.');
            return { salt, iv, ciphertext };
        }
        async function exclusive(operation) {
            if (busy) throw new Error('Another vault operation is in progress.');
            busy = true;
            const currentGeneration = generation;
            try { return await operation(currentGeneration); }
            finally { busy = false; }
        }
        function checkGeneration(expected) {
            if (generation !== expected) throw new Error('Vault was locked; operation cancelled.');
        }
        async function encryptAndSave(key, salt, data, expected, token) {
            const iv = random(12);
            const plaintext = encoder.encode(JSON.stringify(data));
            let ciphertext;
            try {
                ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
            } finally {
                plaintext.fill(0);
            }
            checkGeneration(token);
            const raw = JSON.stringify({ version: 1, iterations: ITERATIONS, salt: encode(salt), iv: encode(iv), ciphertext: encode(ciphertext) });
            if (raw.length > MAX_RECORD) throw new Error('Vault exceeds the size limit.');
            await locks.request(LOCK, { mode: 'exclusive' }, () => {
                checkGeneration(token);
                if (read() !== expected) throw new Error('Vault changed in another tab. Lock and unlock before retrying.');
                try { root.localStorage.setItem(KEY, raw); }
                catch (error) { throw new Error('Vault could not be saved; browser storage may be full or blocked.'); }
            });
            checkGeneration(token);
            return raw;
        }
        return {
            exists() { requireSupport(); return read() !== null; },
            isUnlocked() { return state !== null; },
            lock() { generation++; state = null; },
            async create(passphrase) {
                return exclusive(async token => {
                    requireSupport();
                    if (state) throw new Error('Lock the current vault first.');
                    if (typeof passphrase !== 'string' || passphrase.length < 12 || passphrase.length > 1024) {
                        throw new Error('Use a passphrase between 12 and 1024 characters.');
                    }
                    if (read() !== null) throw new Error('A vault already exists; unlock it instead.');
                    const salt = random(16);
                    const key = await derive(passphrase, salt);
                    const data = { profile: cleanProfile({}), resume: null };
                    const raw = await encryptAndSave(key, salt, data, null, token);
                    state = { key, salt, data, raw };
                });
            },
            async unlock(passphrase) {
                return exclusive(async token => {
                    requireSupport();
                    if (state) throw new Error('Vault is already unlocked.');
                    if (typeof passphrase !== 'string' || passphrase.length > 1024) throw new Error('Invalid passphrase.');
                    const raw = read();
                    if (raw === null) throw new Error('No vault exists.');
                    const record = parse(raw);
                    const key = await derive(passphrase, record.salt);
                    let plaintext;
                    let data;
                    try {
                        plaintext = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv }, key, record.ciphertext));
                        data = validateData(JSON.parse(decoder.decode(plaintext)));
                    } catch (error) {
                        throw new Error('Could not unlock: wrong passphrase or damaged vault.');
                    } finally {
                        if (plaintext) plaintext.fill(0);
                    }
                    checkGeneration(token);
                    if (read() !== raw) throw new Error('Vault changed during unlock; retry.');
                    state = { key, salt: record.salt, data, raw };
                });
            },
            getProfile() {
                if (!state) throw new Error('Unlock the vault first.');
                return Object.assign({}, state.data.profile);
            },
            getResume() {
                if (!state) throw new Error('Unlock the vault first.');
                const resume = state.data.resume;
                return resume ? { name: resume.name, bytes: decode(resume.bytes, MAX_RESUME) } : null;
            },
            async save(profile, resume) {
                return exclusive(async token => {
                    requireSupport();
                    if (!state) throw new Error('Unlock the vault first.');
                    const current = state;
                    let storedResume = current.data.resume;
                    if (resume !== undefined) {
                        if (!resume || typeof resume.name !== 'string' || !(resume.bytes instanceof Uint8Array) ||
                            !resume.bytes.length || resume.bytes.length > MAX_RESUME) {
                            throw new Error('Choose a nonempty resume no larger than 1 MiB.');
                        }
                        storedResume = { name: resume.name, bytes: encode(resume.bytes) };
                    }
                    const data = validateData({ profile: cleanProfile(profile), resume: storedResume });
                    const raw = await encryptAndSave(current.key, current.salt, data, current.raw, token);
                    state = { key: current.key, salt: current.salt, data, raw };
                });
            }
        };
    }

    const api = { createVault, MAX_RESUME };
    root.NovaApplyVault = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
