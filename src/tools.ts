import type { ToolId, ToolResult } from './types';
import { calculateCurrencyConversion, extractCurrencyConversion } from './currency';
import { readWebsite } from './website';
import { CURRENT_IP_QUERY, isCurrentIpRequest } from './ip';
import { calculate, calculatorExpression, calculationSummary } from './calculator';
import { dateTimeQuery, dateTimeSummary } from './datetime';

export const toolInfo: {
  id: ToolId;
  name: string;
  description: string;
  placeholder: string;
  provider: string;
  url: string;
  quota: string;
  local?: boolean;
}[] = [
  {
    id: 'javascript',
    name: 'JavaScript sandbox',
    description: 'Run small programs and transform data locally',
    placeholder: 'Use JavaScript to count word frequencies in "red blue red green blue red"',
    provider: 'Your device / QuickJS WebAssembly',
    url: 'https://github.com/justjake/quickjs-emscripten',
    quota:
      'Synchronous JavaScript in an isolated interpreter and worker. No browser, storage, network, packages or timers. 1-second execution limit, 16 MiB guest memory, 12,000 code characters, 64,000 input and 32,000 output characters. Fresh state each run.',
    local: true,
  },
  {
    id: 'memory',
    name: 'Memory',
    description: 'Remember, inspect, update, or forget facts across chats',
    placeholder: 'Remember that I prefer temperatures in Celsius',
    provider: 'Your browser',
    url: 'https://github.com/predatorray/CheapGPT/blob/main/docs/tasks.md#saved-memory',
    quota:
      'Only explicit requests save facts. Up to 20 named facts, 300 characters each, 5,000 characters total including JSON. Stored only in this browser, separately from chat history. Manage or disable in Settings.',
    local: true,
  },
  ...(
    [
      {
        id: 'documents',
        name: 'Documents',
        description: 'Ask about your attached files',
        placeholder: 'Summarize my attached document',
      },
      {
        id: 'table',
        name: 'Tables',
        description: 'Filter, sort, and total CSV data',
        placeholder: 'Sort CSV by Amount descending',
      },
      {
        id: 'date_math',
        name: 'Date calculations',
        description: 'Dates, timezones, and durations',
        placeholder: 'Add 7 days to 2026-10-30',
      },
      {
        id: 'github_file',
        name: 'Repository files',
        description: 'Read and compare public READMEs',
        placeholder: 'Compare GitHub repositories vitejs/vite and facebook/react',
      },
      {
        id: 'export',
        name: 'Create a file',
        description: 'Download Markdown, CSV, JSON, or calendars',
        placeholder: 'Export the previous answer as Markdown',
      },
    ] as const
  ).map((tool) => ({
    ...tool,
    provider: ['github_file'].includes(tool.id) ? 'GitHub' : 'Your device',
    url:
      tool.id === 'github_file'
        ? 'https://docs.github.com/en/rest/repos/contents'
        : 'https://github.com/predatorray/CheapGPT',
    quota:
      tool.id === 'github_file'
        ? 'Public text files up to 256 KB; same GitHub public API quotas.'
        : 'Local files and structured tasks. Text, Markdown, JSON, CSV; no arbitrary code execution. Complex planning needs local AI.',
    local: tool.id !== 'github_file',
  })),
  {
    id: 'calculator',
    name: 'Calculator',
    description: 'Let code do the arithmetic',
    placeholder: 'Calculate (125 + 75) * 15%',
    provider: 'Your device',
    url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number',
    quota:
      'Local arithmetic: +, -, *, /, ^, parentheses, and postfix %. Floating-point numbers; no code execution.',
    local: true,
  },
  {
    id: 'datetime',
    name: 'Date & time',
    description: 'Check the clock, without guessing',
    placeholder: 'What is my timezone? Or local, UTC, America/Vancouver',
    provider: 'Your device clock',
    url: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat',
    quota:
      'Local device clock, browser time zone, UTC offset, and IANA time zones; no network requests. Browser settings do not verify your physical location.',
    local: true,
  },
  {
    id: 'website',
    name: 'Read website',
    description: 'Read a link, if the internet cooperates',
    placeholder: 'Read https://example.com/',
    provider: 'The website you request',
    url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/CORS',
    quota:
      'Direct browser requests; sites must allow CORS. Regional restrictions and sign-in may block access. HTML/text only, 1 MB limit, 15-second timeout. No proxy.',
  },
  {
    id: 'web',
    name: 'Web search',
    description: 'Search the public internet by keyword',
    placeholder: 'Search the web for independent search engines',
    provider: 'Purili',
    url: 'https://puri.li/developer',
    quota:
      'Public web index; no API key or fixed quota. Returns up to 10 ranked page links and snippets, not full page content. Queries are limited to 300 characters; 15-second timeout and five-minute cache.',
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    description: 'Borrow a little knowledge',
    placeholder: 'A topic, e.g. the octopus',
    provider: 'Wikimedia',
    url: 'https://www.mediawiki.org/wiki/API:Main_page',
    quota: 'Public API; be considerate. Article text is CC BY-SA.',
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Find someone else’s code',
    placeholder: 'Repository search, e.g. react markdown',
    provider: 'GitHub',
    url: 'https://docs.github.com/en/rest/search',
    quota: 'Unauthenticated: usually 60 requests/hour, search 10/minute per IP.',
  },
  {
    id: 'places',
    name: 'OpenStreetMap',
    description: 'Look vaguely in the right direction',
    placeholder: 'A place, e.g. Stanley Park, Vancouver',
    provider: 'Nominatim / © OpenStreetMap contributors',
    url: 'https://www.openstreetmap.org/copyright',
    quota: 'At most 1 request/second; cached, user-triggered searches only.',
  },
  {
    id: 'weather',
    name: 'Weather',
    description: 'Outsource looking out the window',
    placeholder: 'A city, e.g. Vancouver',
    provider: 'Open-Meteo / GeoNames',
    url: 'https://open-meteo.com/',
    quota: 'Free non-commercial tier: 10,000 calls/day; data CC BY 4.0.',
  },
  {
    id: 'ip',
    name: 'IP lookup',
    description: 'An address. A very rough location.',
    placeholder: 'What’s my IP address? Or enter an explicit IPv4/IPv6 address',
    provider: 'ipwho.is',
    url: 'https://ipwhois.io/documentation',
    quota: 'Free non-commercial endpoint: 60 requests/minute. Browser CORS availability may vary.',
  },
  {
    id: 'currency',
    name: 'Exchange rates',
    description: 'Convert your hypothetical savings',
    placeholder: 'Convert 1 USD to CAD, or enter a base currency such as USD',
    provider: 'Frankfurter / institutional reference rates',
    url: 'https://frankfurter.dev/',
    quota: 'No API key; daily reference rates, not live trading prices.',
  },
];

