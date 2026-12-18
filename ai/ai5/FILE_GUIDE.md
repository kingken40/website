# ai5 file guide

This folder contains the N.O.V.A / JARVIS voice assistant project. It is split into browser UI pages, modular JS runtime files, Python voice services, and asset packs.

## `public/AI_v5_nova.html`

- Main N.O.V.A browser interface.
- Loads `styles/nova_styles.css`, Font Awesome, and `pdf.js`.
- The top half builds the mobile phone-call UI.
- The header builds the arc-reactor style desktop branding.
- The voice section contains the microphone button and visualizer.
- Later sections (not shown in the header) wire in chat, settings, and the modular scripts.

## `public/AI_v5_JARVIS.html`

- JARVIS-branded browser interface.
- Same general structure as the N.O.V.A page, but tuned for the JARVIS presentation.
- Serves as the main development UI for the voice assistant experience.

## `public/AI_v5_JARVIS_CLEAN.html`

- Cleaned-down JARVIS page variant.
- Used when you want a simpler version of the interface without the heavier debug or experimental layout.

## `voice_checker.html`

- Standalone browser tool for inspecting available speech synthesis voices.
- Loads voices from the Web Speech API.
- Categorizes voices into British, premium, and N.O.V.A-suitable groups.
- Provides test buttons and "set as voice" actions.

## `styles/nova_styles.css`

- Full visual theme for the assistant UI.
- Covers the background grid, arc reactor, voice rings, status text, and responsive layout.
- Also styles the chat, control buttons, and mobile call view.

## `scripts/nova_main.js`

- Core browser app logic.
- Routes LLM requests through the server-side Perplexity Router integration.
- Never reads API keys from browser storage.
- Detects task type and chooses a model/token budget.
- Manages cached Perplexity Router catalog models and the model selector UI.
- Stores the current conversation, novelty memory, and file attachment state.
- Loads the style phrases and personality presets.
- Builds the knowledge base context and persistent material store.
- Initializes the assistant and chat flow.

## `scripts/nova_conversation_flow.js`

- Handles personality selection and message rendering.
- Updates active mode cards and the header text.
- Adds user and assistant messages to chat history.
- Detects mode questions and novelty-driven requests.

## `scripts/nova_integration.js`

- Bridges the voice layer and the main UI.
- Normalizes speech text before speaking.
- Recreates missing `speakText` support if needed.
- Coordinates listening state so speech does not loop back into recognition.

## `scripts/nova_kb_store.js`

- Stores and manages the knowledge base.
- Normalizes text and group names.
- Loads and saves groups and persistent material from `localStorage`.
- Adds and removes knowledge base entries.

## `scripts/nova_page_mobile_call.js`

- Mobile-only call interface controller.
- Syncs desktop chat messages into the mobile transcript.
- Handles mute, continue, chat, and settings controls.
- Updates the mobile call state text and avatar styling.

## `scripts/nova_passive_income.js` and `scripts/nova_secret_unlock.js`

- In the JARVIS page, click the desktop arc reactor or mobile avatar three times within 1.5 seconds, then enter `earn` in the unlock dialog to show or hide Passive Income.
- Income sources, manually recorded transactions, payout information, and unlock state are saved in the browser's local storage. Recording a payout does not transfer money.
- The dashboard checks `/api/passive-income/sync` on opening and every 15 minutes while unpaused. No connector is included yet; enter confirmed earnings and expenses manually. Spending, account access, and contracts require approval.
- Growth work is explicitly started with a public project or audience focus. While the unlocked AI5 tab stays open, it asks the configured AI provider for at most one original downloadable draft per 24 hours, with a 30-draft cap; delete drafts and restart when the cap is reached. The focus and previous draft titles are sent to that provider and requests may incur charges. It requires Web Locks to prevent concurrent tabs from duplicating work; failures are displayed and the next automatic attempt is after 24 hours. Stopping, pausing, changing the focus, or hiding the feature prevents an in-flight draft from being saved.
- The dashboard separates confirmed revenue, unverified opportunity ideas, draft counts/word counts, and completed draft actions. Drafts are stored in browser local storage, not published or assigned an invented monetary value. This browser worker does not run with the page closed, access project folders, perform live research, publish listings, connect a store, or earn money.
- Run `node tests\passive_income.test.js` from the `ai5` directory for the logic tests.

