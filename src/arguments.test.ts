import { describe, expect, it } from 'vitest';
import {
  argumentProblem,
  argumentPrompt,
  constraint,
  narrowArguments,
  preview,
  resultFields,
} from './arguments';
import { taskTools } from './task-tools';
import type { Grounding } from './grounding';
import type { Json, LocalDocument, TaskStep } from './task-types';

const tool = (id: string) => taskTools.find((item) => item.id === id)!;
const ground = (text: string, extra: Partial<Grounding> = {}): Grounding => ({
  request: text,
  text,
  documents: [],
  results: [],
  ...extra,
});
const done = (id: string, name: string, data: Json, args: Record<string, Json> = {}): TaskStep => ({
  id,
  tool: name,
  args,
  status: 'done',
  summary: '',
  result: { tool: 'documents', summary: '', sources: [], data },
});
const csv = {
  id: 'd1',
  name: 'stock.csv',
  text: 'Item,Stock\nTape,1',
  table: { columns: ['Item', 'Stock'], rows: [['Tape', '1']] },
} as unknown as LocalDocument;

describe('narrowing a tool to what exists', () => {
  it('needs no model call when only one set of arguments is possible', () => {
    const text = 'Read the README of a/b and the README of a/c';
    const first = narrowArguments(tool('github.read_file'), 'the README of a/b', ground(text));
    expect(first.only ?? first.schema.properties!.repository.enum).toBeTruthy();
    expect(first.schema.properties!.repository.enum).toEqual(['a/b']);
  });
  it('moves on to the next input when a step does not name its own', () => {
    const results = [done('r1', 'github.read_file', { text: 'x' }, { repository: 'a/b' })];
    const { schema } = narrowArguments(
      tool('github.read_file'),
      'Compare them',
      ground('Compare a/b and a/c', { results }),
    );
    expect(schema.properties!.repository.enum).toEqual(['a/c']);
  });
  it('says what is missing instead of offering an invented value', () => {
    const missing = (id: string, text: string) =>
      narrowArguments(tool(id), text, ground(text)).missing;
    expect(missing('currency.convert', 'Convert 100 dollars to pounds')).toContain('currencies');
    expect(missing('currency.convert', 'Convert USD to CAD')).toContain('amount');
    expect(missing('website.read', 'Summarize the page')).toContain('web address');
    expect(missing('table.query', 'Sort the table')).toContain('table');
    expect(missing('currency.convert', 'Convert 100 USD to CAD')).toBeUndefined();
  });
  it('never offers a private result to a public lookup', () => {
    const results = [
      done('r1', 'documents.read', { text: 'https://private.example/x', name: 'a/b' }),
      done('r2', 'web.search', { results: [{ url: 'https://public.example/y' }] }),
    ];
    const { schema } = narrowArguments(
      tool('website.read'),
      'open the first result',
      ground('search and open the first result', { results }),
    );
    expect(JSON.stringify(schema)).toContain('public.example');
    expect(JSON.stringify(schema)).not.toContain('private.example');
  });
  it('limits table arguments to real tables and columns', () => {
    const { schema } = narrowArguments(
      tool('table.query'),
      'top 3 by Stock',
      ground('top 3 by Stock', { documents: [csv] }),
    );
    expect(schema.properties!.source.enum).toEqual(['stock.csv']);
    expect(schema.properties!.sort.properties!.column.enum).toEqual(['Item', 'Stock']);
    expect(schema.properties!.limit.enum).toEqual([3]);
  });
  it('offers a filter only when the request has something to filter by', () => {
    const filter = (text: string) =>
      narrowArguments(tool('table.query'), text, ground(text, { documents: [csv] })).schema
        .properties!.filter;
    expect(filter('Sort by Stock descending')).toBeUndefined();
    expect(filter('Stock below 5')).toBeDefined();
    expect(filter('only the tape')).toBeDefined();
  });
  it('separates percentages from plain operands', () => {
    const operations = (step: string) =>
      narrowArguments(tool('calculator.adjust'), step, ground(step)).schema.properties!.operation
        .enum as string[];
    expect(operations('add 12% tax').every((name) => name.includes('percent'))).toBe(true);
    expect(operations('add 12').some((name) => name.includes('percent'))).toBe(false);
  });
  it('commits a new file to one format and that format’s content', () => {
    const { schema } = narrowArguments(
      tool('file.create'),
      'save it as JSON',
      ground('save it as JSON'),
    );
    expect(schema.properties!.format.enum).toEqual(['json']);
  });
  it('sends the model a plain JSON schema', () => {
    for (const item of taskTools)
      expect(JSON.stringify(constraint(item.schema))).not.toMatch(
        /"(?:from|references)":(?:"|true)/,
      );
  });
});

describe('checking arguments against the step', () => {
  const problem = (id: string, args: Record<string, Json>, step: string, extra = {}) =>
    argumentProblem(tool(id), args, step, ground(step, extra))?.message;
  it('catches a percentage written as a plain number', () => {
    const evaluate = (expression: string, step: string) =>
      problem('calculator.evaluate', { expression }, step);
    expect(evaluate('15 * 80', 'What is 15% of 80?')).toContain('15/100');
    expect(evaluate('15/100 * 80', 'What is 15% of 80?')).toBeUndefined();
    expect(evaluate('0.15 * 80', 'What is 15% of 80?')).toBeUndefined();
    expect(evaluate('80 - 10%', 'Take 10% off 80')).toContain('1-N/100');
    expect(evaluate('80 * (1 - 10/100)', 'Take 10% off 80')).toBeUndefined();
  });
  it('catches a number of the step that the expression dropped', () => {
    expect(problem('calculator.evaluate', { expression: '12 * 7' }, '12 times 7 plus 5')).toContain(
      '5',
    );
    expect(
      problem('calculator.evaluate', { expression: '1200 / 4' }, 'Divide 1,200 by 4'),
    ).toBeUndefined();
  });
  it('catches code that uses a file’s name instead of the file', () => {
    const documents = [{ ...csv, table: undefined, name: 'notes.txt' } as LocalDocument];
    const results = [done('a1', 'documents.read', { name: 'notes.txt', text: 'one two' })];
    const run = (args: Record<string, Json>) =>
      problem('javascript.run', args, 'count the words in notes.txt', { documents, results });
    expect(run({ code: 'return "notes.txt".length' })).toContain('use input');
    expect(run({ code: 'return input.length', input: { $ref: 'a1.text' } })).toBeUndefined();
    const { schema } = narrowArguments(
      tool('javascript.run'),
      'count the words in notes.txt',
      ground('count the words in notes.txt', { documents, results }),
    );
    expect(schema.required).toContain('input');
    expect(schema.properties!.input.properties!.$ref.enum).toEqual(['a1.text']);
  });
  it('only suspects what it cannot prove', () => {
    const certain = (expression: string, step: string) =>
      argumentProblem(tool('calculator.evaluate'), { expression }, step, ground(step))?.certain;
    expect(certain('15 * 80', '15% of 80')).toBe(true);
    expect(certain('4 * 5', 'the area of room 2, which is 4 by 5')).toBe(false);
  });
  it('checks date amounts, including weeks given as days', () => {
    const add = (amount: number, unit: string) =>
      problem('date.calculate', { start: '2026-11-01', amount, unit }, 'Add 2 weeks');
    expect(add(14, 'days')).toBeUndefined();
    expect(add(3, 'days')).toContain('The step says 2');
  });
  it('rejects a filter value that is not in the request', () => {
    const filter = (value: Json) =>
      problem(
        'table.query',
        { source: 'stock.csv', filter: { column: 'Stock', op: 'lt', value } },
        'Stock below 5',
        { documents: [csv] },
      );
    expect(filter(5)).toBeUndefined();
    expect(filter(10)).toContain('not in the request');
  });
  it('goes on with the table of the previous step, not with the whole file again', () => {
    const table = { table: { columns: ['Item', 'Stock'], rows: [['Tape', '1']] } };
    const totals = { table: { columns: ['Item', 'sum(Stock)'], rows: [['Tape', 1]] } };
    const sources = (step: string, ...results: TaskStep[]) =>
      narrowArguments(tool('table.query'), step, ground(step, { documents: [csv], results })).schema
        .properties!.source.enum;
    const filtered = done('r1', 'table.query', table, { source: 'stock.csv', filter: {} });
    const totalled = done('r1', 'table.query', totals, { source: 'stock.csv', aggregate: {} });
    for (const step of ['sort by Stock ascending', 'keep the first 2 rows', 'the total Stock'])
      expect(sources(step, filtered)).toEqual(['r1.table']);
    expect(sources('Stock descending', totalled)).toEqual(['r1.table']);
    // These may start over from the file.
    for (const step of ['rows with Stock above 5', 'sort stock.csv by Item, ascending'])
      expect(sources(step, filtered)).toEqual(['stock.csv', 'r1.table']);
    expect(sources('count the rows per Item', totalled)).toEqual(['stock.csv', 'r1.table']);
    // In a follow-up, "sort it" can mean the file or the earlier table.
    const earlier = done('p1', 'table.query', table, { source: 'stock.csv' });
    expect(sources('sort by Stock ascending', earlier)).toEqual(['stock.csv', 'p1.table']);
  });
  it('leaves no choice about a grouping or an order that the step spells out', () => {
    const table = (step: string) => {
      const { schema } = narrowArguments(
        tool('table.query'),
        step,
        ground(step, { documents: [csv] }),
      );
      const { aggregate, sort } = schema.properties!;
      return {
        required: schema.required,
        // A total always names its column.
        total: aggregate.required,
        groupBy: aggregate.properties!.groupBy.enum,
        by: sort.properties!.column.enum,
        direction: sort.properties!.direction.enum,
      };
    };
    const free = { required: ['source'], total: ['operation', 'column'] };
    const columns = csv.table!.columns;
    for (const step of ['Total Stock', 'Total Stock, sorted by Item', 'The most common First name'])
      expect(table(step)).toMatchObject({ ...free, groupBy: columns, direction: ['asc', 'desc'] });
    for (const step of ['Total Stock by Item', 'Stock per item', 'the Stock of each Item'])
      expect(table(step)).toMatchObject({
        required: ['source'],
        total: ['operation', 'column', 'groupBy'],
        groupBy: ['Item'],
      });
    // Totals are ranked by the total, not by the name of the group.
    expect(table('Total Stock per Item, highest first')).toMatchObject({
      required: ['source', 'sort'],
      direction: ['desc'],
      by: columns.filter((name) => name !== 'Item'),
    });
    expect(table('Total Stock per Item, Item descending').by).toEqual(columns);
    expect(table('Lowest Stock first')).toMatchObject({ direction: ['asc'], by: columns });
    const prompt = (step: string) =>
      argumentPrompt(tool('table.query'), { type: 'object' }, step, ground(step));
    expect(prompt('Total Stock per Item, highest first')).toContain('"direction":"desc"');
    expect(prompt('Total Stock per Item')).not.toContain('"direction":"desc"');
  });
  it('questions a formula that is only the percentage itself', () => {
    const bill = 'The bill was 48.20. How much is it with 15% tax?';
    const evaluate = (expression: string, step = bill) =>
      problem('calculator.evaluate', { expression }, step);
    expect(evaluate('15/100*48.20')).toContain('only the 15% itself');
    expect(evaluate('48.20*(1+15/100)')).toBeUndefined();
    expect(evaluate('48.20*1.15')).toBeUndefined();
    expect(evaluate('15/100*80', 'What is 15% of 80?')).toBeUndefined();
    // The example shows the same kind of question as the step.
    const prompt = (step: string) =>
      argumentPrompt(tool('calculator.evaluate'), { type: 'object' }, step, ground(step));
    expect(prompt(bill)).toContain('250*(1+30/100)');
    expect(prompt('What is 15% of 80?')).toContain('30/100*250');
  });
  it('offers only the percentage operations that the step can mean', () => {
    const results = [done('r1', 'calculator.evaluate', { value: 200 })];
    const operations = (step: string) =>
      narrowArguments(tool('calculator.adjust'), step, ground(step, { results })).schema.properties!
        .operation.enum;
    expect(operations('add 12% tax')).toEqual(['add_percent', 'subtract_percent']);
    expect(operations('increase it by 12%')).toEqual(['add_percent', 'subtract_percent']);
    for (const step of ['multiply by 15%', '* 15%', 'take 15% of that'])
      expect(operations(step)).toEqual(['percent_of']);
    expect(operations('multiply by 15')).toEqual(['add', 'subtract', 'multiply', 'divide']);
  });
  it('uses the date the user wrote before a looked-up one', () => {
    const request = 'Add 7 days to 2026-10-30, then show it in Madrid';
    const now = done('r1', 'datetime.now', { instant: '2026-12-25T16:53:52.563Z' });
    const starts = (step: string, id: string, key: string, results: TaskStep[]) =>
      narrowArguments(tool(id), step, ground(request, { results })).schema.properties![key].enum;
    expect(starts('Add 7 days', 'date.calculate', 'start', [now])).toEqual(['2026-10-30']);
    const added = done(
      'r2',
      'date.calculate',
      { instant: '2026-11-06T00:00:00.000Z' },
      { start: '2026-10-30', amount: 7, unit: 'days' },
    );
    expect(starts('show it in Madrid', 'date.convert', 'instant', [added])).toEqual([
      '2026-11-06T00:00:00.000Z',
    ]);
  });
  it('rejects code that uses a result id or returns nothing', () => {
    const results = [done('r1', 'currency.convert', { value: 5 })];
    const run = (args: Record<string, Json>) =>
      problem('javascript.run', args, 'double it', { results });
    expect(run({ code: 'return r1.value * 2' })).toContain('Set input');
    expect(run({ code: 'return r1.value * 2', input: { $ref: 'r1.value' } })).toContain(
      'use input',
    );
    expect(run({ code: 'const r1 = {value: 5}; return r1.value * 2' })).toBeUndefined();
    expect(run({ code: 'return input * 2', input: { $ref: 'r1.value' } })).toBeUndefined();
    expect(run({ code: 'const x = input * 2;', input: 5 })).toContain('return');
    expect(run({ code: 'console.log(5 * 2)' })).toBeUndefined();
  });
  it('leaves out the earlier versions of a table from a CSV export', () => {
    const table = { table: { columns: ['Item'], rows: [['Tape']] } };
    const results = [
      done('r1', 'table.query', table, { source: 'stock.csv' }),
      done('r2', 'table.query', table, { source: 'r1.table' }),
      done('r3', 'currency.convert', { value: 5 }),
    ];
    const ids = (step: string) =>
      narrowArguments(tool('file.export_results'), step, ground(step, { results })).schema
        .properties!.resultIds.items!.enum;
    expect(ids('export as CSV')).toEqual(['r2', 'r3']);
    expect(ids('export everything as JSON')).toEqual(['r1', 'r2', 'r3']);
  });
  it('rejects a selection that drops the total it just asked for', () => {
    const total = (select?: string[]) =>
      problem(
        'table.query',
        {
          source: 'stock.csv',
          aggregate: { operation: 'sum', column: 'Stock', groupBy: 'Item' },
          ...(select ? { select } : {}),
        },
        'Total Stock per Item',
        { documents: [csv] },
      );
    expect(total(['Item'])).toContain('Leave select out');
    expect(total(['Item', 'Stock'])).toBeUndefined();
    expect(total()).toBeUndefined();
  });
  it('rejects a calendar event that ends before it starts, and broken JSON', () => {
    const event = { title: 'x', start: '2026-11-02T10:00:00Z', end: '2026-11-02T09:00:00Z' };
    expect(
      problem('file.create', { name: 'x', format: 'ics', data: event }, 'Create a calendar file'),
    ).toContain('after start');
    expect(problem('file.create', { name: 'x', format: 'json', text: '{' }, 'x')).toBeTruthy();
  });
});

describe('argument prompt', () => {
  it('shows every earlier value it offers and ends with the step', () => {
    const results = [done('r1', 'currency.convert', { value: 343.75, currency: 'CAD' })];
    const step = 'split between 3 people';
    const context = ground(`Convert 250 USD to CAD, ${step}`, { results });
    const spec = tool('calculator.evaluate');
    const { schema } = narrowArguments(spec, step, context);
    const prompt = argumentPrompt(spec, schema, step, context);
    expect(prompt).toContain('$r1.value (343.75)');
    expect(prompt.endsWith(`Do only this step: ${JSON.stringify(step)}`)).toBe(true);
  });
  it('marks what a preview leaves out and lists the latest result first', () => {
    expect(preview('x'.repeat(50), 10)).toBe(`${'x'.repeat(10)} […]`);
    const fields = resultFields([done('r1', 'x', { value: 1 }), done('r2', 'x', { value: 2 })]);
    expect(fields.find((field) => field.key === 'value')?.path).toBe('r2.value');
  });
});
