import type { LocalDocument, TaskStep } from './task-types';
import type { Message } from './types';
import { validate, type Schema } from './task-types';
import { taskTools, type TaskTool } from './task-tools';
import { digits, instants, numbers, repositories, sortOrder, urls } from './grounding';
import { loadMemory, requestsMemoryChange } from './memory';
import { requestsCurrentIp } from './ip';

// One planning decision: what the steps are, in the user's words, and which tool does each.
export interface PlanStep {
  do: string;
  tool: string;
}
export type PlanMode = 'independent' | 'replay' | 'use_results';
export interface Plan {
  mode: PlanMode;
  steps: PlanStep[];
}
// The model can also answer by itself, or ask for something only the user knows.
export const REPLY = 'reply';
export const ASK = 'ask_user';

export interface EarlierRound {
  request: string;
  // What ran, in the same form as a plan, so that repeating it is copying it.
  steps: PlanStep[];
  reply: string;
}
export interface PlanInput {
  request: string;
  documents: LocalDocument[];
  // Completed results of earlier messages, already numbered p1, p2, …
  previous: TaskStep[];
  earlier: EarlierRound[];
  // The message ends with the user's answer to a question, which may also change the subject.
  clarified?: boolean;
  selectedGroup?: string;
  maxSteps: number;
}

export const requestsRename = (text: string) =>
  /\b(?:rename|(?:change|set)\b.*\btitle)\b/i.test(text);
const hasTable = (step: TaskStep) => {
  const data = step.result?.data;
  return Boolean(data && typeof data === 'object' && !Array.isArray(data) && data.table);
};

// Tools whose preconditions hold. A tool that would only be refused is never offered.
export function availableTools(input: PlanInput): TaskTool[] {
  const { request, documents, previous, selectedGroup } = input;
  const inScope = (tool: TaskTool) =>
    !selectedGroup ||
    tool.group === selectedGroup ||
    ['calculator', 'export', 'capabilities'].includes(tool.group) ||
    (selectedGroup === 'github_file' && tool.group === 'github');
  return taskTools.filter((tool) => {
    if (!inScope(tool)) return false;
    switch (tool.id) {
      case 'conversation.rename':
        return requestsRename(request);
      case 'memory.save':
        return requestsMemoryChange(tool.id, request);
      case 'memory.forget':
        return requestsMemoryChange(tool.id, request) && loadMemory().entries.length > 0;
      case 'documents.read':
        return documents.length > 0 || selectedGroup === 'documents';
      case 'documents.search':
        // Rows are found with a table filter. A text search keeps nothing for the next step.
        return documents.some((doc) => !doc.table) || selectedGroup === 'documents';
      case 'documents.extract':
        return documents.length > 0 || previous.length > 0 || selectedGroup === 'documents';
      case 'table.query':
        // JavaScript can produce a table for a later step.
        return (
          documents.some((doc) => doc.table) ||
          previous.some(hasTable) ||
          selectedGroup === 'table' ||
          /\bjavascript\b/i.test(request)
        );
      case 'ip.lookup':
        return (
          selectedGroup === 'ip' ||
          requestsCurrentIp(request) ||
          /\d+\.\d+\.\d+\.\d+|[\da-f]{0,4}:[\da-f]{0,4}:/i.test(request) ||
          input.earlier.length > 0
        );
      default:
        return true;
    }
  });
}

// Small models lean towards the last example, so a plain one-step request comes last. There is
// no example of a question: they would copy it for messages that lack nothing.
const examples: { message: string; steps: PlanStep[] }[] = [
  {
    message: 'Change 90 GBP into JPY, take off a 5% fee, halve it and save as JSON',
    steps: [
      { do: 'Change 90 GBP into JPY', tool: 'currency.convert' },
      { do: 'take off a 5% fee', tool: 'calculator.adjust' },
      { do: 'halve it', tool: 'calculator.adjust' },
      { do: 'save as JSON', tool: 'file.export_current' },
    ],
  },
  {
    message: 'Look up jellyfish on Wikipedia and explain it to a child',
    steps: [
      { do: 'Look up jellyfish on Wikipedia', tool: 'wikipedia.search' },
      { do: 'explain it to a child', tool: REPLY },
    ],
  },
  {
    message: 'Is acme/rocket better documented than acme/boat?',
    steps: [
      { do: 'look at acme/rocket', tool: 'github.read_file' },
      { do: 'look at acme/boat', tool: 'github.read_file' },
      { do: 'Is acme/rocket better documented than acme/boat?', tool: REPLY },
    ],
  },
  {
    message: 'Rewrite this politely: send me the keys',
    steps: [{ do: 'Rewrite this politely: send me the keys', tool: REPLY }],
  },
  {
    message: 'I need a shell script that zips a folder',
    steps: [{ do: 'I need a shell script that zips a folder', tool: REPLY }],
  },
  {
    message: 'A 4 kg bag costs 30. What is the price per kg?',
    steps: [{ do: 'A 4 kg bag costs 30. What is the price per kg?', tool: 'calculator.evaluate' }],
  },
];

