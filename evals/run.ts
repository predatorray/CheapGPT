// Scores the app against a real local model. See docs/testing/evals.md.
import { chromium } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { installLanguageModel, recordLanguageModel, stretchDeadlines } from './language-model.ts';
import { readableReply, scenarios } from './scenarios.ts';
import type { Outcome, Scenario } from './scenarios.ts';

const { values: flags } = parseArgs({
  options: {
    app: { type: 'string', default: 'http://127.0.0.1:5173' },
    server: { type: 'string', default: 'http://127.0.0.1:8080' },
    chrome: { type: 'string', default: '' },
    only: { type: 'string', default: '' },
    set: { type: 'string', default: '' },
    repeat: { type: 'string', default: '1' },
    slowdown: { type: 'string', default: '' },
    out: { type: 'string', default: '' },
    'sampling-mode': { type: 'boolean', default: false },
    verbose: { type: 'boolean', default: false },
  },
});
const pick = (list: string) => list.split(',').filter(Boolean);
const selected = scenarios.filter(
  (s) =>
    (!flags.only || pick(flags.only).includes(s.id)) &&
    (!flags.set || pick(flags.set).includes(s.set)),
);

const readmes: Record<string, string> = {
  'vitejs/vite': '# Vite\nNext generation frontend build tool. Fast dev server and bundler.',
  'facebook/react': '# React\nA JavaScript library for building user interfaces from components.',
};
// Fixed public-service responses: this measures the model and harness, not providers.
async function provider(route: Route) {
  const url = new URL(route.request().url());
  if (url.hostname === 'api.frankfurter.dev')
    return route.fulfill({
      json: {
        base: url.searchParams.get('base'),
        date: '2026-10-30',
        rates:
          url.searchParams.get('base') === 'EUR'
            ? { GBP: 0.87, USD: 1.16, CAD: 1.6 }
            : { CAD: 1.375, EUR: 0.86, GBP: 0.75 },
      },
    });
  if (url.hostname === 'geocoding-api.open-meteo.com') {
    const name = url.searchParams.get('name') || '';
    return route.fulfill({
      json: {
        results: /^(vancouver|paris)\b/i.test(name)
          ? [{ name, country: 'Test', latitude: 49.28, longitude: -123.12 }]
          : [],
      },
    });
  }
  if (url.hostname === 'api.open-meteo.com')
    return route.fulfill({
      json: {
        current: { temperature_2m: 12, apparent_temperature: 10, wind_speed_10m: 4 },
        daily: {
          time: ['2026-11-03', '2026-11-04', '2026-11-05'],
          temperature_2m_max: [14, 15, 16],
          temperature_2m_min: [8, 9, 10],
          precipitation_probability_max: [10, 20, 30],
        },
      },
    });
  if (url.hostname === 'api.github.com') {
    const repository = url.pathname.match(/^\/repos\/([^/]+\/[^/]+)\//)?.[1];
    if (repository)
      return readmes[repository]
        ? route.fulfill({
            json: {
              encoding: 'base64',
              content: Buffer.from(readmes[repository]).toString('base64'),
              size: readmes[repository].length,
              path: 'README.md',
              html_url: `https://github.com/${repository}`,
            },
          })
        : route.fulfill({ status: 404, json: {} });
    return route.fulfill({
      json: {
        items: [
          ['sample/chat', 'React chat app', 100],
          ['sample/messenger', 'Messaging UI in React', 40],
        ].map(([name, description, stars]) => ({
          full_name: name,
          html_url: `https://github.com/${name}`,
          description,
          stargazers_count: stars,
          language: 'TypeScript',
        })),
      },
    });
  }
  if (url.hostname === 'puri.li')
    return route.fulfill({
      json: {
        results: [
          {
            title: 'Independent search guide',
            url: 'https://example.com/search-guide',
            description: 'Mojeek and Marginalia run their own indexes.',
          },
        ],
      },
    });
  if (url.hostname === 'en.wikipedia.org')
    return route.fulfill({
      json: {
        query: {
          pages: {
            1: {
              title: 'Axolotl',
              extract:
                'The axolotl is a salamander native to Mexico. Unlike most amphibians it keeps its larval features as an adult.',
              fullurl: 'https://en.wikipedia.org/wiki/Axolotl',
            },
          },
        },
      },
    });
  if (url.hostname === 'ipwho.is')
    return route.fulfill({
      json: { success: true, ip: '203.0.113.10', city: 'Test City', country: 'Test' },
    });
  if (url.hostname === 'example.com')
    return route.fulfill({
      contentType: 'text/html',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: '<title>Example Domain</title><main><h1>Example Domain</h1><p>This domain is for use in illustrative examples in documents. You may use it without permission.</p></main>',
    });
  return route.abort();
}

async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message CheapGPT' }).fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  // A message the app refuses at once never shows this button, which is an outcome to record.
  await page
    .getByRole('button', { name: 'Stop generating' })
    .waitFor({ timeout: 5000 })
    .catch(() => {});
  await page.getByRole('button', { name: 'Send message' }).waitFor({ timeout: 1_500_000 });
}

