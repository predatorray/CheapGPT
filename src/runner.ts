import type { Message, ModelSession, ToolResult } from './types';
import type { Json, LocalDocument, Schema } from './task-types';
import type { TaskOutcome, TaskSnapshot, TaskStep } from './task-types';
import { normalizeArgumentReferences, resolveArgs, validate } from './task-types';
import {
  executeTaskTool,
  findTaskTool,
  referenceUsesLocalData,
  taskTools,
  type TaskTool,
} from './task-tools';
import { guardLookup } from './privacy';
import {
  argumentProblem,
  argumentPrompt,
  constraint,
  narrowArguments,
  type Arguments,
} from './arguments';
import {
  ASK,
  REPLY,
  availableTools,
  earlierRounds,
  lostReplayValues,
  parsePlan,
  planGaps,
  planPrompt,
  planSchema,
  settlePlan,
  type Plan,
  type PlanInput,
} from './planner';
import type { Grounding } from './grounding';
import { completedRounds } from './context';
import { memoryContext } from './memory';
import { withSession, withTimeout } from './session';

export interface RunOptions {
  goal: string;
  model?: ModelSession | null;
  documents: LocalDocument[];
  messages: Message[];
  signal: AbortSignal;
  onUpdate: (snapshot: TaskSnapshot) => void;
  maxCalls?: number;
  timeoutMs?: number;
  selectedGroup?: string;
  onRename?: (title: string) => void;
}
const decisionTimeout = 45_000;
const compact = (value: unknown, limit: number) => {
  const text = JSON.stringify(value) ?? 'null';
  return text.length > limit ? `${text.slice(0, limit)} […]` : text;
};
const canonical = (value: Json): string =>
  value && typeof value === 'object'
    ? Array.isArray(value)
      ? `[${value.map(canonical).join(',')}]`
      : `{${Object.keys(value)
          .sort()
          .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
          .join(',')}}`
    : JSON.stringify(value);
const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;
const parseJson = (text: string): unknown =>
  JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim());

function bounded<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
// Shorten a prompt level by level until the session has room for it and an answer.
async function fitPrompt(
  session: ModelSession,
  signal: AbortSignal,
  build: (level: number) => string,
) {
  for (let level = 0; level < 4; level++) {
    signal.throwIfAborted();
    const prompt = build(level);
    if (prompt.length > 18000) continue;
    if (session.measureContextUsage && Number.isFinite(session.contextWindow)) {
      const available = session.contextWindow! - (session.contextUsage || 0) - 768;
      if ((await session.measureContextUsage(prompt, { signal })) > available) continue;
    }
    return prompt;
  }
  throw new Error(
    'This task exceeds the local planning context. Narrow the request or select a specific tool group.',
  );
}

// Results a later message can use, oldest first. The last written reply is one of them, so that
// "save that as Markdown" has something to save.
function earlierResults(messages: Message[]): TaskStep[] {
  const steps = messages
    .flatMap((message) =>
      message.task
        ? message.task.steps
        : message.result
          ? [
              {
                id: '',
                tool:
                  taskTools.find((tool) => tool.group === message.result!.tool)?.id ||
                  message.result.tool,
                args: {},
                status: 'done' as const,
                summary: message.result.summary,
                result: message.result,
              },
            ]
          : [],
    )
    .filter((step) => step.status === 'done' && !step.result?.artifact)
    .slice(-4);
  const written = completedRounds(messages).at(-1)?.[1];
  if (written && (!written.task || written.task.conversational))
    steps.push({
      id: '',
      tool: REPLY,
      args: {},
      status: 'done',
      summary: 'Previous reply',
      result: {
        tool: 'documents',
        summary: 'Previous reply',
        sources: [],
        data: { text: written.content.slice(0, 32000) },
      },
    });
  return steps.map((step, i) => ({ ...step, id: `p${i + 1}` }));
}