const cache = new Map<string, { time: number; data: unknown }>();
export async function json<T>(url: string, signal: AbortSignal, cacheResponse = true): Promise<T> {
  const cached = cacheResponse ? cache.get(url) : undefined;
  if (cached && Date.now() - cached.time < 300_000) return cached.data as T;
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    referrerPolicy: 'strict-origin-when-cross-origin',
    cache: cacheResponse ? 'default' : 'no-store',
    credentials: 'omit',
  });
  if (!response.ok)
    throw new Error(
      response.status === 429 || response.status === 403
        ? 'This public API has hit a limit. Give it a breather and try again later.'
        : `The public API returned HTTP ${response.status}.`,
    );
  const data: unknown = await response.json();
  if (cache.size > 100) cache.clear();
  if (cacheResponse) cache.set(url, { time: Date.now(), data });
  return data as T;
}
const url = (base: string, params: Record<string, string>) =>
  `${base}?${new URLSearchParams(params)}`;
let lastPlaceRequest = 0;
export function safeUrl(value: string) {
  try {
    const u = new URL(value);
    return ['https:', 'http:'].includes(u.protocol) ? u.href : undefined;
  } catch {
    return undefined;
  }
}

type ToolHandler = (input: string, signal: AbortSignal, tool: ToolId) => Promise<ToolResult>;

const calculatorHandler: ToolHandler = async (input, _signal, tool) => {
  return {
    tool,
    summary: calculationSummary(input),
    sources: [],
    data: { value: calculate(calculatorExpression(input) ?? input.trim()) },
  };
};

