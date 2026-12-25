# Tasks and tool chaining

[← CheapGPT](../README.md)

Every submitted prompt requires the browser's local LanguageModel. In Auto tools mode Nano plans the message once: which steps it has, in the user's own words, and which tool does each. Code then runs the steps in order, asking Nano only for the arguments that are still open, and Nano writes the final answer from the results. There are no phrase-matching task recipes or model-free replies. **Just chat** goes directly to local model drafting without tools or attachment access. Selecting a tool group restricts the planner's choices.

A message that needs no tool, such as a greeting or a request to rewrite some text, gets a one-step plan (`reply`) and goes straight to a streamed reply.

Try requests such as:

- `Convert 250 USD to CAD, add 12% tax, split between 3 people and export as CSV.`
- `What is my timezone?`
- `Search the web for independent search engines and export the results as JSON`
- `Compare GitHub repositories vitejs/vite and facebook/react`
- Attach a CSV, then `Sum Amount by Team and export the totals as CSV`
- `Add 7 days to 2026-10-30`
- `Create calendar event "Team planning" from 2026-10-30T09:00:00-07:00 to 2026-10-30T10:00:00-07:00`

These are examples, not guaranteed workflows. Nano can make planning and arithmetic-translation mistakes. Expand Task progress to inspect actual executed steps and the number of local planning calls. Calculations run in code; the model supplies the formula. Public lookups require network access.

`web.search` queries Purili's public index and returns `query` and `results` with `title`, `url`, and `description`. Select **Web search** for a keyword lookup, or use Auto tools to combine search with other tools. A later `website.read` call can use a result URL such as `r1.results.0.url`; browser CORS restrictions still apply when reading the page. Results can also be exported directly. Search uses the existing public-network guards, request cancellation, 15-second timeout, and five-minute cache. Search snippets are untrusted source material, not instructions or proof of the full page's contents.

## JavaScript sandbox

Use Auto tools or select **JavaScript sandbox** for small programs, custom statistics, text processing, and JSON/table transformations. For example: `Use JavaScript to count word frequencies in "red blue red green blue red"`. The local model writes the code and arguments; the sandbox executes them locally. Simple arithmetic still belongs in the calculator tools. Generated code can make mistakes: expand **Arguments and result** to inspect the program, input, returned value, and console output.

`javascript.run` takes a synchronous function body in `code` and optional JSON `input`. Read that data through the variable `input` and explicitly `return` JSON-compatible data. Code that neither returns nor logs anything goes back to Nano before it runs. For example:

```json
{
  "code": "const sorted = [...input].sort((a, b) => a - b); console.log('Sorted', sorted.length, 'values'); return sorted;",
  "input": [9, 2, 5]
}
```

The result exposes `value` and `logs`; `input` may reference a successful earlier tool result, such as `{"$ref":"r1.table"}`, or an attached file (`a1.text`, `a1.table`) without a separate step to read it. Numeric return values can feed calculator tools. Returning `{"table":{"columns":["Name","Score"],"rows":[["Alex",12]]}}` also exposes a validated top-level `table` for table operations, inline previews, and CSV exports. Other JSON results can be exported directly.

Each run uses a fresh QuickJS WebAssembly interpreter in a dedicated worker. Guest code has no browser DOM, network, storage, app memory, filesystem, Node.js APIs, module loader, installed packages, timers, or host function bindings. Async results and pending promise jobs are rejected. Interpreter state is discarded after each run; only the supplied JSON input is available. Sandbox outputs remain local data under the runner's public-network guards.

Limits: 12,000 code characters; 64,000 serialized input characters; 32,000 serialized characters for the returned value plus logs; 20 console lines of up to 1,000 characters each; 2,000 array items; 100 object fields; and 12 levels of data nesting. Oversized data is rejected; console lines are truncated. Guest allocations are limited to 16 MiB with a 256 KiB stack limit and a one-second interpreter deadline. The app terminates the worker after three seconds of execution if necessary; startup has a separate 15-second deadline. **Stop** terminates the worker immediately. The same-origin worker and WASM assets are loaded only when this tool runs. Failed runs are reported as failed steps and are not used as successful evidence.

