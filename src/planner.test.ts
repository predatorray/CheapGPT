import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  availableTools,
  earlierRounds,
  lostReplayValues,
  parsePlan,
  planGaps,
  planPrompt,
  planSchema,
  settlePlan,
  type PlanInput,
  type PlanStep,
} from './planner';
import type { Message } from './types';
import type { LocalDocument, TaskSnapshot } from './task-types';

const input = (request: string, extra: Partial<PlanInput> = {}): PlanInput => ({
  request,
  documents: [],
  previous: [],
  earlier: [],
  maxSteps: 7,
  ...extra,
});
const ids = (value: PlanInput) => availableTools(value).map((tool) => tool.id);
const plan = (...steps: PlanStep[]) => ({ mode: 'independent' as const, steps });
const csv = {
  id: 'd1',
  name: 'stock.csv',
  text: 'Item,Stock\nTape,1',
  table: { columns: ['Item', 'Stock'], rows: [['Tape', '1']] },
} as unknown as LocalDocument;
afterEach(() => vi.unstubAllGlobals());

describe('tools offered to the plan', () => {
  it('leaves out tools that could only be refused', () => {
    const offered = ids(input('Write a haiku'));
    for (const id of ['conversation.rename', 'memory.save', 'documents.read', 'table.query'])
      expect(offered).not.toContain(id);
    expect(offered).toEqual(expect.arrayContaining(['calculator.evaluate', 'web.search']));
    expect(ids(input('Rename this chat to Trip'))).toContain('conversation.rename');
    expect(ids(input('Sort it', { documents: [csv] }))).toContain('table.query');
  });
  it('keeps a manually selected group in scope, with the tools that finish its work', () => {
    const offered = ids(input('hello', { selectedGroup: 'weather' }));
    expect(offered).toEqual(expect.arrayContaining(['weather.forecast', 'calculator.adjust']));
    expect(offered).not.toContain('web.search');
  });
  it('shows no example that uses a tool it does not offer', () => {
    const value = input('Hello', { selectedGroup: 'weather' });
    const prompt = planPrompt(value, availableTools(value));
    expect(prompt).not.toContain('wikipedia.search');
    expect(prompt.endsWith('Message: "Hello"')).toBe(true);
  });
  it('names attached files and their columns, and asks for a mode only in a follow-up', () => {
    const value = input('Sort it', { documents: [csv] });
    const prompt = planPrompt(value, availableTools(value));
    expect(prompt).toContain('- stock.csv (table with columns Item, Stock)');
    expect(prompt).not.toContain('First choose "mode"');
    const later = { ...value, earlier: [{ request: 'Hi', steps: [], reply: 'Hello' }] };
    expect(planPrompt(later, availableTools(later))).toContain('First choose "mode"');
  });
  it('shortens a long message from the middle and says so', () => {
    const value = input(`Summarize this: ${'word '.repeat(2000)} the end`);
    const prompt = planPrompt(value, []);
    expect(prompt.length).toBeLessThan(6000);
    expect(prompt).toContain('[…]');
    expect(prompt).toContain('the end"');
  });
});