const datetimeHandler: ToolHandler = async (input, _signal, tool) => {
  const query = dateTimeQuery(input) ?? input.trim();
  const timeZone = /^(?:local|now|today|timezone)$/i.test(query)
    ? Intl.DateTimeFormat().resolvedOptions().timeZone
    : query;
  const now = new Date();
  return {
    tool,
    summary: dateTimeSummary(input, now),
    sources: [],
    data: { instant: now.toISOString(), timeZone },
  };
};

const webHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  const data = await json<{ results?: unknown }>(
    url('https://puri.li/api/search', { q: query }),
    signal,
  );
  if (!data || !Array.isArray(data.results))
    throw new Error('The search service returned an invalid response. Please try again later.');
  const results = data.results.slice(0, 10).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const result = item as Record<string, unknown>;
    const link = typeof result.url === 'string' ? safeUrl(result.url) : undefined;
    if (!link || typeof result.title !== 'string') return [];
    return [
      {
        title: result.title.slice(0, 300),
        url: link,
        description:
          typeof result.description === 'string' ? result.description.slice(0, 1600) : '',
      },
    ];
  });
  return {
    tool,
    data: { query, results },
    summary: results.length
      ? `Found ${results.length} web results via Purili. These are indexed snippets; read a page for more detail.`
      : 'No web results found. Try broader or different keywords.',
    sources: results.map((result) => ({
      title: result.title,
      url: result.url,
      detail: result.description || 'No snippet available.',
    })),
  };
};

const wikipediaHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  const data = await json<{
    query?: {
      pages?: Record<string, { title: string; extract?: string; fullurl: string; index?: number }>;
    };
  }>(
    url('https://en.wikipedia.org/w/api.php', {
      action: 'query',
      generator: 'search',
      gsrsearch: query,
      gsrlimit: '3',
      prop: 'extracts|info',
      exintro: '1',
      explaintext: '1',
      exsentences: '4',
      inprop: 'url',
      format: 'json',
      origin: '*',
    }),
    signal,
  );
  const sources = Object.values(data.query?.pages || {})
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((p) => ({
      title: p.title,
      url: p.fullurl,
      detail: p.extract?.slice(0, 1600) || 'No summary available.',
    }));
  return {
    tool,
    data: { articles: sources },
    summary: sources.length
      ? `Found ${sources.length} articles. Someone already did the homework.`
      : 'No encyclopedia articles found. Try a different topic.',
    sources,
  };
};

const githubHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  const data = await json<{
    items: {
      full_name: string;
      html_url: string;
      description: string | null;
      stargazers_count: number;
      language: string | null;
    }[];
  }>(
    url('https://api.github.com/search/repositories', { q: query, sort: 'stars', per_page: '4' }),
    signal,
  );
  return {
    tool,
    data: {
      repositories: data.items.map((r) => ({
        name: r.full_name,
        url: r.html_url,
        description: r.description,
        stars: r.stargazers_count,
        language: r.language,
      })),
    },
    summary: data.items.length
      ? 'Public repositories, sorted by stars. Popularity is our entire due diligence.'
      : 'No repositories found. Try a broader search.',
    sources: data.items.map((r) => ({
      title: r.full_name,
      url: r.html_url,
      detail: `${r.description || 'No description'} · ${r.stargazers_count.toLocaleString()} stars · ${r.language || 'Various languages'}`,
    })),
  };
};

const placesHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  const endpoint = url('https://nominatim.openstreetmap.org/search', {
    q: query,
    format: 'jsonv2',
    limit: '3',
  });
  const cached = cache.get(endpoint);
  if (!cached || Date.now() - cached.time >= 300_000) {
    if (Date.now() - lastPlaceRequest < 1100)
      throw new Error('OpenStreetMap asks for a pause between searches. Try again in a second.');
    lastPlaceRequest = Date.now();
  }
  const data = await json<{ display_name: string; lat: string; lon: string; type: string }[]>(
    endpoint,
    signal,
  );
  return {
    tool,
    data: {
      places: data.map((p) => ({
        name: p.display_name,
        latitude: Number(p.lat),
        longitude: Number(p.lon),
      })),
    },
    summary: data.length
      ? 'Places found. Navigation skills sold separately. Data © OpenStreetMap contributors.'
      : 'No places found. Add a city or country to your search.',
    sources: data.map((p) => ({
      title: p.display_name,
      location: { latitude: Number(p.lat), longitude: Number(p.lon) },
      url: `https://www.openstreetmap.org/?mlat=${encodeURIComponent(p.lat)}&mlon=${encodeURIComponent(p.lon)}#map=14/${encodeURIComponent(p.lat)}/${encodeURIComponent(p.lon)}`,
      detail: `${p.type} · ${p.lat}, ${p.lon} · © OpenStreetMap contributors`,
    })),
  };
};

const weatherHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  const geo = await json<{
    results?: { name: string; country: string; latitude: number; longitude: number }[];
  }>(
    url('https://geocoding-api.open-meteo.com/v1/search', {
      name: query,
      count: '1',
      language: 'en',
      format: 'json',
    }),
    signal,
  );
  const place = geo.results?.[0];
  if (!place) throw new Error('City not found. Try a city name such as Vancouver or Tokyo.');
  const data = await json<{
    current: { temperature_2m: number; apparent_temperature: number; wind_speed_10m: number };
    daily: {
      time: string[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_probability_max: number[];
    };
  }>(
    url('https://api.open-meteo.com/v1/forecast', {
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      current: 'temperature_2m,apparent_temperature,wind_speed_10m',
      daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: '3',
    }),
    signal,
  );
  const detail =
    `Now: ${data.current.temperature_2m}°C, feels like ${data.current.apparent_temperature}°C; wind ${data.current.wind_speed_10m} km/h.\n` +
    data.daily.time
      .map(
        (day, i) =>
          `${day}: ${data.daily.temperature_2m_min[i]}–${data.daily.temperature_2m_max[i]}°C; rain chance ${data.daily.precipitation_probability_max[i] ?? 'unknown'}%.`,
      )
      .join('\n');
  return {
    tool,
    data: {
      name: place.name,
      country: place.country,
      latitude: place.latitude,
      longitude: place.longitude,
      current: {
        temperatureC: data.current.temperature_2m,
        feelsLikeC: data.current.apparent_temperature,
        windKmh: data.current.wind_speed_10m,
      },
      days: data.daily.time.map((date, i) => ({
        date,
        minC: data.daily.temperature_2m_min[i],
        maxC: data.daily.temperature_2m_max[i],
        rainChancePercent: data.daily.precipitation_probability_max[i] ?? null,
      })),
    },
    summary: `Weather in ${place.name}, ${place.country}. A forecast, not a promise.`,
    sources: [
      {
        title: `${place.name} · 3-day forecast`,
        url: `https://open-meteo.com/en/docs#latitude=${place.latitude}&longitude=${place.longitude}`,
        detail: detail + '\nSource: Open-Meteo (CC BY 4.0); geocoding: GeoNames.',
      },
    ],
  };
};

const ipHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  // Caller-IP detection is only requested by an explicit user request, never on page load.
  const current = query.toLowerCase() === CURRENT_IP_QUERY || isCurrentIpRequest(query);
  const v4 =
    /^(\d{1,3}\.){3}\d{1,3}$/.test(query) && query.split('.').every((n) => Number(n) <= 255);
  const v6 = query.includes(':') && /^[0-9a-f:]+$/i.test(query) && query.length <= 39;
  if (!current && !v4 && !v6)
    throw new Error('Enter an explicit IPv4 or IPv6 address, or ask “What’s my IP address?”.');
  const data = await json<{
    success: boolean;
    message?: string;
    ip: string;
    city: string;
    region: string;
    country: string;
    connection?: { isp: string };
    timezone?: { id: string };
  }>(
    current ? 'https://ipwho.is/' : `https://ipwho.is/${encodeURIComponent(query)}`,
    signal,
    !current,
  );
  if (!data.success) throw new Error(data.message || 'This address could not be looked up.');
  if (typeof data.ip !== 'string' || !data.ip.trim())
    throw new Error('The IP service returned no address. No IP address has been guessed.');
  return {
    tool,
    data: JSON.parse(JSON.stringify(data)),
    summary: current
      ? `Your public IP address, as reported by ipwho.is, is **${data.ip}**. This is the address seen by the service; it may be your VPN or proxy’s exit address. Location information is approximate.`
      : `IP lookup for **${data.ip}**. Location information is approximate; this is not a street address.`,
    sources: [
      {
        title: data.ip,
        url: 'https://ipwhois.io/',
        detail: `${data.city}, ${data.region}, ${data.country} · ISP: ${data.connection?.isp || 'Unknown'} · Time zone: ${data.timezone?.id || 'Unknown'}`,
      },
    ],
  };
};