export async function runTask(options: RunOptions): Promise<TaskOutcome> {
  const { model, documents, messages, signal: parent, onUpdate } = options;
  parent.throwIfAborted();
  if (!model)
    throw new Error(
      'Every task requires the local LanguageModel. No rule-based fallback is available.',
    );
  const taskModel: ModelSession = model;
  const pending = [...messages].reverse().find((message) => message.role === 'assistant')?.task;
  const clarified = pending?.status === 'clarify';
  // The answer to a question completes the message that led to it: both are the user's words.
  const request = clarified ? `${pending.goal}\nUser clarification: ${options.goal}` : options.goal;
  const maxCalls = Math.min(6, Math.max(1, options.maxCalls ?? 6));
  const budget = options.timeoutMs ?? 180_000;
  const deadline = Date.now() + budget;
  const timeout = new AbortController();
  const signal = AbortSignal.any([parent, timeout.signal]);
  const timer = setTimeout(
    () =>
      timeout.abort(
        new DOMException('Task deadline reached. Completed steps are preserved.', 'TimeoutError'),
      ),
    budget,
  );
  const previous = earlierResults(messages);
  // What a public lookup may repeat: words the user typed, never a model's rewording of them.
  let userText = request;
  // Code can take a whole attached file as its input without a separate step to read it.
  const attached = documents.map((doc, i): TaskStep => ({
    id: `a${i + 1}`,
    tool: 'documents.read',
    args: {},
    status: 'done',
    summary: doc.name,
    result: {
      tool: 'documents',
      summary: doc.name,
      sources: [],
      data: {
        name: doc.name,
        text: doc.text.slice(0, 60000),
        ...(doc.table ? { table: doc.table as unknown as Json } : {}),
      },
    },
  }));
  const snapshot: TaskSnapshot = {
    goal: request.slice(0, 4000),
    planningCalls: 0,
    status: 'running',
    steps: [],
  };
  const emit = () => onUpdate(structuredClone(snapshot));
  let useHistory = false;
  const purposes = new Map<string, string>();
  const visible = () => [...(useHistory ? previous : []), ...snapshot.steps];

  const outcome = (answer?: string): TaskOutcome => {
    emit();
    const evidence = visible().filter(
      (step) => step.status === 'done' && step.result && step.tool !== REPLY,
    );
    return {
      snapshot: structuredClone(snapshot),
      answer,
      context:
        !snapshot.conversational && (evidence.length || snapshot.note)
          ? report(evidence, snapshot, purposes)
          : undefined,
      deadline,
      useHistory: useHistory || Boolean(snapshot.conversational),
    };
  };

  // One bounded question to the local model. Follow-ups continue in the same session, which
  // keeps the prompt it has already read.
  async function decide<T>(
    build: (level: number) => string,
    schema: Schema | undefined,
    accept: (text: string, followUp: (message: string) => Promise<string>) => T | Promise<T>,
  ): Promise<T> {
    // The time limit covers the model's own work, not a tool that runs between two questions.
    return withSession(taskModel, signal, budget, async (session, sessionSignal) => {
      const prompt = await withTimeout(sessionSignal, decisionTimeout, (limit) =>
        fitPrompt(session, limit, build),
      );
      const ask = (text: string) => {
        snapshot.planningCalls = (snapshot.planningCalls || 0) + 1;
        emit();
        return withTimeout(sessionSignal, decisionTimeout, async (limit) => {
          if (!schema) return session.prompt(text, { signal: limit });
          try {
            return await session.prompt(text, {
              signal: limit,
              omitResponseConstraintInput: true,
              responseConstraint: constraint(schema),
            });
          } catch (error) {
            // Browsers differ in the schemas they can enforce. The prompt describes the format
            // too, and the answer is validated either way.
            if ((error as Error | undefined)?.name !== 'NotSupportedError') throw error;
            return session.prompt(text, { signal: limit });
          }
        });
      };
      return accept(await ask(prompt), ask);
    });
  }

  async function makePlan(input: PlanInput): Promise<Plan> {
    const tools = availableTools(input);
    const schema = planSchema(
      [REPLY, ...tools.map((tool) => tool.id), ASK],
      input.maxSteps,
      input.earlier.length > 0,
    );
    return decide(
      (level) => planPrompt(input, tools, level),
      schema,
      async (text, followUp) => {
        let plan: Plan | undefined;
        let gaps: string[];
        try {
          plan = settlePlan(parsePlan(text, schema), input);
          gaps = planGaps(plan, input);
        } catch (error) {
          gaps = [messageOf(error, 'The plan is not valid.')];
        }
        if (!gaps.length) return plan!;
        try {
          const retry = await followUp(
            `That plan has a problem. ${gaps.join(' ')} Write the whole corrected plan as JSON.`,
          );
          const second = settlePlan(parsePlan(retry, schema), input);
          if (!plan || planGaps(second, input).length < gaps.length) return second;
        } catch (error) {
          signal.throwIfAborted();
          if (!plan)
            throw new Error('The local model did not return a usable plan. Try rewording this.', {
              cause: error,
            });
        }
        return plan;
      },
    );
  }

  const ask = (step: string, missing: string) =>
    decide(
      () =>
        `The user asked: ${JSON.stringify(request.slice(0, 1500))}\nTo do ${JSON.stringify(step)} you need to know ${missing}, and the user has not said. Write one short question that asks for it. Output only the question.`,
      undefined,
      (text) => text.trim().slice(0, 500),
    );
  function clarify(question: string): TaskOutcome {
    if (!question) throw new Error('The local model did not say what it needs to know.');
    snapshot.status = 'clarify';
    return outcome(question);
  }

  async function execute(spec: TaskTool, raw: Arguments, purpose: string): Promise<TaskStep> {
    if (JSON.stringify(raw).length > 140000)
      throw new Error('Tool arguments exceed the task budget.');
    const { call, normalized } = bindReferences(spec, raw, [...attached, ...visible()]);
    validate(spec.schema, call.args);
    guardLookup({
      call,
      raw: normalized,
      request,
      userText,
      documents,
      steps: [...attached, ...visible()],
    });
    // Asking twice for the same thing has one answer. A repeated adjustment is different: its
    // input is the result before it.
    const { label: _label, ...compared } = call.args;
    const key = canonical(compared);
    const same = snapshot.steps.find((step) => {
      const { label: _other, ...args } = step.args;
      return step.tool === call.tool && canonical(args) === key;
    });
    if (same && call.tool !== 'calculator.adjust') {
      if (same.status === 'error') throw new Error(`This already failed: ${same.error}`);
      return same;
    }
    const step: TaskStep = {
      id: `r${snapshot.steps.length + 1}`,
      ...call,
      status: 'running',
      summary: spec.purpose,
      ...(referenceUsesLocalData(normalized.args, [...attached, ...visible()])
        ? { local: true }
        : {}),
    };
    purposes.set(step.id, purpose);
    snapshot.steps.push(step);
    emit();
    try {
      const result = await bounded(
        executeTaskTool(call.tool, call.args, {
          request,
          documents,
          model: taskModel,
          signal,
          onRename: options.onRename,
          results: [...attached, ...visible()],
        }),
        signal,
      );
      signal.throwIfAborted();
      step.result = result;
      if (result.unavailable) throw new Error(result.summary);
      step.status = 'done';
      step.summary = result.summary;
    } catch (error) {
      step.status = 'error';
      step.error = messageOf(error, 'Tool failed.');
      step.summary = step.error;
      signal.throwIfAborted();
    }
    emit();
    return step;
  }

  // Fill in one tool's arguments and run it. A rejected attempt goes back to the model with the
  // reason. A failed lookup does not, because new arguments would not fix a provider.
  async function runStep(spec: TaskTool, purpose: string, ground: Grounding): Promise<void> {
    const { schema, only } = narrowArguments(spec, purpose, ground);
    if (only) {
      const step = await execute(spec, only, purpose);
      if (step.status === 'error') throw new Error(step.error);
      return;
    }
    const retryable = !spec.network && !['memory', 'conversation'].includes(spec.group);
    let repairs = spec.id === 'javascript.run' ? 2 : 1;
    await decide(
      (level) =>
        argumentPrompt(spec, schema, purpose, ground, {
          level,
          memory: spec.group === 'memory' ? memoryContext() : '',
        }),
      schema,
      async (text, followUp) => {
        let doubted: string | undefined;
        for (;;) {
          let args: Arguments | undefined;
          const before = snapshot.steps.length;
          try {
            args = parseJson(text) as Arguments;
            validate(schema, args);
            const problem = argumentProblem(spec, args, purpose, ground);
            const given = canonical(args);
            if (problem && (problem.certain || given !== doubted)) {
              doubted = given;
              throw new Error(problem.message);
            }
            if (spec.group === 'calculator') args.label ||= purpose.slice(0, 80);
            const step = await execute(spec, args, purpose);
            if (step.status === 'error') throw new Error(step.error);
            return;
          } catch (error) {
            signal.throwIfAborted();
            const message = messageOf(error, 'The arguments were not valid.');
            const ran = snapshot.steps.length > before;
            const room = snapshot.steps.length < maxCalls;
            if ((ran && !retryable) || !room) throw error;
            if (!repairs--)
              throw new Error(`${message} Last model arguments: ${compact(args ?? text, 1000)}`, {
                cause: error,
              });
            text = await followUp(
              `That did not work: ${message.slice(0, 600)}\nWrite the corrected JSON arguments for the same step.`,
            );
          }
        }
      },
    );
  }

  try {
    emit();
    const input: PlanInput = {
      request,
      documents,
      previous,
      earlier: earlierRounds(messages),
      clarified,
      selectedGroup: options.selectedGroup,
      maxSteps: maxCalls + 1,
    };
    const plan = await makePlan(input);
    const question = plan.steps.find((step) => step.tool === ASK);
    const work = plan.steps.filter((step) => step.tool !== REPLY && step.tool !== ASK);
    useHistory = plan.mode === 'use_results';
    if (plan.mode !== 'independent')
      userText = [
        ...messages.filter((message) => message.role === 'user').map((message) => message.content),
        request,
      ].join('\n');
    // A replay runs the updated steps, so they are what a later "do it again" repeats.
    if (input.earlier.length)
      snapshot.intent = {
        mode: plan.mode,
        request:
          plan.mode === 'replay'
            ? plan.steps.map((step) => step.do).join(', then ')
            : request.slice(0, 4000),
      };
    if (question)
      return clarify(
        question.do.includes('?') ? question.do : await ask(request.slice(0, 300), question.do),
      );
    if (!work.length) {
      if (options.selectedGroup)
        throw new Error('The local model did not choose any of the selected tools. Try rewording.');
      snapshot.status = 'complete';
      snapshot.conversational = true;
      return outcome();
    }
    snapshot.instructions = plan.steps.map((step) => step.do);
    snapshot.plan = work.slice(0, maxCalls).map((step) => ({ tool: step.tool, purpose: step.do }));
    snapshot.responseInstructions = plan.steps
      .filter((step) => step.tool === REPLY)
      .map((step) => step.do);
    emit();
    if (work.length > maxCalls)
      throw new Error(`This needs more than ${maxCalls} tool calls. Split it into two messages.`);

    const dropped = lostReplayValues(plan, input);
    if (dropped.length)
      throw new Error(
        `The local model repeated the earlier steps without the new value ${dropped.join(', ')}. Send the whole request again.`,
      );

    // Values may come from this message, and from earlier ones when it builds on them.
    const text = [
      ...(plan.mode === 'independent' ? [] : input.earlier.map((round) => round.request)),
      request,
    ].join('\n');
    for (const [index, item] of work.entries()) {
      signal.throwIfAborted();
      const ground: Grounding = {
        request,
        text,
        documents,
        results: visible().filter((step) => step.status === 'done'),
      };
      const spec = resolveTool(item.tool, ground, useHistory);
      if (
        spec.id === 'javascript.run' ||
        (spec.id.startsWith('file.export_') && !ground.results.length)
      )
        ground.results.unshift(...attached);
      snapshot.plan[index].tool = spec.id;
      const { missing } = narrowArguments(spec, item.do, ground);
      // Nothing has run yet, so asking costs the user nothing.
      if (missing && !snapshot.steps.length) return clarify(await ask(item.do, missing));
      if (missing) throw new Error(`"${item.do}" still needs ${missing}. Add it and try again.`);
      await runStep(spec, item.do, ground);
    }
    snapshot.status = 'complete';
    return outcome();
  } catch (error) {
    snapshot.status = parent.aborted ? 'stopped' : 'partial';
    snapshot.note = messageOf(error, 'Task stopped.').slice(0, 2000);
    for (const step of snapshot.steps)
      if (step.status === 'running') {
        step.status = 'error';
        step.error = snapshot.note;
        step.summary = snapshot.note;
      }
    if (parent.aborted) {
      emit();
      throw error;
    }
    return outcome();
  } finally {
    clearTimeout(timer);
    timeout.abort();
  }
}

