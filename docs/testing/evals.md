# Evals

[← Technical guide](../technical-guide.md)

The unit and browser tests script every model decision. They show that the app does the right thing with a given decision, not that a small model makes it. The evals run the unchanged app in Chromium with a real small model behind `window.LanguageModel` and check what came out: the tools that ran, the computed values, the downloaded files and the reply.

**The model is a stand-in, not Gemini Nano.** Chrome's built-in model needs eligible hardware and cannot be downloaded separately. Use the scores to compare two versions of the harness with the same model, not to predict how often Nano gets something right.

## Run them

You need Node.js 22.18 or later and a local server with an OpenAI-compatible API that supports JSON schemas, such as [llama.cpp](https://github.com/ggml-org/llama.cpp) with a model of about 2–4 billion parameters:

```sh
llama-server -m model.gguf --port 8080 -c 9216 -np 1 --jinja
npm run dev -- --port 5173
npm run eval
```

Useful options, after `npm run eval --`:

| Option                            | Meaning                                                            |
| --------------------------------- | ------------------------------------------------------------------ |
| `--set readme,tasks,chat,holdout` | Run only these groups                                              |
| `--only convert,budget-chain`     | Run only these scenarios                                           |
| `--repeat 3`                      | Run each scenario several times; replies are sampled, so runs vary |
| `--verbose`                       | Print the end of every prompt and every model answer               |
| `--out results.jsonl`             | Save every outcome                                                 |
| `--app`, `--server`               | Addresses, `http://127.0.0.1:5173` and `http://127.0.0.1:8080`     |
| `--slowdown 6`                    | Stretch the app's long deadlines for a model running on a CPU      |

Set `CHROMIUM_PATH` to use an installed browser. Do not edit the source while the evals use the development server: every save reloads the page. Evaluate a build (`npm run build && npm run preview -- --port 5173`) or a copy instead.

## What they cover

The scenarios are in [`evals/scenarios.ts`](../../evals/scenarios.ts). `readme` holds the prompts published in the README, `tasks` longer chains and files, and `chat` plain conversation and follow-ups. Public services return fixed responses.

`holdout` holds differently worded requests. **Do not adjust prompts or examples to make a holdout scenario pass.** It exists to show whether a change helps in general or only on the scenarios it was written against. When one fails, reproduce the problem with a new scenario in another set and work on that.

A scenario that fails sometimes is worth more attention than its score suggests: read the `--verbose` output and look for a mistake that code could have prevented or noticed.

## Results so far

Measured in December 2026 on a CPU with 4-bit (Q4_0) models. “Before” is the runner that made up to 17 small planning decisions per message; “after” makes one plan and grounds the arguments. These models stand in for Gemini Nano, which was not measured.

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

Known weak spots:

- Listing prime numbers with JavaScript failed in four of five rounds with Gemma (`h-js-primes`).
- Repeating a task with one small change, such as another number of people, failed in three of five (`h-change-people`).
- Llama sometimes returns the message itself as a clarifying question although nothing is missing.
- The check for `word-frequency` rejects a correct answer when the words and counts come back as two separate lists. That is the one `readme` miss with Gemma.