const currencyHandler: ToolHandler = async (query, signal, tool): Promise<ToolResult> => {
  const conversion = extractCurrencyConversion(query);
  if (!conversion && !/^[a-z]{3}$/i.test(query))
    throw new Error(
      'Enter a three-letter base currency, or a conversion such as “Convert 1 USD to CAD”.',
    );
  const data = await json<{ base: string; date: string; rates: Record<string, number> }>(
    url('https://api.frankfurter.dev/v1/latest', { base: conversion?.from || query.toUpperCase() }),
    signal,
  );
  if (conversion) {
    if (data.base !== conversion.from)
      throw new Error('The rate provider returned a different base currency. Please try again.');
    const rate = conversion.from === conversion.to ? 1 : data.rates?.[conversion.to];
    const answer = calculateCurrencyConversion(conversion, rate);
    // 125 × 1.4364 is 179.54999999999998 in floating point, which reads as 179.54.
    const convertedAmount = Number((conversion.amount * rate).toPrecision(15));
    return {
      tool,
      data: {
        amount: conversion.amount,
        from: conversion.from,
        to: conversion.to,
        rate,
        convertedAmount,
        date: data.date,
      },
      summary: `${answer}. Reference rates for ${data.date}.`,
      sources: [
        {
          title: answer,
          url: 'https://frankfurter.dev/',
          detail: `Calculated locally: ${conversion.amount} × ${rate} = ${convertedAmount} ${conversion.to}.\nRate: 1 ${conversion.from} = ${rate} ${conversion.to}. As of ${data.date}.\nFrankfurter daily reference rates; rounded to the target currency’s standard minor units. Bank fees and spreads are excluded.`,
        },
      ],
    };
  }
  return {
    tool,
    data: { base: data.base, date: data.date, rates: data.rates },
    summary: `Reference exchange rates for ${data.date}. Your imaginary fortune, in several currencies.`,
    sources: [
      {
        title: `1 ${data.base} buys…`,
        url: 'https://frankfurter.dev/',
        detail:
          Object.entries(data.rates)
            .filter(([code]) =>
              ['USD', 'EUR', 'GBP', 'CAD', 'JPY', 'AUD', 'CHF', 'CNY'].includes(code),
            )
            .map(([code, rate]) => `${rate} ${code}`)
            .join(' · ') + '\nDaily reference rates; not real-time financial advice.',
      },
    ],
  };
};

// Raw-input tools intentionally bypass the public-search query limits.
const rawInputHandlers = new Map<ToolId, ToolHandler>([
  ['calculator', calculatorHandler],
  ['datetime', datetimeHandler],
  ['website', readWebsite],
]);
const lookupHandlers = new Map<ToolId, ToolHandler>([
  ['web', webHandler],
  ['wikipedia', wikipediaHandler],
  ['github', githubHandler],
  ['places', placesHandler],
  ['weather', weatherHandler],
  ['ip', ipHandler],
  ['currency', currencyHandler],
]);

export async function runTool(
  tool: ToolId,
  input: string,
  signal: AbortSignal,
): Promise<ToolResult> {
  signal.throwIfAborted();
  const rawHandler = rawInputHandlers.get(tool);
  if (rawHandler) return rawHandler(input, signal, tool);
  const query = input.trim().slice(0, 300);
  if (!query) throw new Error('Give this tool something to look up first.');
  signal.throwIfAborted();
  // Preserve the legacy currency fallback for groups executed through task tools.
  const handler = lookupHandlers.get(tool) ?? currencyHandler;
  return handler(query, signal, tool);
}
