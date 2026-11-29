import { SITE_ORIGINS } from './catalog.mjs';

const reuseMs = 120_000;
const sourceLimit = 32;
const libraryScopes = new Set(['ownedModels', 'vault', 'saved', 'downloads', 'creations', 'notifications', 'messages']);
const unavailableGallery = new Set(['gallery-unavailable', 'tag-unavailable', 'source-unavailable']);

function transient(status) {
  return status == null || status === 408 || status === 429 || status >= 500 && status <= 599 ||
    ['timeout', 'unavailable', 'partial', 'format'].includes(status);
}

export function catalogSearchFailure(result) {
  if (result.library || result.serviceCatalog?.missing) return null;
  const failures = result.flows?.flatMap(flow => flow.status === 200 || flow.missing ? [] : [flow.status]) ?? [];
  if (unavailableGallery.has(result.gallery?.status)) failures.push(result.gallery.failureStatus);
  if (result.gallery?.incomplete || result.gallery?.throttled || result.serviceCatalog?.partial ||
      ['incomplete', 'unavailable'].includes(result.hashStatus) || ['unavailable', 'partial'].includes(result.quickCatalog?.status) ||
      failures.some(transient)) return 'retryable';
  return failures.length ? 'unavailable' : null;
}

export function reportSourceFailure(result, status) {
  if (!result) return transient(status) ? 'retryable' : 'unavailable';
  if (result.library) return 'unavailable';
  return catalogSearchFailure(result) ?? (result.gallery?.partial || result.flows?.some(flow => flow.status === 404) ? 'unavailable' : null);
}

function viewKey(context) {
  if (!context || context.connectionLost || !SITE_ORIGINS.includes(context.origin) ||
      !Number.isInteger(context.browsingLevel)) return null;
  return JSON.stringify([context.origin, Boolean(context.hosted), Boolean(context.token), Boolean(context.signedIn),
    context.viewerUserId, context.browsingLevel, context.storageMode, [...(context.scopes ?? [])].sort()]);
}

const ordered = record => Object.keys(record).sort().map(key => [key, record[key]]);

export function createReportRecovery(context, filters, preferences, { now = () => Date.now() } = {}) {
  const owner = viewKey(context);
  if (!owner || filters.scope !== 'report' || ['portfolio', 'publicWork'].includes(filters.reportType) || filters.upgradePair ||
      filters.reportSources?.some(scope => libraryScopes.has(scope))) return null;
  const plan = structuredClone(filters);
  const profile = structuredClone(preferences);
  const saved = new Map();
  let generation = 0;
  let discarded = false;
  const matches = viewer => !discarded && viewKey(viewer) === owner;

  return {
    filters: plan,
    preferences: profile,
    matches,
    discard() { discarded = true; saved.clear(); },
    begin({ discoverSource, recordedSource, retryScope }) {
      const attempt = ++generation;
      const reused = new Set();
      let retryable = false;

      async function read(kind, viewer, args, options, request) {
        const { signal, fetcher, ...settings } = options;
        signal?.throwIfAborted();
        const eligible = matches(viewer) && !args.some(record => libraryScopes.has(record.scope));
        if (!eligible) return request();
        const key = JSON.stringify([kind, ...args.map(ordered), ordered(settings)]);
        const previous = saved.get(key);
        const age = previous && now() - previous.checkedAt;
        const leaveSource = kind === 'brief' && retryScope && args[0].scope !== retryScope;
        if (previous && previous.attempt < attempt && (leaveSource || !previous.failure && age >= 0 && age < reuseMs)) {
          reused.add(key);
          retryable ||= previous.failure === 'retryable';
          if (previous.error) throw Object.assign(new Error('This source was unavailable during the previous check.'), { status: previous.status });
          return structuredClone(previous.result);
        }
        function remember(entry) {
          if (!matches(viewer) || generation !== attempt) return;
          saved.delete(key);
          if (saved.size >= sourceLimit) saved.delete(saved.keys().next().value);
          saved.set(key, { ...entry, checkedAt: now(), attempt });
        }
        let result;
        try {
          result = await request();
        } catch (error) {
          signal?.throwIfAborted();
          if (transient(error?.status)) retryable = true;
          if (kind === 'brief') remember({ error: true, status: error?.status, failure: reportSourceFailure(null, error?.status) });
          throw error;
        }
        signal?.throwIfAborted();
        const failure = reportSourceFailure(result);
        if (failure === 'retryable') retryable = true;
        if ((!failure || kind === 'brief') && !result.ownerStatus) remember({ result: structuredClone(result), failure });
        return result;
      }

      return {
        get reused() { return reused.size; },
        get retryable() { return retryable; },
        discoverSource: (viewer, filters, options) =>
          read('search', viewer, [filters], options, () => discoverSource(viewer, filters, options)),
        recordedSource: (viewer, records, filters, options) =>
          read('versions', viewer, [records, filters], options, () => recordedSource(viewer, records, filters, options)),
        briefSource: (viewer, identity, options, request) => read('brief', viewer, [identity], options, request),
      };
    },
  };
}
