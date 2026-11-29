import { filterOptions } from './filter-options.mjs';
import { compileModelBrief } from './model-brief.mjs';

const defaultChoices = {
  bases: filterOptions.baseModels,
  types: filterOptions.modelTypes,
  formats: ['SafeTensor', 'PickleTensor', 'GGUF', 'Diffusers'],
};
const englishOpening = /^(?:find(?: me)?|show(?: me)?|search for|look for)\s+(?:an?\s+|some\s+|the\s+)?/iu;
const localizedOpening = /^(?:busca(?:r)?|encuentra|muestra|muéstrame|trouver|trouve|cherche(?:r)?|montre)\s+/iu;
const modelWord = /\b(?:lora(?:s)?|checkpoints?|models?|modelos?|modèles?|controlnets?|workflows?)\b/iu;
const guideEnd = /(?:\s*[,;]\s*(?:and\s+|y\s+|et\s+)?|\s+(?:and|with|y|con|et|avec)\s+)(?:(?:give me|show me|include|find|dame|muéstrame|montre-moi)\s+)?(?:(?:a|an|the|un|una|une)\s+)?(?:(ComfyUI|Automatic1111|A1111|Forge)\s+)?(?:(?:setup|installation|install|getting started)\s+)?(?:guides?|tutorials?|setup instructions|guías?|tutoriales?|guides? d’installation)(?:\s+(?:for|in|para|pour)\s+(ComfyUI|Automatic1111|A1111|Forge))?$/iu;
const examplesEnd = /(?:\s*[,;]\s*(?:and\s+|y\s+|et\s+)?|\s+(?:with|con|avec)\s+|\s+(?:and|y|et)\s+(?=(?:show|include|give|a|an|examples?|ejemplos?|exemples?)\b))(?:(?:show(?: me)?|include|give me|muéstrame|montre-moi)\s+)?(?:(?:a|an|some|un|una|des|the)\s+)?([\p{L}\p{N} &+'’\-]{0,72}?)\b(?:examples?|sample pictures?|ejemplos?|exemples?)(?:\s+(?:of|de)\s+([\p{L}\p{N} &+'’\-]{1,60}))?$/iu;
const inlineHeader = /^(?:(free)\s+)?(?:(SDXL(?: 1\.0)?|Stable Diffusion XL|SD 1\.5|SD 3\.5(?: Large| Medium)?|FLUX\.[12] [DS])\s+)?(.{1,160}?)\s+(LoRAs?|checkpoints?|controlnets?|models?)((?:\s+(?:without|by|in|as|with)\s+).*)?$/iu;
const stripOpening = value => value.replace(englishOpening, '').replace(localizedOpening, '').trim();
const trimClause = value => value.replace(/[\s,;.!?]+$/u, '').trim();

function modelPart(value, choices) {
  const english = englishOpening.test(value);
  const core = stripOpening(value);
  const query = english ? 'Find ' + core : value.replace(/^busca\s+/iu, 'Buscar ');
  const compiled = compileModelBrief(query, choices);
  if (compiled) return compiled;
  const inline = english && inlineHeader.exec(core);
  if (inline) {
    const [, access, base, topic, kind, suffix] = inline;
    const header = [access, base, kind].filter(Boolean).join(' ');
    const requested = compileModelBrief('Find ' + header + ' for ' + topic + (suffix ?? ''), choices);
    if (requested) return requested;
    if (access || base || suffix) return null;
    return { query: topic, filters: {} };
  }
  const subject = core.replace(/^(?:models?|modelos?|modèles?)\s+(?:for|with|para|pour)\s+/iu, '').trim();
  return { query: subject, filters: {} };
}

export function parseSearchBrief(input, choices = defaultChoices) {
  const original = typeof input === 'string' ? input.trim() : '';
  if (!original || original.length > 300 || /[\p{Cc}\p{Cf}]|:\/\/|\burn:air:/iu.test(original) ||
      !englishOpening.test(original) && !localizedOpening.test(original)) return null;
  let core = trimClause(original);
  let examples = false;
  let guide = false;
  let appearance = '';
  let tool = '';
  for (let part = 0; part < 2; part++) {
    const setup = !guide && guideEnd.exec(core);
    const sample = !examples && examplesEnd.exec(core);
    if (setup) {
      guide = true;
      tool = setup[1] ?? setup[2] ?? '';
      core = trimClause(core.slice(0, setup.index));
    } else if (sample) {
      examples = true;
      appearance = (sample[1] || sample[2] || '').trim();
      if (modelWord.test(appearance)) return null;
      core = trimClause(core.slice(0, sample.index));
    } else break;
  }
  if (!examples && !guide || !modelWord.test(core)) return null;
  const model = modelPart(core, choices);
  if (!model || !/[\p{L}\p{N}]/u.test(model.query) || model.query.length > 160 ||
      /^(?:models?|modelos?|modèles?|loras?|checkpoints?)$/iu.test(model.query)) return null;
  return {
    subject: model.query, filters: model.filters, examples, appearance, guide, tool: /^a1111$/iu.test(tool) ? 'Automatic1111' : tool,
    sources: ['models', ...(guide ? ['articles'] : []), ...(examples ? ['gallery'] : [])],
  };
}