describe('checking a plan', () => {
  const schema = planSchema(['reply', 'calculator.adjust'], 3, false);
  it('accepts only offered tools and a bounded number of steps', () => {
    const steps = [{ do: ' double it ', tool: 'calculator.adjust' }];
    expect(parsePlan(`\`\`\`json\n${JSON.stringify({ steps })}\n\`\`\``, schema)).toEqual(
      plan({ do: 'double it', tool: 'calculator.adjust' }),
    );
    expect(() => parsePlan('{"steps":[{"do":"x","tool":"shell.run"}]}', schema)).toThrow();
    expect(() => parsePlan(JSON.stringify({ steps: Array(4).fill(steps[0]) }), schema)).toThrow();
  });
  it('keeps an operation the user asked for twice', () => {
    const twice = Array(2).fill({ do: 'double it', tool: 'calculator.adjust' });
    expect(parsePlan(JSON.stringify({ steps: twice }), schema).steps).toHaveLength(2);
  });
  it('drops lookups that the next tool does itself, unless the user asked for them', () => {
    const settle = (request: string, ...steps: PlanStep[]) =>
      settlePlan(plan(...steps), input(request)).steps.map((step) => step.tool);
    const now = { do: 'Show the current date', tool: 'datetime.now' };
    const add = { do: 'Add 7 days to 2026-10-30', tool: 'date.calculate' };
    expect(settle('Add 7 days to 2026-10-30', now, add)).toEqual(['date.calculate']);
    expect(settle('Show the current time, and add 7 days to 2026-10-30', now, add)).toEqual([
      'datetime.now',
      'date.calculate',
    ]);
    const forecast = { do: 'weather in Paris', tool: 'weather.forecast' };
    expect(
      settle(
        'What is the weather in Paris?',
        { do: 'Find Paris', tool: 'places.search' },
        forecast,
      ),
    ).toEqual(['weather.forecast']);
    expect(
      settle(
        'Where is the Louvre, and the weather in Paris?',
        { do: 'Where is the Louvre', tool: 'places.search' },
        forecast,
      ),
    ).toEqual(['places.search', 'weather.forecast']);
  });
  it('gives the real step the words that ended up in an unneeded lookup', () => {
    const request = 'Can you check the weather in Vancouver?';
    const steps = [
      { do: request, tool: 'places.search' },
      { do: 'get the current weather and forecast', tool: 'weather.forecast' },
    ];
    expect(settlePlan(plan(...steps), input(request)).steps).toEqual([
      { do: request, tool: 'weather.forecast' },
    ]);
  });
  it('drops an instruction for the reply that every reply follows anyway', () => {
    const add = { do: 'Add 7 days to 2026-10-30', tool: 'date.calculate' };
    const settled = (request: string, text: string) =>
      settlePlan(plan(add, { do: text, tool: 'reply' }), input(request)).steps.length;
    expect(settled('Add 7 days to 2026-10-30', 'Show the result')).toBe(1);
    expect(settled('Add 7 days to 2026-10-30 and answer in French', 'answer in French')).toBe(2);
  });
  it('keeps the requested order when the plan shortens the table step', () => {
    const total = { do: 'Total Stock per Item', tool: 'table.query' };
    const steps = (request: string, ...planned: (typeof total)[]) =>
      settlePlan(plan(...planned), input(request)).steps.map((step) => step.do);
    expect(steps('Total Stock per Item, highest first', total)).toEqual([
      'Total Stock per Item, highest first',
    ]);
    // One call totals and sorts.
    const only = { do: 'highest total first', tool: 'table.query' };
    for (const tool of ['table.query', 'calculator.adjust'])
      expect(steps('Total Stock per Item, highest total first', total, { ...only, tool })).toEqual([
        'Total Stock per Item, highest total first',
      ]);
    const sort = { do: 'sort it, highest total first', tool: 'table.query' };
    const request = 'Total Stock per Item, then sort it, highest total first';
    expect(steps(request, total, sort)).toEqual([total.do, sort.do]);
    expect(steps('Total Stock per Item', total)).toEqual([total.do]);
  });
  it('runs a step once when the plan lists it twice', () => {
    const sum = { do: 'Calculate (125 + 75) * 15%', tool: 'calculator.evaluate' };
    const triple = { do: 'multiply by 3', tool: 'calculator.adjust' };
    const steps = (request: string) =>
      settlePlan(plan(sum, triple, triple), input(request)).steps.map((step) => step.do);
    expect(steps('Calculate (125 + 75) * 15%, then multiply by 3')).toEqual([sum.do, triple.do]);
    expect(
      steps('Calculate (125 + 75) * 15%, then multiply by 3, then multiply by 3'),
    ).toHaveLength(3);
  });
  it('offers a text search only for files that are not tables', () => {
    const offered = (documents: LocalDocument[]) => ids(input('Amounts above 5', { documents }));
    expect(offered([csv])).not.toContain('documents.search');
    expect(offered([csv])).toEqual(expect.arrayContaining(['documents.read', 'table.query']));
    expect(offered([csv, { ...csv, table: undefined }])).toContain('documents.search');
  });
  it('makes no file that nobody asked for', () => {
    const sum = { do: 'What is 45 plus 5.5% tax?', tool: 'calculator.evaluate' };
    const save = { do: 'save as JSON', tool: 'file.export_current' };
    const count = (request: string) => settlePlan(plan(sum, save), input(request)).steps.length;
    expect(count('What is 45 plus 5.5% tax?')).toBe(1);
    expect(count('What is 45 plus 5.5% tax? Save it as JSON')).toBe(2);
  });
  it('drops a calculation step that names nothing to calculate', () => {
    const steps = [
      { do: '80 dollars in yen', tool: 'currency.convert' },
      { do: 'after a 3% fee', tool: 'calculator.adjust' },
    ];
    const settled = (...extra: PlanStep[]) =>
      settlePlan(plan(...steps, ...extra), input('80 dollars in yen after a 3% fee, then halve it'))
        .steps.length;
    expect(settled({ do: 'calculate', tool: 'calculator.adjust' })).toBe(2);
    expect(settled({ do: 'then halve it', tool: 'calculator.adjust' })).toBe(3);
  });
  it('calculates on the user’s sentence when the plan rewords it', () => {
    const request = 'What is 45 plus 5.5% sales tax?';
    const whole = [{ do: request, tool: 'calculator.evaluate' }];
    const settled = (...steps: PlanStep[]) => settlePlan(plan(...steps), input(request)).steps;
    expect(
      settled(
        { do: 'calculate 5.5% of 45', tool: 'calculator.adjust' },
        { do: 'calculate 45 + 5.5', tool: 'calculator.evaluate' },
      ),
    ).toEqual(whole);
    // Other words are fine, as long as every number appears once and percentages stay percentages.
    const reworded = { do: 'add 5.5% to 45', tool: 'calculator.evaluate' };
    expect(settled(reworded)).toEqual([reworded]);
    expect(settled({ do: '5.5% sales tax', tool: 'calculator.evaluate' })).toEqual(whole);
  });
  it('asks nothing when other steps can run, because they ask for a missing input', () => {
    const forecast = { do: 'the weather in Paris', tool: 'weather.forecast' };
    const ask = { do: 'What is the API key?', tool: 'ask_user' };
    const settled = (...steps: PlanStep[]) =>
      settlePlan(plan(...steps), input('the weather in Paris')).steps;
    expect(settled(ask, forecast)).toEqual([forecast]);
    expect(settled(ask)).toEqual([ask]);
  });
  it('saves the earlier result when the plan makes nothing itself', () => {
    const save = plan({ do: 'Export that table as CSV', tool: 'file.export_current' });
    const previous = [{ id: 'p1' }] as unknown as PlanInput['previous'];
    const mode = (request: string, extra: Partial<PlanInput>) =>
      settlePlan(save, input(request, extra)).mode;
    expect(mode('Export that table as CSV', { previous, documents: [csv] })).toBe('use_results');
    const again = { ...save, mode: 'replay' as const };
    expect(settlePlan(again, input('Export it', { previous })).mode).toBe('use_results');
    expect(mode('Export stock.csv as JSON', { previous, documents: [csv] })).toBe('independent');
    expect(mode('Export it as JSON', { documents: [csv] })).toBe('independent');
  });
  it('makes one step per repository, link or file that a step names', () => {
    const compare = { do: 'Compare a/b and a/c', tool: 'github.read_file' };
    const reply = { do: 'which is better?', tool: 'reply' };
    expect(
      settlePlan(plan(compare, reply), input('Compare a/b and a/c: which is better?')).steps,
    ).toEqual([
      { do: 'read a/b', tool: 'github.read_file' },
      { do: 'read a/c', tool: 'github.read_file' },
      reply,
    ]);
    // Already one step each, even if one of them names both: nothing to add.
    const enough = plan(compare, { do: 'and the other', tool: 'github.read_file' });
    expect(settlePlan(enough, input('Compare a/b and a/c: which is better?')).steps).toEqual(
      enough.steps,
    );
    expect(
      settlePlan(
        plan({ ...compare, tool: 'reply' }),
        input('Compare a/b and a/c: which is better?'),
      ).steps,
    ).toHaveLength(1);
  });
  it('notices numbers, links, repositories and commands that reached no step', () => {
    const gaps = (request: string, step: PlanStep, extra: Partial<PlanInput> = {}) =>
      planGaps(plan(step), input(request, extra)).join(' ');
    expect(
      gaps('Convert 250 USD to CAD, add 12% tax', {
        do: 'Convert 250 USD to CAD',
        tool: 'currency.convert',
      }),
    ).toContain('12');
    expect(
      gaps('Compare a/b and a/c', { do: 'Read the README of a/b', tool: 'github.read_file' }),
    ).toContain('a/c');
    expect(gaps('Rename this chat to Trip', { do: 'Trip', tool: 'reply' })).toContain(
      'conversation.rename',
    );
    expect(
      gaps('Which rows are in stock.csv?', { do: 'x', tool: 'reply' }, { documents: [csv] }),
    ).toContain('attached file');
    expect(gaps('Summarize these notes: 3 apples', { do: 'Summarize', tool: 'reply' })).toBe('');
  });
  it('points out that a search does not open the page or repository the user named', () => {
    const gaps = (request: string, tool: string) =>
      planGaps(plan({ do: request, tool }), input(request)).join(' ');
    expect(gaps('Summarize https://example.com/', 'web.search')).toContain('use website.read');
    expect(gaps('Summarize https://example.com/', 'website.read')).toBe('');
    expect(gaps('Is a/b any good?', 'github.search')).toContain('use github.read_file');
    expect(gaps('Search GitHub for chat apps', 'github.search')).toBe('');
  });
  it('does not hand the user their own question back', () => {
    const bill = 'My bill was 48.20. How much is it with 15% tax?';
    const ask = (text: string) => planGaps(plan({ do: text, tool: 'ask_user' }), input(bill));
    expect(ask('How much is it with 15% tax?').join(' ')).toContain('only repeats');
    expect(ask(bill).join(' ')).toContain('only repeats');
    expect(ask('In which currency is the bill?')).toEqual([]);
    const zone = plan({ do: 'What is your timezone?', tool: 'ask_user' });
    expect(planGaps(zone, input('What is my timezone?')).join(' ')).toContain('only repeats');
  });
  it('never argues with a plan that asks the user something', () => {
    expect(
      planGaps(plan({ do: 'Which currency?', tool: 'ask_user' }), input('Convert 100')),
    ).toEqual([]);
  });
  it('rejects a repeat that dropped its new value, but not one that replaced the old', () => {
    const earlier = [{ request: 'Convert 80 USD to CAD', steps: [], reply: '110' }];
    const replay = (text: string) => ({
      mode: 'replay' as const,
      steps: [{ do: text, tool: 'currency.convert' }],
    });
    const value = input('Repeat for 120 instead of 80', { earlier });
    expect(lostReplayValues(replay('Convert 80 USD to CAD'), value)).toEqual([120]);
    expect(lostReplayValues(replay('Convert 120 USD to CAD'), value)).toEqual([]);
  });
});

