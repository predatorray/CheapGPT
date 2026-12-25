import type { Json, LocalDocument, TaskStep } from './task-types';
import { loadMemory } from './memory';
import { requestsCurrentIp } from './ip';

// Inputs a tool may only take from the user's words or from results that already exist.
// Offering them as fixed choices means a small model selects a value instead of retyping
// (or inventing) one.
export type InputFormat =
  | 'number'
  | 'currency'
  | 'url'
  | 'repository'
  | 'ip'
  | 'instant'
  | 'zone'
  | 'quote'
  | 'memory'
  | 'document'
  | 'table'
  | 'text'
  | 'result';

const words: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  twice: 2,
  double: 2,
  half: 2,
  halve: 2,
  three: 3,
  triple: 3,
  four: 4,
  quarter: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  dozen: 12,
  fifteen: 15,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  hundred: 100,
};
const urlPattern = /https?:\/\/[^\s<>"'`]+/gi;
const instantPattern =
  /\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))?/gi;
const ipPattern =
  /(?<![\w.:])(?:\d{1,3}(?:\.\d{1,3}){3}|(?:[\da-f]{0,4}:){2,7}[\da-f]{0,4})(?![\w:])/gi;
const unique = <T>(values: T[]) => [...new Set(values)];

// A bare domain such as "example.com/faq"; common file extensions are not domains.
const domainPattern =
  /(?<![\w@./:-])(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+(?!(?:csv|txt|md|markdown|json|js|ts|tsx|jsx|py|pdf|ics|html?|css|docx?|xlsx?|png|jpe?g)\b)[a-z]{2,}(?:\/[^\s<>"'`]*)?(?![\w@])/gi;
const trimmed = (url: string) => url.replace(/[),.;:!?\]}]+$/, '');
export function urls(text: string): string[] {
  const typed = text.match(urlPattern) || [];
  const bare = text.replace(urlPattern, ' ').match(domainPattern) || [];
  return unique([...typed.map(trimmed), ...bare.map((name) => `https://${trimmed(name)}`)]);
}
export function instants(text: string): string[] {
  return unique(text.match(instantPattern) || []);
}
export function repositories(text: string): string[] {
  const linked = [...text.matchAll(/github\.com\/([\w.-]+\/[\w.-]+)/gi)].map((match) => match[1]);
  const named = text.replace(urlPattern, ' ').match(/(?<![\w./-])[a-z\d][\w-]*\/[\w.-]*\w/gi) || [];
  return unique([...linked, ...named].map((name) => name.replace(/\.git$|\.$/, '')));
}
// The order that a text spells out for rows, in its own words: "highest first", not "the first name".
export function sortOrder(text: string): { direction: 'asc' | 'desc'; words: string } | undefined {
  const find = (plain: string, ranked: string) =>
    text.match(
      new RegExp(
        `\\b${plain}\\b|\\b(?:${ranked})\\b[^,.;]*?\\bfirst\\b(?!\\s+(?!and\\b|then\\b)\\w)`,
        'i',
      ),
    )?.[0];
  const down = find('descending', 'highest|largest|biggest|most|newest|latest');
  if (down) return { direction: 'desc', words: down };
  const up = find('ascending', 'lowest|smallest|least|oldest|earliest');
  return up ? { direction: 'asc', words: up } : undefined;
}
// "Times 5%" and "5% of it" mean that part. Any other percentage is added or taken off.
export const takesPart = (text: string) =>
  /(?:\bmultipl\w*(?:\s+\w+)?\s+by|\btimes|[*×])\s*[\d.,]+\s*%|%\s+of\b/i.test(text);
// Digits the user typed as quantities, not parts of dates, links or identifiers.
export function digits(text: string): number[] {
  const plain = text
    .replace(urlPattern, ' ')
    .replace(instantPattern, ' ')
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ');
  return unique(
    (plain.match(/(?:(?<![\w.)%])-)?(?<![\w.])\d+(?:,\d{3})*(?:\.\d+)?/g) || []).map((value) =>
      Number(value.replace(/,/g, '')),
    ),
  );
}
export function numbers(text: string): number[] {
  const spelled = (text.toLowerCase().match(/[a-z]+/g) || []).flatMap((word) => words[word] ?? []);
  return unique([...digits(text), ...spelled]);
}
export function percentages(text: string): number[] {
  return unique(
    [...text.matchAll(/(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi)].map((match) => Number(match[1])),
  );
}

let currencyNames: Map<string, string> | undefined;
// Unambiguous names from the browser's own locale data ("Canadian dollars", "euros").
// Bare "dollars", "pounds" or "$" stay ambiguous and are never resolved to a code.
function namesOfCurrencies() {
  if (currencyNames) return currencyNames;
  currencyNames = new Map();
  const codes: string[] = Intl.supportedValuesOf?.('currency') || [];
  for (const code of codes)
    for (const count of [1, 2]) {
      const name = new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: code,
        currencyDisplay: 'name',
      })
        .format(count)
        .replace(/^[\d.,\s]+/, '')
        .toLowerCase();
      if (/^[a-z][a-z .]+$/.test(name) && !currencyNames.has(name)) currencyNames.set(name, code);
    }
  currencyNames.set('€', 'EUR');
  return currencyNames;
}
export function currencies(text: string): string[] {
  const known = new Set<string>(Intl.supportedValuesOf?.('currency') || []);
  const isCode = (code: string) => (known.size ? known.has(code) : true);
  const found: [number, string][] = [];
  for (const match of text.matchAll(/(?<![A-Za-z])[A-Za-z]{3}(?![A-Za-z])/g)) {
    const code = match[0].toUpperCase();
    // Lowercase codes count only next to an amount or a conversion word: "all" and "try" are codes too.
    const typed =
      match[0] === code ||
      /(?:\d\s*|\b(?:to|in|into|from)\s+)$/i.test(text.slice(0, match.index)) ||
      /^\s+(?:to|into)\s+[a-z]{3}\b/i.test(text.slice(match.index + 3));
    if (typed && isCode(code)) found.push([match.index, code]);
  }
  const lower = text.toLowerCase();
  for (const [name, code] of namesOfCurrencies()) {
    const index = lower.indexOf(name);
    if (
      index >= 0 &&
      !/[a-z]/.test(name === '€' ? '' : lower[index - 1] || '') &&
      !/[a-z]/.test(name === '€' ? '' : lower[index + name.length] || '')
    )
      found.push([index, code]);
  }
  return unique(found.sort((a, b) => a[0] - b[0]).map(([, code]) => code));
}