// With --chrome, use the built-in model of a Chrome that is already running.
const native = Boolean(flags.chrome);
const slowdown = Number(flags.slowdown || (native ? 1 : 6));
const browser = native
  ? await chromium.connectOverCDP(flags.chrome)
  : await chromium.launch(
      process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
    );
async function openPage() {
  if (!native) {
    const context = await browser.newContext({ timezoneId: 'America/Vancouver', locale: 'en-US' });
    return { page: await context.newPage(), close: () => context.close() };
  }
  // The built-in model needs the regular profile, so clear the app's data instead.
  const context = browser.contexts()[0];
  const page = await context.newPage();
  const devtools = await context.newCDPSession(page);
  await devtools.send('Emulation.setTimezoneOverride', { timezoneId: 'America/Vancouver' });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('eval')) localStorage.clear();
    sessionStorage.setItem('eval', '1');
  });
  return { page, close: () => page.close() };
}
async function play(scenario: Scenario) {
  const { page, close } = await openPage();
  const requests: string[] = [];
  await page.route('https://**/*', (route) => {
    requests.push(route.request().url());
    return provider(route);
  });
  if (slowdown !== 1) await page.addInitScript(stretchDeadlines, slowdown);
  if (native) await page.addInitScript(recordLanguageModel);
  else
    await page.addInitScript(installLanguageModel, {
      server: flags.server,
      honorSamplingMode: flags['sampling-mode'],
    });
  if (scenario.memory)
    await page.addInitScript((entries) => {
      if (!localStorage.getItem('cheapgpt.memory.v1'))
        localStorage.setItem('cheapgpt.memory.v1', JSON.stringify({ enabled: true, entries }));
    }, scenario.memory);
  try {
    await page.goto(flags.app, { waitUntil: 'domcontentloaded' });
    if (scenario.attachment)
      await page.getByLabel('Attach local files').setInputFiles({
        name: scenario.attachment.name,
        mimeType: 'text/plain',
        buffer: Buffer.from(scenario.attachment.text),
      });
    for (const message of scenario.messages) await send(page, message);
    const state = await page.evaluate(() => ({
      chat: JSON.parse(localStorage.getItem('cheapgpt.conversations.v1') || '[]')[0],
      memory: JSON.parse(localStorage.getItem('cheapgpt.memory.v1') || '{"entries":[]}').entries,
      calls: window.evalCalls,
    }));
    const answer = state.chat.messages.at(-1);
    const outcome: Outcome = {
      reply: answer.content,
      failed: Boolean(answer.error),
      status: answer.task?.status,
      steps: answer.task?.steps || [],
      title: state.chat.title,
      memory: state.memory,
      requests,
      calls: state.calls,
    };
    return outcome;
  } finally {
    await close();
  }
}

if (flags.out) writeFileSync(flags.out, '');
const totals = { passed: 0, runs: 0, calls: 0, input: 0, output: 0 };
for (const scenario of selected)
  for (let i = 0; i < Number(flags.repeat); i++) {
    let outcome: Outcome | undefined;
    let problems: string[];
    try {
      outcome = await play(scenario);
      problems = [...scenario.check(outcome), readableReply(outcome)].filter((p): p is string =>
        Boolean(p),
      );
    } catch (error) {
      problems = [`run failed: ${error instanceof Error ? error.message.split('\n')[0] : error}`];
    }
    const calls = outcome?.calls || [];
    const sum = (key: 'inputTokens' | 'outputTokens' | 'milliseconds') =>
      calls.reduce((total, call) => total + call[key], 0);
    totals.runs++;
    if (!problems.length) totals.passed++;
    totals.calls += calls.length;
    totals.input += sum('inputTokens');
    totals.output += sum('outputTokens');
    console.log(
      `${problems.length ? 'FAIL' : 'pass'} ${scenario.id.padEnd(18)} ${String(calls.length).padStart(2)} calls ${String(sum('inputTokens')).padStart(6)} in ${String(sum('outputTokens')).padStart(5)} out ${String(Math.round(sum('milliseconds') / 1000)).padStart(4)}s  ${problems.join('; ')}`,
    );
    if (flags.verbose && outcome) {
      for (const call of calls)
        console.log(`--- ${call.prompt.slice(-900)}\n>>> ${call.output.slice(0, 900)}`);
      console.log(`=== ${outcome.reply}\n`);
    }
    if (flags.out)
      appendFileSync(
        flags.out,
        JSON.stringify({ id: scenario.id, set: scenario.set, problems, outcome }) + '\n',
      );
  }
await browser.close();
const mean = (value: number) => Math.round(value / Math.max(1, totals.runs));
console.log(
  `\n${totals.passed}/${totals.runs} passed · per run: ${(totals.calls / Math.max(1, totals.runs)).toFixed(1)} model calls, ${mean(totals.input)} input tokens, ${mean(totals.output)} output tokens`,
);
