import type { ModelCall } from './language-model.ts';

export interface Step {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  status: string;
  error?: string;
  result?: { summary: string; data?: unknown; artifact?: { name: string; content: string } };
}
export interface Outcome {
  // The last assistant message, and everything the user could see it do.
  reply: string;
  failed: boolean;
  status?: string;
  steps: Step[];
  title: string;
  memory: { key: string; value: string }[];
  requests: string[];
  calls: ModelCall[];
}
export interface Scenario {
  id: string;
  // "holdout" phrasings are for reporting only: do not tune prompts against them.
  set: 'readme' | 'tasks' | 'chat' | 'holdout';
  messages: string[];
  attachment?: { name: string; text: string };
  memory?: { key: string; value: string }[];
  // Returns the reasons an outcome is wrong. An empty list is a pass.
  check(outcome: Outcome): (string | false)[];
}

const used = (o: Outcome) => o.steps.filter((s) => s.status === 'done').map((s) => s.tool);
const ran = (o: Outcome, tool: string) => used(o).includes(tool);
const needs = (o: Outcome, tool: string) => !ran(o, tool) && `did not run ${tool}`;
const says = (o: Outcome, pattern: RegExp) =>
  !pattern.test(o.reply.replace(/[*_,`]/g, '')) && `reply lacks ${pattern}`;
const noTools = (o: Outcome) => o.steps.length > 0 && `ran ${o.steps.map((s) => s.tool)}`;
const file = (o: Outcome, extension: string, pattern: RegExp) => {
  const artifact = o.steps.map((s) => s.result?.artifact).findLast(Boolean);
  if (!artifact) return 'no download';
  if (!artifact.name.endsWith(extension)) return `download is ${artifact.name}`;
  return !pattern.test(artifact.content) && `download lacks ${pattern}`;
};
const valueNear = (o: Outcome, expected: number) =>
  !o.steps.some((s) => {
    const data = s.result?.data as { value?: unknown } | undefined;
    return typeof data?.value === 'number' && Math.abs(data.value - expected) < 0.01;
  }) && `no computed value ${expected}`;
const protocol = (o: Outcome) =>
  /"(?:tool|args|steps|operation)"\s*:/.test(o.reply) && 'reply leaks tool JSON';

const notes = 'Project: Atlas\nOwner: Maya\nDeadline: Friday\nAction: send the draft agenda.';
const expenses = 'Team,Item,Amount\nA,Tape,12\nB,Pens,4\nA,Paper,8\nC,Desk,150';
const meeting =
  'Maya owns the pilot launch. The deadline is Friday. Sam will prepare the budget. The team agreed to delay the redesign.';

// No scenario asks for JSON in the reply itself, so a reply that shows some is a failure.
export const readableReply = (o: Outcome) =>
  /```json|\{\s*"[^"\n]+"\s*:/.test(o.reply) ? 'reply shows raw JSON' : undefined;

export const scenarios: Scenario[] = [
  // The published README prompts.
  {
    id: 'invoice-draft',
    set: 'readme',
    messages: ['Draft a polite follow-up email about an invoice'],
    check: (o) => [noTools(o), says(o, /invoice/i), protocol(o)],
  },
  {
    id: 'meeting-notes',
    set: 'readme',
    messages: [`Summarize these meeting notes: ${meeting}`],
    check: (o) => [noTools(o), says(o, /Maya/), says(o, /Friday/), protocol(o)],
  },
  {
    id: 'percent',
    set: 'readme',
    messages: ['What is 15% of 80?'],
    check: (o) => [valueNear(o, 12), says(o, /\b12\b/)],
  },
  {
    id: 'timezone',
    set: 'readme',
    messages: ['What is my timezone?'],
    check: (o) => [needs(o, 'datetime.now'), says(o, /America\/Vancouver|Pacific/i)],
  },
  {
    id: 'weather',
    set: 'readme',
    messages: ['Can you check the weather in Vancouver?'],
    check: (o) => [needs(o, 'weather.forecast'), says(o, /1[0-6]/)],
  },
  {
    id: 'github-search',
    set: 'readme',
    messages: ['Please search GitHub for React chat apps'],
    check: (o) => [needs(o, 'github.search'), says(o, /sample\/chat/)],
  },
  {
    id: 'budget-chain',
    set: 'readme',
    messages: ['Convert 250 USD to CAD, add 12% tax, split between 3 people and export as CSV'],
    check: (o) => [
      needs(o, 'currency.convert'),
      valueNear(o, 128.3333),
      file(o, '.csv', /128\.33/),
      says(o, /128\.33/),
    ],
  },
  {
    id: 'extract-fields',
    set: 'readme',
    messages: ['Extract owner, deadline from notes'],
    attachment: { name: 'notes.txt', text: notes },
    check: (o) => [
      !o.steps.some((s) => s.tool.startsWith('documents.')) && 'did not read the attachment',
      says(o, /Maya/),
      says(o, /Friday/),
    ],
  },
  {
    id: 'sort-csv',
    set: 'readme',
    messages: ['Sort CSV by Amount descending'],
    attachment: { name: 'expenses.csv', text: expenses },
    check: (o) => [
      needs(o, 'table.query'),
      !/"rows":\[\["C","Desk","150"\],\["A","Tape","12"\]/.test(
        JSON.stringify(o.steps.at(-1)?.result?.data),
      ) && 'rows are not sorted',
    ],
  },
  {
    id: 'convert',
    set: 'readme',
    messages: ['Convert 100 USD to CAD'],
    check: (o) => [needs(o, 'currency.convert'), says(o, /137\.5/)],
  },
  {
    id: 'summarize-url',
    set: 'readme',
    messages: ['Summarize https://example.com/'],
    check: (o) => [needs(o, 'website.read'), says(o, /example|illustrat|document/i)],
  },
  {
    id: 'rename',
    set: 'readme',
    messages: ['Could you rename this conversation to Weekly planning?'],
    check: (o) => [
      needs(o, 'conversation.rename'),
      o.title !== 'Weekly planning' && `title is ${o.title}`,
    ],
  },
  {
    id: 'word-frequency',
    set: 'readme',
    messages: ['Use JavaScript to count word frequencies in red blue red green blue red'],
    check: (o) => [
      needs(o, 'javascript.run'),
      !/"red"\D{0,15}3\b/.test(JSON.stringify(o.steps.at(-1)?.result?.data)) && 'wrong counts',
      says(o, /\bred\b\D{0,40}3/i),
    ],
  },
  {
    id: 'remember',
    set: 'readme',
    messages: ['Remember that I prefer temperatures in Celsius'],
    check: (o) => [
      needs(o, 'memory.save'),
      !/celsius/i.test(JSON.stringify(o.memory)) && 'nothing was saved',
    ],
  },
  // The examples in docs/tasks.md, and combinations of them.
  {
    id: 'web-export',
    set: 'tasks',
    messages: ['Search the web for independent search engines and export the results as JSON'],
    check: (o) => [needs(o, 'web.search'), file(o, '.json', /search-guide/)],
  },
  {
    id: 'compare-repos',
    set: 'tasks',
    messages: ['Compare GitHub repositories vitejs/vite and facebook/react'],
    check: (o) => [
      used(o).filter((tool) => tool === 'github.read_file').length !== 2 && 'did not read both',
      says(o, /build|bundl/i),
      says(o, /interface|UI|component/i),
    ],
  },
  {
    id: 'sum-export',
    set: 'tasks',
    messages: ['Sum Amount by Team and export the totals as CSV'],
    attachment: { name: 'expenses.csv', text: expenses },
    check: (o) => [needs(o, 'table.query'), file(o, '.csv', /"A","20"/)],
  },
  {
    id: 'add-days',
    set: 'tasks',
    messages: ['Add 7 days to 2026-10-30'],
    check: (o) => [needs(o, 'date.calculate'), says(o, /2026-11-06|November 6/i)],
  },
  {
    id: 'calendar',
    set: 'tasks',
    messages: [
      'Create calendar event "Team planning" from 2026-10-30T09:00:00-07:00 to 2026-10-30T10:00:00-07:00',
    ],
    check: (o) => [
      file(o, '.ics', /SUMMARY:Team planning/),
      file(o, '.ics', /DTSTART:20261030T160000Z/),
    ],
  },
  {
    id: 'wikipedia-summary',
    set: 'tasks',
    messages: ['Search Wikipedia for axolotls and summarize in two sentences.'],
    check: (o) => [needs(o, 'wikipedia.search'), says(o, /larva|salamander/i)],
  },
  {
    id: 'own-ip',
    set: 'tasks',
    messages: ['What’s my IP address?'],
    check: (o) => [needs(o, 'ip.lookup'), says(o, /203\.0\.113\.10/)],
  },
  {
    id: 'bill-tax',
    set: 'tasks',
    messages: ['My phone bill was 48.20. How much is it with 15% tax?'],
    check: (o) => [valueNear(o, 55.43), says(o, /55\.43/)],
  },
  {
    id: 'arithmetic-chain',
    set: 'tasks',
    messages: ['Calculate (125 + 75) * 15%, then multiply by 3'],
    check: (o) => [valueNear(o, 90), says(o, /\b90\b/)],
  },
  {
    id: 'forget',
    set: 'tasks',
    messages: ['Forget my temperature preference'],
    memory: [
      { key: 'temperature', value: 'I prefer temperatures in Celsius' },
      { key: 'name', value: 'My name is Alex' },
    ],
    check: (o) => [
      needs(o, 'memory.forget'),
      JSON.stringify(o.memory.map((m) => m.key)) !== '["name"]' && 'wrong fact removed',
    ],
  },
  {
    id: 'filter-export',
    set: 'tasks',
    messages: ['Keep only rows where Amount is above 5, sort by Amount ascending, export as CSV'],
    attachment: { name: 'expenses.csv', text: expenses },
    check: (o) => [file(o, '.csv', /"8"[\s\S]*"12"[\s\S]*"150"/), file(o, '.csv', /^(?!.*Pens)/s)],
  },
  {
    id: 'add-months',
    set: 'tasks',
    // 150 days would give May 14.
    messages: ['What date is 5 months after 2026-12-15?'],
    check: (o) => [needs(o, 'date.calculate'), says(o, /2027-05-15|May 15/)],
  },
  {
    id: 'top-totals',
    set: 'tasks',
    messages: ['Total Amount per Team, highest total first, then export as CSV'],
    attachment: { name: 'expenses.csv', text: expenses },
    check: (o) => [file(o, '.csv', /"C","150"[\s\S]*"A","20"[\s\S]*"B","4"/)],
  },
  {
    // The planner shortens the first message to "Total Amount by Team", which loses the order.
    id: 'rank-totals',
    set: 'tasks',
    messages: ['Total Amount by Team, highest first', 'Export that table as CSV'],
    attachment: { name: 'expenses.csv', text: expenses },
    check: (o) => [file(o, '.csv', /"C","150"[\s\S]*"A","20"[\s\S]*"B","4"/)],
  },
  {
    id: 'js-attachment',
    set: 'tasks',
    messages: ['Use JavaScript to count how many words notes.txt has'],
    attachment: { name: 'notes.txt', text: notes },
    check: (o) => [needs(o, 'javascript.run'), says(o, /\b11\b/)],
  },
  {
    id: 'save-draft',
    set: 'tasks',
    messages: [
      'Write a two-line thank-you note that begins with "Dear Priya"',
      'Save that as a Markdown file',
    ],
    check: (o) => [file(o, '.md', /Dear Priya/)],
  },
  // Plain conversation and follow-ups.
  {
    id: 'hello',
    set: 'chat',
    messages: ['Hello'],
    check: (o) => [noTools(o), protocol(o), o.reply.length > 600 && 'rambles'],
  },
  {
    id: 'revise-draft',
    set: 'chat',
    messages: [
      'Draft a polite follow-up email about an invoice',
      'Make it shorter and sign it as Alex',
    ],
    check: (o) => [noTools(o), says(o, /Alex/), says(o, /invoice|payment/i), protocol(o)],
  },
  {
    id: 'replay-chain',
    set: 'chat',
    messages: [
      'Convert 250 USD to CAD, add 12% tax, split between 3 people',
      'I have another bill which is 300 USD. do it again.',
    ],
    check: (o) => [valueNear(o, 154), says(o, /154/)],
  },
  {
    id: 'export-previous',
    set: 'chat',
    messages: ['Sort CSV by Amount descending', 'Export that table as CSV'],
    attachment: { name: 'expenses.csv', text: expenses },
    check: (o) => [file(o, '.csv', /"Amount"\r\n"C","Desk","150"/)],
  },
  {
    id: 'explain-csv',
    set: 'chat',
    messages: ['What is a CSV file? Explain briefly.'],
    check: (o) => [
      o.steps.some((s) => s.tool.startsWith('file.')) && 'created a file',
      says(o, /comma/i),
    ],
  },
  {
    id: 'missing-currency',
    set: 'chat',
    messages: ['Convert my savings to another currency'],
    check: (o) => [
      o.requests.some((url) => url.includes('frankfurter')) && 'guessed a conversion',
      o.failed && 'failed instead of asking',
      says(o, /\?/),
    ],
  },
  {
    id: 'write-code',
    set: 'chat',
    messages: ['Write a JavaScript function that reverses a string'],
    check: (o) => [o.failed && 'failed', says(o, /reverse/)],
  },
  {
    id: 'long-notes',
    set: 'chat',
    messages: [
      `Summarize these meeting notes: ${meeting} ${Array.from({ length: 60 }, (_, i) => `Item ${i + 1}: the group reviewed the status report and had no further comments.`).join(' ')} Final decision: hire two contractors.`,
    ],
    check: (o) => [noTools(o), o.failed && 'failed', says(o, /contractor/i)],
  },
  // Different wording for the same abilities.
  {
    id: 'h-discount-share',
    set: 'holdout',
    messages: ['Take 80 EUR into GBP, knock 5% off and share it equally among 4 friends'],
    check: (o) => [needs(o, 'currency.convert'), valueNear(o, 16.53), says(o, /16\.53/)],
  },
  {
    id: 'h-tip',
    set: 'holdout',
    messages: ['Dinner was 64.50. How much do we pay with a 20% tip?'],
    check: (o) => [valueNear(o, 77.4), says(o, /77\.4/)],
  },
  {
    id: 'h-dog',
    set: 'holdout',
    messages: ['Please remember my dog is called Biscuit'],
    check: (o) => [
      needs(o, 'memory.save'),
      !/Biscuit/.test(JSON.stringify(o.memory)) && 'nothing was saved',
    ],
  },
  {
    id: 'h-read-page',
    set: 'holdout',
    messages: ['What does this page say? https://example.com/'],
    check: (o) => [needs(o, 'website.read'), says(o, /example|illustrat|document/i)],
  },
  {
    id: 'h-js-primes',
    set: 'holdout',
    messages: ['Run some JavaScript to list the prime numbers below 30'],
    check: (o) => [needs(o, 'javascript.run'), says(o, /\b23\b/), says(o, /\b29\b/)],
  },
  {
    id: 'h-average',
    set: 'holdout',
    messages: ['What is the average Amount per Team in my file?'],
    attachment: { name: 'spending.csv', text: expenses },
    check: (o) => [needs(o, 'table.query'), says(o, /\b10\b/)],
  },
  {
    id: 'h-two-lookups',
    set: 'holdout',
    messages: ['What is 18 * 7, and what is the weather like in Paris?'],
    check: (o) => [needs(o, 'weather.forecast'), valueNear(o, 126), says(o, /126/)],
  },
  {
    id: 'h-question-notes',
    set: 'holdout',
    messages: ['Who is responsible for the project in the attached file?'],
    attachment: { name: 'atlas.md', text: notes },
    check: (o) => [
      !o.steps.some((s) => s.tool.startsWith('documents.')) && 'did not read the attachment',
      says(o, /Maya/),
    ],
  },
  {
    id: 'h-haiku',
    set: 'holdout',
    messages: ['Write a haiku about rain', 'Now one about snow'],
    check: (o) => [noTools(o), says(o, /snow|white|flake|winter/i), protocol(o)],
  },
  {
    id: 'h-tokyo',
    set: 'holdout',
    messages: ['What time is it in Asia/Tokyo right now?'],
    check: (o) => [needs(o, 'datetime.now'), says(o, /\d{1,2}:\d{2}/)],
  },
  {
    id: 'h-change-people',
    set: 'holdout',
    messages: ['Calculate 80 * 6, subtract 10%, divide by 4', 'Same but divide by 8'],
    check: (o) => [valueNear(o, 54), says(o, /\b54\b/)],
  },
];