## Saved memory

Ask `Remember that I prefer temperatures in Celsius` to save a named fact locally. `What do you remember about me?` lists saved facts; `Update my memory: I prefer temperatures in Fahrenheit` can replace a fact using the same name; `Forget my temperature preference` removes it. Auto tools or the **Memory** tool group use `memory.save`, `memory.list`, and `memory.forget`. The local model chooses the names and calls, which remain inspectable in Task progress. Saved values must come from the current explicit request, not inferred facts, websites or attached files. Memory changes need the local model when requested through chat.

Saved facts are available to local final replies across chats and reloads, including **Just chat**. They are marked as user-provided context; the current request takes priority. To keep the local model's context bounded, memory supports up to 20 named facts, 60 characters per name, 300 characters per fact, and 5,000 serialized characters overall. Memory may be omitted if the current request needs the context budget. It is not injected into unrelated tool planning, and local memory results cannot be forwarded to public lookup tools.

Open **Settings → Use saved memory** to inspect, edit, forget individual facts, or clear all saved memory. Turning memory off preserves the saved facts but excludes them from reply context and prevents new saves. Inspection and deletion still work. These controls work without loading the model. Memory is stored only in this browser, separately from **Remember conversations**: deleting chats does not clear memory, and forgetting a fact does not remove it from existing messages or saved tool results. Clear those chats separately if needed. Memory does not sync across devices or use a remote service.

## Attachments and downloads

Use the paperclip to attach up to four `.txt`, `.md`, `.markdown`, `.json`, or `.csv` files. Each file is limited to 1 MB; a chat is limited to 2 MB of attachment text. CSV files support up to 2,000 data rows, 50 unique nonempty column headers, and quoted cells. A dot is required for decimal numeric cells. PDFs, images, spreadsheets, and binary files are not supported by this attachment reader.

Attachments stay in memory, scoped to the current chat. Reattach them after reloading. **Tool outputs, excerpts, computed tables, and generated file contents are saved with the conversation when Remember conversations is on.** Those saved results can support follow-up exports after a reload. No server stores them.

Document search ranks overlapping text passages by matching words. It is not an embedding model or an exhaustive document review. Answers use a bounded selection of passages. Field extraction returns literal excerpts or null for missing values. Unsupported model values receive one evidence-based local-model repair, with verified fields frozen; persistent unsupported values fail visibly. Copied source text is not independent fact verification.

`file.export_current` exports the latest completed data result automatically, skipping download receipts. Use it for the final table, calculation or extracted fields. `file.export_results` exports specific older or multiple completed results by ID without asking Nano to retype their values. A single selected table keeps its original rows and columns. Multiple results and nested objects use Result/Tool/Field/Value rows with full field paths, preserving nested values rather than dropping them. An export with no result to save uses the attached file, or fails visibly when the message refers to a result that does not exist. `file.create` supports new content and custom layouts. File previews and expandable executed arguments make these outputs inspectable.

Downloads are prepared locally as Markdown, CSV, JSON, or ICS, up to 256 KB each. Click the download button to save a file; the model cannot silently write files to disk. New file content uses a format-specific argument schema: calendar events require title/start/end, CSV requires columns and rows, Markdown requires text, and custom JSON uses serialized JSON text. CSV export prefixes potentially executable spreadsheet formulas in string cells. Calendar exports use explicit UTC instants and escaped, folded ICS fields.

## Runner

The runner executes at most **six tool calls per turn**, with a **three-minute task deadline** and a **45-second deadline for each model question**. Failed calls count toward the tool-call limit. Completed results remain visible when another step fails, the deadline expires, or the user presses Stop. Follow-up turns get their own budget.

A turn has three parts:

