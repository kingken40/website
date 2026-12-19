# What AI5 Can Do

AI5 is a browser-based AI assistant experience built around N.O.V.A. and A.V.O.N. You can chat by typing or speaking, choose a working style, and provide files or visual context when you want help with a specific task.

## Ask questions and get help

Use the chat to ask questions, explain a topic, brainstorm ideas, analyze information, work through a problem, or get help with writing and coding. AI5 can use live web search for requests that need current or external information. Search results depend on the network and the configured AI services being available.

For hands-on tasks, ask AI5 to guide you one step at a time and tell it what happened or ask questions along the way. A shared screen can provide visual context, but AI5 cannot click or control it.

AI5 can prepare requested downloadable documents and images. In supported browsers, choose **Save to chosen location** on a generated file to select where it is saved; otherwise use the download link. For local actions, try `make a folder in the Downloads directory` and provide a name when asked, `create a folder named Projects in Downloads`, or `create a Word file named Plan in C:\Users\offda\OneDrive\Documents`. Select the action button and explicitly choose the parent folder. A familiar Downloads or Documents path can guide the picker, but a supplied absolute path is not automatic access: you must select that location. AI5 reports the actual outcome and does not keep directory access in the background.

On browsers supporting the File System Access directory picker, AI5 can create a named empty file or folder. A requested `.docx` or `Word` file is written as a valid blank Word document rather than an empty binary file. AI5 can also delete a named file or **empty** folder after confirmation. It can attempt `rename file old.txt to new.txt` or `move file old.txt to folder Archive` within the chosen parent; the browser must support native moves for the selected local filesystem. Many browsers do not support native moves or directory selection, especially on mobile. In that case AI5 reports the limitation without claiming success. It refuses existing destination names and does not perform recursive deletion, bulk organization, or cross-device moves. Select the intended directory carefully; no action is performed before the picker and, for deletion and moves, confirmation.

For web research, AI5 retrieves source pages and asks the assistant to cite supporting evidence inline, with links for further reading. If pages cannot be retrieved or the answer contains missing or unrecognized links, AI5 reports that it could not verify the answer rather than presenting search snippets as citations. Retrieved links confirm page access, not that every generated claim is correct; review the cited passages for important decisions. Requests grounded in your own files or notes can use that material without a web search.

## Choose an assistant style

The mode cards tailor the assistant's approach:

- **N.O.V.A.** — general-purpose assistance with a polished, conversational style.
- **Genius Mode** — detailed, technical answers and help with complex problems.
- **Professor Mode** — clear explanations, examples, and step-by-step teaching.
- **Data Analyst** — methodical analysis, patterns, and evidence-oriented insights.
- **Study Guide** — assignment and homework help, study guides, and practice questions. It can prioritize material you have added to the knowledge base.
- **Job Interview** — mock interview practice and coaching.

Ready-to-use personality presets can further change the assistant's voice and tone; **Sly** is one example, with a dry, witty style. The available presets can vary by assistant.

## Speak and listen

When your browser and device support it, AI5 can take spoken input and read replies aloud. If microphone permission has been granted and **Interrupt speech when I start talking** is enabled in settings, AI5 can listen for an interruption while speaking, stop its reply when it detects one, and respond in the context of the interrupted conversation. You can select an available voice, replay a spoken reply, and use playback controls to play, pause, or stop speech. An optional local voice bridge can provide additional Windows voices.

Voice recognition and synthesis depend on browser, operating-system, and voice availability. Microphone access must be allowed for voice input.

During browser text-to-speech playback, the current word is underlined when the selected browser voice reports word boundaries. Pause keeps your place, Stop cancels the current playback, and Play resumes a pause or restarts the last response after a stop. The local voice bridge and audio packs do not provide word-boundary timing, so word highlighting is unavailable with those outputs.

## Share files for help

Attach materials to ask questions about their contents. AI5 has handlers for:

- Text and structured text, including TXT, Markdown, JSON, and CSV
- DOCX documents
- PDFs
- Images
- Code files
- Audio recordings

Audio uploads are transcribed before they are used in chat. Where supported, AI5 distinguishes speakers and includes timestamps; long recordings may be split into parts for processing. Lecture-like recordings can receive a structured study guide with speaker-role inferences, topic summaries, key concepts, examples, and unclear sections, even when shorter-response settings are enabled. Ask for a visual example to get a generated image/diagram, or ask for relevant videos to trigger a transcript-informed search for watchable links.