// Follow-ups build on what came before, which only an example with a past can show.
const followUps: { before: PlanStep[]; message: string; mode: PlanMode; steps: PlanStep[] }[] = [
  {
    before: [
      { do: 'Change 90 GBP into JPY', tool: 'currency.convert' },
      { do: 'take off a 5% fee', tool: 'calculator.adjust' },
    ],
    message: 'and for 40 GBP?',
    mode: 'replay',
    steps: [
      { do: 'Change 40 GBP into JPY', tool: 'currency.convert' },
      { do: 'take off a 5% fee', tool: 'calculator.adjust' },
    ],
  },
  {
    before: [{ do: 'Look up jellyfish on Wikipedia', tool: 'wikipedia.search' }],
    message: 'put that in a JSON file',
    mode: 'use_results',
    steps: [{ do: 'put that in a JSON file', tool: 'file.export_current' }],
  },
];

const excerpt = (text: string, head: number, tail: number) =>
  text.length <= head + tail + 20 ? text : `${text.slice(0, head)} […] ${text.slice(-tail)}`;

export function planSchema(tools: string[], maxSteps: number, followUp: boolean): Schema {
  const steps: Schema = {
    type: 'array',
    maxItems: maxSteps,
    items: {
      type: 'object',
      properties: {
        do: { type: 'string', minLength: 1, maxLength: 400 },
        tool: { type: 'string', enum: tools },
      },
      required: ['do', 'tool'],
      additionalProperties: false,
    },
  };
  return {
    type: 'object',
    properties: {
      ...(followUp
        ? { mode: { type: 'string', enum: ['independent', 'use_results', 'replay'] } }
        : {}),
      steps,
    },
    required: followUp ? ['mode', 'steps'] : ['steps'],
    additionalProperties: false,
  };
}

