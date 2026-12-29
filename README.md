<div align="center">

# AnyDL Pro Ultra

**Windows desktop media downloader • Electron + React + TypeScript • yt-dlp + FFmpeg**

[![Windows build](https://github.com/teldigi5-wq/anydl-pro-ultra/actions/workflows/build-windows.yml/badge.svg)](https://github.com/teldigi5-wq/anydl-pro-ultra/actions/workflows/build-windows.yml)
[Source](https://github.com/teldigi5-wq/anydl-pro-ultra) · [Security policy](SECURITY.md) · [Release evidence](docs/SECURITY_RELEASE_EVIDENCE.md)

**Engineering portfolio project maintained by [Poojana Kaveesh Sellahewa](https://github.com/teldigi5-wq).**

</div>

## Studio 7.2 — local AI and media tools

- Local AI providers: Ollama and LM Studio, using their default IPv4 loopback endpoints. No cloud fallback or API key is required for these local adapters.
- Discover installed models, choose a model, and test the connection in Settings. Local inference powers natural-language download commands, caption summaries, subtitle translation and other existing AI tools. Internet access may still be needed to obtain the source media/captions.
- Subtitle translation preserves every SRT cue number and timestamp, processes bounded chunks, validates the result and creates a separate file alongside the selected original. Translation quality depends on the selected model.
- AI download commands honor audio-only and subtitle language requests; model-generated download URLs must come from the user's instruction.
- Select 2× or 4× Real-ESRGAN output; the native 4× model is used for both, with Lanczos downsampling for 2×. Output dimensions, duration and audio tracks are checked before publishing; the original is retained. Large inputs are rejected when intermediate dimensions exceed the safety limit. GPU speed and quality are hardware/source dependent.

### Set up local AI

**Ollama:** Install from [ollama.com](https://ollama.com/), then pull an appropriate local model (e.g. `ollama pull qwen2.5:3b`). Start Ollama if it is not already running. In AnyDL Settings choose Ollama, discover models, select your installed model and test. The default endpoint is `http://127.0.0.1:11434`. Enable Ollama's local-only mode if you require offline inference.

**LM Studio:** Install from [lmstudio.ai](https://lmstudio.ai/), download/load a local model, then start the local server on port 1234, bound to loopback with authentication disabled. Choose LM Studio in AnyDL, discover models and test the connection. Keep this server private to your own machine.

Model downloads are not bundled. Smaller quantized models are recommended on 6 GB GPUs; actual VRAM needs vary. The adapters support the default local ports, not arbitrary remote servers. Local server fixtures verify protocol behavior, not real model inference or GPU performance.

## Media engine 7.1

- Updated bundled yt-dlp to 2026.12.12 using the official release asset SHA-256; installers continue to verify all native binaries.
- Real extractor formats (including nonstandard resolutions and direct streams), exact versus estimated source sizes, and optional HEAD size verification for direct media.
- Structured byte-level transfer events aggregate separate video/audio streams, retain unknown-length states, and verify the actual final file size on disk.
- Native HLS/DASH and bounded parallel fragments; external aria2 for eligible HTTP transfers, disabled when the user sets a rate cap. Speed depends on the server, network and source; no guaranteed throughput multiplier.
- Exact task-specific output paths and no unrelated-file success heuristic. The original is kept if optional AI upscaling fails. Hardware H.264 encode candidates (NVENC, Quick Sync, AMF) fall back to libx264; neural processing still needs compatible Real-ESRGAN/Vulkan.
- Source selection does not transcode by default. CRF applies to optional upscale encoding. VFR input may be normalized to a constant frame rate in that optional path.
- No DRM bypass or guaranteed support for every site. Use sources you are authorized to download.

Local integration validation used synthetic video served from a loopback HTTP server (MP4, HLS, and DASH with separate audio/video). Run `npm run smoke:media` with yt-dlp, FFmpeg and ffprobe on PATH. Hardware encode and Windows packaging are still verified separately from these local engine tests.

## Studio 7.0

- Compact download-throughput panel derived from actual transfer telemetry; reduced-motion support without a decorative WebGL scene.
- Download-first workspace, direct section navigation and a searchable **Ctrl+K** command palette.
- Session transfer metrics derived from real task status, not synthetic speed or success claims.
- One priority-aware concurrency scheduler for individual downloads, batches, resume and retry. Native process exit releases a slot; duplicate process IDs are rejected.
- Native Node test suite for scheduling and telemetry, alongside existing security gates.

The renderer remains sandboxed. Electron and the verified binary supply-chain pins are retained intentionally; Vite is patched to 7.3.8 and the transitive Axios dependency is updated. The desktop engine is still Windows-oriented.

## At a glance

AnyDL combines a React desktop UI with an Electron main process that invokes **real local command-line download and media tools**. It is designed to expose useful progress, metadata, OS integration, and media workflows without granting arbitrary Node.js access to web content.

| Layer | Implemented approach |
| --- | --- |
| Desktop UI | React 19, TypeScript 5, Vite 7, Tailwind CSS, Framer Motion |
| Native shell | Electron 44, isolated/sandboxed renderer, preload bridge |
| Download engine | Local yt-dlp process; structured metadata and progress parsing |
| Media processing | FFmpeg and optional native tooling |
| Configuration | Electron user-data settings; OS-backed encryption for supported AI credentials |
| Windows distribution | electron-builder / NSIS (x64) |
| CI | Node security tests, TypeScript, Vite build, dependency audit, Windows renderer smoke and installer packaging |

**Verification boundary:** GitHub Actions has produced Windows installer artifacts and passed the automated suite. That is **not** evidence of complete installation testing, feature-by-feature downloads, code signing, or production certification.

## The engineering problem

A desktop downloader sits across multiple trust and reliability boundaries: untrusted URLs, long-running external processes, a privileged filesystem-capable application, and an embedded browser. The project separates the UI from privileged operations and attempts to make download state and failures observable.

### Architecture

~~~mermaid
flowchart LR
    User[Desktop user] --> UI[React / TypeScript UI]
    UI --> Preload[Isolated Electron preload bridge]
    Preload --> IPC[Validated main-process IPC]
    IPC --> Engine[Download / media engine]
    Engine --> YT[yt-dlp]
    Engine --> FF[FFmpeg]
    IPC --> Store[Local settings / OS credential backend]
    IPC --> OS[Native dialog / system data]
~~~

The **renderer is not the operating system**. Native actions go through the main process, with an explicit IPC trust boundary. Embedded web content is treated separately from the trusted application UI.

### Representative workflow

1. Enter a supported URL and request **real metadata** using yt-dlp.
2. Select available formats or media options and start a managed child process.
3. Observe parsed progress, speed and ETA where the underlying tool reports them.
4. Write output through configured local paths; optional FFmpeg steps process supported formats.
5. Recover from failures or retry through the application's workflow rather than assuming every site or format works.

Site restrictions, broken upstream extractors, DRM, missing models, drivers and network failures can limit functionality. No claim is made that every download source succeeds.

## Engineering challenges and how we solved them

| # | Challenge | How we solved it |
| --- | --- | --- |
| 1 | **A privileged desktop app rendering untrusted web content** | An isolated, sandboxed renderer and a preload bridge, with main-window navigation constrained. The embedded webview partition, preload and URL scheme are all validated (#12). |
| 2 | **AI provider keys stored in plain text and visible to the renderer** | Keys are protected with **OS-backed encryption** and only redacted values cross IPC. Migration of the OS vault is deferred until it is fully ready. |
| 3 | **Throttled download speeds** | `aria2c` is bundled as an external downloader and an HTTP chunk size is configured. |
| 4 | **Black screen on some GPUs** | Automatic recovery, plus a user option to disable hardware acceleration. |
| 5 | **Upstream extractor breakage** (yt-dlp sites change constantly) | An update-and-retry flow with clear error messages instead of silent failure. |
| 6 | **Shipping a trustworthy Windows build** | An audited Electron security release (#13), dependency audits, a Windows renderer smoke test and NSIS packaging in CI. |

## Branches and development workflow

| Prefix | Purpose |
| --- | --- |
| `main` | Audited release line |
| `security/*` | Electron privilege-boundary and credential hardening |
| `dependabot/*`, `chore/*` | Dependency updates and maintenance |
| `docs/*` | Documentation |

## What I can explain in an interview

The implementation and commit history provide concrete topics to demonstrate—not a claim that every line was written without assistance.

| Engineering area | Where to inspect | Decision / trade-off |
| --- | --- | --- |
| Privileged UI boundary | [electron/main.cjs](electron/main.cjs), [preload](electron/preload.cjs), [IPC policy](electron/ipc-authorization.cjs) | Renderer sandbox, context isolation and main-frame IPC authorization |
| Untrusted browsing | [webview policy](electron/webview-policy.cjs), [navigation policy](electron/app-navigation.cjs) | Keep external navigation outside privileged application pages |
| API credential handling | [settings store](electron/store.cjs), [key storage notes](SECURITY_KEY_STORAGE.md) | Encrypt supported saved keys through Electron safeStorage; use session-only fallback |
| Native build supply chain | [binary lock](security/windows-binary-lock.json), [fetch script](scripts/fetch-bin.cjs) | Pin release URLs, check SHA-256 before extraction and package reproducibly |
| Regression gates | [Electron tests](electron/ipc-authorization.test.cjs), [Windows CI](.github/workflows/build-windows.yml) | Run trusted-renderer and policy tests before packaging |

**Security remediation evidence:** [PR #13](https://github.com/teldigi5-wq/anydl-pro-ultra/pull/13) was merged with the Electron upgrade, sandbox smoke testing and pinned external binaries. The test suite included **20 passing automated Node tests** on the verified October 26, 2026 build. The numbers describe that run, not a promise about all future commits.

## Run and test

**Prerequisites:** Windows x64 for the intended desktop installer, Node.js compatible with the [package engines](package.json) (the CI baseline is 22.23.4), npm, internet access for pinned third-party binaries, and sufficient disk space.

~~~bash
git clone https://github.com/teldigi5-wq/anydl-pro-ultra.git
cd anydl-pro-ultra
npm ci
npm run security:test
npx tsc --noEmit
npm run build
~~~

For local Electron development:

~~~bash
npm run dev
~~~

For a Windows installer build:

~~~bash
npm run dist
~~~

The build downloads pinned official release artifacts specified in [security/windows-binary-lock.json](security/windows-binary-lock.json), validates SHA-256, and creates an NSIS installer under **release/**. Do not replace hashes without reviewing the corresponding source artifact. To inspect CI-produced files, open [Build Windows Installer](https://github.com/teldigi5-wq/anydl-pro-ultra/actions/workflows/build-windows.yml), select a successful run and review its uploaded installer and SHA256SUMS.txt.

### Verified vs. not verified

| Verified by repository CI | Still requires manual validation |
| --- | --- |
| Static TypeScript and Vite build | Clean Windows installation and uninstall |
| Main-frame IPC, navigation, webview and settings regressions | Real downloads across representative permitted providers |
| Sandbox preload smoke on Windows | Actual OS key-store migration and AI provider credential lifecycle |
| High-severity dependency audit and installer generation | Installer signing, SmartScreen behavior and end-user benchmarks |

**No fake performance claims:** throughput depends on the media provider, network, yt-dlp, FFmpeg, hardware and download settings. The built-in browser is not a DRM bypass.

## Repository guide

| Location | Responsibility |
| --- | --- |
| [src/](src/) | UI, views, state and application interactions |
| [electron/engine.cjs](electron/engine.cjs) | Download and processing subprocesses |
| [electron/main.cjs](electron/main.cjs) | Desktop lifecycle and privileged IPC |
| [electron/store.cjs](electron/store.cjs) | Settings and protected key storage |
| [scripts/fetch-bin.cjs](scripts/fetch-bin.cjs) | Reviewed native binary acquisition |
| [docs/SECURITY_RELEASE_EVIDENCE.md](docs/SECURITY_RELEASE_EVIDENCE.md) | Security verification history and manual release gates |

Some UI development fixtures exist (for example, [src/data/mockVideos.ts](src/data/mockVideos.ts)); **do not mistake mock content for a measured live download**.

## Demo checklist

- Launch the app and identify the UI → preload → main → yt-dlp path.
- Show a supported, authorized media URL being analyzed and explain what metadata actually comes from yt-dlp.
- Show a non-destructive security test (`npm run security:test`) and its assertions.
- Open the Windows build workflow to demonstrate independent-runner packaging and checksums.
- Explain one failure mode you addressed (renderer crash, untrusted IPC, or malicious binary replacement), plus one limitation you have not yet solved.

## Roadmap

- [x] yt-dlp and FFmpeg engine with live progress, a Windows installer, an audited Electron boundary
- [x] Encrypted AI credentials and Groq and Anthropic agent integrations
- [ ] Code-signed Windows releases with documented auto-update and rollback
- [ ] Clean-machine install and uninstall verification and feature-by-feature download tests
- [ ] Complete migration to the OS credential vault
- [ ] macOS and Linux packaging

## Ownership and attribution

**Repository owner / project maintainer:** [Poojana Kaveesh Sellahewa](https://github.com/teldigi5-wq). The version-controlled source, [commits](https://github.com/teldigi5-wq/anydl-pro-ultra/commits/main), [PR history](https://github.com/teldigi5-wq/anydl-pro-ultra/pulls?q=is%3Apr) and automated tests are the evidence of work. In interviews, describe which design/code/review tasks you performed personally and disclose collaboration or AI-assisted work accurately. No external penetration-test certification or sole-authorship claim is implied.

### Next engineering work

- [ ] Clean-Windows installer, update and uninstall acceptance checklist
- [ ] Integration tests for yt-dlp download state transitions and interruptions
- [ ] Real-world smoke tests using legally permitted media
- [ ] Installer signing and documented rollback/release procedure
- [ ] Screenshots or a short reproducible demonstration video from the actual app

## Responsible use

Only download or process content you are permitted to access and store. Respect copyright, service conditions, security controls and DRM restrictions. Report vulnerabilities privately following [SECURITY.md](SECURITY.md).

**Scope:** Windows desktop engineering portfolio project, **not** a claim of enterprise-grade production certification.

## License

[MIT](LICENSE) © 2026 Poojana Kaveesh Sellahewa. Third-party tools and libraries keep their own licenses.