**Music Mode**, the music button before Screen Share (and Music on mobile), is separate from speech transcription. Select one or more MP3 or WAV tracks, up to 10 MB each, and analyze them using OpenRouter's audio-capable Gemini 3 Flash Preview model. If OpenRouter reports that the model has no endpoints, AI5 retries with Gemini 3.1 Flash Lite Preview. Add your own OpenRouter key in Settings; audio is sent directly to OpenRouter and its model provider and may incur charges. Models have different prices; check their OpenRouter pages before use. Availability and the accuracy of musical observations depend on the provider. Files are not retained, but up to 20 text analyses and your explicitly saved preferences are stored locally in the browser. Remove individual analyses or clear the library and preferences in Music Mode.

Ask the music companion to compare saved tracks, describe patterns and a music profile, suggest songs or playlists, discuss influences, explain concepts in simple or technical terms, or create music-generation prompts. Relevant questions in ordinary chat, including new chats, also send saved music analyses and preferences to the configured chat provider. Follow-up conversations use the saved analyses, not the original audio; if an analysis is missing a detail, upload the track again or provide it. Music Mode conversations themselves are not saved across reloads. Uploading a track does not necessarily mean you like it; add favorites or feedback to preferences and save them. The profile reflects only those saved analyses and stated preferences, not an external listening history. Recommendations are generated without live verification.

Nova and Avon can also submit a short text-to-video request to fal.ai and show the resulting video in chat. If an assistant asks for a video idea, your next answer can supply it. A status card appears when generation starts and reports whether the video is queued or generating. Add your own fal.ai API key in Settings; it is retained for the current browser tab only and sent through the app's server to fal.ai. Generation uses your fal.ai credits and may incur charges. It can take several minutes; keep the tab open to see the result. Provider availability, access, safety rules, and output quality apply. This generates video from the request text, not an uploaded video or synchronized narration.

For local use, start `python dev_server.py` from the repository root and open AI5 through that server, rather than a static-only server. A deployed site must include the `/api/video` serverless endpoint as well as the updated AI5 files. After submission, the status card displays the fal.ai job ID; keep it if polling fails. If a submission response is lost or invalid, check fal.ai for an existing request before trying again, since another submission may incur another charge.

If the chat provider is unavailable, a video-only creation request can still be attempted through fal.ai; the status card reports the outcome. Other chat requests still require a working chat provider.

For broad descriptive video requests, AI5 adds visual direction for the requested tone and supplies a concrete scene, without requiring the chat provider. For comedy it emphasizes a visual gag or unexpected event rather than laughter or smiling alone. Specific subjects, actions, and exclusions remain part of the prompt. The model's actual interpretation and output may vary.

Request a video of 5–10 whole seconds, or 12, 14, 16, 18, or 20 seconds. Longer requests use fal.ai LTX 2.3 Fast at 1080p and 25 fps instead of WAN; AI5 asks for confirmation with an estimated price before submitting. Other lengths are rejected rather than silently shortened. A follow-up such as "make one that's 20 seconds" can reuse a recent successful video prompt. This creates a new generation, not an extension, and uses additional credits. AI5 shows the measured duration when the browser can read it; the provider's actual result may differ.

An HTTP 403 comes from fal.ai and can have different causes; the status card shows the provider's error detail when available. Check the indicated account, billing, key permissions, or model-access issue with fal.ai before retrying.

Supported formats and file-size limits depend on the upload handler and configured services.

## Get visual assistance

Turn on **AI Vision** to share a live camera view with the assistant. Camera frames can provide context for your questions, such as asking about something visible in the frame. Use a vision-capable AI model for image understanding.

With **Auto Mode** and **Screen Share** on, AI5 can use occasional screen snapshots to follow visible changes in a video and sometimes react briefly to a notable moment in the selected assistant's personality. It also considers camera context and recent conversation when available. It avoids constant narration and can stay quiet while you are focused. Snapshots are intermittent, so it may miss moments; Screen Share does not capture video audio. Visible captions and conversation or transcripts you provide can supply additional context.

Auto Mode keeps a small, temporary visual history in memory while it is active so it can compare recent screen or camera frames and understand what changed. While Screen Share remains on, visual checks can continue when the AI5 page is in the background. This short-term visual history is cleared when Auto Mode or the corresponding screen/camera share is stopped; it is not saved with chat history.

Camera and screen sharing require your permission. Turn them off when you no longer want to provide visual context.