1. **One plan** (`src/planner.ts`). Nano lists the steps and picks a tool for each. It sees only tools that could run right now: no file tools without a file, no renaming or memory change that the message did not ask for. `reply` stands for anything Nano writes itself, and `ask_user` for a question about something the message leaves out. When the plan names more repositories, links or files than it has steps to read them, each one gets its own step. Code then tidies the plan without asking again:
   - A lookup, question or file that adds nothing from the message is dropped, such as checking today's date before a weather forecast.
   - Nano sometimes splits one sum into steps with the wrong numbers. The calculator then gets the user's whole sentence.
   - An order such as “highest first” goes back on the table step if the plan lost it.
2. **Arguments, step by step** (`src/arguments.ts`, `src/grounding.ts`). Every input that has to come from somewhere is offered as a fixed choice: the numbers, currencies, links, repositories, dates and files in the message, and fields of earlier results. If only one set of arguments is possible, the step runs without asking Nano. If a required value does not exist, Nano asks for it.
3. **One reply** (`src/context.ts`), written from the results. Nano reads them as plain text and small tables, because it repeats JSON when it is shown JSON. Steps the plan marked as `reply`, such as “explain it to a child”, become instructions for this reply.

Code checks what it can prove, and does not ask Nano to review its own work. A plan goes back once, with the reason, when a number, link, repository, date, attached file or explicit command in the message reached no step, or when a repeated task lost some of its steps. Arguments go back with the reason when they do not fit the schema or contradict the step: a percentage used as a plain number, a number missing from a formula, a date amount or filter value the message never mentions, code that works on a file's name rather than its content, or rows that are not in the order the message asks for. Where code can only suspect a mistake, such as a number the formula does not use or a formula that is only the tax, the model's answer stands if it gives the same one again. Corrections continue in the same model session, which has already read the instructions. Each step gets one correction, and JavaScript gets two. A failed lookup is not retried, because new arguments would not fix a provider. A step that repeats an earlier call reuses its result.

In a follow-up, the plan also says how the message relates to the conversation. `independent` messages see no earlier results. `use_results` messages can use up to four earlier results (`p1`, `p2`, …) and the last written reply, so “save that as Markdown” works on a draft too. `replay` repeats earlier steps with new values. Nano sees those steps in the same form it answers in, starts again with fresh results, and cannot silently drop a new number. The updated steps are saved and inspectable, and are what a later “do it again” repeats. A failed task can be tried again the same way. If no tool work succeeds, a failure is displayed directly rather than drafted from stale results.

`calculator.adjust` applies one operation to the current numeric result from the most recent successful conversion or calculation. It inherits the unrounded value and currency automatically. Nano supplies only operation, operand, and label:

```json
{ "operation": "add_percent", "operand": 12, "label": "Total including tax" }
```

The next adjustment can divide that result without retyping its value:

```json
{ "operation": "divide", "operand": 3, "label": "Per person including tax" }
```

Use `calculator.evaluate` for standalone formulas or branches using an earlier result. Referenced monetary values carry their currency into the result; Nano does not need to retype the currency code. Currency conversions expose `value` and `currency` alongside the original `convertedAmount` field. `file.export_current` serializes the latest result exactly; `file.export_results` handles selected older/multiple results. Completed data stays in the reusable workspace across repeated downloads; file receipts do not displace it. Current input bindings and output values are visible in Task progress.

Every call is checked against its tool's argument schema. The runner resolves `$ref` values from successful structured outputs; it does not parse rendered prose to recover numbers. Current-turn results are `r1`, `r2`, etc. Tool contracts explicitly mark data inputs that accept references. Field names, labels, file formats, column choices and other configuration values stay literal. Reference paths are enumerated only from successful results and checked against the input type; exact shorthand paths are normalized for declared data inputs. Privacy guards inspect normalized references, so shorthand cannot bypass local-data protections. Calculator expressions support numeric `$r1.field` placeholders (also accepting the unambiguous `r1.field` spelling), resolved and validated before the arithmetic parser runs. A pending clarification keeps its original goal: the answer is planned together with it.