function zones(text: string): string[] {
  const all: string[] = unique(['UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])]);
  const lower = ` ${text.toLowerCase().replace(/[^a-z_/+-]+/g, ' ')} `;
  const named = all.filter((zone) => {
    const id = zone.toLowerCase();
    return (
      lower.includes(` ${id} `) || lower.includes(` ${id.split('/').at(-1)!.replace(/_/g, ' ')} `)
    );
  });
  return named.length ? named : all;
}

// Whole-word spans of the message, longest first, that can stand as a saved fact.
export function quotes(text: string, maxLength = 300): string[] {
  const spans: string[] = [];
  for (const sentence of text.match(/[^\n]+/g) || []) {
    const parts = [...sentence.matchAll(/\S+/g)];
    for (let start = 0; start < parts.length; start++) {
      const span = sentence.slice(parts[start].index).trim();
      const clean = span.replace(/[\s.!?]+$/, '');
      if (clean && clean.length <= maxLength) spans.push(clean);
    }
  }
  return unique(spans).slice(0, 60);
}

const words3 = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
// A public query may reorder the user's words, but not carry in words from private data.
export function isGroundedQuery(query: string, allowed: string): boolean {
  const known = new Set(words3(allowed));
  return words3(query).every(
    (word) =>
      known.has(word) ||
      known.has(`${word}s`) ||
      (word.endsWith('s') && known.has(word.slice(0, -1))),
  );
}

export interface Grounding {
  // The current message alone. Only it can authorize looking up the user's own address.
  request: string;
  // The user's words this task may draw on.
  text: string;
  documents: LocalDocument[];
  // Completed results visible to this task, oldest first.
  results: TaskStep[];
}

// Values the user supplied for a format. `undefined` means the model may write its own.
export function literals(format: InputFormat, step: string, ground: Grounding): Json[] | undefined {
  switch (format) {
    case 'number': {
      const allowed = numbers(ground.text);
      const local = numbers(step).filter((value) => allowed.includes(value));
      return local.length ? local : allowed;
    }
    case 'currency':
      return currencies(ground.text);
    case 'url':
      return urls(ground.text);
    case 'repository':
      return repositories(ground.text);
    case 'ip':
      return unique([
        ...(requestsCurrentIp(ground.request) ? ['current'] : []),
        ...(ground.text.match(ipPattern) || []).filter((value) => /\d/.test(value)),
      ]);
    case 'instant': {
      const found = instants(ground.text);
      return found.length ? found : undefined;
    }
    case 'zone':
      return zones(`${step} ${ground.text}`);
    case 'quote':
      return quotes(ground.text.split('\n').at(-1) || '');
    case 'memory':
      return loadMemory().entries.map((entry) => entry.key);
    case 'document':
      return ground.documents.map((doc) => doc.name);
    case 'table':
      return ground.documents.filter((doc) => doc.table).map((doc) => doc.name);
    case 'text':
      return ground.documents.map((doc) => doc.name);
    case 'result':
      return ground.results
        .filter((item) => item.result?.data !== undefined && !item.result.artifact)
        .map((item) => item.id);
  }
}

// Whether an earlier result value can fill a format.
export function matchesFormat(format: InputFormat, value: Json, key: string): boolean {
  if (format === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (format === 'table')
    return Boolean(
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Array.isArray(value.columns) &&
      Array.isArray(value.rows),
    );
  if (typeof value !== 'string') return false;
  switch (format) {
    case 'currency':
      return /^[A-Z]{3}$/.test(value);
    case 'url':
      return /^https?:\/\/\S+$/i.test(value);
    case 'repository':
      return /^[\w-]+\/[\w.-]+$/.test(value) && key === 'name';
    case 'ip':
      return new RegExp(`^${ipPattern.source}$`, 'i').test(value);
    case 'instant':
      return new RegExp(`^${instantPattern.source}$`, 'i').test(value);
    case 'text':
      return ['text', 'extract', 'detail', 'description'].includes(key);
    default:
      return false;
  }
}
