# Evals

[← Technical guide](../technical-guide.md)

The unit and browser tests script every model decision. They show that the app does the right thing with a given decision, not that a small model makes it. The evals run the unchanged app in Chromium with a real small model behind `window.LanguageModel` and check what came out: the tools that ran, the computed values, the downloaded files and the reply. A reply that shows raw JSON fails too.

There are two ways to run them. **Gemini Nano in Chrome** is what users get, so measure with it before a release. A **stand-in** model on a local server needs no Chrome download and is good enough to compare two versions of the harness, but it makes different mistakes.

## Run them with Gemini Nano

You need Node.js 22.18 or later and regular Google Chrome. Chromium, including the one that Playwright installs, has the `LanguageModel` API but not the library that runs the model. Start Chrome with its own profile and a debugging port:

```sh
google-chrome --user-data-dir=/tmp/nano --remote-debugging-port=9333
```

Open the app in it once and let it download the model, about 3 GB. Then run the evals in that browser. They open their own tab and clear the app's saved data for that address:

```sh
npm run build && npm run preview -- --port 5173
npm run eval -- --chrome http://127.0.0.1:9333
```

A machine without a supported GPU can use Chrome's CPU version of the model. It needs about 8 GB of memory and takes 2–10 seconds per question. On a Linux server, start Chrome like this:

```sh
xvfb-run -a google-chrome --user-data-dir=/tmp/nano --remote-debugging-port=9333 \
  --enable-features='OnDeviceModelCpuBackend:on_device_cpu_ram_threshold_mb/8000/on_device_cpu_processor_count_threshold/2,OnDeviceModelForceCpuBackend'
```

These flags are internal to Chrome and may change. They worked in version 159.

## Run them with a stand-in

You need a local server with an OpenAI-compatible API that supports JSON schemas, such as [llama.cpp](https://github.com/ggml-org/llama.cpp) with a model of about 2–4 billion parameters:

```sh
llama-server -m model.gguf --port 8080 -c 9216 -np 1 --jinja
npm run dev -- --port 5173
npm run eval
```

## Options

After `npm run eval --`:

| Option                            | Meaning                                                            |
| --------------------------------- | ------------------------------------------------------------------ |
| `--set readme,tasks,chat,holdout` | Run only these groups                                              |
| `--only convert,budget-chain`     | Run only these scenarios                                           |
| `--repeat 3`                      | Run each scenario several times; replies are sampled, so runs vary |
| `--verbose`                       | Print the end of every prompt and every model answer               |
| `--out results.jsonl`             | Save every outcome                                                 |
| `--app`, `--server`               | Addresses, `http://127.0.0.1:5173` and `http://127.0.0.1:8080`     |
| `--chrome http://127.0.0.1:9333`  | Use the built-in model of this running Chrome                      |
| `--slowdown 6`                    | Stretch the app's long deadlines; 6 for a stand-in, 1 with Chrome  |

Set `CHROMIUM_PATH` to use an installed browser. Do not edit the source while the evals use the development server: every save reloads the page. Evaluate a build (`npm run build && npm run preview -- --port 5173`) or a copy instead.

## What they cover

The scenarios are in [`evals/scenarios.ts`](../../evals/scenarios.ts). `readme` holds the prompts published in the README, `tasks` longer chains and files, and `chat` plain conversation and follow-ups. Public services return fixed responses.

`holdout` holds differently worded requests. **Do not adjust prompts or examples to make a holdout scenario pass.** It exists to show whether a change helps in general or only on the scenarios it was written against. When one fails, reproduce the problem with a new scenario in another set and work on that.

A scenario that fails sometimes is worth more attention than its score suggests: read the `--verbose` output and look for a mistake that code could have prevented or noticed. A single pass proves little. `filter-export` passed three full runs with Nano and then gave a wrong file in two of three repeats, so use `--repeat` for the part you changed.

Prefer preventing a mistake to correcting it. When Nano is told what was wrong, it mostly gives the same answer again, but it cannot choose what the schema does not offer.

## Results so far

### Gemini Nano

Measured in December 2026 with Chrome 159, the CPU version of the model (`nano_v3_cpu_component`) and fixed service responses. Each scenario ran once per column. “Original” is the runner that made up to 17 small planning decisions per message, “one plan” the first version of the current runner, which had only been developed with stand-ins, and “now” the version after fixing what Nano got wrong.

| Set       | Original | One plan | Now   |
| --------- | -------- | -------- | ----- |
| `readme`  | 1/14     | 8/14     | 14/14 |
| `tasks`   | –        | 10/14    | 16/16 |
| `chat`    | –        | 6/8      | 8/8   |
| `holdout` | 0/11     | 7/11     | 9/11  |

In 4 of the 25 scenarios, Chrome refused an output schema that the original runner sent (`NotSupportedError`). The stand-in servers had accepted all of them.

A message takes 3.6 questions to the model and 2,158 input tokens on average. The first three sets were used to find and fix problems, and two of the `tasks` scenarios were added for that, so only `holdout` says something about new requests. It also ran twice in between, on slightly older versions: 7/11 and 10/11.

Known weak spots with Nano:

- Now and then a correct reply ends with a block of JSON. That was one of the two `holdout` misses (`h-change-people`).
- It sometimes plans a public lookup for a question about an attached file (`h-question-notes`). The privacy guard refuses the lookup, so the task fails visibly.
- A CPU answers slowly. A chain of four steps takes about a minute.

### Stand-ins

Measured with 4-bit (Q4_0) models on a CPU, before the fixes for Nano.

| Model and set           | Before | After |
| ----------------------- | ------ | ----- |
| Gemma 4 E2B, `readme`   | 5/14   | 13/14 |
| Gemma 4 E2B, `tasks`    | 3/14   | 14/14 |
| Gemma 4 E2B, `chat`     | 3/8    | 8/8   |
| Gemma 4 E2B, `holdout`  | 6/22   | 47/55 |
| Llama 3.2 3B, `readme`  | 2/14   | 13/14 |
| Llama 3.2 3B, `holdout` | 1/11   | 6/11  |

Each scenario ran once, except the `holdout` rows of Gemma. Those add up two rounds before and five after; four of the five used slightly earlier versions of the new runner, and the last one passed 11 of 11. With Gemma, a message took 3.5 model calls and 2,053 input tokens on average, down from 6.3 and 4,223.

The new runner was developed with Gemma against the first three sets, so read those rows as a check that nothing broke. The `holdout` rows and everything from Llama are the fairer numbers.

Known weak spots with stand-ins:

- Listing prime numbers with JavaScript failed in four of five rounds with Gemma (`h-js-primes`).
- Repeating a task with one small change, such as another number of people, failed in three of five (`h-change-people`).
- Llama sometimes returns the message itself as a clarifying question although nothing is missing.
- The check for `word-frequency` rejects a correct answer when the words and counts come back as two separate lists. That is the one `readme` miss with Gemma.
