# Agent Shadi

### From messy messages/information to clean, research-ready datasets.

**A local AI-powered data-preparation workbench that transforms unstructured source material into structured records, validated tables, and ready-to-use Golden Data. Export results in multiple formats, such as XLSX, for search engines, other applications, and further research.**

[![Version](https://img.shields.io/badge/version-2.0.0--beta.1-5965f2.svg)](VERSION)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776ab.svg?logo=python&logoColor=white)](requirements.txt)
[![Platforms](https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-555.svg)](#getting-started)
[![License](https://img.shields.io/badge/license-PolyForm%20Noncommercial-orange.svg)](LICENSE)

<img src="assets/agent-shadi-dashboard.webp" alt="Agent Shadi dashboard showing the local AI data-preparation workspace" width="100%">

<sub>Agent Shadi dashboard · AI data-preparation workspace</sub>

**Collect → Structure → Normalize → Validate → Review → Export**

</div>

---
## Contents

1. [The Point of Agent Shadi](#the-point-of-agent-shadi)
2. [Golden Data](#golden-data)
3. [Data Sources and Connectors](#more-than-one-way-to-bring-data-in)
   - [Customer-Configurable Web Connectors](#customer-configurable-web-connectors)
4. [The Data-Preparation Toolkit](#the-data-preparation-toolkit)
   - [Different Data, Different Rules](#different-data-different-rules)
   - [How Shadi Prepares Your Data](#how-shadi-prepares-your-data)
   - [Local-Model Extraction on an AMD RX 580](#local-model-extraction-on-an-amd-rx-580)
   - [Shared GPU Computing — Remote Server and Client](#private-workspace-use-another-computers-gpu)
   - [Review Studio](#review-studio)
   - [Dataset Explorer and Duplicate Cleanup](#dataset-explorer-and-duplicate-cleanup)
   - [Ask Agent Shadi](#ask-agent-shadi)
   - [Structured Export](#structured-export)
5. [Getting Started](#getting-started)
   - [Requirements and Installation](#requirements)
   - [First-Use Setup](#first-use-setup)
6. [Privacy, Security, and Limitations](#boundaries-privacy-and-security)
7. [Technology and Project Structure](#technology-and-project-structure)
8. [Development and Tests](#development-and-tests)
9. [Documentation](#documentation)
10. [License and Commercial Use](#license-and-commercial-use)

## The point of Agent Shadi

Businesses and organizations collect information from many different places: messaging platforms, large group chats, channels, websites, documents, spreadsheets, and other sources. This information often comes in different formats, contains duplicates, and is difficult to search, organize, or analyse.

Real estate is one example. Property agents share thousands of listings, daily files, prices, addresses, and updates across messaging platforms. But the same problem exists in many other fields, from job listings and vehicle catalogs to supplier records and internal business data.

Simply collecting messages or asking AI to return JSON isn't enough. Information needs to be extracted, organized, checked, and prepared for reliable reuse.

**Agent Shadi brings these steps together in one place.** It collects information from selected sources and transforms unstructured content into clean, structured, reviewable datasets that can be used for search systems, analytics, business applications, research, and AI workflows.

Shadi is more than a message collector. Its purpose is to turn scattered information into data that people can inspect, trust, and reuse across different industries and workflows.

## Golden Data

Click the cover to follow a sample record through Agent Shadi's five-stage journey—from preserved source information to a reviewed, structured dataset.

<p align="left">
  <a href="https://kzlca.github.io/Agent-Shadi/golden-data/" title="Open the interactive Golden Data Journey">
    <img src="docs/golden-data/cover.jpg" alt="Click to explore the Agent Shadi Golden Data Journey" width="350">
  </a>
  <br>
  <a href="https://kzlca.github.io/Agent-Shadi/golden-data/"><strong>▶ EXPLORE THE GOLDEN DATA JOURNEY ↗</strong></a>
  <br>
  <sub>Five stages · Interactive scroll-through experience</sub>
</p>

**Golden Data is a quality outcome—not a claim that an AI model is always right.**

## More than one way to bring data in

Different teams have different source systems. Shadi supports several input methods that feed into the same data-preparation workflow:

| Input method | What it is for |
|---|---|
| **Paste text** | Add individual items or batches of unstructured text. |
| **Import files** | Bring in TXT, CSV, XLSX, XLSM, XLS, and JSON files, including ZIP archives containing TXT files. |
| **Built-in browser collectors** | Collect from supported Telegram and Rubika web workflows. |
| **Universal Web Connectors** | Configure reusable connectors for other browser-accessible messengers, forums, portals, CRMs, dashboards, and websites. |
| **Source inbox** | Keep captured items available for extraction, review, or later processing. |

### Customer-configurable web connectors

The Universal Web Connector is a connector workbench—not a fixed list of hard-coded integrations. It can inspect a signed-in browser page, identify repeated content elements, map fields, validate CSS selectors against real page samples, and capture content exposed in the rendered page. Where a site supports it, connectors can use loaded content, scrolling, load-more controls, or pagination.

Each website has its own layout and behaviour, so connectors must be mapped and tested against the actual page. Browser connectors work with browser-accessible web applications; they do not control native desktop applications.

**Collection is operator-directed:** Telegram and Rubika workflows can store multiple targets for their selected platform. A collection run selects one platform and processes its saved targets sequentially. For each target, Shadi opens the platform web app and waits for you to manually select and verify the intended channel; it does not automatically search for channels or switch between them. Saved source-group labels are retained with captured messages. Customer-configurable web connectors capture the page you manually open and select. Collection follows the configured direction across the selected date range. For faster processing, you can assist by manually scrolling through the conversation to load additional messages while extraction is running.

## The data-preparation toolkit

### Different data, different rules

Not all information is the same, so Shadi lets you choose what information to collect and how to organize it.

**For example:**

- 🚗 **Cars:** You need brand, model, year, price, and mileage.
- 💼 **Jobs:** You need job title, salary, location, and contact details.
+ 🏠 **Houses:** You need price, location, area, number of rooms, and property type.

**🏠 Rental properties**

For rental listings, Shadi can be configured to extract:

| Field | What it means |
|---|---|
| Date | When the listing was posted |
| Property Type | Apartment, house, villa, etc. |
| Number of Bedrooms | How many bedrooms the property has |
| Deposit (million toman) | The amount paid upfront |
| Monthly Rent (million toman) | The monthly rental payment |
| Deposit-to-Rent Conversion | Whether the deposit and rent can be converted or negotiated |
| Full Message | The original message as posted |

**🏡 Properties for sale**

For sale listings, Shadi can use a different set of fields:

<p align="center">
  <small>
    Date&nbsp;&nbsp; · &nbsp;&nbsp;Property Type&nbsp;&nbsp; · &nbsp;&nbsp;Address&nbsp;&nbsp; · &nbsp;&nbsp;Area (m²)&nbsp;&nbsp; · &nbsp;&nbsp;Bedrooms&nbsp;&nbsp; · &nbsp;&nbsp;Total Price&nbsp;&nbsp; · &nbsp;&nbsp;Price per Square Meter
  </small>
</p>

<p align="center">
  <img
    src="https://github.com/user-attachments/assets/9aa4977e-bbb6-4ce9-993c-2af876d7e6e7"
    width="800"
    alt="Example of extracted real estate sale listings in Excel"
  />
</p>
<div align="center">
  <img
    src="assets/workflow-builder-screen-1.png"
    alt="Agent Shadi Workflow Builder — screenshot 1"
    width="50%"
  >
  <br>
</div>

Shadi uses a separate set of rules for each type of project. You can start with an existing template or create your own by choosing the fields you need, explaining what to look for, and setting rules for checking the results.
This way, Shadi knows what information to find, how to organize it, and what to do when something is missing or incorrect.

<div align="center">
  <img
    src="assets/workflow-builder-screen-2.png"
    alt="Agent Shadi Workflow Builder — screenshot 2"
    width="100%"
  >
  <br>
  <sub>Workflow Builder — configure project fields, extraction instructions, and validation rules.</sub>
</div>

### How Shadi prepares your data

Connect Shadi to an AI model, either running on your own computer or through an online service. You can use a service such as LM Studio to run a local model.

Shadi can then prepare your data in several ways:

- **Understand messages:** AI reads messages written in everyday language and finds the information you need, even when people write things differently.
- **Follow your table structure:** You choose the columns Shadi should fill in based on your project. For real estate, you might need property type, address, area, and number of bedrooms for properties for sale, or property type, bedrooms, deposit, and monthly rent for rental listings. For other projects, you can define completely different fields.
- **Learn from examples:** You provide sample messages and show Shadi what the correct extracted result should look like.
- **Apply fixed rules:** Shadi can correct or convert information using rules you define. For example, it can convert Persian numbers to English digits, standardize prices, and fix common writing differences. When working with English-language messages, extraction may be more straightforward and require fewer language-specific corrections. Other languages may need additional rules and tuning depending on the model.
- **Work without AI when possible:** Some information can be extracted using simple rules, without asking an AI model.
- **Track where information came from:** You can see whether a value was extracted by AI, filled in by a rule, calculated automatically, or corrected by a person.

You can combine these methods to build a workflow that fits your data and the way you want it prepared.

### Local-model extraction on an AMD RX 580

I ran Agent Shadi with **Qwen3.5-9B-Q6_K** through `llama.cpp` on my **AMD Radeon RX 580 with 8 GB VRAM** and achieved **98% fully automated extraction accuracy** on messy Persian-language real-estate channel messages.

Reaching this result took many rounds of testing and improvement. I repeatedly adjusted the extraction prompts, expanded correction lists, refined instructions, and tuned other parts of the workflow. These adjustments were important because extraction quality depends on more than the model itself. The language being processed, the selected model, the wording of the prompts, and the correction and validation rules all influence the results.

**The 98% figure comes from my own real-world extraction workflow and test collection.** It represents this particular setup, not a universal benchmark or a guarantee for other datasets. Different languages, source materials, models, and configurations may require their own testing and tuning. Human review is still important, especially when accuracy matters.

This is the `llama-server` command I used:

```bash
./llama-server \
  -m "/path/to/models/Qwen3.5-9B-Q6_K.gguf" \
  -c 8192 \
  -t 6 \
  -b 32 \
  -ngl 999 \
  --parallel 1 \
  --jinja \
  --reasoning off \
  --host 127.0.0.1 \
  --port 8180 \
  2>&1 | tee llama-server.log
```

The `-ngl 999` option requests maximum available GPU layer offloading, although the actual number of layers placed on the GPU depends on the `llama.cpp` backend, driver, and available VRAM.

The server listens locally at `127.0.0.1:8180`. In my setup, a context window of **8192 tokens** has been sufficient for processing one message at a time. However, the required context size depends on more than the message length. It also depends on the extraction prompt, schema instructions, examples, and any additional information sent to the model.

If you use longer prompts, more examples, larger messages, or want longer conversations with the built-in helper agent **Shadi AI**, you may need a larger context window. You can adjust this setting in LM Studio, `llama.cpp`, or your preferred inference tool.

### Review Studio

**Turn AI-extracted information into structured records you can inspect, correct, and approve with confidence.**

Review Studio is Agent Shadi's workspace for human review and quality control. It brings the original message and its extracted information together, allowing you to understand what the AI found, verify it against the source, make corrections, and decide which records are ready to be approved.

Whether you are reviewing a handful of messages or working through hundreds of incoming records, Review Studio provides a focused workspace designed to make the process clear, efficient, and manageable.

#### Review every record in context

Each review brings together the original message and its extracted fields. You can examine the information as it appeared in the source, compare it with the extracted result, and identify missing, inaccurate, or questionable values without losing the original context.

Shadi also shows the origin of extracted values, helping you distinguish between AI-generated information, deterministic processing rules, and your own corrections.

#### Correct information before it enters your dataset

Extraction is not the final decision. Review Studio gives you control over the resulting record:

- Edit extracted values directly, including text, numbers, Boolean values, arrays, and structured objects.
- Save corrections while preserving the original source message.
- Approve records that are ready for use or reject records that should not be included.
- Undo your last review action when you need to reverse a decision.
- See confidence indicators and validation warnings to help identify records that deserve closer attention.

#### Designed for continuous, high-volume review

Review Studio is built around a dedicated workspace that keeps the review queue, original message, and editable record accessible together.

You can move quickly through large queues using source and issue filters, queue statistics, page sizes of up to 500 messages, background prefetching, and keyboard shortcuts. Navigation, editing, saving, approval, rejection, and retry are available without repeatedly switching between screens.

The workspace also accommodates Persian and Arabic right-to-left text, English left-to-right text, and messages that combine both.

#### Work with AI extraction or review existing results

Review Studio supports two complementary stages of the review process:

- **Live Auto-extract:** Shadi automatically extracts the selected message when the Studio loads and as you advance through eligible messages. You inspect the result, correct it when necessary, and decide whether to approve or reject it. Failed extractions can be retried manually.
- **Review extracted records:** Work through records that have already been processed, focusing on checking, correcting, and approving existing extraction results.

**AI does the extraction. You remain in control of the data.** Confidence scores and validation warnings help guide your attention, but approval always remains a human decision.

<div align="center">
  <img src="assets/review-studio-screenshot-1.png" alt="Agent Shadi Review Studio interface, screenshot 1" width="100%">
  <br>
  <img src="assets/review-studio-screenshot-2.png" alt="Agent Shadi Review Studio interface, screenshot 2" width="100%">
  <br>
  <sub>Review Studio — original messages, review queue, and structured extraction workspace.</sub>
</div>

### Dataset explorer and duplicate cleanup

Search, filter, sort, group, and choose visible columns. Inspect source items alongside records, check field coverage and validation, and use change history and undo for supported edits and soft deletions. Similar-message comparison helps identify duplicates using original source text, not only extracted columns. Similarity is a review aid; it does not blindly merge every record that looks alike.

### Ask Agent Shadi

The in-app assistant can explain workflow state, inspect supported connector and collection diagnostics, update supported non-destructive settings, run a non-persisting extraction test, and start collection or extraction when explicitly requested. It is a bounded product assistant—not an unrestricted shell, SQL, or credential agent—and it does not make approval decisions for you.

### Structured export

Export reviewed records as **CSV, Excel, or JSON** for analytics, reporting, catalog workflows, CRM processes, research, or downstream tools. Keep source context available so records can be traced and checked later.

## Getting started

Agent Shadi runs as a **local web application**. Launch scripts create a Python virtual environment, install dependencies, and start the local service. It is not currently a signed standalone installer or compiled desktop binary.

### Requirements

- Python **3.10 or newer**.
- Internet access for the first dependency installation.
- Chromium or Chrome for browser-based collection. The core application can start without a browser, but browser collectors and web connectors need one.
- An OpenAI-compatible model endpoint for AI-powered extraction and Ask Agent Shadi. A local model server is optional; supported rules-only processing can be used without an LLM.

### Linux

```bash
chmod +x run.sh setup.sh
./run.sh
```

`run.sh` calls `setup.sh` automatically. You can also run `./setup.sh` by itself to create or repair the local `.venv` without starting the server.

On Manjaro/Arch, Chromium can be installed with:

```bash
sudo pacman -S --needed chromium
```

### Windows

Double-click **run_windows.bat**. It calls `setup_windows.bat` automatically, creates or repairs `.venv`, installs dependencies when needed, checks for a browser, and starts the local service. You can also double-click `setup_windows.bat` by itself to prepare the environment without starting Agent Shadi.

### macOS

```bash
chmod +x run_macos.command
./run_macos.command
```

The macOS launcher delegates to `run.sh`, which uses the same `setup.sh` and shared bootstrap routine as Linux.

### Open the application

When the launcher reports that Agent Shadi has started, open:

**http://127.0.0.1:8765**

Keep the launcher/server window open while using the application; it hosts the local service and displays its logs. It is not a review interface. Stop the service with **Ctrl+C**. Choose **Review Studio** in the application to open the separate full-screen Review Studio window.

### First-use setup

1. Open **Model & Settings** and configure an OpenAI-compatible endpoint and model identifier if you want AI-powered extraction.
2. For LM Studio, start the local server, load a model, and use `http://127.0.0.1:1234/v1` as the API base URL.
3. Test the model connection before running AI-assisted extraction.
4. Create or select a workflow and review its schema, instructions, examples, and rules.
5. Add a source by pasting text, importing a file, using a supported built-in collector, or configuring a customer web connector.
6. Run a small test and inspect both captured source items and extracted fields.
7. Review and correct records, inspect duplicates, then export the dataset.

For a concise walkthrough, see [START_HERE.txt](START_HERE.txt). For product goals and architecture, see [PRODUCT_OVERVIEW.md](PRODUCT_OVERVIEW.md).

## Private Workspace: use another computer's GPU

**Private Workspace is a beta feature.** It connects two Agent Shadi installations: one computer hosts a local model and the other sends selected extraction jobs to it. The host must remain running while clients use its GPU.

### Host computer

1. Install and start an OpenAI-compatible local model server. Keep its API endpoint bound to loopback (for example, `http://127.0.0.1:8180/v1`) and enable/test that model in **Model & Settings**.
2. Install the official ngrok agent and make sure the `ngrok` command is available on `PATH`. Sign in to ngrok and obtain an authtoken.
3. Start Agent Shadi, open **Private Workspace → Server Mode**, choose ngrok, set a password/passphrase of at least 16 characters, provide the authtoken when requested, and select one or two concurrent jobs. One job is recommended for GPUs with 8 GB of VRAM.
4. Press **Start Hosting**. Share the displayed HTTPS address and server password only with people you authorize. Send the password through a separate trusted channel.

The ngrok development address is assigned to the host account, so it normally stays the same when the host restarts. **Cloudflare Quick Tunnel** is also available for temporary testing, but its address is temporary and may change after a restart. Hosting is opt-in and stops when Agent Shadi exits; it is not installed as an operating-system service.

### Client computer

1. Install and start Agent Shadi independently on the client computer.
2. Open **Private Workspace → Client Mode** and enter the host's HTTPS address and shared password.
3. Connect. The client stores a signed access token locally; the server password itself is not retained. While connected, extraction requests use the remote host. Disconnect to return to the client's configured local model.

### Data, credentials, and limits

- The client sends the selected source message, its optional date, and an allowlisted extraction configuration (fields, prompt, examples, preprocessing options, split settings, rules, and extraction mode). It does not send the client's database, browser profiles, cookies, collector credentials, channel lists, or source-connector sessions.
- The public tunnel forwards only a separate extraction API bound to loopback on the host. It does **not** expose the main Agent Shadi web application, its database, filesystem, or terminal.
- The host keeps queued/running job data, progress events, previews, and the result in process memory. It does not insert client messages into its own workflow database. Completed job state expires from host memory after up to 30 minutes, or earlier if the host process stops. The client application stores its own resulting record in its local workspace.
- The host stores a salted password hash and a signing secret in `data/remote_compute_host.json`; the ngrok authtoken is also stored there in plaintext. The client bearer token is stored in `data/remote_compute_client.json`. On POSIX, the application requests owner-only directory/file modes; on Windows, access follows inherited filesystem ACLs and must be restricted to the intended user. These files are **not encrypted by Agent Shadi**. Protect the operating-system account, the whole `data/` directory, and any backups.
- Access tokens expire after 365 days. Changing the host password invalidates all previously issued tokens. Disconnect removes the saved token from that client computer; it does not remotely invalidate a token that someone copied earlier. Rotate the host password to revoke all issued sessions.
- The worker accepts at most 20 queued/running jobs and supports one or two concurrent jobs. A client job does not require a separate host approval prompt. Only share the address/password with trusted, authorized users.
- **Live Review Studio uses a one-request/one-response transport for each remote message.** The client sends one authenticated `POST /jobs/complete`; the worker queues and processes the extraction, then returns the complete JSON result on that same response. The live-review path does not make a per-message `/session` preflight, open an SSE/event subscription, reconnect, request job status, or poll progress. Selecting the next message creates one new request. The Studio's queue-page prefetch requests go to the client's own Agent Shadi server, not the remote Worker API. Independent connection monitoring remains separate from message extraction and may perform cached health checks on its own cadence.
- Both the remote host and client must be updated to a version that supports `/jobs/complete`. An older worker returns a clear unsupported-endpoint error; update the host before resuming remote live review. Because the client waits for the full result on one HTTP response, the tunnel and hosting environment must allow a request to remain open for the model's full extraction time. Fewer HTTP requests do not guarantee that a provider will allow a long-running response or waive its other plan limits.
- HTTPS protects traffic in transit to the tunnel endpoint, but ngrok or Cloudflare is part of the transport path. This is not provider-blind end-to-end encryption. Do not send information to a host or tunnel provider unless you are authorized to share it.
- The worker displays application-level HTTP request and payload counters. They are estimates, reset when the host application restarts, and exclude protocol framing and provider accounting. Check the tunnel provider's dashboard for actual usage. Tunnel quotas, request-duration limits, and plan terms can change; confirm the current limits with your provider before relying on a workload. See [ngrok pricing limits](https://ngrok.com/docs/pricing-limits).

The one-response contract is covered by automated tests that assert exactly one Worker API POST and no per-job status, SSE, or progress requests. A real home-GPU-to-office-client run through the intended tunnel, including long-response timeout behavior and the provider's actual request accounting, still needs acceptance testing; treat Remote Compute as beta until that test passes.

## Boundaries, privacy, and security

- Browser connectors depend on the content exposed in a website's rendered DOM. Websites can change their layout, virtualize older content, restrict automation, or require manual interaction. Test connectors with real samples before relying on them.
- Sign in yourself in the persistent browser session. Do not give Shadi passwords, cookies, or session tokens.
- Only collect information you are authorized to access and follow applicable platform terms, privacy requirements, and law.
- The launcher binds the service to **127.0.0.1** by default. This is a single-user local application, not a hardened multi-tenant service; do not expose it directly to the internet or an untrusted network.
- Application state is stored under `data/`, including the SQLite database, workflow configuration, source items, exports, and browser profiles. Browser profiles may contain active login sessions; treat them as sensitive.
- In this release, the configured model API key is stored in the local database and **is not encrypted by the application**.
- When using a hosted LLM, source content submitted for extraction is sent to that provider. A local model endpoint can keep inference on your machine.
- Do not commit `data/`, `.venv/`, `config.json`, `.env` files, databases, browser profiles, exports, or logs to a public repository.

## Technology and project structure

- **Python** — application logic and extraction workflows.
- **FastAPI** — local application API and web service.
- **Playwright** — persistent browser sessions and rendered-page inspection.
- **SQLite** — local storage for workflows, source items, records, connectors, settings, and review history.
- **HTML, CSS, and JavaScript** — browser interface.

```text
Agent-Shadi/
├── app/              # API, UI, collectors, connectors and processing logic
│   └── static/       # Dashboard and standalone Review Studio HTML/CSS/JS
├── knowledge/        # Workflow, connector and Golden Data guidance
├── docs/             # Architecture notes
├── examples/         # Fictional, synthetic input examples
├── tests/            # Automated regression tests
├── run.sh            # Linux service launcher; invokes setup.sh
├── setup.sh          # Linux/macOS setup and repair wrapper
├── run_windows.bat   # Windows service launcher; invokes setup_windows.bat
├── setup_windows.bat # Windows setup and repair wrapper
├── run_macos.command # macOS service launcher
└── scripts/bootstrap.py # Shared cross-platform .venv/dependency setup
```

## Development and tests

```bash
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python -m pip install pytest
python -m pytest -q
```

Optional checks:

```bash
python -m compileall -q app tests
node --check app/static/app.js
```

Automated tests do not replace live acceptance testing with your own model endpoint, browser session, and source accounts.

## Documentation

- [Start here](START_HERE.txt) — installation, application launch, and your first workflow.
- [Product overview](PRODUCT_OVERVIEW.md) — Agent Shadi's purpose, capabilities, and engineering principles.
- [Review Studio and Remote Live Review](docs/REVIEW_STUDIO_AND_REMOTE_TRANSPORT.md) — review workflow, remote extraction, and Worker communication.
- [Golden Data guide](knowledge/golden-data.md) — creating and maintaining curated, trustworthy datasets.
- [Changelog](CHANGELOG.md) — version history, new features, improvements, and fixes.
- [Third-party notices](THIRD_PARTY_NOTICES.md) — dependencies and license attribution.
- [Security policy](SECURITY.md) — security guidelines and vulnerability reporting.
- [Commercial licensing](COMMERCIAL-LICENSING.md) — licensing terms and business-use permissions.
- [Publishing notes](PUBLISHING.md) — source release preparation, validation, and publication procedures.


## License and commercial use

**Agent Shadi is source-available under the PolyForm Noncommercial License 1.0.0. It is not an OSI-approved open-source project.** The license permits the noncommercial uses described in the license. Use intended for commercial advantage or monetary compensation requires a separate written commercial license from the rights holder before that use begins.

Public source visibility does not mean unrestricted business use. Do not use Shadi as part of a paid product, revenue-generating service, or commercial business workflow unless you have obtained the separate commercial permission required by the license. The exact terms of [LICENSE](LICENSE) control.

For commercial licensing inquiries, contact the project owner through [the GitHub profile](https://github.com/kzlca). Pricing and scope are agreed separately; this repository does not imply that a commercial license has already been granted. See [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md).

The PolyForm Noncommercial license is source-available, not an open-source license, because it restricts commercial use. See the [official license text](https://polyformproject.org/licenses/noncommercial/1.0.0) and the [Open Source Initiative's explanation](https://opensource.org/faq).

---

<div align="center">

**Collect carefully. Structure consistently. Validate transparently. Build data you can trust.**

</div>