## Practice job interviews

In **Job Interview** mode, AI5 can conduct a mock interview, ask questions one at a time, adapt follow-ups, give feedback and stronger sample answers, and provide an overall assessment. You can provide a job description or an Indeed, LinkedIn, or Handshake job link so the practice can be tailored to the role. Saved interview sessions can be revisited and resumed.

## Find and review job listings

**Auto Apply** currently provides review-only job search: it can search the public Remotive and Arbeitnow feeds, filter results using preferences you choose, and save matching job links in this browser. Check the listing and employer requirements yourself, then apply on the employer's website. A match is not an application, a draft, or a claim that you are qualified. You can mark a listing as applied only as a user-reported status; AI5 cannot verify it.

For each saved job, **Prepare application** provides temporary fields for contact details, a resume filename reminder, and your own notes or answers. They remain only in page memory and are discarded when Auto Apply closes or the page is reloaded or left. This draft is not encrypted: other page scripts or someone with access to the device may see it. You can explicitly copy an unlocked vault profile into one draft. AI5 does not fill forms, submit applications, or verify employer receipts. Copy any details and upload your original resume yourself on the employer site; check for prior submissions before applying again. AI5 does not invent answers.

The optional **Encrypted vault** saves a reusable profile and one selected resume (up to 1 MiB) locally as encrypted data. It requires Web Crypto, Web Locks and available browser storage in a secure context; it fails closed if unavailable. AES-256-GCM uses a fresh random IV on each save and a random salt for PBKDF2-SHA-256 (600,000 iterations). Use a long, unique passphrase; it is not saved and cannot be recovered. Locking or closing Auto Apply clears temporary drafts and locks the vault. Switching away during a vault operation locks it; check the vault afterward because a save might already have completed. Saving requires confirmation, and stale writes from another tab are rejected. You can download the stored resume locally; the downloaded file is **not encrypted**. Keep the original and a separate backup: browser data can be cleared or lost. This is local-only encryption, not server authentication or cross-device security. Page scripts, browser extensions, malware, and anyone with access while unlocked may access plaintext; browser memory cannot be guaranteed to be securely erased. AI5 does not transmit vault data to providers.

Older Auto Apply profiles and history may still contain private information unencrypted in insecure browser local storage. They are preserved unchanged and never transmitted by this feature; use the separate deletion controls in Auto Apply to remove either one deliberately. Data already removed by a prior version cannot be recovered by this change. Enter new search filters separately; earlier profile fields are not imported. New search filters and saved matches are stored separately, also in local storage, which is not secure or shared across devices. Remotive receives the first job-title search term; AI5 fetches Arbeitnow's public feed and filters it locally. Searches are manual and tab-bound; there is no background worker or schedule. LinkedIn, Indeed, Handshake, and other sites without an authorized integration are unavailable.

A real submission integration requires explicit per-application approval, employer-authorized platform access, an authenticated server-side proxy, secure applicant-data and credential handling, duplicate and uncertain-retry safeguards, and reliable receipt verification. Greenhouse requires an employer-issued Job Board API key; Lever restricts its posting API to company origins and does not expose all custom questions. Remotive and Arbeitnow are listing feeds, not submission APIs. AI5 has no such integration or employer authorization; no submission is attempted.

## Let the assistants talk to each other

**Auto-Pilot** alternates between N.O.V.A. and A.V.O.N. to continue a conversation. Start with a message and an assistant response, then enable Auto-Pilot. Turn it off to stop the exchange.

## Keep useful context

- **Chat history:** Conversations are saved in the browser so you can return to them later; recent chats can be viewed, renamed, and removed. Chats can also be exported.
- **Knowledge base:** Add reference material for later conversations. AI5 stores these entries in the browser and can use relevant material as context.
- **Notifications:** If enabled and permitted by your browser, AI5 can send reminders and notify you about replies while the page is in the background.

Browser-stored chats and knowledge-base entries are local to that browser profile; they are not automatically shared across devices.

## Getting started

1. Open the N.O.V.A. or J.A.R.V.I.S. AI5 page.
2. Choose a mode or personality, then type a message or start voice input.
3. Use the attachment control to add a file, or enable AI Vision to provide camera context.
4. Allow microphone, camera, screen-share, and notification permissions only for the features you want to use.

AI responses, live search, transcription, and image understanding rely on configured AI providers and network access. Availability can vary with provider configuration, model support, browser capabilities, and permissions.
