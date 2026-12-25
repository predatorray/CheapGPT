import { expect, type Page } from '@playwright/test';

// Contract tests only: explicit queued model decisions, never a simulated Nano-quality check.
export async function model(
  page: Page,
  actions: unknown[],
  final = 'Answer from completed results.',
  stall = false,
) {
  await page.addInitScript(
    ({ actions, final, stall }) => {
      interface Action {
        action: string;
        tool: string;
        args?: Record<string, unknown>;
        message?: string;
        mode?: string;
        request?: string;
        steps?: { do: string; tool: string }[];
      }
      const calls = { plans: [] as string[], replies: [] as unknown[], creates: 0 };
      Object.assign(window, { taskTestCalls: calls });
      const script = actions as Action[];
      // The scripted actions of the current message; "finish" ends each one.
      let queue: Action[] = [];
      let planned = '';
      const plan = (goal: string) => {
        if (queue[0]?.action === 'plan') {
          const { mode, steps } = queue.shift()!;
          return { mode: mode || 'independent', steps };
        }
        const intent = queue[0]?.action === 'intent' ? queue.shift() : undefined;
        const request = intent?.request || goal;
        const wanted = queue.filter((item) => item.action === 'call');
        const question = queue.find((item) => item.action === 'clarify');
        const cut = wanted.some((item) => item.tool.startsWith('file.'))
          ? request.search(/\b(?:and\s+)?(?:export|download)\b/i)
          : -1;
        const work = wanted.filter((item) => !item.tool.startsWith('file.') || cut <= 0);
        const parts = (cut > 0 ? request.slice(0, cut) : request)
          .split(/\s*,\s*(?:and\s+|then\s+)*|\s+then\s+/i)
          .filter(Boolean);
        if (parts.length > work.length)
          parts.splice(
            Math.max(0, work.length - 1),
            parts.length,
            parts.slice(Math.max(0, work.length - 1)).join(', '),
          );
        let position = 0;
        const steps = wanted.map((item) => ({
          do: (work.includes(item) ? parts[position++] : request.slice(cut)) || request,
          tool: item.tool,
        }));
        return {
          mode:
            intent?.mode || (/"p\d+/.test(JSON.stringify(queue)) ? 'use_results' : 'independent'),
          steps: question
            ? [{ do: question.message, tool: 'ask_user' }]
            : steps.length
              ? steps
              : [{ do: request, tool: 'reply' }],
        };
      };
      const session = () => ({
        clone: async () => session(),
        destroy: () => {},
        prompt: async (input: string) => {
          calls.plans.push(input);
          if (input.startsWith('Plan how to handle')) {
            const end = script.findIndex((item) => item.action === 'finish');
            queue = script.splice(0, end < 0 ? script.length : end + 1);
            queue = queue.filter((item) => item.action !== 'finish');
            const { mode, steps } = plan(JSON.parse(input.split('\nMessage: ').at(-1)!));
            planned = JSON.stringify(
              input.includes('First choose "mode"') ? { mode, steps } : { steps },
            );
            return planned;
          }
          if (input.startsWith('That plan has a problem')) return planned;
          if (input.startsWith('Extract these fields')) {
            const at = queue.findIndex((item) => item.action === 'extraction');
            return JSON.stringify(queue.splice(at, 1)[0].args);
          }
          // Steps with only one possible set of arguments never ask the model.
          const tool = input.match(/^Tool: ([\w.]+)\. /m)?.[1];
          while (tool && queue[0] && queue[0].tool !== tool) queue.shift();
          return JSON.stringify(queue.shift()?.args ?? {});
        },
        promptStreaming: async function* (input: unknown) {
          calls.replies.push(input);
          if (stall) await new Promise(() => {});
          yield final;
        },
      });
      Object.defineProperty(window, 'LanguageModel', {
        configurable: true,
        value: {
          availability: async () => 'available',
          create: async () => {
            calls.creates++;
            return session();
          },
        },
      });
    },
    { actions, final, stall },
  );
}
export async function noModel(page: Page) {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'LanguageModel', { value: undefined, configurable: true }),
  );
}
export async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Message CheapGPT' }).fill(text);
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
}
export async function calls(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          taskTestCalls: { plans: string[]; replies: unknown[]; creates: number };
        }
      ).taskTestCalls,
  );
}
export const call = (tool: string, args: object) => ({ action: 'call', tool, args });
export const finish = { action: 'finish' };
export async function attach(page: Page, name: string, text: string) {
  await page
    .getByLabel('Attach local files')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
}
