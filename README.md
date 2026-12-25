<div align="center">
  <a href="https://www.predatorray.me/CheapGPT/">
    <img src="public/favicon.svg" alt="CheapGPT coin logo" width="72" height="72" />
  </a>
  <h1>CheapGPT.</h1>
  <h3><em>Free of charge. Occasionally correct.</em></h3>
  <p>
    A ChatGPT-style chat app with a very modest brain.<br />
    Powered by your browser’s on-device model. No AI bill included.
  </p>
</div>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/github/license/predatorray/CheapGPT?color=6f8b5b" alt="MIT license" /></a>
  <a href="https://github.com/predatorray/CheapGPT/actions/workflows/deploy.yml"><img src="https://img.shields.io/github/actions/workflow/status/predatorray/CheapGPT/deploy.yml?branch=main&amp;label=build%20%26%20deploy" alt="Build and deployment status" /></a>
  <a href="https://developer.chrome.com/docs/ai/prompt-api"><img src="https://img.shields.io/badge/AI-on--device-6f8b5b" alt="On-device AI" /></a>
  <a href="https://github.com/predatorray/CheapGPT"><img src="https://img.shields.io/badge/React-TypeScript-3178c6?logo=typescript&amp;logoColor=white" alt="React and TypeScript" /></a>
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#privacy">Privacy</a> ·
  <a href="docs/technical-guide.md">Technical guide</a>
</p>

---

<div align="center">
  <h3><a href="https://www.predatorray.me/CheapGPT/">👉 Try CheapGPT ↗ 👈</a></h3>
</div>

<p align="center">
  <a href="https://www.predatorray.me/CheapGPT/" target="_blank" rel="noopener noreferrer">
    <img src="https://raw.githubusercontent.com/predatorray/CheapGPT/assets/cheapgpt-screenshot.png" alt="CheapGPT welcome screen in Safari, with its centered composer, Auto tools menu, and copyright footer" width="60%" />
  </a>
</p>

**Your device. Your conversations. Our very modest ambitions.**

CheapGPT pairs the browser’s `LanguageModel` (Prompt) API with a handful of useful tools. Draft an email, work through an idea, or ask for coding help locally. Let code handle the arithmetic and public services supply lookup results.

No remote AI API, API keys, application backend, accounts, or subscription. A small model can still make big mistakes—double-check the important stuff.

