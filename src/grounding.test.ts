import { describe, expect, it } from 'vitest';
import {
  currencies,
  digits,
  instants,
  isGroundedQuery,
  numbers,
  percentages,
  quotes,
  repositories,
  urls,
} from './grounding';

describe('values taken from the user’s words', () => {
  it('finds links and bare domains, but not file names or email addresses', () => {
    expect(urls('Read https://example.com/a, then docs.example.org/faq.')).toEqual([
      'https://example.com/a',
      'https://docs.example.org/faq',
    ]);
    expect(urls('Read notes.txt, app.js and mail me@example.com')).toEqual([]);
  });
  it('finds repositories by name and by link', () => {
    expect(repositories('Compare facebook/react with https://github.com/vuejs/core.git')).toEqual([
      'vuejs/core',
      'facebook/react',
    ]);
  });
  it('keeps quantities apart from dates, times and links', () => {
    expect(digits('Pay 1,250.50 on 2026-11-02 at 09:30 via https://x.example/99')).toEqual([
      1250.5,
    ]);
    expect(numbers('split between three people and add 12% tax')).toEqual([12, 3]);
    expect(percentages('add 12% and 7.5 percent')).toEqual([12, 7.5]);
    expect(instants('from 2026-11-02T09:00:00-08:00 to 2026-11-03')).toEqual([
      '2026-11-02T09:00:00-08:00',
      '2026-11-03',
    ]);
  });
  it('resolves codes and unambiguous names, and never guesses which dollar is meant', () => {
    expect(currencies('Convert 250 USD to cad')).toEqual(['USD', 'CAD']);
    expect(currencies('Canadian dollars to euros')).toEqual(['CAD', 'EUR']);
    expect(currencies('Convert 100 dollars to pounds')).toEqual([]);
    expect(currencies('try all of it')).toEqual([]);
  });
  it('offers whole-word spans of a message as facts to remember', () => {
    const spans = quotes('Remember that I prefer Celsius.');
    expect(spans).toContain('I prefer Celsius');
    expect(spans.every((span) => 'Remember that I prefer Celsius.'.includes(span))).toBe(true);
  });
  it('accepts reordered words but no new ones', () => {
    expect(isGroundedQuery('chat app react', 'Find React chat apps')).toBe(true);
    expect(isGroundedQuery('react chat Zebulon', 'Find React chat apps')).toBe(false);
  });
});
