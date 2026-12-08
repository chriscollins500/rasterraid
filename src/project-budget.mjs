import { text } from './catalog.mjs';

export const projectBuzzLimit = 100;
const studyStages = new Set(['setup', 'scene', 'portrait', 'still-life']);

export function studyReference(value) {
  return typeof value?.id === 'string' && /^[a-f0-9]{32}$/u.test(value.id) && studyStages.has(value.stage)
    ? { id: value.id, stage: value.stage } : null;
}

export function trialLabel(value) {
  const treatment = text(value?.treatment, 180);
  return treatment && Number.isInteger(value.seed) && value.seed >= 0 && value.seed <= 2_147_483_647
    ? { treatment, seed: value.seed }
    : null;
}

export function studySpending(study, records) {
  const stages = new Map();
  for (const run of records) {
    if (run?.study?.id !== study.id || !studyStages.has(run.study.stage) || ['refused', 'not-started'].includes(run.status)) continue;
    const quote = run.retryQuote ?? run.quote;
    const reserved = quote?.reserved ?? quote?.total;
    const settled = run.receipt?.total;
    if (!Number.isSafeInteger(reserved) || reserved < 0) continue;
    const result = Number.isSafeInteger(settled) && settled >= 0 && run.receipt?.status === run.status &&
      ['succeeded', 'failed', 'canceled', 'expired'].includes(run.status) ? settled : Math.max(reserved, settled ?? 0);
    const current = stages.get(run.study.stage);
    if (current && current.operationId !== run.operationId) throw new Error('This study has more than one receipt for a stage. Check Deep Search history.');
    if (!current || result > current.total) stages.set(run.study.stage, { operationId: run.operationId, total: result,
      workflowId: run.workflowId, status: run.status });
  }
  return { stages, total: [...stages.values()].reduce((sum, stage) => sum + stage.total, 0) };
}

export async function checkStudyBudget(study, journal, quote, { signal, retryOperation } = {}) {
  if (!study) return;
  if (!journal.listHistory) throw new Error('Open your private Deep Search receipts to run a comparison study.');
  const active = await journal.read({ signal });
  const records = [active, active?.previous];
  let cursor;
  const seen = new Set();
  do {
    signal?.throwIfAborted();
    if (cursor && seen.has(cursor)) throw new Error('Civitai repeated a receipt page. Check history before confirming this study.');
    seen.add(cursor);
    const page = await journal.listHistory({ cursor, signal });
    records.push(...page.entries);
    cursor = page.cursor;
  } while (cursor);
  const { stages, total } = studySpending(study, records);
  const prior = stages.get(study.stage);
  if (prior && (prior.operationId !== retryOperation || prior.workflowId)) throw new Error('This stage already has a receipt. Open the original result in Deep Search history.');
  if (total - (prior?.total ?? 0) + quote > projectBuzzLimit) throw new Error('This estimate would put the study over 100 Buzz.');
}