export function planPrompt(input: PlanInput, tools: TaskTool[], level = 0): string {
  const offered = new Set([...tools.map((tool) => tool.id), REPLY, ASK]);
  const shown = examples.filter((example) => example.steps.every((step) => offered.has(step.tool)));
  const followUp = input.earlier.length > 0;
  const shownFollowUps = followUp
    ? followUps.filter(({ before, steps }) =>
        [...before, ...steps].every((step) => offered.has(step.tool)),
      )
    : [];
  const attachments = input.documents.map(
    (doc) =>
      `- ${doc.name}${doc.table ? ` (table with columns ${doc.table.columns.join(', ')})` : ' (text)'}`,
  );
  return [
    `Plan how to handle the user's message. Break it into steps, in order, and pick one tool for each step.
- "do" copies that part of the message word for word, with every number, name and address it needs.
- A step can use the result of the step before it. Do not calculate or answer anything here.
- Add no step the user did not ask for.
Tools:
- ${REPLY}: write a text or code, explain, rewrite, summarize pasted text, chat, or present the results
${tools.map((tool) => `- ${tool.id}: ${tool.purpose}`).join('\n')}
- ${ASK}: only if no step can start without an answer from the user; "do" is the question`,
    `Examples:
${shown.map((example) => `Message: ${JSON.stringify(example.message)}\n${JSON.stringify({ ...(followUp ? { mode: 'independent' } : {}), steps: example.steps })}`).join('\n')}${shownFollowUps.map((example) => `\nMessage after the steps ${JSON.stringify(example.before)}: ${JSON.stringify(example.message)}\n${JSON.stringify({ mode: example.mode, steps: example.steps })}`).join('')}`,
    followUp
      ? `Earlier in this conversation:
${input.earlier
  .slice(-Math.max(1, 3 - level))
  .map(
    (round, i) =>
      `${i + 1}. User: ${JSON.stringify(excerpt(round.request, 400 >> level, 100))}${round.steps.length ? `\n   Steps done: ${JSON.stringify(round.steps)}` : ''}\n   Reply: ${JSON.stringify(excerpt(round.reply, 200 >> level, 60))}`,
  )
  .join('\n')}
First choose "mode":
- independent: the message is a new request that makes sense alone
- use_results: it works on an earlier result or reply, such as "save that", "sort it" or "make it shorter"
- replay: it wants the earlier steps done again with something changed; list ALL those steps again with the new values written in`
      : '',
    attachments.length
      ? `Attached files (use a documents or table tool to look inside):\n${attachments.join('\n')}`
      : '',
    `Message: ${JSON.stringify(excerpt(input.request, 1400 >> level, 500 >> level))}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function parsePlan(text: string, schema: Schema): Plan {
  const plan = JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim());
  validate(schema, plan, 'plan');
  const steps = (plan.steps as PlanStep[])
    .map((step) => ({ do: step.do.trim(), tool: step.tool }))
    .filter((step) => step.do);
  return { mode: plan.mode || 'independent', steps };
}

// These tools read one thing per call. With fewer steps than things named, the plan would skip some.
function separateInputs(plan: Plan, documents: LocalDocument[]): Plan {
  const named: Record<string, (text: string) => string[]> = {
    'github.read_file': repositories,
    'website.read': urls,
    'documents.read': (text) =>
      documents.map((doc) => doc.name).filter((name) => text.includes(name)),
  };
  let steps = plan.steps;
  for (const [tool, find] of Object.entries(named)) {
    const reads = steps.filter((step) => step.tool === tool);
    const names = [...new Set(reads.flatMap((step) => find(step.do)))];
    // Enough steps: each one takes the input it names, or the next one that is left.
    if (reads.length >= names.length) continue;
    const separate = names.map((name) => ({ do: `read ${name}`, tool }));
    steps = steps.flatMap((step) =>
      step === reads[0] ? separate : step.tool === tool ? [] : [step],
    );
  }
  return { ...plan, steps };
}

// Lookups that these other tools already do by themselves.
const included: Record<string, string[]> = {
  'datetime.now': ['date.calculate', 'date.convert', 'weather.forecast'],
  'date.convert': ['date.calculate'],
  'places.search': ['weather.forecast'],
  'currency.rates': ['currency.convert'],
  'web.search': ['weather.forecast', 'currency.convert', 'wikipedia.search', 'github.search'],
};
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

// Words that say nothing about what a step is for.
const grammar = new Set(
  'a an the this that it its is are be do does s of in on to for from and or then with me my i you your what which when how'.split(
    ' ',
  ),
);
const content = (text: string) => wordsOf(text).filter((word) => !grammar.has(word));

// Small models like to prepare: find the city before its weather, or today's date before adding
// to another one. Such a step costs time, can fail, and puts a wrong value within reach. An empty
// "calculate" after the real sum may change the number once more. Both are dropped only if they
// say nothing from the message that the other steps do not say.
function withoutExtras(plan: Plan, request: string): Plan {
  const asked = new Set(content(request));
  const adds = (step: PlanStep, others: PlanStep[]) => {
    const covered = new Set(others.flatMap((other) => wordsOf(other.do)));
    return wordsOf(step.do).some((word) => asked.has(word) && !covered.has(word));
  };
  let steps = [...plan.steps];
  for (const step of plan.steps) {
    const others = steps.filter((other) => other !== step && other.tool !== REPLY);
    if (!others.length) continue;
    const drop = () => (steps = steps.filter((other) => other !== step));
    // "Show the result" is what every reply does.
    if (step.tool === REPLY) {
      if (!adds(step, others)) drop();
    } else if (step.tool.startsWith('file.')) {
      // A file that nobody asked for.
      if (!adds(step, others)) drop();
    } else if (step.tool.startsWith('calculator.')) {
      if (!numbers(step.do).length && !adds(step, others)) drop();
    } else {
      const different = others.filter((other) => other.tool !== step.tool);
      const main = different.find((other) => included[step.tool]?.includes(other.tool));
      if (!main) continue;
      if (!adds(step, different)) drop();
      else if (!adds(main, [step])) {
        // The user's words ended up in the lookup, and the real step only describes itself.
        steps = steps.map((other) => (other === main ? { ...main, do: step.do } : other));
        drop();
      }
    }
  }
  return { ...plan, steps };
}

// The quantities in a text, with their percent signs, in a comparable form.
const quantities = (text: string) =>
  (text.replace(/(\d),(?=\d{3}\b)/g, '$1').match(/\d+(?:\.\d+)?\s*%?/g) || [])
    .map((value) => `${parseFloat(value)}${value.includes('%') ? '%' : ''}`)
    .sort()
    .join(' ');

// A sum split into steps can lose a number, use one twice, or turn "5.5% tax" into "add 5.5".
// One calculation on the user's own sentence keeps them all, and the expression is checked
// against it.
function wholeCalculation(plan: Plan, request: string): Plan {
  const working = plan.steps.filter((step) => step.tool !== REPLY);
  if (
    plan.mode !== 'independent' ||
    !working.length ||
    request.length > 400 ||
    !working.every((step) => step.tool.startsWith('calculator.'))
  )
    return plan;
  if (quantities(working.map((step) => step.do).join('\n')) === quantities(request)) return plan;
  return { ...plan, steps: [{ do: request.trim(), tool: 'calculator.evaluate' }] };
}

// One table call can total and sort. A step that only says "highest total first" would total the
// totals again, or go to the calculator, so it joins the step before it. "Total per team, highest first" can also become a
// step that only says "Total per team". The order then never reaches the table, and the reply
// claims it anyway.
function withOrder(plan: Plan, request: string): Plan {
  const steps: PlanStep[] = [];
  for (const step of plan.steps) {
    const before = steps.at(-1);
    const only = sortOrder(step.do)?.words === step.do.trim();
    if (only && before?.tool === 'table.query' && !sortOrder(before.do))
      steps[steps.length - 1] = { ...before, do: `${before.do}, ${step.do.trim()}` };
    else steps.push(step);
  }
  const order = sortOrder(request);
  const tables = steps.filter((step) => step.tool === 'table.query');
  if (order && tables.length && !tables.some((step) => sortOrder(step.do))) {
    const last = tables.at(-1)!;
    steps[steps.indexOf(last)] = { ...last, do: `${last.do}, ${order.words}` };
  }
  return { ...plan, steps };
}

// Corrections that need no second opinion from the model.
export function settlePlan(plan: Plan, input: PlanInput): Plan {
  const { request, documents, previous } = input;
  // A question ends the task. If other steps can run, a tool that lacks an input asks for it.
  // The same step twice in a row, although the message says it once.
  const once = (text: string) => request.split(text).length === 2;
  const planned = plan.steps.filter((step, i) => {
    const before = plan.steps[i - 1];
    return !(before && before.tool === step.tool && before.do === step.do && once(step.do));
  });
  const able = planned.filter((step) => step.tool !== ASK);
  const active = {
    ...plan,
    steps: able.some((step) => step.tool !== REPLY) ? able : planned,
  };
  const settled = withOrder(
    wholeCalculation(withoutExtras(separateInputs(active, documents), request), request),
    request,
  );
  const first = settled.steps.find((step) => step.tool !== REPLY);
  // "Export that table": a plan that starts by saving has made nothing to save. It means the
  // earlier result, unless the message names an attached file.
  const saves = first && ['file.export_current', 'file.export_results'].includes(first.tool);
  const names = documents.some((doc) => request.toLowerCase().includes(doc.name.toLowerCase()));
  return saves && previous.length && !names ? { ...settled, mode: 'use_results' } : settled;
}

// What the plan visibly leaves out of the message. Code cannot judge a plan's meaning, but it can
// notice that a number, a link, a file or an explicit command never reached any step.
export function planGaps(plan: Plan, input: PlanInput): string[] {
  const { request, documents, selectedGroup } = input;
  const gaps: string[] = [];
  const all = plan.steps.map((step) => step.do).join('\n');
  const working = plan.steps.filter((step) => step.tool !== REPLY);
  const forgotten = skippedReplaySteps(plan, input);
  const question = plan.steps.find((step) => step.tool === ASK);
  if (question) {
    // Handing the user's own words back is not a question they can answer.
    const asked = content(request);
    return content(question.do).every((word) => asked.includes(word))
      ? [
          `That question only repeats the message. Plan the steps that answer it, or use ${ASK} for one thing the message leaves out.`,
        ]
      : [];
  }
  if (!plan.steps.length) return ['The plan has no steps.'];
  if (selectedGroup && !working.length)
    gaps.push(`The user selected the ${selectedGroup} tools. Use one of them.`);
  if (working.length) {
    const missing = unplanned(plan, input);
    if (missing.length && request.length < 1500)
      gaps.push(`No step mentions ${missing.slice(0, 6).join(', ')}.`);
    const lost = [...urls(request), ...repositories(request), ...instants(request)].filter(
      (name) => !all.includes(name.replace(/^https?:\/\//i, '')),
    );
    if (lost.length) gaps.push(`No step mentions ${lost.slice(0, 4).join(', ')}.`);
  }
  // Searching is for things the user cannot name yet.
  for (const [search, read, named] of [
    ['web.search', 'website.read', urls],
    ['github.search', 'github.read_file', repositories],
  ] as const) {
    const [name] = named(request);
    if (name && !working.some((step) => step.tool === read))
      if (working.some((step) => step.tool === search))
        gaps.push(`${search} only finds other pages. To open ${name} itself, use ${read}.`);
  }
  if (forgotten.length)
    gaps.push(
      `The earlier steps also had ${forgotten.map((step) => JSON.stringify(step.do)).join(' and ')}. Keep every earlier step, unless the user asked to leave it out.`,
    );
  const uses = (...tools: string[]) => plan.steps.some((step) => tools.includes(step.tool));
  for (const [tool, wanted] of [
    ['memory.save', requestsMemoryChange('memory.save', request)],
    [
      'memory.forget',
      requestsMemoryChange('memory.forget', request) && loadMemory().entries.length,
    ],
    ['conversation.rename', requestsRename(request)],
  ] as const)
    if (wanted && !input.clarified && !uses(tool))
      gaps.push(`The user asked for this directly: use ${tool}.`);
  if (
    /\b(?:export|download)\b/i.test(request) &&
    !plan.steps.some((step) => step.tool.startsWith('file.'))
  )
    gaps.push('If the user wants a file to download, add a file step.');
  if (documents.length && !working.length && plan.mode === 'independent') {
    const named = documents.some((doc) =>
      request.toLowerCase().includes(doc.name.toLowerCase().replace(/\.[^.]+$/, '')),
    );
    if (named || /\b(?:attach(?:ed|ment)|files?|documents?|csv)\b/i.test(request))
      gaps.push('No step looks inside the attached file.');
  }
  return gaps;
}

// The rounds a follow-up may refer to: the latest one, and the last tasks before it. Greetings
// in between do not push a repeatable task out of view.
export function earlierRounds(messages: Message[]): EarlierRound[] {
  const rounds: (EarlierRound & { isTask: boolean })[] = [];
  messages.forEach((message, i) => {
    const task = message.task;
    if (message.role !== 'assistant' || task?.status === 'clarify') return;
    // A failed task can still be tried again; a failed reply has nothing to build on.
    const failed = Boolean(message.error || message.interrupted);
    if (failed && !task?.plan?.length) return;
    const user = messages[i - 1]?.role === 'user' ? messages[i - 1].content : '';
    const request =
      task?.intent?.mode === 'replay' ? task.intent.request : task?.goal || user || '';
    if (!request) return;
    rounds.push({
      request,
      steps: task?.conversational
        ? []
        : [
            ...(task?.plan || []).map((step) => ({ do: step.purpose, tool: step.tool })),
            ...(task?.responseInstructions || []).map((text) => ({ do: text, tool: REPLY })),
          ],
      reply: failed ? `This failed: ${task?.note || message.content}` : message.content,
      isTask: Boolean(task && !task.conversational),
    });
  });
  return [
    ...rounds
      .slice(0, -1)
      .filter((round) => round.isTask)
      .slice(-2),
    ...rounds.slice(-1),
  ];
}

// New numbers that a repeated task silently dropped. Running it would repeat the old answer.
// "120 instead of 80" also names the old value, which is not lost.
export function lostReplayValues(plan: Plan, input: PlanInput): number[] {
  if (plan.mode !== 'replay') return [];
  return unplanned(plan, input);
}
// Earlier tool steps that a repeat left out. It repeats the round it shares the most tools with.
function skippedReplaySteps(plan: Plan, { earlier }: PlanInput): PlanStep[] {
  if (plan.mode !== 'replay') return [];
  let fewest: PlanStep[] | undefined;
  for (const round of [...earlier].reverse()) {
    const left = plan.steps.map((step) => step.tool);
    const work = round.steps.filter((step) => step.tool !== REPLY);
    const skipped = work.filter((step) => {
      const index = left.indexOf(step.tool);
      if (index >= 0) left.splice(index, 1);
      return index < 0;
    });
    if (skipped.length < work.length && (!fewest || skipped.length < fewest.length))
      fewest = skipped;
  }
  return fewest || [];
}
function unplanned(plan: Plan, { request, earlier }: PlanInput): number[] {
  const known = new Set(digits(plan.steps.map((step) => step.do).join('\n')));
  if (plan.mode === 'replay')
    for (const round of earlier) digits(round.request).forEach((value) => known.add(value));
  return digits(request).filter((value) => !known.has(value));
}
