/* ========================================
   N.O.V.A AUTO APPLY
   Review-only job search, strict filtering, duplicate protection and local tracking.
======================================== */
(function (root) {
    'use strict';

    const LEGACY_PROFILE_KEY = 'nova_auto_apply_profile_v1';
    const LEGACY_TRACKER_KEY = 'nova_auto_apply_tracker_v1';
    const PROFILE_KEY = 'nova_auto_apply_search_profile_v2';
    const TRACKER_KEY = 'nova_auto_apply_search_tracker_v2';
    const PAUSED_KEY = 'nova_auto_apply_paused_v1';

    const STATUS = {
        MATCHED: 'matched',
        USER_REPORTED_APPLIED: 'user_reported_applied',
        LEGACY_UNVERIFIED: 'legacy_unverified',
        UNSUPPORTED: 'unsupported'
    };

    const EXPERIENCE_LEVELS = [
        { id: 'internship', label: 'Internship', pattern: /\b(intern|internship|co-?op)\b/i },
        { id: 'entry', label: 'Entry level', pattern: /\b(entry[- ]level|junior|jr\.?|graduate|new grad|associate)\b/i },
        { id: 'mid', label: 'Mid level', pattern: /\b(mid[- ]level|intermediate|level ii|\bii\b)\b/i },
        { id: 'senior', label: 'Senior', pattern: /\b(senior|sr\.?|staff|level iii|\biii\b)\b/i },
        { id: 'lead', label: 'Lead / Principal', pattern: /\b(lead|principal|architect|head of|manager)\b/i },
        { id: 'executive', label: 'Director / Executive', pattern: /\b(director|vp|vice president|chief|cto|ceo)\b/i }
    ];
    const WORK_TYPES = ['remote', 'hybrid', 'onsite'];
    const EMPLOYMENT_TYPES = [
        { id: 'full_time', label: 'Full-time', pattern: /\bfull[- _]?time\b/i },
        { id: 'part_time', label: 'Part-time', pattern: /\bpart[- _]?time\b/i },
        { id: 'contract', label: 'Contract', pattern: /\b(contract|contractor|freelance)\b/i },
        { id: 'internship', label: 'Internship', pattern: /\b(intern|internship)\b/i },
        { id: 'temporary', label: 'Temporary', pattern: /\b(temporary|temp)\b/i }
    ];
    const JOB_SITES = [
        { id: 'remotive', label: 'Remotive (remote jobs)' },
        { id: 'arbeitnow', label: 'Arbeitnow' }
    ];

    const DEFAULT_PROFILE = {
        jobTitles: '',
        location: '',
        experienceLevels: [],
        workTypes: [],
        salaryMin: '',
        salaryMax: '',
        allowUnlistedSalary: false,
        employmentTypes: [],
        keywords: '',
        exclusions: '',
        site: 'remotive',
        maxPerRun: 10
    };
    const PROFILE_FIELDS = Object.keys(DEFAULT_PROFILE);

    /* ---------- pure helpers ---------- */

    function normalize(text) {
        return String(text || '').toLowerCase().replace(/<[^>]*>/g, ' ').replace(/[^a-z0-9+#.\s]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    function splitList(text) {
        return String(text || '').split(/[,\n;]/).map(s => s.trim()).filter(Boolean);
    }

    function containsTerm(haystack, term) {
        const h = ' ' + normalize(haystack) + ' ';
        const t = normalize(term);
        return !!t && h.includes(' ' + t + ' ');
    }

    function containsAllWords(haystack, term) {
        const words = normalize(term).split(' ').filter(Boolean);
        const h = ' ' + normalize(haystack) + ' ';
        return words.length > 0 && words.every(w => h.includes(' ' + w + ' ') || h.includes(' ' + w + 's '));
    }

    function parseSalaryRange(text) {
        const raw = String(text || '').toLowerCase();
        if (!/\d/.test(raw)) return null;
        const hourly = /(\/\s*h(ou)?r|per hour|hourly)/.test(raw);
        const nums = [];
        const re = /(\d[\d,]*(?:\.\d+)?)\s*(k)?/g;
        let m;
        while ((m = re.exec(raw))) {
            let value = parseFloat(m[1].replace(/,/g, ''));
            if (m[2]) value *= 1000;
            if (value >= (hourly ? 7 : 1000)) nums.push(value);
        }
        if (!nums.length) return null;
        const scale = hourly ? 2080 : 1;
        return { min: Math.min(...nums) * scale, max: Math.max(...nums) * scale };
    }

    function inferExperience(job) {
        const title = job.title || '';
        for (let i = EXPERIENCE_LEVELS.length - 1; i >= 0; i--) {
            if (EXPERIENCE_LEVELS[i].pattern.test(title)) return EXPERIENCE_LEVELS[i].id;
        }
        const years = /(\d+)\s*\+?\s*(?:years|yrs)/i.exec(job.description || '');
        if (years) {
            const y = parseInt(years[1], 10);
            if (y <= 1) return 'entry';
            if (y <= 4) return 'mid';
            if (y <= 8) return 'senior';
            return 'lead';
        }
        return null;
    }

    function inferWorkType(job) {
        const text = [job.title, job.location, job.workTypeText].join(' ');
        if (job.remote === true || /\bremote\b|work from home|anywhere/i.test(text)) return 'remote';
        if (/\bhybrid\b/i.test(text)) return 'hybrid';
        if (job.remote === false || /\bon-?site\b|\bin[- ]office\b/i.test(text)) return 'onsite';
        return null;
    }

    function inferEmploymentType(job) {
        const text = [(job.employmentTypes || []).join(' '), job.title].join(' ');
        const found = EMPLOYMENT_TYPES.filter(t => t.pattern.test(text)).map(t => t.id);
        return found.length ? found : null;
    }

    function isProfileComplete(profile) {
        const missing = [];
        if (!splitList(profile.jobTitles).length) missing.push('job title');
        if (!JOB_SITES.some(site => site.id === profile.site)) missing.push('supported job source');
        const min = profile.salaryMin === '' ? 0 : Number(profile.salaryMin);
        const max = profile.salaryMax === '' ? 0 : Number(profile.salaryMax);
        if (!Number.isFinite(min) || min < 0 || !Number.isFinite(max) || max < 0 || (min && max && min > max)) {
            missing.push('valid salary range');
        }
        return { complete: missing.length === 0, missing };
    }

    // Returns { match: boolean, reason: string }. Anything that cannot be verified against a set filter is rejected.
    function evaluateJob(job, profile) {
        const titles = splitList(profile.jobTitles);
        if (titles.length && !titles.some(t => containsAllWords(job.title, t))) {
            return { match: false, reason: 'Title does not match' };
        }

        const exclusions = splitList(profile.exclusions);
        const searchable = [job.title, job.company, job.description].join(' ');
        const hit = exclusions.find(x => containsTerm(searchable, x));
        if (hit) return { match: false, reason: `Contains excluded term "${hit}"` };

        const keywords = splitList(profile.keywords);
        if (keywords.length && !keywords.some(k => containsTerm(searchable, k))) {
            return { match: false, reason: 'No keyword matched' };
        }

        const workType = inferWorkType(job);
        if (profile.workTypes.length) {
            if (!workType) return { match: false, reason: 'Work type could not be verified' };
            if (!profile.workTypes.includes(workType)) return { match: false, reason: `Work type is ${workType}` };
        }

        const locations = splitList(profile.location);
        if (locations.length) {
            const remoteOkay = workType === 'remote' && profile.workTypes.includes('remote');
            const locationText = job.location || '';
            if (!remoteOkay && !locations.some(l => containsTerm(locationText, l))) {
                return { match: false, reason: 'Location does not match' };
            }
        }

        if (profile.experienceLevels.length) {
            const level = inferExperience(job);
            if (!level) return { match: false, reason: 'Experience level could not be verified' };
            if (!profile.experienceLevels.includes(level)) return { match: false, reason: `Experience level is ${level}` };
        }

        if (profile.employmentTypes.length) {
            const types = inferEmploymentType(job);
            if (!types) return { match: false, reason: 'Employment type could not be verified' };
            if (!types.some(t => profile.employmentTypes.includes(t))) return { match: false, reason: 'Employment type does not match' };
        }

        const minWanted = parseFloat(profile.salaryMin) || 0;
        const maxWanted = parseFloat(profile.salaryMax) || 0;
        if (minWanted || maxWanted) {
            const range = parseSalaryRange(job.salary);
            if (!range) {
                if (!profile.allowUnlistedSalary) return { match: false, reason: 'Salary not listed' };
            } else {
                if (minWanted && range.max < minWanted) return { match: false, reason: 'Salary below minimum' };
                if (maxWanted && range.min > maxWanted) return { match: false, reason: 'Salary above maximum' };
            }
        }

        return { match: true, reason: 'Matches profile' };
    }

    function jobKeys(job) {
        const keys = [];
        if (job.source && job.id) keys.push(`id:${job.source}:${job.id}`);
        if (job.url) keys.push('url:' + String(job.url).split('?')[0].replace(/\/+$/, '').toLowerCase());
        const company = normalize(job.company);
        const title = normalize(job.title);
        const location = normalize(job.location);
        if (company || title || location) keys.push(`co:${company}|${title}|${location}`);
        return keys;
    }

    function findDuplicate(job, entries) {
        const keys = new Set(jobKeys(job));
        return entries.find(e => (e.keys || []).some(k => keys.has(k))) || null;
    }

    /* ---------- storage ---------- */

    function load(key, fallback) {
        try {
            const raw = root.localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function save(key, value) {
        try {
            root.localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            console.warn('Auto-Apply: could not save', key, e);
            return false;
        }
    }

    function sanitizeProfile(profile) {
        const input = profile && typeof profile === 'object' ? profile : {};
        const clean = Object.assign({}, DEFAULT_PROFILE);
        PROFILE_FIELDS.forEach(key => {
            if (input[key] !== undefined) clean[key] = input[key];
        });
        ['jobTitles', 'location', 'salaryMin', 'salaryMax', 'keywords', 'exclusions'].forEach(key => {
            clean[key] = String(clean[key] == null ? '' : clean[key]).slice(0, 500);
        });
        ['experienceLevels', 'workTypes', 'employmentTypes'].forEach(key => {
            const allowed = key === 'experienceLevels' ? EXPERIENCE_LEVELS.map(x => x.id)
                : key === 'workTypes' ? WORK_TYPES : EMPLOYMENT_TYPES.map(x => x.id);
            clean[key] = Array.isArray(clean[key]) ? clean[key].filter(value => allowed.includes(value)) : [];
        });
        if (!JOB_SITES.some(site => site.id === clean.site)) clean.site = DEFAULT_PROFILE.site;
        clean.allowUnlistedSalary = clean.allowUnlistedSalary === true;
        clean.maxPerRun = Math.min(50, Math.max(1, parseInt(clean.maxPerRun, 10) || 10));
        return clean;
    }

    function loadProfile() {
        return sanitizeProfile(load(PROFILE_KEY, {}));
    }

    function saveProfile(profile) {
        try {
            const raw = root.localStorage.getItem(PROFILE_KEY);
            const existing = raw === null ? {} : JSON.parse(raw);
            if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return false;
            return save(PROFILE_KEY, Object.assign({}, existing, sanitizeProfile(profile)));
        } catch (error) {
            return false;
        }
    }

    function safeJob(job) {
        job = job && typeof job === 'object' ? job : {};
        const url = String(job.url || '');
        let safeUrl = '';
        try {
            const parsed = new URL(url, root.location && root.location.href);
            if (parsed.protocol === 'https:' || parsed.protocol === 'http:') safeUrl = parsed.href;
        } catch (error) { /* keep invalid links out of saved candidates */ }
        return {
            source: String(job.source || '').slice(0, 80),
            id: String(job.id || '').slice(0, 160),
            url: safeUrl,
            title: String(job.title || '').slice(0, 300),
            company: String(job.company || '').slice(0, 200),
            location: String(job.location || '').slice(0, 200),
            remote: job.remote === true ? true : job.remote === false ? false : null,
            salary: String(job.salary || '').slice(0, 200),
            employmentTypes: Array.isArray(job.employmentTypes) ? job.employmentTypes.map(x => String(x).slice(0, 80)) : []
        };
    }

    function safeTrackerEntry(entry, legacy) {
        entry = entry && typeof entry === 'object' ? entry : {};
        const job = safeJob(entry.job || entry);
        const keys = jobKeys(job);
        const wasApplied = entry.status === STATUS.USER_REPORTED_APPLIED;
        const wasMatched = entry.status === STATUS.MATCHED;
        return {
            keys: keys.length ? keys : jobKeys(job),
            addedAt: Number(entry.addedAt) || Date.now(),
            updatedAt: Number(entry.updatedAt) || Number(entry.addedAt) || Date.now(),
            title: job.title,
            company: job.company,
            location: job.location,
            url: job.url,
            source: job.source,
            job,
            legacy: !!legacy,
            status: wasApplied ? STATUS.USER_REPORTED_APPLIED : wasMatched ? STATUS.MATCHED : STATUS.LEGACY_UNVERIFIED,
            detail: legacy
                ? `Earlier record${entry.status ? ' (previous status: ' + String(entry.status).slice(0, 100) + ')' : ''}; AI5 cannot verify a submission. Original data is retained.`
                : wasApplied
                ? 'Marked by you as applied manually; AI5 has not independently verified this.'
                : wasMatched
                    ? 'Matched your filters. Review the listing and apply on the employer site.'
                    : 'Previous status cannot be verified. Check the employer site before acting.'
        };
    }

    function loadCurrentTracker() {
        const entries = load(TRACKER_KEY, []);
        return Array.isArray(entries) ? entries.map(entry => safeTrackerEntry(entry, false)) : [];
    }

    function loadTracker() {
        const previous = load(LEGACY_TRACKER_KEY, []);
        return loadCurrentTracker().concat(Array.isArray(previous)
            ? previous.map(entry => safeTrackerEntry(entry, true)) : []);
    }

    function clearLegacyData(kind) {
        const key = kind === 'profile' ? LEGACY_PROFILE_KEY : kind === 'history' ? LEGACY_TRACKER_KEY : null;
        if (!key) return false;
        try {
            root.localStorage.removeItem(key);
            return root.localStorage.getItem(key) === null;
        } catch (error) {
            return false;
        }
    }

    function recordEntry(job, status, detail) {
        let entries;
        try {
            const raw = root.localStorage.getItem(TRACKER_KEY);
            entries = raw === null ? [] : JSON.parse(raw);
            if (!Array.isArray(entries)) return null;
        } catch (error) {
            return null;
        }
        const storedJob = safeJob(job);
        const keys = jobKeys(storedJob);
        const existing = entries.find(e => safeTrackerEntry(e, false).keys.some(k => keys.includes(k)));
        if (existing) {
            const current = safeTrackerEntry(existing, false);
            return status === STATUS.MATCHED ? current : Object.assign({}, current, {
                status: STATUS.LEGACY_UNVERIFIED,
                detail: 'Previous status cannot be verified. Check the employer site before acting.'
            });
        }
        const supportedStatus = status === STATUS.MATCHED ? STATUS.MATCHED : STATUS.LEGACY_UNVERIFIED;
        const entry = Object.assign({ keys, addedAt: Date.now() }, {
            keys,
            title: storedJob.title, company: storedJob.company, location: storedJob.location, url: storedJob.url,
            source: storedJob.source, job: storedJob, status: supportedStatus,
            detail: supportedStatus === STATUS.LEGACY_UNVERIFIED
                ? 'Previous status cannot be verified. Check the employer site before acting.'
                : detail || '', updatedAt: Date.now()
        });
        entries.unshift(entry);
        return save(TRACKER_KEY, entries) ? entry : null;
    }

    function setEntryStatus(entryKey, status) {
        if (status !== STATUS.USER_REPORTED_APPLIED) return false;
        let entries;
        try {
            const raw = root.localStorage.getItem(TRACKER_KEY);
            entries = raw === null ? [] : JSON.parse(raw);
            if (!Array.isArray(entries)) return false;
        } catch (error) {
            return false;
        }
        const entry = entries.find(item => safeTrackerEntry(item, false).keys.includes(entryKey));
        if (!entry || entry.status !== STATUS.MATCHED) return false;
        entry.status = STATUS.USER_REPORTED_APPLIED;
        entry.detail = 'Marked by you as applied manually; AI5 has not independently verified this.';
        entry.updatedAt = Date.now();
        return save(TRACKER_KEY, entries);
    }

    function saveTracker(entries) {
        const clean = Array.isArray(entries) ? entries.map(entry => safeTrackerEntry(entry, false)) : [];
        return save(TRACKER_KEY, clean);
    }

    let paused = load(PAUSED_KEY, false) === true;
    let running = false;
    let activeController = null;

    function setPaused(value) {
        paused = !!value;
        save(PAUSED_KEY, paused);
        return paused;
    }

    function stopRun() {
        if (!activeController) return false;
        activeController.abort();
        return true;
    }

    function getRunState() {
        return { running, paused };
    }

    /* ---------- job sources ---------- */

    async function fetchJson(url, signal) {
        const response = await fetch(url, { headers: { Accept: 'application/json' }, signal });
        if (!response.ok) throw new Error(`Job source returned ${response.status}`);
        return response.json();
    }

    const sourceFetchers = {
        async remotive(profile, signal) {
            const term = splitList(profile.jobTitles)[0] || '';
            const data = await fetchJson(`https://remotive.com/api/remote-jobs?limit=100&search=${encodeURIComponent(term)}`, signal);
            return (data.jobs || []).map(j => ({
                source: 'remotive', id: String(j.id), url: j.url, title: j.title, company: j.company_name,
                location: j.candidate_required_location || '', remote: true, salary: j.salary || '',
                employmentTypes: j.job_type ? [j.job_type] : [], description: j.description || ''
            }));
        },
        async arbeitnow(profile, signal) {
            const data = await fetchJson('https://www.arbeitnow.com/api/job-board-api', signal);
            return (data.data || []).map(j => ({
                source: 'arbeitnow', id: String(j.slug), url: j.url, title: j.title, company: j.company_name,
                location: j.location || '', remote: j.remote === true ? true : undefined, salary: '',
                employmentTypes: j.job_types || [], description: j.description || ''
            }));
        }
    };

    async function submitApplication(job, profile, answers, authorization) {
        if (authorization !== true) {
            return { status: STATUS.UNSUPPORTED, reason: 'Explicit user authorization is required; no submission was attempted.' };
        }
        return { status: STATUS.UNSUPPORTED, reason: 'No authorized application integration is configured; no submission was attempted.' };
    }

    async function retryWithAnswers() {
        return {
            status: STATUS.UNSUPPORTED,
            reason: 'AI5 does not submit applications or retain application answers. Open the employer listing to continue manually.'
        };
    }

    // Drafts intentionally live only in memory and are scoped to one saved listing.
    function createPreparationStore() {
        const drafts = new Map();
        const fields = ['name', 'email', 'phone', 'notes', 'resumeName'];
        return {
            get(key) { return Object.assign({}, drafts.get(key) || {}); },
            update(key, field, value) {
                if (!key || !fields.includes(field) || typeof value !== 'string') return false;
                const draft = drafts.get(key) || {};
                draft[field] = value.slice(0, field === 'notes' ? 10000 : 500);
                drafts.set(key, draft);
                return true;
            },
            clear() { drafts.clear(); }
        };
    }

    async function runOnce(options) {
        const opts = options || {};
        const summary = { found: 0, matched: 0, skipped: 0, duplicates: 0, limited: 0, stopped: false, paused: false, error: '' };
        if (running) return Object.assign(summary, { error: 'A run is already in progress' });
        if (paused) return Object.assign(summary, { paused: true });
        const profile = loadProfile();
        const check = isProfileComplete(profile);
        if (!check.complete) return Object.assign(summary, { error: `Profile incomplete: ${check.missing.join(', ')}` });

        running = true;
        activeController = typeof AbortController !== 'undefined' ? new AbortController() : null;
        try {
            const fetcher = (opts.fetchers || sourceFetchers)[profile.site];
            if (!fetcher) throw new Error('Selected job site is not supported');
            const jobs = await fetcher(profile, activeController && activeController.signal);
            if (!Array.isArray(jobs)) throw new Error('Job source returned an invalid result');
            if (activeController && activeController.signal.aborted) {
                summary.stopped = true;
                return summary;
            }
            summary.found = jobs.length;
            if (paused) {
                summary.paused = true;
                return summary;
            }
            let matched = 0;
            const cap = Math.max(1, parseInt(profile.maxPerRun, 10) || 10);

            for (const job of jobs) {
                if (activeController && activeController.signal.aborted) {
                    summary.stopped = true;
                    break;
                }
                if (paused) {
                    summary.paused = true;
                    break;
                }
                if (findDuplicate(job, loadTracker())) { summary.duplicates++; continue; }
                const verdict = evaluateJob(job, profile);
                if (!verdict.match) {
                    summary.skipped++;
                    continue;
                }
                if (matched >= cap) {
                    summary.limited++;
                    continue;
                }
                if (!recordEntry(job, STATUS.MATCHED, 'Matched your filters. Review the listing and apply on the employer site.')) {
                    throw new Error('Could not save this match. Browser storage may be full or blocked; earlier saved matches remain available.');
                }
                matched++;
                summary.matched++;
            }
        } catch (error) {
            if (activeController && activeController.signal.aborted) summary.stopped = true;
            else summary.error = error.message || String(error);
        } finally {
            running = false;
            activeController = null;
        }
        return summary;
    }

    const api = {
        STATUS, EXPERIENCE_LEVELS, WORK_TYPES, EMPLOYMENT_TYPES, JOB_SITES,
        evaluateJob, parseSalaryRange, jobKeys, findDuplicate, isProfileComplete,
        normalize, splitList, runOnce, submitApplication, retryWithAnswers, recordEntry, setEntryStatus,
        loadProfile, loadTracker, saveProfile, saveTracker, clearLegacyData, setPaused, stopRun, getRunState, DEFAULT_PROFILE,
        createPreparationStore
    };
    root.NovaAutoApply = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;

    /* ---------- UI ---------- */

    if (!root.document) return;
    const doc = root.document;
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let modal = null;
    let returnFocus = null;
    const preparation = createPreparationStore();
    const vault = root.NovaApplyVault ? root.NovaApplyVault.createVault() : null;
    let vaultUiGeneration = 0;
    let vaultUiBusy = false;
    let activeTab = null;
    let pendingFileReader = null;
    const resumeUrls = new Set();

    const ICON_SVG = '<svg class="auto-apply-icon" viewBox="0 0 24 24" width="1.15em" height="1.15em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7"/>' +
        '<rect x="3" y="7" width="18" height="13" rx="2.5"/>' +
        '<path d="M13.2 9.6 9.6 14.2h2.5l-.9 3.6 3.7-4.7h-2.6z" fill="currentColor" stroke-width="1"/></svg>';

    function injectStyles() {
        if (doc.getElementById('autoApplyStyles')) return;
        const style = doc.createElement('style');
        style.id = 'autoApplyStyles';
        style.textContent = `
            #autoApplyModal .modal-content { max-width: 900px; width: min(900px, calc(100% - 1.25rem)); max-height: min(92vh, 900px); overflow: auto; }
            #autoApplyModal button, #autoApplyModal a, #autoApplyModal input, #autoApplyModal select, #autoApplyModal textarea { font: inherit; }
            #autoApplyModal :focus-visible { outline: 2px solid #6bd5ff; outline-offset: 2px; }
            .aa-tabs { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; border-bottom: 1px solid rgba(0,170,255,.25); }
            .aa-tab { background: transparent; border: 0; border-bottom: 2px solid transparent; color: #9ed8ff; padding: .6rem .9rem; cursor: pointer; }
            .aa-tab.active { border-bottom-color: #00bfff; color: #fff; }
            .aa-grid { display: grid; grid-template-columns: 1fr 1fr; gap: .8rem 1rem; }
            .aa-field { display: flex; flex-direction: column; gap: .3rem; color: #cfe9ff; font-size: .85rem; }
            .aa-field.full { grid-column: 1 / -1; }
            .aa-field input[type=text], .aa-field input[type=number], .aa-field input[type=email], .aa-field input[type=password], .aa-field select, .aa-field textarea {
                background: rgba(0,17,34,.8); color: #fff; border: 1px solid rgba(0,170,255,.35); border-radius: 8px; padding: .5rem .6rem; font: inherit; }
            .aa-checks { display: flex; flex-wrap: wrap; gap: .4rem .9rem; }
            .aa-checks label { display: inline-flex; align-items: center; gap: .35rem; }
            .aa-actions { display: flex; flex-wrap: wrap; gap: .6rem; margin-top: 1rem; align-items: center; }
            .aa-btn { background: rgba(0,170,255,.14); border: 1px solid rgba(0,170,255,.5); color: #fff; padding: .55rem 1rem; border-radius: 8px; cursor: pointer; }
            .aa-btn.primary { background: linear-gradient(135deg,#0088dd,#00aaff); }
            .aa-btn.danger { border-color: rgba(255,90,90,.6); }
            .aa-btn:disabled { opacity: .5; cursor: not-allowed; }
            .aa-note { font-size: .78rem; color: #8fb8d6; }
            .aa-msg { margin-top: .8rem; padding: .6rem .8rem; border-radius: 8px; background: rgba(0,170,255,.1); color: #cfe9ff; display: none; }
            .aa-msg.show { display: block; }
            .aa-msg.error { background: rgba(255,80,80,.15); color: #ffb3b3; }
            .aa-capability { border: 1px solid rgba(255,190,60,.55); border-left: 4px solid #ffc45a; padding: .75rem .9rem; margin: 0 0 1rem; background: rgba(255,190,60,.08); color: #ffe4ad; }
            .aa-capability strong { display: block; margin-bottom: .2rem; }
            .aa-capability p { margin: 0; font-size: .82rem; line-height: 1.45; }
            .aa-counts { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: .8rem; }
            .aa-count { padding: .25rem .7rem; border-radius: 5px; border: 1px solid rgba(0,170,255,.4); color: #cfe9ff; font-size: .8rem; }
            .aa-list { display: flex; flex-direction: column; gap: .5rem; max-height: 44vh; overflow-y: auto; }
            .aa-row { border: 1px solid rgba(0,170,255,.25); border-radius: 6px; padding: .7rem .8rem; background: rgba(0,17,34,.55); }
            .aa-row-head { display: flex; justify-content: space-between; gap: .6rem; }
            .aa-row-title { color: #fff; font-weight: 600; }
            .aa-row-meta { color: #8fb8d6; font-size: .78rem; }
            .aa-badge { font-size: .72rem; padding: .2rem .5rem; border-radius: 4px; white-space: nowrap; align-self: flex-start; }
            .aa-badge.matched { background: rgba(0,170,255,.2); color: #9de0ff; }
            .aa-badge.user_reported_applied { background: rgba(60,200,120,.2); color: #7be3a8; }
            .aa-badge.legacy_unverified { background: rgba(255,190,60,.2); color: #ffd98a; }
            .control-btn#autoApplyBtn .auto-apply-icon { display: block; margin: auto; }
            #mobileAutoApplyBtn[hidden] { display: none; }
            @media (max-width: 640px) { .aa-grid { grid-template-columns: 1fr; } }
        `;
        doc.head.appendChild(style);
    }

    function checkGroup(name, options, selected) {
        return `<div class="aa-checks">${options.map(o => {
            const id = typeof o === 'string' ? o : o.id;
            const label = typeof o === 'string' ? o.charAt(0).toUpperCase() + o.slice(1) : o.label;
            return `<label><input type="checkbox" data-group="${name}" value="${esc(id)}" ${selected.includes(id) ? 'checked' : ''}> ${esc(label)}</label>`;
        }).join('')}</div>`;
    }

    function buildModal() {
        modal = doc.createElement('div');
        modal.className = 'modal';
        modal.id = 'autoApplyModal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'autoApplyTitle');
        modal.innerHTML = `
            <div class="modal-content">
                <div class="modal-header">
                    <h3 id="autoApplyTitle">Auto Apply</h3>
                    <button class="modal-close" id="closeAutoApply" type="button" title="Close" aria-label="Close Auto Apply">&times;</button>
                </div>
                <div class="modal-body">
                    <section class="aa-capability" role="note" aria-label="Auto Apply limitations">
                        <strong>Submission blocked · no applications are sent by AI5</strong>
                        <p>Prepare details for each saved job in memory, then apply on the employer's site yourself. AI5 cannot fill or submit forms or verify receipts. Authorized submission requires employer platform access and an authenticated server-side integration; none is configured. Remotive receives the first search title; Arbeitnow is filtered locally.</p>
                    </section>
                    <section class="aa-capability" role="note" aria-label="Earlier stored Auto Apply data">
                        <strong>Privacy warning: earlier data may remain in insecure browser storage</strong>
                        <p>Older Auto Apply profiles and history may contain unencrypted resumes, contact details or answers. They are preserved unchanged and never transmitted by this feature. Enter new search filters separately; earlier profile fields are not imported. Deletion is permanent; it cannot restore data removed by earlier versions. Clear only what you choose on this device.</p>
                        <div class="aa-actions">
                            <button class="aa-btn danger" type="button" id="aaClearLegacyProfile">Delete earlier profile and resume</button>
                            <button class="aa-btn danger" type="button" id="aaClearLegacyHistory">Delete earlier application history</button>
                        </div>
                    </section>
                    <div class="aa-tabs">
                        <button class="aa-tab active" type="button" data-tab="profile" id="aaProfileTabButton" aria-controls="aaProfileTab" aria-selected="true">Search filters</button>
                        <button class="aa-tab" type="button" data-tab="tracker" id="aaTrackerTabButton" aria-controls="aaTrackerTab" aria-selected="false">Saved matches</button>
                        <button class="aa-tab" type="button" data-tab="prepare" id="aaPrepareTabButton" aria-controls="aaPrepareTab" aria-selected="false">Prepare application</button>
                        <button class="aa-tab" type="button" data-tab="vault" id="aaVaultTabButton" aria-controls="aaVaultTab" aria-selected="false">Encrypted vault</button>
                    </div>
                    <div id="aaProfileTab" role="tabpanel" aria-labelledby="aaProfileTabButton"></div>
                    <div id="aaTrackerTab" role="tabpanel" aria-labelledby="aaTrackerTabButton" style="display:none"></div>
                    <div id="aaPrepareTab" role="tabpanel" aria-labelledby="aaPrepareTabButton" style="display:none"></div>
                    <div id="aaVaultTab" role="tabpanel" aria-labelledby="aaVaultTabButton" style="display:none"></div>
                    <div class="aa-msg" id="aaMessage" role="status"></div>
                </div>
            </div>`;
        doc.body.appendChild(modal);

        modal.addEventListener('click', e => { if (e.target === modal) closeModal(); });
        modal.querySelector('#closeAutoApply').addEventListener('click', closeModal);
        modal.querySelector('#aaClearLegacyProfile').addEventListener('click', () => {
            if (!root.confirm('Permanently delete the earlier Auto Apply profile, including any stored resume, contact details, answers and filters? Earlier filters are not imported; re-enter and save any you want to keep first. This cannot be undone.')) return;
            const removed = clearLegacyData('profile');
            showMessage(removed ? 'Earlier profile removed from this browser. Separately saved search filters are unchanged.' : 'Could not remove the earlier profile from browser storage.', !removed);
        });
        modal.querySelector('#aaClearLegacyHistory').addEventListener('click', () => {
            if (!root.confirm('Permanently delete the earlier Auto Apply application history, including any stored answers? This cannot be undone.')) return;
            const removed = clearLegacyData('history');
            if (removed && modal.querySelector('#aaTrackerTab').style.display !== 'none') renderTracker();
            showMessage(removed ? 'Earlier application history removed from this browser. Current saved matches were not deleted.' : 'Could not remove earlier application history from browser storage.', !removed);
        });
        modal.querySelectorAll('.aa-tab').forEach(tab => tab.addEventListener('click', () => showTab(tab.dataset.tab)));
        modal.addEventListener('keydown', e => {
            if (e.key === 'Escape') { e.preventDefault(); closeModal(); return; }
            if (e.key !== 'Tab') return;
            const focusable = Array.from(modal.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]'))
                .filter(el => el.offsetParent !== null);
            if (!focusable.length) return;
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
            else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
        });
    }

    function showMessage(text, isError) {
        const el = modal.querySelector('#aaMessage');
        el.textContent = text || '';
        el.classList.toggle('show', !!text);
        el.classList.toggle('error', !!isError);
    }

    function clearSensitivePanel(holder) {
        holder.querySelectorAll('input, textarea').forEach(input => { input.value = ''; });
        holder.replaceChildren();
    }

    function revokeResumeUrls() {
        resumeUrls.forEach(url => root.URL.revokeObjectURL(url));
        resumeUrls.clear();
    }

    function lockVault() {
        vaultUiGeneration++;
        if (vault) vault.lock();
        if (pendingFileReader) {
            try { pendingFileReader.abort(); } catch (error) { /* already finished */ }
            pendingFileReader = null;
        }
        preparation.clear();
        if (modal) {
            clearSensitivePanel(modal.querySelector('#aaVaultTab'));
            clearSensitivePanel(modal.querySelector('#aaPrepareTab'));
        }
        revokeResumeUrls();
    }

    function showTab(name) {
        if (name === activeTab) return;
        let interrupted = false;
        if (activeTab === 'vault') {
            if (vaultUiBusy) { lockVault(); interrupted = true; }
            else clearSensitivePanel(modal.querySelector('#aaVaultTab'));
        }
        if (activeTab === 'prepare') clearSensitivePanel(modal.querySelector('#aaPrepareTab'));
        activeTab = name;
        modal.querySelectorAll('.aa-tab').forEach(t => {
            const active = t.dataset.tab === name;
            t.classList.toggle('active', active);
            t.setAttribute('aria-selected', String(active));
        });
        modal.querySelector('#aaProfileTab').style.display = name === 'profile' ? '' : 'none';
        modal.querySelector('#aaTrackerTab').style.display = name === 'tracker' ? '' : 'none';
        modal.querySelector('#aaPrepareTab').style.display = name === 'prepare' ? '' : 'none';
        modal.querySelector('#aaVaultTab').style.display = name === 'vault' ? '' : 'none';
        if (name === 'tracker') renderTracker();
        if (name === 'prepare') renderPreparation();
        if (name === 'vault') renderVault();
        if (interrupted) showMessage('Vault operation interrupted and vault locked. Reopen it to check whether a save completed.', true);
    }

    function renderVault() {
        const holder = modal.querySelector('#aaVaultTab');
        clearSensitivePanel(holder);
        let exists;
        try {
            if (!vault) throw new Error('Vault module unavailable.');
            exists = vault.exists();
        } catch (error) {
            lockVault();
            holder.innerHTML = `<p class="aa-msg show error" role="alert">${esc(error.message)}</p>`;
            return;
        }
        const unlocked = vault.isUnlocked();
        const profile = unlocked ? vault.getProfile() : {};
        holder.innerHTML = `
            <section class="aa-capability" role="note">
                <strong>Encrypted on this browser only · no recovery service</strong>
                <p>AES-GCM encrypts your profile and selected resume locally using a passphrase-derived key. Use a long, unique passphrase: if lost, the vault cannot be recovered. Browser storage can be cleared or unavailable; keep your original resume and a separate backup. This is not server authentication or cross-device security. Other scripts or malware can access data while unlocked.</p>
            </section>
            ${unlocked ? `
                <p class="aa-note">Unlocked. Unsaved edits are discarded when changing tabs or closing. The vault locks when Auto Apply closes.</p>
                <div class="aa-grid">
                    <label class="aa-field">Name <input type="text" id="aaVaultName" maxlength="500" autocomplete="off"></label>
                    <label class="aa-field">Email <input type="email" id="aaVaultEmail" maxlength="500" autocomplete="off"></label>
                    <label class="aa-field">Phone <input type="text" id="aaVaultPhone" maxlength="500" autocomplete="off"></label>
                    <label class="aa-field">Replace resume (optional, max 1 MiB) <input type="file" id="aaVaultResume"></label>
                    <label class="aa-field full">Reusable notes <textarea id="aaVaultNotes" maxlength="10000" rows="4" autocomplete="off" spellcheck="false"></textarea></label>
                </div>
                <p class="aa-note">A selected file is encrypted on save. Leaving it empty keeps the existing resume. Downloads are local; no employer receives your data from AI5.</p>
                <div class="aa-actions">
                    <button class="aa-btn primary" type="button" id="aaVaultSave">Save encrypted changes</button>
                    <button class="aa-btn" type="button" id="aaVaultDownload">Download saved resume</button>
                    <button class="aa-btn" type="button" id="aaVaultLock">Lock vault</button>
                </div>` : `
                <label class="aa-field">${exists ? 'Vault passphrase' : 'New vault passphrase (at least 12 characters)'}
                    <input type="password" id="aaVaultPassphrase" autocomplete="off" spellcheck="false" maxlength="1024"></label>
                ${exists ? '' : '<label class="aa-field">Confirm passphrase <input type="password" id="aaVaultConfirm" autocomplete="off" spellcheck="false" maxlength="1024"></label>'}
                <div class="aa-actions"><button class="aa-btn primary" type="button" id="aaVaultOpen">${exists ? 'Unlock vault' : 'Create encrypted vault'}</button></div>`}`;
        if (!unlocked) {
            holder.querySelector('#aaVaultOpen').addEventListener('click', async () => {
                if (vaultUiBusy) return;
                let passphrase = holder.querySelector('#aaVaultPassphrase').value;
                holder.querySelector('#aaVaultPassphrase').value = '';
                if (!exists) {
                    const confirmInput = holder.querySelector('#aaVaultConfirm');
                    const matches = confirmInput.value === passphrase;
                    confirmInput.value = '';
                    if (!matches) { passphrase = ''; showMessage('Passphrases do not match.', true); return; }
                    if (!root.confirm('Create a new encrypted local vault? A lost passphrase cannot be recovered.')) { passphrase = ''; return; }
                }
                const token = vaultUiGeneration;
                vaultUiBusy = true;
                try {
                    const operation = exists ? vault.unlock(passphrase) : vault.create(passphrase);
                    passphrase = '';
                    await operation;
                    if (token === vaultUiGeneration) { renderVault(); showMessage(exists ? 'Vault unlocked locally.' : 'Encrypted vault created locally.'); }
                } catch (error) {
                    if (token === vaultUiGeneration) showMessage(error.message, true);
                } finally {
                    passphrase = '';
                    vaultUiBusy = false;
                }
            });
            return;
        }
        ['name', 'email', 'phone', 'notes'].forEach(field => {
            holder.querySelector('#aaVault' + field.charAt(0).toUpperCase() + field.slice(1)).value = profile[field];
        });
        holder.querySelector('#aaVaultLock').addEventListener('click', () => {
            lockVault();
            renderVault();
            showMessage('Vault locked. Temporary drafts and unsaved edits were discarded.');
        });
        holder.querySelector('#aaVaultSave').addEventListener('click', async () => {
            if (vaultUiBusy) return;
            if (!root.confirm('Save these profile fields and any selected resume over the existing encrypted vault?')) return;
            const profileToSave = {
                name: holder.querySelector('#aaVaultName').value,
                email: holder.querySelector('#aaVaultEmail').value,
                phone: holder.querySelector('#aaVaultPhone').value,
                notes: holder.querySelector('#aaVaultNotes').value
            };
            let file = holder.querySelector('#aaVaultResume').files[0];
            const token = vaultUiGeneration;
            vaultUiBusy = true;
            let resume;
            try {
                if (file) {
                    if (!file.size || file.size > root.NovaApplyVault.MAX_RESUME) throw new Error('Choose a nonempty resume no larger than 1 MiB.');
                    const name = file.name;
                    const bytes = await new Promise((resolve, reject) => {
                        const reader = new root.FileReader();
                        pendingFileReader = reader;
                        reader.onload = () => resolve(new Uint8Array(reader.result));
                        reader.onerror = () => reject(new Error('Could not read the selected resume.'));
                        reader.onabort = () => reject(new Error('Resume reading cancelled.'));
                        reader.readAsArrayBuffer(file);
                    });
                    file = null;
                    pendingFileReader = null;
                    resume = { name, bytes };
                }
                if (token !== vaultUiGeneration) return;
                await vault.save(profileToSave, resume);
                if (token === vaultUiGeneration) { renderVault(); showMessage('Changes saved in the encrypted local vault.'); }
            } catch (error) {
                if (token === vaultUiGeneration) showMessage(error.message, true);
            } finally {
                file = null;
                pendingFileReader = null;
                if (resume) resume.bytes.fill(0);
                Object.keys(profileToSave).forEach(key => { profileToSave[key] = ''; });
                vaultUiBusy = false;
            }
        });
        holder.querySelector('#aaVaultDownload').addEventListener('click', () => {
            let url;
            let link;
            let resume;
            try {
                resume = vault.getResume();
                if (!resume) { showMessage('No resume is saved in this vault.', true); return; }
                url = root.URL.createObjectURL(new Blob([resume.bytes], { type: 'application/octet-stream' }));
                resumeUrls.add(url);
                link = doc.createElement('a');
                link.href = url;
                link.download = resume.name;
                doc.body.appendChild(link);
                link.click();
                link.remove();
                link = null;
                root.setTimeout(() => { root.URL.revokeObjectURL(url); resumeUrls.delete(url); }, 60000);
                showMessage('Resume download started on this device. The downloaded file is not encrypted.');
            } catch (error) {
                if (link) link.remove();
                if (url) { root.URL.revokeObjectURL(url); resumeUrls.delete(url); }
                showMessage('Could not start the local resume download.', true);
            } finally { if (resume) resume.bytes.fill(0); }
        });
    }

    function preparationKey(entry, index) {
        return JSON.stringify([entry.legacy, entry.keys[0], index]);
    }

    function renderPreparation(selectedKey) {
        const holder = modal.querySelector('#aaPrepareTab');
        clearSensitivePanel(holder);
        const entries = loadTracker().map((entry, index) => ({ entry, key: preparationKey(entry, index) }))
            .filter(item => item.entry.keys.length);
        const selection = entries.find(item => item.key === selectedKey);
        const selected = selection && selection.entry;
        const draft = selected ? preparation.get(selectedKey) : {};
        holder.innerHTML = `
            <section class="aa-capability" role="note">
                <strong>Private, temporary preparation · not an application</strong>
                <p>These details stay in this open page's memory, are not encrypted or saved, and disappear when you close Auto Apply, reload or leave. Other scripts on this page or someone with access to this device may see them. Do not enter secrets. Nothing is sent or filled for you.</p>
            </section>
            <label class="aa-field">Choose a saved job
                <select id="aaPrepareJob"><option value="">Select a job</option>${entries.map(item => {
                    const e = item.entry;
                    return `<option value="${esc(item.key)}" ${item === selection ? 'selected' : ''}>${esc(e.title || 'Untitled')} — ${esc(e.company || 'Unknown employer')} (${esc(e.status.replace(/_/g, ' '))})</option>`;
                }).join('')}</select>
            </label>
            ${selected ? `
                <p class="aa-note">Preparing for <strong>${esc(selected.title)}</strong> at ${esc(selected.company)}. ${selected.status !== STATUS.MATCHED ? 'This job has a prior or user-reported status: check the employer site before applying again to avoid duplicates.' : 'Check the employer site for prior applications before submitting.'}</p>
                <div class="aa-grid">
                    <label class="aa-field">Name <input type="text" data-draft="name" autocomplete="off"></label>
                    <label class="aa-field">Email <input type="email" data-draft="email" autocomplete="off"></label>
                    <label class="aa-field">Phone <input type="text" data-draft="phone" autocomplete="off"></label>
                    <label class="aa-field">Resume file name <input type="text" data-draft="resumeName" autocomplete="off" placeholder="Optional reminder"></label>
                    <label class="aa-field full">Your notes or answers <textarea data-draft="notes" rows="5" autocomplete="off" spellcheck="false"></textarea></label>
                </div>
                <p class="aa-note">Enter only facts you have verified. Copy details manually if needed and upload your original resume directly on the employer site; AI5 does not read or upload the file. Employer-specific required questions and submission confirmation must be checked there.</p>
                <div class="aa-actions">${selected.url ? `<a class="aa-btn" href="${esc(selected.url)}" target="_blank" rel="noopener noreferrer">Open listing for manual application</a>` : '<span class="aa-note">No valid listing link is saved.</span>'}
                    <button class="aa-btn" type="button" id="aaUseVault" ${vault && vault.isUnlocked() ? '' : 'disabled'}>Copy unlocked profile into this draft</button>
                    <button class="aa-btn" type="button" disabled>Submit with AI5 · unavailable</button>
                </div>` : '<p class="aa-note">Save a match first, then select it here. Each job has a separate temporary draft.</p>'}`;
        holder.querySelector('#aaPrepareJob').addEventListener('change', e => renderPreparation(e.target.value));
        holder.querySelectorAll('[data-draft]').forEach(input => {
            input.value = draft[input.dataset.draft] || '';
            input.addEventListener('input', () => { preparation.update(selectedKey, input.dataset.draft, input.value); });
        });
        const useVault = holder.querySelector('#aaUseVault');
        if (useVault) useVault.addEventListener('click', () => {
            if (!vault || !vault.isUnlocked()) return;
            if (!root.confirm('Replace this job’s temporary name, email, phone and notes with your unlocked vault profile?')) return;
            const savedProfile = vault.getProfile();
            ['name', 'email', 'phone', 'notes'].forEach(field => preparation.update(selectedKey, field, savedProfile[field]));
            renderPreparation(selectedKey);
            showMessage('Profile copied into this job’s temporary draft; review it before use.');
        });
    }

    function renderProfile() {
        const p = loadProfile();
        const state = getRunState();
        modal.querySelector('#aaProfileTab').innerHTML = `
            <div class="aa-grid">
                <label class="aa-field full">Job titles <span class="aa-note">Separate multiple titles with commas.</span>
                    <input type="text" id="aaTitles" value="${esc(p.jobTitles)}" placeholder="e.g. Software Engineer, Backend Developer" autocomplete="off"></label>
                <label class="aa-field">Location(s) <span class="aa-note">Optional; separate multiple locations with commas.</span>
                    <input type="text" id="aaLocation" value="${esc(p.location)}" placeholder="e.g. Denver, Colorado, United States"></label>
                <label class="aa-field">Public listings source
                    <select id="aaSite" aria-describedby="aaSourceNote">${JOB_SITES.map(s => `<option value="${s.id}" ${p.site === s.id ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
                    <span class="aa-note" id="aaSourceNote">Only these public feeds are supported. Remotive receives the first title term; Arbeitnow is filtered locally.</span></label>
                <div class="aa-field full">Experience level (leave empty for any)
                    ${checkGroup('experienceLevels', EXPERIENCE_LEVELS, p.experienceLevels)}</div>
                <div class="aa-field">Work type (leave empty for any)
                    ${checkGroup('workTypes', WORK_TYPES, p.workTypes)}</div>
                <div class="aa-field">Employment type (leave empty for any)
                    ${checkGroup('employmentTypes', EMPLOYMENT_TYPES, p.employmentTypes)}</div>
                <label class="aa-field">Salary minimum (annual)
                    <input type="number" id="aaSalaryMin" min="0" step="1000" value="${esc(p.salaryMin)}"></label>
                <label class="aa-field">Salary maximum (annual)
                    <input type="number" id="aaSalaryMax" min="0" step="1000" value="${esc(p.salaryMax)}"></label>
                <label class="aa-checks full" style="grid-column:1/-1"><span><input type="checkbox" id="aaUnlisted" ${p.allowUnlistedSalary ? 'checked' : ''}> Keep listings that do not show salary</span></label>
                <label class="aa-field">Keywords (at least one must appear)
                    <input type="text" id="aaKeywords" value="${esc(p.keywords)}" placeholder="python, react"></label>
                <label class="aa-field">Exclude terms
                    <input type="text" id="aaExclusions" value="${esc(p.exclusions)}" placeholder="clearance, unpaid, commission"></label>
                <label class="aa-field">Maximum matches to save per search
                    <input type="number" id="aaMax" min="1" max="50" value="${esc(p.maxPerRun)}"></label>
            </div>
            <p class="aa-note">Filters are approximate checks against public listing text, not a qualification assessment. Review each employer's requirements yourself. LinkedIn, Indeed and Handshake are not integrated.</p>
            <div class="aa-actions">
                <button class="aa-btn" type="button" id="aaSave">Save filters</button>
                <button class="aa-btn primary" type="button" id="aaRun" ${state.running || state.paused ? 'disabled' : ''}>Search and match</button>
                <button class="aa-btn ${state.paused ? '' : 'danger'}" type="button" id="aaToggle">${state.paused ? 'Resume searches' : 'Pause searches'}</button>
                <button class="aa-btn danger" type="button" id="aaStop" ${state.running ? '' : 'disabled'}>Stop current search</button>
                <span class="aa-note" id="aaRunState" aria-live="polite">${state.running ? 'Searching public listings…' : state.paused ? 'Searches paused in this browser.' : 'Ready · no background or scheduled searches.'}</span>
            </div>`;

        modal.querySelector('#aaSave').addEventListener('click', () => { if (collectProfile()) showMessage('Search filters saved separately in this browser. Earlier profile data is unchanged.'); });
        modal.querySelector('#aaRun').addEventListener('click', handleRun);
        modal.querySelector('#aaToggle').addEventListener('click', handleToggle);
        modal.querySelector('#aaStop').addEventListener('click', () => {
            if (stopRun()) showMessage('Stopping the current search…');
        });
    }

    function collectProfile() {
        const val = id => modal.querySelector('#' + id).value.trim();
        const group = name => Array.from(modal.querySelectorAll(`input[data-group="${name}"]:checked`)).map(i => i.value);
        const profile = sanitizeProfile({
            jobTitles: val('aaTitles'), location: val('aaLocation'), site: val('aaSite'),
            experienceLevels: group('experienceLevels'), workTypes: group('workTypes'), employmentTypes: group('employmentTypes'),
            salaryMin: val('aaSalaryMin'), salaryMax: val('aaSalaryMax'),
            allowUnlistedSalary: modal.querySelector('#aaUnlisted').checked,
            keywords: val('aaKeywords'), exclusions: val('aaExclusions'),
            maxPerRun: Math.min(50, Math.max(1, parseInt(val('aaMax'), 10) || 10))
        });
        const validation = isProfileComplete(profile);
        if (!validation.complete) {
            showMessage(`Check your ${validation.missing.join(', ')}.`, true);
            return null;
        }
        if (!saveProfile(profile)) {
            showMessage('Could not save filters in this browser (storage may be blocked or full).', true);
            return null;
        }
        return profile;
    }

    async function handleRun() {
        const profile = collectProfile();
        if (!profile) return;
        const btn = modal.querySelector('#aaRun');
        btn.disabled = true;
        modal.querySelector('#aaStop').disabled = false;
        showMessage('Searching public listings. No application is being submitted.');
        const search = runOnce();
        updateButtonState();
        const s = await search;
        btn.disabled = false;
        if (s.error) showMessage(s.error, true);
        else if (s.paused) showMessage('Search paused. Resume it and start a new search to continue.');
        else if (s.stopped) showMessage(`Search stopped. ${s.matched} matches were saved before stopping.`);
        else showMessage(`Found ${s.found}: ${s.matched} new matches saved, ${s.skipped} did not match, ${s.duplicates} already saved, ${s.limited} beyond the per-search limit. Nothing was submitted.`);
        renderProfile();
        updateButtonState();
    }

    function handleToggle() {
        const nextPaused = !getRunState().paused;
        setPaused(nextPaused);
        renderProfile();
        showMessage(nextPaused ? 'Searches paused. No scheduled jobs are running.' : 'Searches resumed. Start a search when ready.');
        updateButtonState();
    }

    function updateButtonState() {
        const btn = doc.getElementById('autoApplyBtn');
        const state = getRunState();
        if (btn) {
            btn.classList.toggle('active', state.running);
            btn.setAttribute('aria-pressed', String(state.running));
            btn.title = 'Auto Apply: find and review matching jobs. Applications are always manual.';
        }
        if (modal && modal.classList.contains('active')) {
            const runButton = modal.querySelector('#aaRun');
            const stopButton = modal.querySelector('#aaStop');
            const toggleButton = modal.querySelector('#aaToggle');
            const stateLabel = modal.querySelector('#aaRunState');
            if (runButton) runButton.disabled = state.running || state.paused;
            if (stopButton) stopButton.disabled = !state.running;
            if (toggleButton) toggleButton.textContent = state.paused ? 'Resume searches' : 'Pause searches';
            if (stateLabel) stateLabel.textContent = state.running ? 'Searching public listings…' : state.paused ? 'Searches paused in this browser.' : 'Ready · no background or scheduled searches.';
        }
    }

    function renderTracker() {
        const entries = loadTracker();
        const count = s => entries.filter(e => e.status === s).length;
        const holder = modal.querySelector('#aaTrackerTab');
        holder.innerHTML = `
            <div class="aa-counts">
                <span class="aa-count">Matches: ${count(STATUS.MATCHED)}</span>
                <span class="aa-count">User-reported applied: ${count(STATUS.USER_REPORTED_APPLIED)}</span>
                <span class="aa-count">Unverified prior records: ${count(STATUS.LEGACY_UNVERIFIED)}</span>
            </div>
            <div class="aa-actions" style="margin-top:0;margin-bottom:.6rem">
                <label class="aa-note" for="aaFilter">Show</label>
                <select id="aaFilter" class="aa-btn"><option value="all">All saved jobs</option>
                    <option value="${STATUS.MATCHED}">Matches</option>
                    <option value="${STATUS.USER_REPORTED_APPLIED}">User-reported applied</option>
                    <option value="${STATUS.LEGACY_UNVERIFIED}">Unverified prior records</option></select>
                <button class="aa-btn danger" type="button" id="aaClear">Clear current saved matches</button>
            </div>
            <div class="aa-list" id="aaList"></div>`;
        const renderList = () => {
            const filter = holder.querySelector('#aaFilter').value;
            const rows = entries.filter(e => filter === 'all' || e.status === filter);
            holder.querySelector('#aaList').innerHTML = rows.length ? rows.map(e => rowHtml(e, entries.indexOf(e))).join('') : '<p class="aa-note">No saved jobs in this view. Run a search to find matching listings.</p>';
        };
        holder.querySelector('#aaFilter').addEventListener('change', renderList);
        holder.querySelector('#aaClear').addEventListener('click', () => {
            if (!root.confirm('Clear current saved matches from this browser? Earlier application history will remain unchanged.')) return;
            if (!save(TRACKER_KEY, [])) {
                showMessage('Could not clear current saved matches from browser storage.', true);
                return;
            }
            renderTracker();
            updateButtonState();
        });
        holder.querySelector('#aaList').addEventListener('click', handleRowAction);
        renderList();
    }

    function rowHtml(e, index) {
        const key = esc(e.keys[0]);
        const link = e.url ? `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer" style="color:#7fd0ff">Open job listing</a>` : '';
        const labels = {
            [STATUS.MATCHED]: 'Match - not applied',
            [STATUS.USER_REPORTED_APPLIED]: 'User-reported applied',
            [STATUS.LEGACY_UNVERIFIED]: 'Unverified prior record'
        };
        const prepareAction = e.keys.length ? `<button class="aa-btn" type="button" data-action="prepare" data-key="${esc(preparationKey(e, index))}">Prepare for this job</button>` : '';
        const action = !e.legacy && e.status === STATUS.MATCHED
            ? `<button class="aa-btn" type="button" data-action="done" data-key="${key}">Mark as applied manually</button>` : '';
        return `<div class="aa-row" data-key="${key}">
            <div class="aa-row-head"><div><div class="aa-row-title">${esc(e.title)}</div>
            <div class="aa-row-meta">${esc(e.company)} · ${esc(e.location || 'Location n/a')} · ${link}</div></div>
            <span class="aa-badge ${esc(e.status)}">${esc(labels[e.status] || 'Unverified')}</span></div>
            <div class="aa-row-meta">${esc(e.detail)}</div><div class="aa-actions">${prepareAction}${action}</div></div>`;
    }

    function handleRowAction(e) {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const key = btn.dataset.key;
        if (btn.dataset.action === 'prepare') {
            showTab('prepare');
            renderPreparation(key);
            modal.querySelector('#aaPrepareJob').focus();
            return;
        }
        if (btn.dataset.action !== 'done') return;
        if (!root.confirm('Record this as applied based on your own confirmation? AI5 cannot independently verify an employer submission.')) return;
        setEntryStatus(key, STATUS.USER_REPORTED_APPLIED);
        renderTracker();
        updateButtonState();
    }

    function openModal() {
        if (!modal) buildModal();
        returnFocus = doc.activeElement;
        renderProfile();
        showMessage('');
        showTab('profile');
        modal.classList.add('active');
        modal.querySelector('#closeAutoApply').focus();
    }

    function closeModal() {
        lockVault();
        activeTab = null;
        if (modal) {
            modal.classList.remove('active');
        }
        if (returnFocus && typeof returnFocus.focus === 'function') returnFocus.focus();
    }

    function injectButton() {
        const controls = doc.querySelector('.chat-controls');
        if (!controls || doc.getElementById('autoApplyBtn')) return;
        const btn = doc.createElement('button');
        btn.className = 'control-btn';
        btn.id = 'autoApplyBtn';
        btn.type = 'button';
        btn.setAttribute('aria-label', 'Auto Apply - review matching jobs');
        btn.setAttribute('aria-pressed', 'false');
        btn.title = 'Auto Apply: find and review matching jobs. Applications are always manual.';
        btn.innerHTML = ICON_SVG;
        btn.addEventListener('click', openModal);
        controls.insertBefore(btn, controls.firstChild);
    }

    function syncVisibility() {
        injectButton();
        const mobileBtn = doc.getElementById('mobileAutoApplyBtn');
        if (mobileBtn) mobileBtn.hidden = false;
        updateButtonState();
    }

    function init() {
        injectStyles();
        loadProfile();
        syncVisibility();
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', init);
    else init();
})(typeof window !== 'undefined' ? window : globalThis);