const numericTools = [
  'currency.convert',
  'calculator.adjust',
  'calculator.evaluate',
  'javascript.run',
];
// Two pairs of tools differ only in whether an earlier result exists. Code knows that for
// certain, so the plan does not have to get it right.
function resolveTool(id: string, ground: Grounding, useHistory: boolean): TaskTool {
  const find = (name: string) => findTaskTool(name)!;
  const hasNumber = ground.results.some((step) => {
    const data = step.result?.data;
    return (
      numericTools.includes(step.tool) &&
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof data.value === 'number'
    );
  });
  if (id === 'calculator.adjust' && !hasNumber) return find('calculator.evaluate');
  const exportable = ground.results.filter(
    (step) => step.result?.data !== undefined && !step.result.artifact && step.tool !== REPLY,
  );
  if (id === 'file.export_results' && exportable.length === 1) return find('file.export_current');
  if (id.startsWith('file.export_') && !exportable.length) {
    const written = ground.results.some((step) => step.tool === REPLY);
    if (!written && useHistory)
      throw new Error('There is no completed result to export. Ask for the result again first.');
    // Without a result, the user means the attached file, or content that is still to be written.
    if (!written && ground.documents.length) return find('file.export_current');
    return find('file.create');
  }
  return find(id);
}

// Replace references with the values they name, and let a calculation inherit their currency.
function bindReferences(spec: TaskTool, raw: Arguments, steps: TaskStep[]) {
  const normalized = { tool: spec.id, args: structuredClone(raw) };
  normalized.args = normalizeArgumentReferences(normalized.args, spec.schema, steps) as Arguments;
  if (spec.id === 'javascript.run' && typeof normalized.args.code === 'string')
    // In JSON, "\b" is a backspace character. In code it can only mean a word boundary.
    normalized.args.code = normalized.args.code.replaceAll('\b', '\\b');
  const inherited = new Set<string>();
  const rememberCurrency = (path: string) => {
    const data = steps.find((step) => step.id === path.split('.')[0])?.result?.data;
    if (
      data &&
      typeof data === 'object' &&
      !Array.isArray(data) &&
      typeof data.currency === 'string' &&
      /^[A-Z]{3}$/.test(data.currency)
    )
      inherited.add(data.currency);
  };
  if (spec.id === 'calculator.evaluate') {
    if (typeof normalized.args.expression === 'string')
      normalized.args.expression = normalized.args.expression.replace(
        /(?<![\w$])\$?(?:r\d+|p\d+)(?:\.[A-Za-z_][A-Za-z_0-9]*|\.\d+)+/g,
        (path) => {
          const target = path.replace(/^\$/, '');
          rememberCurrency(target);
          const value = resolveArgs({ $ref: target }, steps);
          if (typeof value !== 'number' || !Number.isFinite(value))
            throw new Error('Calculator result references must be numeric.');
          return `(${value})`;
        },
      );
  }
  const args = resolveArgs(normalized.args, steps) as Arguments;
  if (spec.id === 'calculator.evaluate' && inherited.size === 1) args.currency = [...inherited][0];
  return { call: { tool: spec.id, args }, normalized };
}

// What the reply is written from: each step's outcome once, with cuts marked.
function report(
  evidence: TaskStep[],
  snapshot: TaskSnapshot,
  purposes: Map<string, string>,
): ToolResult {
  return {
    tool: 'documents',
    summary:
      evidence.map((step) => step.result!.summary).join('\n') +
      (snapshot.note ? `\n${snapshot.note}` : ''),
    // The data already holds the text of each source.
    sources: evidence
      .flatMap((step) =>
        step.result!.sources.map((source) =>
          step.result!.data === undefined ? source : { ...source, detail: '' },
        ),
      )
      .filter((source) => source.url || source.detail)
      .slice(0, 12),
    data: {
      request: snapshot.intent?.request || snapshot.goal,
      responseInstructions: snapshot.responseInstructions || [],
      results: evidence.map((step) => ({
        id: step.id,
        tool: step.tool,
        step: purposes.get(step.id) ?? null,
        summary: step.result!.summary,
        // The file itself is behind its button; its size and sources say nothing to the user.
        data: step.result?.artifact ? null : (step.result?.data ?? null),
      })),
    },
  };
}