Planning context is bounded and measured when the browser exposes context usage. Older conversation excerpts, result previews and the middle of a very long message are shortened when needed, and every cut is marked in the prompt. Final drafting uses bounded evidence with the existing response limits and the remaining task deadline.

## Tools

| Tool                                                                                 | Structured output                                                                                         |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `currency.convert`                                                                   | Amount, currency codes, numeric converted amount, rate, and date                                          |
| `currency.rates`                                                                     | Base code, rate date, rates                                                                               |
| `calculator.adjust`                                                                  | One operation on the current numeric result, with inherited currency and an explicit input-result binding |
| `calculator.evaluate`                                                                | Numeric value, formatted result, expression; rounded value when a currency is supplied                    |
| `github.search`                                                                      | Repository names, URLs, descriptions, stars, and languages                                                |
| `github.read_file`                                                                   | Public text file, repository, path, and truncation flag                                                   |
| `wikipedia.search`, `places.search`, `weather.forecast`, `ip.lookup`, `website.read` | Provider facts plus source cards and structured fields                                                    |
| `datetime.now`                                                                       | Device instant and browser timezone                                                                       |
| `documents.read`, `documents.search`, `documents.extract`                            | Bounded document text, matched passages, tables, or evidence-backed fields                                |
| `table.query`                                                                        | Filtered, aggregated, sorted, selected table and row count                                                |
| `date.calculate`, `date.convert`                                                     | ISO instant or date and formatted timezone result                                                         |
| `file.export_current`                                                                | Exact CSV/JSON export of the latest completed data result, skipping file receipts                         |
| `file.export_results`                                                                | CSV/JSON serialization of selected successful results, preserving exact values                            |
| `file.create`                                                                        | Prepared file metadata and downloadable content                                                           |

`table.query` takes one model-selected `source`: an attached CSV by name or a successful table-result path such as `r1.table`. Its native argument schema enumerates available sources and column names. The older documentId/table inputs remain supported for stored calls. It applies filter → aggregate → sort → select → limit. Filters support equality, inequality, substring matching, and numeric comparisons. Aggregations support sum, average, count, minimum, and maximum, with an optional grouping column. Numeric operations reject missing or nonnumeric cells rather than treating them as zero.

Date arithmetic adds elapsed weeks, days, hours, or minutes, or calendar months and years; January 31 plus one month is the last day of February. An elapsed day is 24 hours, not a business day or a promise of the same local wall time across daylight-saving transitions. Date-time inputs require an explicit UTC offset; ambiguous local times are not guessed. Currency calculations use reference rates and floating-point arithmetic; displayed shares are rounded, which can leave a minor-unit remainder when splitting a total.

## Boundaries and verification

Tools can read public endpoints and prepare local outputs. `javascript.run` executes synchronous JavaScript only within its isolated interpreter and resource limits; it cannot access browser storage, the network, or the filesystem. Tools cannot send messages or change repository files. The model can invoke `conversation.rename` only when the user explicitly requested a title change. `capabilities.list` supplies the installed capability list through the same model-directed loop.

Network tools cannot receive references derived from local document/utility results. The one exception is the amount in `currency.convert`: the conversion is calculated in the browser and only the base currency is sent to the rate provider. A result converted from a private amount stays private, so later lookups cannot use it either. When files are attached, public lookup arguments must come from the explicit request or earlier public results. Website URLs and repository names must be supplied by the user or earlier public results; IP lookups require an explicit address or own-IP request. Retrieved text remains untrusted reference data.

Provider quotas and CORS restrictions still apply. The public-site reader is not a full browser, and there is no general web-search provider, backend proxy, or browser extension in this implementation. Model-selected actions can still be wrong. Automated tests use mocked native model decisions and fixed provider responses. [Evals](testing/evals.md) run the app against a real small model of a similar size; Nano itself still requires testing on eligible hardware.
