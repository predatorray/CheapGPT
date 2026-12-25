import type { LocalDocument, TaskCall, TaskStep } from './task-types';
import { isPublicResult, referenceUsesLocalData, taskTools } from './task-tools';
import { currencies, isGroundedQuery, numbers, urls } from './grounding';
import { requestsCurrentIp } from './ip';
import { requestsRename } from './planner';

const networkTool = (id: string) => Boolean(taskTools.find((tool) => tool.id === id)?.network);
function publicText(steps: TaskStep[]): string {
  return steps
    .filter((step) => step.status === 'done' && isPublicResult(step))
    .map((step) => JSON.stringify([step.result?.data ?? null, step.result?.sources ?? []]))
    .join('\n');
}
// The narrowed schemas already exclude what this refuses. It stays as a separate check on the
// final arguments, so that nothing private leaves the browser through a public lookup.
export function guardLookup(input: {
  // The final arguments, and the same call before its references were resolved.
  call: TaskCall;
  raw: TaskCall;
  // The current message alone, and all the user's words this task may draw on.
  request: string;
  userText: string;
  documents: LocalDocument[];
  steps: TaskStep[];
}) {
  const { call, raw, request, userText, documents, steps } = input;
  if (call.tool === 'conversation.rename' && !requestsRename(request))
    throw new Error('Renaming requires an explicit user request.');
  if (!networkTool(call.tool)) return;
  // A conversion happens locally: only the base currency reaches the rate provider.
  const { amount: _amount, ...sent } = raw.args;
  if (referenceUsesLocalData(call.tool === 'currency.convert' ? sent : raw.args, steps))
    throw new Error(
      'Local document or utility results cannot be sent to a public lookup provider.',
    );
  const allowed = `${userText}\n${publicText(steps)}`;
  const privateData =
    documents.length > 0 ||
    steps.some((step) => step.tool.startsWith('memory.') || step.tool.startsWith('javascript.'));
  if (privateData)
    for (const value of Object.values(call.args))
      if (typeof value === 'string' && !isGroundedQuery(value, allowed))
        throw new Error(
          'Public lookup arguments must come from your explicit request or earlier public results, not attached files or saved memory or sandbox output.',
        );
  if (call.tool === 'currency.convert' || call.tool === 'currency.rates') {
    const known = currencies(allowed);
    const codes =
      call.tool === 'currency.convert' ? [call.args.from, call.args.to] : [call.args.base];
    if (codes.some((code) => typeof code !== 'string' || !known.includes(code)))
      throw new Error('Supply explicit currency codes instead of guessing them.');
    const { amount } = raw.args;
    if (
      call.tool === 'currency.convert' &&
      !(amount && typeof amount === 'object' && '$ref' in amount) &&
      !numbers(userText).includes(amount as number)
    )
      throw new Error('Supply an explicit amount or a reference to a successful result.');
  }
  if (call.tool === 'ip.lookup') {
    const query = call.args.query as string;
    if (query.toLowerCase() === 'current' ? !requestsCurrentIp(request) : !allowed.includes(query))
      throw new Error(
        'An IP lookup needs an address or own-IP request explicitly supplied by you.',
      );
  }
  if (call.tool === 'website.read' && !urls(allowed).includes(call.args.query as string))
    throw new Error('Website URLs must come from your request or earlier public results.');
  if (
    call.tool === 'github.read_file' &&
    !allowed.toLowerCase().includes((call.args.repository as string).toLowerCase())
  )
    throw new Error('Repository names must come from your request or an earlier GitHub result.');
}