## `scripts/nova_auto_apply.js`

- In the JARVIS page, Auto Apply is the left-most desktop and mobile call-control button. It searches public Remotive or Arbeitnow listings, applies optional text filters and stores matching listing links in browser local storage.
- No applications are submitted or employer forms filled. Per-job preparation fields are temporary page-memory only and cleared on closing Auto Apply or leaving/reloading the page; they are not encrypted and other page scripts may access them. Upload your resume yourself. Earlier profile and history data may still contain private information unencrypted in insecure local storage; it remains unchanged until deliberately deleted using the separate controls. Search data is stored separately. Data removed by an earlier version cannot be restored by this change. Verify listings and apply manually. A user-reported applied status is not independently verified.
- The optional encrypted vault stores a user-confirmed reusable profile and one resume up to 1 MiB. A long unique passphrase derives a non-exportable AES-GCM key using PBKDF2-SHA-256 with 600,000 iterations and a random salt; each save uses a fresh random IV. The passphrase is not stored. Web Crypto, Web Locks and browser storage must be available; stale cross-tab writes fail. A lost passphrase is unrecoverable, browser data can be cleared, and a downloaded resume is plaintext. This is local-only encryption, not server authentication or cross-device security; page scripts, extensions, malware or someone with device access while unlocked can access data. No vault data is sent to providers.
- Automated execution is blocked: Greenhouse requires the employer's Job Board API key and a secure authenticated server-side proxy, while Lever restricts origins and does not expose all custom questions. A viable integration also needs explicit per-job approval, safe credential/data handling, duplicate and uncertain-retry protection, and verified receipts. None is configured.
- Remotive receives the first title term; AI5 fetches Arbeitnow's public feed and filters it locally. Saved filters and matches use browser local storage (not secure storage or shared across devices). Searches are manual and tab-bound; there is no scheduler or background worker. LinkedIn, Indeed and Handshake are not integrated.

## `scripts/nova_apply_vault.js`

- Implements the separate local encrypted vault; it never migrates or modifies search or legacy keys. Locking clears temporary drafts; tab changes during pending vault operations lock the vault and may require checking whether a save completed. Browser memory cannot be guaranteed to be securely erased. `tests/apply_vault.test.js` uses synthetic data and mocked storage/locks; `tests/apply_vault_ui.test.js` runs the synthetic UI fixture in an isolated Chromium profile without application network calls.
- Run `node tests\auto_apply.test.js` from the `ai5` directory for logic tests.

### Digital Product Shop demo

- The shop is a local, disconnected demo for creating, reviewing and approving or rejecting a product draft. It does not publish listings, connect to WooCommerce, access accounts, make purchases, or generate revenue. Demo approvals authorize nothing outside the demo. Product drafts are stored in browser local storage; avoid entering confidential information.
- `backend/digital_product_shop.py` defines product revisions, action-specific approvals, order/refund/expense records and a fail-closed WooCommerce adapter interface. It does not implement a WooCommerce client, a webhook endpoint, credential storage, or a scheduler. `confirmed_ledger` rejects demo data; its caller must supply verified live records and perform durable reconciliation, including refunds and pagination.
- Before enabling a real connection, implement server-side user authentication and authorization, encrypted server-only credential storage, signature verification and replay protection, durable tenant-scoped state, protected product delivery, reliable background processing and approval enforcement for every sensitive action. Do not send WooCommerce credentials to the browser or expose the adapter through the existing unauthenticated API.
- Run `python tests\test_digital_product_shop.py` from the `ai5` directory to check the disconnected backend contracts.

## `scripts/nova_page_ui.js`

- Page-level UI helpers pulled out of the HTML.
- Manages the file menu toggle and hide behavior.
- Defines personality presets and startup wiring.
- Binds settings, chat, and file-upload event listeners.

## `scripts/nova_page_voice_fix.js`

- Voice integration recovery helpers.
- Forces voice initialization if the voice system loads out of order.
- Provides fallback `speakText`.
- Adds a simplified voice command path for broken or incomplete setups.

## `scripts/nova_runtime_ai.js`

- Builds outgoing chat messages, including file attachment text.
- Formats web-context prompts.
- Sends chat requests through the server proxy.
- Handles response validation and web-search fallback behavior.