describe('repeating earlier steps', () => {
  const steps = [
    { do: 'Convert 250 USD to CAD', tool: 'currency.convert' },
    { do: 'add 12% tax', tool: 'calculator.adjust' },
    { do: 'split between 3 people', tool: 'calculator.adjust' },
  ];
  const earlier = [
    { request: 'Convert 250 USD to CAD, add 12%, split by 3', steps, reply: '128.33' },
  ];
  const value = input('I have another bill which is 300 USD. do it again.', { earlier });
  it('shows them in the form of a plan', () => {
    expect(planPrompt(value, availableTools(value))).toContain(JSON.stringify(steps));
  });
  it('notices when a repeat leaves some of them out', () => {
    const first = { do: 'Convert 300 USD to CAD', tool: 'currency.convert' };
    const replay = (...items: PlanStep[]) => ({ mode: 'replay' as const, steps: items });
    const gap = planGaps(replay(first, steps[1]), value).join(' ');
    expect(gap).toContain('split between 3 people');
    expect(gap).not.toContain('add 12% tax');
    expect(planGaps(replay(first, steps[1], steps[2]), value)).toEqual([]);
  });
});

describe('earlier rounds', () => {
  const user = (content: string): Message => ({ id: content, role: 'user', content });
  const answer = (content: string, extra: Partial<Message> = {}): Message => ({
    id: content,
    role: 'assistant',
    content,
    ...extra,
  });
  const task = (extra: Partial<TaskSnapshot>): TaskSnapshot => ({
    goal: 'goal',
    status: 'complete',
    steps: [],
    ...extra,
  });
  it('keeps a task reachable after small talk', () => {
    const rounds = earlierRounds([
      user('Convert 80 USD to CAD'),
      answer('110', {
        task: task({
          goal: 'Convert 80 USD to CAD',
          plan: [{ tool: 'currency.convert', purpose: 'Convert' }],
        }),
      }),
      user('Thanks'),
      answer('Any time'),
      user('Nice day'),
      answer('Yes'),
    ]);
    expect(rounds.map((round) => round.request)).toEqual(['Convert 80 USD to CAD', 'Nice day']);
  });
  it('lets a failed task be tried again, and says that it failed', () => {
    const [round] = earlierRounds([
      user('Read x.example'),
      answer('Could not complete', {
        error: true,
        task: task({
          goal: 'Read x.example',
          plan: [{ tool: 'website.read', purpose: 'Read' }],
          note: 'Blocked.',
        }),
      } as Partial<Message>),
    ]);
    expect(round).toMatchObject({ request: 'Read x.example', reply: 'This failed: Blocked.' });
  });
});
