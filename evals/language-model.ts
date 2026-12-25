// A stand-in for Chrome's built-in model: the same LanguageModel surface, backed by any
// OpenAI-compatible local server (llama.cpp, for example). Runs inside the page.
export interface ModelCall {
  prompt: string;
  output: string;
  inputTokens: number;
  outputTokens: number;
  milliseconds: number;
  constrained: boolean;
}
declare global {
  interface Window {
    evalCalls: ModelCall[];
  }
}

// CPU inference is slower than the GPU the app's deadlines assume. Stretch only
// long timers and slow the clock equally, so deadline logic stays consistent.
export function stretchDeadlines(slowdown: number) {
  const started = Date.now();
  const realNow = Date.now.bind(Date);
  const realTimer = window.setTimeout.bind(window);
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  Date.now = () => started + (realNow() - started) / slowdown;
  const stretch = (ms = 0) => (ms >= 20000 ? ms * slowdown : ms);
  window.setTimeout = ((task: () => void, ms?: number, ...args: unknown[]) =>
    realTimer(task, stretch(ms), ...args)) as typeof window.setTimeout;
  AbortSignal.timeout = (ms) => realTimeout(stretch(ms));
}

// Records what Chrome's own model is asked and answers, without changing either.
export function recordLanguageModel() {
  const calls: ModelCall[] = (window.evalCalls = []);
  const Model = window.LanguageModel as unknown as {
    create(options?: { initialPrompts?: Turn[] }): Promise<Session>;
    prototype: Session;
  };
  type Turn = { role: string; content: string };
  type Session = {
    contextUsage: number;
    clone(options?: object): Promise<Session>;
    measureContextUsage(input: unknown, options?: object): Promise<number>;
    prompt(input: unknown, options?: { responseConstraint?: object }): Promise<string>;
    promptStreaming(input: unknown, options?: object): ReadableStream<string>;
  };
  const histories = new WeakMap<Session, Turn[]>();
  const { create } = Model;
  const { clone, prompt, promptStreaming, measureContextUsage } = Model.prototype;
  const begin = async (session: Session, input: unknown, constrained: boolean) => {
    const turns = [
      ...(histories.get(session) || []),
      ...(typeof input === 'string' ? [{ role: 'user', content: input }] : (input as Turn[])),
    ];
    const inputTokens =
      session.contextUsage + (await measureContextUsage.call(session, input).catch(() => 0));
    const started = performance.now();
    return (output: string) => {
      histories.set(session, [...turns, { role: 'assistant', content: output }]);
      calls.push({
        prompt: turns.map((turn) => `[${turn.role}] ${turn.content}`).join('\n'),
        output,
        inputTokens,
        outputTokens: Math.max(0, session.contextUsage - inputTokens),
        milliseconds: Math.round(performance.now() - started),
        constrained,
      });
    };
  };
  Model.create = async (options = {}) => {
    const session = await create.call(Model, options);
    histories.set(session, options.initialPrompts || []);
    return session;
  };
  Model.prototype.clone = async function (options) {
    const copy = await clone.call(this, options);
    histories.set(copy, histories.get(this) || []);
    return copy;
  };
  Model.prototype.prompt = async function (input, options) {
    const end = await begin(this, input, Boolean(options?.responseConstraint));
    try {
      const output = await prompt.call(this, input, options);
      end(output);
      return output;
    } catch (error) {
      end(`(${error})`);
      throw error;
    }
  };
  Model.prototype.promptStreaming = function (input, options) {
    const finish = begin(this, input, false);
    let output = '';
    return promptStreaming.call(this, input, options).pipeThrough(
      new TransformStream<string, string>({
        transform(chunk, controller) {
          output += chunk;
          controller.enqueue(chunk);
        },
        async flush() {
          (await finish)(output);
        },
      }),
    );
  };
}

export function installLanguageModel(options: { server: string; honorSamplingMode: boolean }) {
  type Turn = { role: string; content: string };
  const calls: ModelCall[] = (window.evalCalls = []);
  const contextWindow = 9216;
  const estimate = (turns: Turn[]) =>
    Math.ceil(turns.reduce((total, turn) => total + turn.content.length + 16, 0) / 3.6);
  const turnsOf = (input: unknown): Turn[] =>
    typeof input === 'string' ? [{ role: 'user', content: input }] : (input as Turn[]);
  // Grammar compilers reject very large repetition counts; the app validates lengths anyway.
  const portable = (schema: unknown): unknown => {
    if (Array.isArray(schema)) return schema.map(portable);
    if (!schema || typeof schema !== 'object') return schema;
    return Object.fromEntries(
      Object.entries(schema)
        .filter(([key, value]) => !(/^max(Length|Items)$/.test(key) && Number(value) > 400))
        .map(([key, value]) => [key, key === 'enum' ? value : portable(value)]),
    );
  };

  async function complete(
    turns: Turn[],
    sampling: object,
    request: { signal?: AbortSignal; responseConstraint?: object },
  ) {
    const begin = performance.now();
    const response = await fetch(`${options.server}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: request.signal,
      body: JSON.stringify({
        messages: turns,
        ...sampling,
        max_tokens: 1200,
        chat_template_kwargs: { enable_thinking: false },
        ...(request.responseConstraint
          ? {
              response_format: {
                type: 'json_schema',
                json_schema: {
                  name: 'answer',
                  strict: true,
                  schema: portable(request.responseConstraint),
                },
              },
            }
          : {}),
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`Model server: ${JSON.stringify(data).slice(0, 500)}`);
    const output = String(data.choices[0].message.content ?? '');
    calls.push({
      prompt: turns.map((turn) => `[${turn.role}] ${turn.content}`).join('\n'),
      output,
      inputTokens: data.usage?.prompt_tokens ?? 0,
      outputTokens: data.usage?.completion_tokens ?? 0,
      milliseconds: Math.round(performance.now() - begin),
      constrained: Boolean(request.responseConstraint),
    });
    return output;
  }

  function session(history: Turn[], sampling: object) {
    return {
      contextWindow,
      get contextUsage() {
        return estimate(history);
      },
      measureContextUsage: async (input: unknown) => estimate(turnsOf(input)),
      async prompt(
        input: unknown,
        request: {
          signal?: AbortSignal;
          responseConstraint?: object;
          omitResponseConstraintInput?: boolean;
        } = {},
      ) {
        const turns = turnsOf(input);
        // Like Chrome, show the schema to the model unless the caller opts out.
        const shown =
          request.responseConstraint && !request.omitResponseConstraintInput
            ? turns.map((turn, i) =>
                i === turns.length - 1
                  ? {
                      ...turn,
                      content: `${turn.content}\nRespond with JSON matching this schema: ${JSON.stringify(request.responseConstraint)}`,
                    }
                  : turn,
              )
            : turns;
        const output = await complete([...history, ...shown], sampling, request);
        history = [...history, ...shown, { role: 'assistant', content: output }];
        return output;
      },
      async *promptStreaming(input: unknown, request: { signal?: AbortSignal } = {}) {
        yield await complete([...history, ...turnsOf(input)], sampling, request);
      },
      clone: async () => session([...history], sampling),
      destroy() {},
    };
  }
  Object.defineProperty(window, 'LanguageModel', {
    configurable: true,
    value: {
      availability: async () => 'available',
      create: async (create: { initialPrompts?: Turn[]; samplingMode?: string } = {}) =>
        session(
          create.initialPrompts || [],
          options.honorSamplingMode && create.samplingMode === 'most-predictable'
            ? { temperature: 0 }
            : { temperature: 1, top_k: 3 },
        ),
    },
  });
}