## `scripts/nova_runtime_chat.js`

- Chat history and export logic.
- Replays messages with voice.
- Shows and hides the loading overlay.
- Saves chats to `localStorage` and keeps the chat list in sync.

## `scripts/nova_runtime_vision.js`

- AI Vision: the camera toggle (`aiVisionBtn` / `mobileAiVisionBtn`).
- While on, shows a small mirrored camera preview and attaches the latest webcam frame to each AI request.
- Runs a low-frequency proactive check that speaks only when something useful is visible (confusion, a held item, poor posture), otherwise stays silent.
- Camera frames go to the selected AI model; the camera stops when toggled off or the page closes.

## `scripts/nova_runtime_files.js`

- File-upload wiring and file processing.
- Audio: speaker-aware transcription (`gpt-4o-transcribe-diarize`, falling back to `whisper-1` with timestamps), automatic splitting of long recordings, merged speaker turns and `[pause Ns]` markers.
- Lecture mode: the audio packet carries a `LECTURE MODE PROTOCOL` (segment summaries, key concepts, instructor examples, flagged unclear explanations, emphasis cues, study guide). It activates automatically for lecture-like audio or when the user says "this is a lecture".
- Validates file size limits.
- Routes text, image, PDF, code, and audio uploads to the right handlers.
- Builds the attachment chip shown beside the message box.

## `scripts/nova_runtime_ui_events.js`

- Binds the main UI buttons and keyboard behavior.
- Connects mode cards, send, continue, clear, export, and settings controls.
- Handles modal dismissal and quick-action clicks.
- Starts the page-level event flow.

## `scripts/nova_runtime_ui_voice.js`

- Updates the voice UI indicators.
- Animates the voice visualizer and status text.
- Auto-resizes the text area.
- Fills the voice selection dropdown with available browser voices.

## `scripts/nova_runtime_voice_tools.js`

- Voice diagnostics and testing utilities.
- Lists available voices.
- Filters for British and N.O.V.A-suitable voices.
- Provides test routines for speaking sample lines.

## `scripts/nova_voice.js`

- Main voice engine.
- Manages speech recognition, wake-word state, and speech synthesis.
- Supports the local voice bridge and JARVIS audio packs.
- Tracks the current voice settings and bridge URL.
- Handles listening, speaking, and response playback coordination.

## `scripts/nova_voice_before_interrupt.js`

- Earlier voice-engine snapshot kept for reference.
- Useful as a fallback or comparison point for interrupt-handling changes.

## `Jarvis-main/jarvis.py`

- Full local desktop JARVIS assistant.
- Starts with config for wake word, TTS engine, and LLM backends.
- Defines the system prompt and style rules.
- Runs the wake-word loop, STT, LLM response generation, and TTS output.
- Manages audio playback, RGB effects, and follow-up turns.

## `Jarvis-main/voice_bridge.py`

- Local Flask bridge for Windows SAPI voices.
- Provides `/health`, `/voices`, and `/speak`.
- Converts speech settings into SAPI-friendly rate and volume values.
- Writes temporary WAV output and returns it to the browser.

## `Jarvis-main/README.md`

- High-level architecture and setup guide for the JARVIS assistant.
- Explains the pipeline, dependencies, and configuration steps.

## `Jarvis-main/memory.md`

- Seed memory notes for the assistant prompt.
- Meant to be replaced or expanded with the user's real preferences and setup.

## `Jarvis-main/phrases.txt`

- Quote and phrase bank used by the prompt/style system.
- Helps shape the assistant's voice and response style.

## `ai5 files/CLAUDE.md`

- Repo-specific operating instructions for this workspace.
- Captures how the assistant should treat the project.

## `ai5 files/JARVIS_Voice_Setup_Guide.md`

- Voice-installation guide for JARVIS.
- Covers testing voices, adding British voices, and recommended choices.

## `ai5 files/public/README.md`

- Notes for the public-facing HTML pages.
- Explains how the browser entry points are intended to be used.

## `JARVIS/` asset folders

- Audio/image packs used by the voice system.
- The `.wav`, `.bmp`, `.jpg`, and related files are media assets, not source code.
- The JS runtime references these folders when loading voice-pack content.