> [!IMPORTANT]
> Local AI needs an eligible browser and device, plus HTTPS or localhost. The first model download can be several gigabytes. Chrome’s built-in model is not available on mobile; the responsive interface remains available. See [browser support and setup](https://developer.chrome.com/docs/ai/prompt-api). All submitted prompts require the local model.

## Features

|                              | A little capability, at no cost                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 🧠 **On-device chat**        | Stream answers from the browser’s local model, with Markdown, code blocks, and a Stop button.                                   |
| 🧮 **Useful tools**          | Local arithmetic and timezone checks, plus web search, encyclopedia, repository, weather, place, IP, and exchange-rate lookups. |
| 🧭 **Auto tools**            | The local model selects and chains up to six validated tool calls. Switch to **Just chat** to disable automatic tool requests.  |
| 🗂️ **Browser-local history** | Search, switch, delete, copy, and export conversations. Turn persistence off on shared devices.                                 |
| 🔎 **Visible sources**       | Public lookup results include source cards. Place results offer an interactive OpenStreetMap view.                              |
| 🌱 **Small-model harness**   | Validated plans, bounded context, retained source evidence, deadlines, and cancellation.                                        |
| 📱 **Responsive interface**  | A quiet, warm palette across desktop and mobile layouts.                                                                        |

## Give the tiny brain something to do

| Try asking…                                                                     | What happens                                                     |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Draft a polite follow-up email about an invoice`                               | The local model helps with writing.                              |
| `Summarize these meeting notes: …`                                              | Pasted text stays on-device for inference.                       |
| `What is 15% of 80?`                                                            | The local calculator returns **12**.                             |
| `What is my timezone?`                                                          | Reads the browser’s configured zone and current UTC offset.      |
| `Can you check the weather in Vancouver?`                                       | Looks up a three-day forecast through Open-Meteo.                |
| `Please search GitHub for React chat apps`                                      | Searches public repositories.                                    |
| `Convert 250 USD to CAD, add 12% tax, split between 3 people and export as CSV` | Chains conversion and calculation, then prepares a CSV download. |
| `Extract owner, deadline from notes`                                            | Reads attached notes locally and returns supported fields.       |
| `Sort CSV by Amount descending`                                                 | Sorts an attached CSV in code.                                   |
| `Convert 100 USD to CAD`                                                        | Fetches daily reference rates and calculates the result in code. |
| `Summarize https://example.com/`                                                | Reads page text if the site permits cross-origin access.         |
| `Could you rename this conversation to Weekly planning?`                        | Renames the chat locally and stops automatic title updates.      |

**Every prompt uses local AI.** Nano selects the tools, supplies their arguments, and writes the final answer from their results. Choose a tool group in the composer to restrict its choices. There are no prompt-specific recipes or model-free reply fallbacks.

Attach text, Markdown, JSON, or CSV with the paperclip. Workflows support repository comparison, document questions, table operations, date calculations, and downloadable Markdown/CSV/JSON/calendar files. [Task examples and limits →](docs/tasks.md)

## Quick start

Requires **Node.js 22.12+ (or 24+)** and npm.

```sh
git clone https://github.com/predatorray/CheapGPT.git
cd CheapGPT
npm ci
npm run dev
```

Open [localhost:5173](http://localhost:5173). No environment file or API key required.

Send a chat message to start the local model when available. Download progress appears in the conversation; **Stop** cancels setup or generation. This applies to calculator and clock requests too.

For custom programs, select **JavaScript sandbox** or ask Auto tools to use JavaScript. Try “Use JavaScript to count word frequencies in red blue red green blue red”. Programs run locally with execution and memory limits, return structured data, and can chain into calculations, table operations and downloads. [Sandbox usage and limits →](docs/tasks.md#javascript-sandbox)

## Privacy

| Mode or feature              | What leaves your device?                                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Just chat**                | No prompt or conversation is sent to an AI server. Inference is local.                                            |
| **Calculator / Date & time** | Nothing. Arithmetic, browser timezone, and clock checks run locally.                                              |
| **Public lookup tools**      | The lookup query goes to the chosen provider, which also sees your IP. The full conversation is not sent.         |
| **Read website**             | A direct request goes to the supplied URL. No remote scripts, images, or frames are loaded from the fetched page. |
| **Model installation**       | The browser manages a separate download, which requires network access.                                           |
| **Saved conversations**      | Up to 50 chats stay in this browser’s unencrypted `localStorage`. No account or server storage.                   |

Attachments stay in memory for the current chat; used excerpts, computed tables, and generated files follow the conversation history setting.

**Saved memory** keeps facts you explicitly ask to remember across chats in this browser. Try “Remember that I prefer temperatures in Celsius”. Inspect, edit, forget, clear, or disable saved facts in Settings. Memory uses separate browser storage: turning off conversation history or deleting chats does not clear it. [Memory tools and limits →](docs/tasks.md#saved-memory)

Production builds use Google Analytics (`G-W6LF4ZBZ4Q`) for site usage; the app does not send prompts, conversations, or tool queries as analytics events. Analytics is disabled in development and on localhost and loopback addresses, including local production previews. There are no remotely loaded fonts in the app. OpenStreetMap embeds make a separate request to display the map. **Remember conversations** controls persistence; **Delete all chats** clears saved history.

## A few honest limitations

- **Small model, modest reasoning.** English is the explicitly supported model language. Generated answers and tool choices can be wrong.
- **Browser support varies.** OS, hardware, storage, region, and browser configuration affect local AI availability. Unsupported browsers show guidance.
- **Website reading depends on CORS.** Many sites block direct browser reads. Authenticated pages, JavaScript-rendered content, PDFs, and other downloads are unsupported. There is no proxy to bypass restrictions.
- **Public APIs have limits.** Provider outages, quotas, and CORS restrictions can interrupt lookups. Exchange rates are daily reference rates; IP geolocation is approximate.
- **Context is bounded.** Recent successful rounds and source excerpts go to the model. Older messages stay in your history but may be outside the current model context.

[Tool providers, quotas, and attribution →](docs/technical-guide.md#a-few-free-tools)

## Under the hood

**React 19 · TypeScript · MUI 7 · Vite · Prompt API · Vitest · Playwright**

```mermaid
flowchart LR
    A[Your message] --> B[Plan: steps and tools]
    B -->|No tool needed| G[Reply and downloads]
    B -->|Something is missing| Q[Ask you]
    B --> C[Limit arguments to real values]
    C --> D[Model fills in the rest]
    D --> E[Check and run tool]
    E -->|Problem| D
    E -->|Next step| C
    E --> G
```

The model makes one plan, fills in what is still open in each step, and writes the reply. Code limits its choices to values that exist, checks what can be proven, and runs the tools. Every model question gets its own cloned session, with bounded context and cancellation.

[Read about the small-model harness →](docs/technical-guide.md#a-harness-for-a-small-model)

## Development

```sh
npm test                  # Unit tests
npm run build             # Type-check + production build → dist/
npm run preview           # Preview the production build
npx playwright install chromium
npm run test:integration  # Browser integration tests
npm run eval              # Score the harness with a real small model (needs Chrome or a local server)
```

Browser tests use provider fixtures and explicitly mocked native decisions, plus checks that unavailable models cannot trigger hidden workflows. They verify app behavior and API contracts; they do not download Nano or establish live inference quality. [Evals](docs/testing/evals.md) measure how well the harness works with Gemini Nano in Chrome, or with another small model.

The [GitHub Actions workflow](.github/workflows/deploy.yml) tests and builds pull requests, then deploys successful pushes to `main` to GitHub Pages. Relative assets support repository subpaths.

[Deployment and custom-domain setup →](docs/technical-guide.md#github-pages)

## License

[MIT](LICENSE) © 2026 [Wenhao Ji](https://github.com/predatorray).

<p align="center">
  <sub>An independent parody project. Not affiliated with OpenAI or ChatGPT.</sub><br />
  <sub>Free of charge. Occasionally correct.</sub>
</p>
