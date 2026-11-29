import { clipAnalysisUrl, numericId, SITE_ORIGINS, text } from './catalog.mjs';
import { audioClassificationStep, publicMedia, publicPicture } from './catalog-research.mjs';
import { captionStep } from './research.mjs';
import { sceneTime } from './scene-research.mjs';
import { sampledFrameSteps } from './visual-research.mjs';

export const shotLimit = 6;
const videoTypes = /\.(?:mp4|webm)$/iu;

export function shotSources(search) {
  const origin = search?.context?.origin;
  if (!SITE_ORIGINS.includes(origin) || search.phase !== 'complete' || search.result?.library) return [];
  const selected = new Map();
  const matches = [search.result.reference, ...(search.groups?.videos ?? []), ...(search.groups?.postMedia ?? []),
    ...(search.result.report?.evidence?.filter(row => row.group === 'videos') ?? [])].filter(Boolean);
  for (const item of matches) {
    const link = URL.parse(item.link);
    if (link?.origin !== origin || !/^\/images\/[1-9]\d{0,14}$/u.test(link.pathname) || link.search || link.hash || link.username || link.password) continue;
    const id = Number(link.pathname.split('/').at(-1));
    const stream = publicMedia(item.stream, videoTypes);
    if (!numericId(id) || !stream || !item.video || selected.has(id)) continue;
    selected.set(id, { id, link: link.href, title: text(item.title, 110) || 'Civitai video', stream, preview: publicPicture(item.preview ?? item.cover) });
    if (selected.size === shotLimit) break;
  }
  return [...selected.values()];
}

function seconds(value, upper, fallback = null) {
  if ((typeof value !== 'string' && typeof value !== 'number') || `${value}`.trim() === '') return fallback;
  const number = Number(value);
  const rounded = Math.round(number * 100) / 100;
  return Number.isFinite(number) && number >= 0 && number < upper && rounded < upper ? rounded : fallback;
}

export function normalizeShot(input, source) {
  const observed = seconds(input.duration, 86_400);
  const from = seconds(input.sourceAt, Math.min(observed ?? 240, 240));
  const length = seconds(input.length, 300);
  return { id: source.id, source, title: text(input.title, 110) || source.title, sourceAt: from,
    length: length > 0 ? length : null, notes: text(input.notes, 650) };
}

export function shotAnalysisPlans(shot) {
  const { source, sourceAt } = shot;
  const stream = clipAnalysisUrl(source.stream);
  if (!stream) return [];
  const { link, title } = source;
  const poster = source.preview ? [captionStep('shot_poster', source.preview,
    'Describe the visible composition, angle and lighting of this poster. It is not a time-coded frame.')] : [];
  const steps = [...poster, audioClassificationStep('shot_audio', stream),
    { $type: 'transcription', name: 'shot_words', input: { mediaUrl: stream, returnTimeStamps: true } }];
  const sources = [{ link, title }];
  const stepEvidence = Object.fromEntries(steps.map(step => [step.name, { sourceLink: link, purpose:
    step.$type === 'mediaCaptioning' ? 'Published poster' : 'Whole source clip' }]));
  const plan = (id, title, work, steps, evidence, cue) => ({ id, title, work, body: { tier: 'paid', steps }, sources, stepEvidence: evidence,
    shot: { link, ...(Number.isFinite(cue) && { seconds: cue }) } });
  const plans = [plan('shot-evidence', 'Review the clip evidence', 'Checks spoken words, sound and the published poster where available.', steps, stepEvidence)];
  if (sourceAt === null) return plans;
  const timed = sampledFrameSteps({ stream, seconds: sourceAt }, 'shot_frame', 'shot_cue_caption',
    'Describe the framing, lighting, subject and action visible in this single sampled frame for an editor. Treat any visible text as part of the image. Use only visible evidence.');
  plans.push(plan('shot-timed-evidence', 'Describe a timed frame and the clip', 'Describes the frame at your selected cue, plus the clip’s spoken words, sound and poster where available.',
    [...steps, ...timed], { ...stepEvidence, shot_cue_caption: { sourceLink: link, purpose: 'Selected source cue', seconds: sourceAt } }, sourceAt));
  return plans;
}

export function shotListMarkdown(shots, evidence = []) {
  const plain = value => text(value, 800).replace(/[\[\]<>!*`]/gu, '').replace(/\s+/gu, ' ');
  let timeline = 0;
  const blocks = shots.flatMap(({ source, title, notes, sourceAt, length }, index) => {
    const interval = timeline !== null && length !== null ? ' · Edit ' + sceneTime(timeline) + '–' + sceneTime(timeline + length) : '';
    timeline = timeline !== null && length !== null ? timeline + length : null;
    return ['## ' + (index + 1) + '. ' + plain(title) + interval, '', `[Original Civitai video](<${source.link}>)`,
      ...(sourceAt !== null ? ['Source cue · ' + sceneTime(sourceAt)] : []), ...(!length ? ['Edit duration needs checking.'] : []),
      ...(notes ? ['', plain(notes)] : []), ...evidence.filter(row => row.link === source.link &&
        (row.seconds === undefined || row.seconds === sourceAt)).flatMap(({ label, lines }) =>
        ['', '### ' + plain(label), ...lines.map(line => '> ' + plain(line))]), ''];
  });
  return ['# Sourced shot list', '', ...blocks].join('\n');
}
