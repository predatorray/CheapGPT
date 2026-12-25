import { describe, expect, it } from 'vitest';
import { guardLookup } from './privacy';
import type { Json, LocalDocument, TaskStep } from './task-types';

const step = (id: string, tool: string, data: Json, extra: Partial<TaskStep> = {}): TaskStep => ({
  id,
  tool,
  args: {},
  status: 'done',
  summary: '',
  result: { tool: 'documents', summary: '', sources: [], data },
  ...extra,
});
const doc = { id: 'd', name: 'pay.txt', text: 'Salary: 91000 Zebulon' } as unknown as LocalDocument;
const guard = (
  tool: string,
  args: Record<string, Json>,
  options: {
    raw?: Record<string, Json>;
    text?: string;
    request?: string;
    documents?: LocalDocument[];
    steps?: TaskStep[];
  } = {},
) =>
  guardLookup({
    call: { tool, args },
    raw: { tool, args: options.raw || args },
    request: options.request ?? options.text ?? '',
    userText: options.text ?? '',
    documents: options.documents || [],
    steps: options.steps || [],
  });

describe('public lookup guard', () => {
  it('refuses references to files, memory, JavaScript output and calculations', () => {
    for (const tool of ['documents.read', 'memory.list', 'javascript.run', 'calculator.evaluate'])
      expect(() =>
        guard(
          'web.search',
          { query: 'Zebulon' },
          { raw: { query: { $ref: 'r1.text' } }, steps: [step('r1', tool, { text: 'Zebulon' })] },
        ),
      ).toThrow('cannot be sent to a public lookup');
  });
  it('refuses words copied out of a file even without a reference', () => {
    expect(() =>
      guard(
        'web.search',
        { query: 'Zebulon salary' },
        { text: 'Search the web for this salary', documents: [doc] },
      ),
    ).toThrow('must come from your explicit request');
    expect(() =>
      guard(
        'web.search',
        { query: 'average salary Canada' },
        { text: 'Search the web for the average salary in Canada', documents: [doc] },
      ),
    ).not.toThrow();
  });
  it('converts a local amount, but never lets that amount reach a later lookup', () => {
    const converted = step(
      'r2',
      'currency.convert',
      { value: 125125, amount: 91000, currency: 'CAD' },
      { local: true },
    );
    const local = step('r1', 'documents.extract', { fields: { Salary: 91000 } });
    expect(() =>
      guard(
        'currency.convert',
        { amount: 91000, from: 'USD', to: 'CAD' },
        {
          raw: { amount: { $ref: 'r1.fields.Salary' }, from: 'USD', to: 'CAD' },
          text: 'Convert the salary from USD to CAD',
          documents: [doc],
          steps: [local],
        },
      ),
    ).not.toThrow();
    const options = { text: 'Search the web for it', documents: [doc], steps: [local, converted] };
    expect(() => guard('web.search', { query: '125125' }, options)).toThrow('explicit request');
    expect(() =>
      guard('web.search', { query: 'x' }, { ...options, raw: { query: { $ref: 'r2.value' } } }),
    ).toThrow('cannot be sent');
  });
  it('refuses currencies, amounts, addresses, links and repositories nobody supplied', () => {
    const text = 'Convert 250 USD to CAD';
    expect(() =>
      guard('currency.convert', { amount: 250, from: 'USD', to: 'EUR' }, { text }),
    ).toThrow('explicit currency codes');
    expect(() =>
      guard('currency.convert', { amount: 25, from: 'USD', to: 'CAD' }, { text }),
    ).toThrow('explicit amount');
    expect(() => guard('ip.lookup', { query: 'current' }, { text: 'What is an IP?' })).toThrow(
      'IP',
    );
    expect(() =>
      guard('website.read', { query: 'https://evil.example/' }, { text: 'Read example.com' }),
    ).toThrow('Website URLs');
    expect(() =>
      guard('github.read_file', { repository: 'a/c' }, { text: 'Read the README of a/b' }),
    ).toThrow('Repository names');
  });
  it('allows a link found by an earlier public search', () => {
    const steps = [step('r1', 'web.search', { results: [{ url: 'https://found.example/a' }] })];
    expect(() =>
      guard('website.read', { query: 'https://found.example/a' }, { text: 'Read it', steps }),
    ).not.toThrow();
  });
  it('does not take permission to use the own address from an earlier message', () => {
    const request = 'And the weather in Oslo?';
    expect(() =>
      guard(
        'ip.lookup',
        { query: 'current' },
        { text: `What is my IP address?\n${request}`, request },
      ),
    ).toThrow('own-IP request');
  });
});
