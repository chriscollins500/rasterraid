import { checkWorkflowFiles } from './workspace.mjs';
import { comparisonSubjects, matchedStillPlans, readProjectSetup, setupAnalysisPlans, setupChecklistMarkdown } from './setup-study.mjs';
import { normalizeShot, shotAnalysisPlans, shotLimit, shotListMarkdown, shotSources } from './shot-list.mjs';
import { appEstimateBody, estimateAppWorkflow, LIVE_QUOTE_MAX_AGE_MS, QUOTE_SCOPE, quotePrice } from './quotes.mjs';
import { projectBuzzLimit } from './project-budget.mjs';
import { showReportExport } from './report-view.js';
import { element, quoteCard, showQuote, sourceLink } from './view.js';

const button = (label, action, style = 'chip') => {
  const control = element('button', label, style);
  control.type = 'button';
  control.addEventListener('click', action);
  return control;
};

function field(label, value, { type = 'text', max = 340, unit, step, min = 0 } = {}) {
  const input = document.createElement(type === 'textarea' ? 'textarea' : 'input');
  if (type !== 'textarea') input.type = type;
  if (type === 'number') { input.min = String(min); input.max = String(max); input.step = step ?? '0.1'; }
  else { input.maxLength = max; input.spellcheck = true; input.autocomplete = 'on'; }
  input.value = value ?? '';
  const container = element('label', label + (unit ? ' (' + unit + ')' : ''), 'project-field');
  container.append(input);
  return { container, input };
}

function candidatesFor(search) {
  const candidates = search?.result?.candidates?.filter(row => row.publiclyListed) ?? [];
  const selected = search?.picksEdited ? candidates.filter(row => search.chosen?.has(row.id)) : [];
  if (search?.result.report?.localTrace) return candidates;
  return selected.length ? selected : candidates.slice(0, 8);
}

function compileStyle(brief) {
  return brief?.subject ? [brief.subject, brief.appearance].filter(Boolean).join(', ') : '';
}

function sameViewer(before, after) {
  return Boolean(before && after && before.origin === after.origin && before.viewerUserId === after.viewerUserId &&
    before.browsingLevel === after.browsingLevel && before.connectionLost === after.connectionLost);
}

export function configureProjectTools(window, { getContext, getSearch, getProfile, canRun, onRun, openHistory }) {
  const actions = window.document.getElementById('project-tools-actions');
  const dialog = window.document.getElementById('project-tools');
  const heading = window.document.getElementById('project-tools-title');
  const close = window.document.getElementById('close-project-tools');
  const status = window.document.getElementById('project-tools-status');
  const content = window.document.getElementById('project-tools-content');
  const prices = window.document.getElementById('project-tools-prices');
  let owner;
  let pending;
  let expiry;
  let from;
  let sheet;
  let sourceBoard;
  let exported;
  const clipEvidence = new Map();

  function cancelPrice() {
    pending?.abort();
    pending = undefined;
    clearTimeout(expiry);
    prices.replaceChildren();
  }

  function isCurrent(binding, target) {
    return dialog.open && sameViewer(binding, getContext()) && (!target || getSearch() === target);
  }

  function display(title, target) {
    cancelPrice();
    heading.textContent = title;
    status.textContent = '';
    content.replaceChildren();
    owner = getContext();
    from = target;
    if (!dialog.open) dialog.showModal();
    heading.focus({ preventScroll: true });
  }

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!dialog.open) cancelPrice(); });

  async function quotePlans(plans, { study = false } = {}) {
    cancelPrice();
    const binding = owner;
    const target = from;
    if (!isCurrent(binding, target)) return;
    if (!binding.hosted || binding.connectionLost) {
      status.textContent = 'Open RasterRaid inside Civitai for live prices.';
      return;
    }
    if (!binding.signedIn) {
      status.textContent = 'Sign in to Civitai for live prices.';
      binding.requestSignIn?.();
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const { signal } = controller;
    status.textContent = 'Checking live prices. Quotes use 0 Buzz.';
    try {
      const current = getContext();
      const authorized = current.scopes.includes(QUOTE_SCOPE) ? current : await current.requestQuoteAccess(AbortSignal.any([signal, AbortSignal.timeout(35000)]));
      if (!authorized?.token) throw new Error('Civitai has not enabled quote access in this session.');
      signal.throwIfAborted();
      if (!isCurrent(binding, target)) return;
      const startedAt = Date.now();
      const bodies = plans.map(appEstimateBody);
      const batch = bodies.length > 1 ? await authorized.requestQuoteBatch?.(bodies, signal) : null;
      const values = batch ?? [];
      if (!batch) for (const body of bodies) {
        signal.throwIfAborted();
        const quote = await estimateAppWorkflow(binding.origin, authorized.token, body, fetch, signal);
        values.push(quotePrice(quote));
      }
      if (signal.aborted || !isCurrent(binding, target)) return;
      const precise = values.length === plans.length && values.every(price => price && price.authorFee !== null);
      const sum = precise ? values.reduce((total, price) => total + price.total, 0) : null;
      const reserved = precise ? values.reduce((total, price) => total + (price.reserved ?? price.total), 0) : null;
      const studyAllowed = precise && reserved <= projectBuzzLimit && !values.some(price => price.overBudget);
      status.textContent = study && precise ? 'Total for these stages · ' + sum + ' Buzz including author fees.'
        : 'Live Civitai estimates · 0 Buzz used.';
      if (study) {
        if (reserved > sum) status.textContent += ' Civitai may reserve ' + reserved + ' Buzz across these stages.';
        if (!precise) status.textContent += ' The study needs an itemized quote for every stage.';
        else if (reserved > projectBuzzLimit) status.textContent += ' This would exceed the 100 Buzz study limit.';
        else if (!studyAllowed) status.textContent += ' At least one stage is above Civitai’s limit.';
      }
      const views = plans.map((plan, index) => {
        const view = quoteCard(plan, binding);
        showQuote(view, values[index]);
        const price = values[index];
        const allowed = study ? studyAllowed : Boolean(price && !price.overBudget && price.authorFee !== null &&
          (price.reserved ?? price.total) <= projectBuzzLimit);
        if (allowed && canRun()) {
          const run = button('Review run', () => {
            if (!isCurrent(binding, target) || Date.now() >= startedAt + LIVE_QUOTE_MAX_AGE_MS) return;
            dialog.close();
            onRun(plan);
          });
          run.setAttribute('aria-label', 'Review ' + plan.title);
          view.card.append(run);
        }
        return view.card;
      });
      prices.replaceChildren(...views);
      expiry = setTimeout(() => {
        prices.replaceChildren();
        status.textContent = 'These estimates expired. Get fresh prices to continue.';
      }, Math.max(0, startedAt + LIVE_QUOTE_MAX_AGE_MS - Date.now()));
    } catch (error) {
      if (!signal.aborted && isCurrent(binding, target)) status.textContent = error.status === 429 ?
        'Civitai asked the app to pause. Try again after its cooldown.' : 'Civitai could not price these options. Try getting quotes again.';
    } finally {
      if (pending === controller) pending = undefined;
    }
  }

  function setupContents({ setup, style, target, profile, audit }) {
    display('Make it work on my setup', target);
    const summary = element('p', [setup.runtime === 'comfyui' ? 'ComfyUI' : 'Civitai', setup.family || 'Model family needs checking'].join(' · '), 'project-summary');
    const models = element('ul', null, 'project-parts');
    for (const part of setup.parts) {
      const row = element('li');
      row.append(sourceLink(part.link, part.title, owner), element('p', [part.type, part.family, part.file?.name ?? 'File hash unavailable',
        part.access === 'free' ? 'Free download' : part.access === 'unknown' ? 'Download terms need checking' : 'Check download terms on Civitai',
        setup.family && part.family !== setup.family ? 'Family differs from your setup' : null].filter(Boolean).join(' · ')));
      if (part.file) {
        const detail = element('details');
        detail.append(element('summary', 'File identity'), element('p', 'Version ' + part.versionId + ' · File ' + part.file.id),
          element('code', part.file.sha256));
        row.append(detail);
      }
      models.append(row);
    }
    content.append(summary);
    if (!setup.family && setup.families.length > 1) {
      const families = element('select');
      families.setAttribute('aria-label', 'Model family for this checklist');
      for (const family of setup.families) families.append(new Option(family, family));
      const familyActions = element('div', null, 'project-actions');
      familyActions.append(families, button('Check this model family', () =>
        void openSetup({ target, audit, profile: { ...profile, baseModel: families.value } })));
      content.append(element('p', 'Your results use different model families. Choose a family to check which parts fit.'), familyActions);
    }
    if (setup.inputs.length) {
      const requirements = element('ul', null, 'project-parts');
      for (const input of setup.inputs) {
        const row = element('li');
        row.append(element('strong', input.role + ' · ' + input.label), element('p', input.status));
        if (input.resolved) row.append(sourceLink(input.resolved.link, input.resolved.title, owner));
        if (input.leads.length) {
          const leads = element('details');
          leads.append(element('summary', 'Possible matches'), ...input.leads.map(part => {
            const line = element('p');
            line.append(sourceLink(part.link, part.title, owner), ' · ' + part.family);
            return line;
          }));
          row.append(leads);
        }
        requirements.append(row);
      }
      content.append(element('h3', 'Workflow requirements'), requirements);
    }
    if (setup.parts.length) content.append(element('h3', 'Catalog parts'), models);
    else content.append(element('p', 'Choose a model or verify a workflow file to build the setup.'));
    if (setup.guides.length) {
      const guideList = element('ul', null, 'project-parts');
      for (const guide of setup.guides) {
        const row = element('li');
        row.append(sourceLink(guide.link, guide.title, owner));
        guideList.append(row);
      }
      content.append(element('h3', 'Setup guides'), guideList);
    }
    if (setup.examples.length) {
      const examples = element('details');
      examples.append(element('summary', 'What the example pictures prove'));
      for (const item of setup.examples) {
        const sample = item.evidence?.sampled;
        examples.append(element('p', item.model.title + ' · ' + (sample ? sample.examples + ' sampled · ' + sample.settings + ' with settings · ' +
          sample.recorded + ' recorded exact uses · ' + sample.accounts + ' uploader accounts' : 'Examples unavailable')));
        if (item.evidence?.selected.length) {
          const gallery = element('ul', null, 'project-examples');
          gallery.append(...item.evidence.selected.map((picture, index) => {
            const row = element('li');
            const caption = picture.recorded ? 'Version recorded' : 'Listing example';
            const link = sourceLink(picture.link, caption, owner);
            const image = element('img');
            image.alt = 'Published example ' + (index + 1);
            image.loading = 'lazy';
            image.referrerPolicy = 'no-referrer';
            image.src = picture.preview;
            link.prepend(image);
            row.append(link);
            return row;
          }));
          examples.append(gallery);
        }
      }
      content.append(examples);
    }
    if (setup.unverified) content.append(element('p', setup.unverified + ' recorded references need checking.', 'quote-note'));
    content.append(element('p', 'Check the runtime, required nodes and local files before trying the setup.', 'quote-note'));
    if (setup.partial) status.textContent = 'Some sources were unavailable. The checklist shows the evidence that arrived.';
    const controls = element('div', null, 'project-actions');
    controls.append(button('Copy setup checklist', () => { exported = showReportExport(setupChecklistMarkdown(setup), {
      title: 'Copy setup checklist', label: 'Setup checklist in Markdown',
    }); }));
    const plans = setupAnalysisPlans(setup);
    if (plans.length) controls.append(button('Get setup analysis quotes', () => void quotePlans(plans), 'primary'));
    if (setup.renderable) controls.append(button('Compare under the same conditions', () => comparisonContents(sheet)));
    content.append(controls);
  }

  function comparisonContents(current) {
    const { setup, style, target } = current;
    display('Compare under the same conditions', target);
    content.append(element('p', 'Compare the base checkpoint and two LoRAs with two matched seeds for each prompt.'));
    const versions = element('ul', null, 'project-parts');
    for (const part of [setup.checkpoint, ...setup.loras.slice(0, 2)]) {
      const row = element('li');
      row.append(sourceLink(part.link, part.title, owner));
      versions.append(row);
    }
    const styleControl = field('Shared look', current.comparison?.style ?? style, { max: 120 });
    const prompts = comparisonSubjects.map((item, index) => field(item.label + ' prompt', current.comparison?.prompts[index] ?? item.prompt));
    const inputs = element('div', null, 'project-fields');
    inputs.append(styleControl.container, ...prompts.map(item => item.container));
    let revision = 0;
    const quote = button('Quote the comparison', async () => {
      const binding = owner;
      const inputRevision = ++revision;
      const request = { prompts: prompts.map(item => item.input.value), style: styleControl.input.value };
      if (request.prompts.some(item => !item.trim())) {
        status.textContent = 'Enter all three prompts to quote the comparison.';
        return;
      }
      current.comparison = request;
      const pinned = [setup.checkpoint, ...setup.loras.slice(0, 2)].map(part => [part.versionId, part.file.sha256]);
      const key = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([pinned, request])));
      if (!isCurrent(binding, target) || !quote.isConnected || inputRevision !== revision) return;
      const id = [...new Uint8Array(key).slice(0, 16)].map(value => value.toString(16).padStart(2, '0')).join('');
      const grids = matchedStillPlans(setup, id, request);
      const audit = setupAnalysisPlans(setup).at(-1);
      const plans = audit ? [...grids, { ...audit, study: { id, stage: 'setup' } }] : grids;
      void quotePlans(plans, { study: true });
    }, 'primary');
    inputs.addEventListener('input', () => { revision++; cancelPrice(); status.textContent = ''; });
    const controls = element('div', null, 'project-actions');
    controls.append(quote, button('Back to setup', () => setupContents(current)));
    if (canRun()) controls.append(button('View past runs', () => { dialog.close(); openHistory(); }));
    content.append(versions, element('p', '18 stills · 1024 × 1024 · Seeds 481 and 932 · 100 Buzz estimate limit', 'quote-note'),
      inputs, element('p', 'Civitai receives these prompts when it prices and renders the trials.', 'quote-note'), controls);
  }

  async function openSetup({ profile, audit = [], target = getSearch() } = {}) {
    const binding = getContext();
    if (!binding || target && target.phase !== 'complete') return;
    display('Make it work on my setup', target);
    const controller = new AbortController();
    pending = controller;
    const { signal } = controller;
    status.textContent = 'Checking files, model family and published examples…';
    try {
      const levels = target?.result.report?.brief;
      const activeProfile = profile ?? getProfile();
      const searchFamily = target?.filters?.baseModel;
      const fromProfile = activeProfile?.baseModel || typeof searchFamily !== 'string' ? activeProfile : { ...activeProfile, baseModel: searchFamily };
      const marked = [...audit];
      if (fromProfile?.assets?.length && !marked.length && profile) {
        const checked = await checkWorkflowFiles(binding, fromProfile, { signal });
        marked.push(...checked.rows);
      }
      const setup = await readProjectSetup(binding, { profile: fromProfile, brief: levels, audit: marked, trace: target?.result.report?.localTrace,
        candidates: candidatesFor(target) }, { signal });
      if (signal.aborted || !isCurrent(binding, target)) return;
      sheet = { setup, style: compileStyle(levels), target, profile: fromProfile, audit: marked };
      setupContents(sheet);
    } catch (error) {
      if (!signal.aborted && isCurrent(binding, target)) status.textContent = error.status === 429 ?
        'Civitai asked the app to pause. Try the setup check after its cooldown.' : 'Could not finish the setup check. Try it again.';
    } finally {
      if (pending === controller) pending = undefined;
    }
  }

  function openShots(target) {
    const sources = shotSources(target);
    if (!sources.length) return;
    if (sourceBoard?.target !== target) {
      sourceBoard = { target, rows: [{ source: sources[0], sourceAt: '' }], selected: 0 };
    }
    const board = sourceBoard;
    display('Build a sourced shot list', target);
    content.append(element('p', 'Choose public clips, set source cues and plan your edit. Quote analysis for one clip at a time.'));
    const select = element('select');
    select.setAttribute('aria-label', 'Video to add');
    for (const source of sources) select.append(new Option(source.title, String(source.id)));
    const list = element('div', null, 'project-shot-list');
    const add = button('Add a shot', () => {
      const source = sources.find(item => String(item.id) === select.value);
      if (!source || board.rows.length >= shotLimit) return;
      board.selected = board.rows.length;
      board.rows.push({ source, sourceAt: '' });
      draw();
    });
    const toolbar = element('div', null, 'project-actions');
    toolbar.append(select, add);
    content.append(toolbar, list);
    const footer = element('div', null, 'project-actions');
    const exportShots = button('Copy shot list', () => { exported = showReportExport(shotListMarkdown(board.rows.map(row => normalizeShot(row, row.source)), [...clipEvidence.values()]), {
      title: 'Copy sourced shot list', label: 'Editable shot list in Markdown',
    }); });
    const quote = button('Get clip evidence quotes', () => {
      const row = board.rows[board.selected];
      if (!row) return;
      const shot = normalizeShot(row, row.source);
      if (String(row.sourceAt).trim() && shot.sourceAt === null) {
        cancelPrice();
        status.textContent = 'Choose a cue within the first four minutes and before the clip ends, or clear the cue to review the whole clip.';
        return;
      }
      void quotePlans(shotAnalysisPlans(shot));
    }, 'primary');
    footer.append(exportShots, quote);
    content.append(footer);

    function draw() {
      cancelPrice();
      status.textContent = '';
      list.replaceChildren();
      add.disabled = board.rows.length >= shotLimit;
      quote.disabled = exportShots.disabled = !board.rows.length;
      board.rows.forEach((row, index) => {
        const group = element('fieldset', null, 'project-shot');
        group.append(element('legend', 'Shot ' + (index + 1)));
        const choice = element('label', 'Select for clip evidence', 'project-choice');
        const radio = element('input');
        radio.type = 'radio'; radio.name = 'project-shot-selected'; radio.checked = index === board.selected;
        radio.addEventListener('change', () => { board.selected = index; cancelPrice(); status.textContent = ''; });
        choice.prepend(radio);
        group.append(choice, sourceLink(row.source.link, row.source.title, owner));
        if (row.source.preview) {
          const preview = element('img');
          preview.alt = 'Published video poster';
          preview.loading = 'lazy';
          preview.referrerPolicy = 'no-referrer';
          preview.src = row.source.preview;
          group.append(preview);
        }
        const title = field('Shot name', row.title ?? row.source.title, { max: 110 });
        const sourceAt = field('Source cue', row.sourceAt, { type: 'number', unit: 'seconds', max: 239.9 });
        const length = field('Edit duration', row.length, { type: 'number', unit: 'seconds', max: 299.9, min: 0.1 });
        const notes = field('Editor notes', row.notes, { type: 'textarea', max: 650 });
        const fields = [title, sourceAt, length, notes];
        if (row.duration) sourceAt.input.max = String(Math.max(0, Math.min(239.9, Math.floor((row.duration - 0.01) * 10) / 10)));
        fields.forEach(({ input, container }, i) => {
          input.addEventListener('input', () => {
            row[['title', 'sourceAt', 'length', 'notes'][i]] = input.value;
            if (i === 1) { cancelPrice(); status.textContent = ''; }
          });
          group.append(container);
        });
        const controls = element('div', null, 'project-actions');
        const player = element('video');
        player.controls = true;
        player.preload = 'metadata';
        player.hidden = true;
        player.setAttribute('aria-label', 'Source clip for shot ' + (index + 1));
        const seekToCue = () => {
          const cue = normalizeShot(row, row.source).sourceAt;
          if (cue === null) {
            status.textContent = 'Enter a source cue before previewing it.';
            sourceAt.input.focus();
            return;
          }
          player.pause();
          player.currentTime = cue;
        };
        const useCue = button('Use playhead as source cue', () => {
          if (player.currentTime >= 240 || player.currentTime >= player.duration) {
            status.textContent = 'Choose a point in the first four minutes before the clip ends.';
            return;
          }
          sourceAt.input.value = String(Math.floor(player.currentTime * 10) / 10);
          sourceAt.input.dispatchEvent(new Event('input'));
          sourceAt.input.focus();
        });
        useCue.hidden = true;
        player.addEventListener('loadedmetadata', () => {
          if (!Number.isFinite(player.duration) || player.duration <= 0) return;
          row.duration = player.duration;
          sourceAt.input.max = String(Math.max(0, Math.min(239.9, Math.floor((row.duration - 0.01) * 10) / 10)));
          useCue.hidden = false;
        });
        player.addEventListener('error', () => { status.textContent = 'The clip could not play here. Open the Civitai source to find a cue.'; });
        const previewClip = button('Preview clip', () => {
          if (player.hidden) {
            player.hidden = false;
            player.src = row.source.stream;
            player.focus();
          }
        });
        const previewCue = button('Preview source cue', () => {
          if (!sourceAt.input.value.trim() || normalizeShot(row, row.source).sourceAt === null) {
            status.textContent = 'Enter a source cue within the clip.';
            sourceAt.input.focus();
            return;
          }
          if (player.hidden) previewClip.click();
          if (player.readyState >= 1) seekToCue();
          else player.addEventListener('loadedmetadata', seekToCue, { once: true });
        });
        group.append(player);
        controls.append(previewClip, previewCue, useCue);
        for (const [offset, label] of [[-1, 'Move earlier'], [1, 'Move later']]) {
          const reorder = button(label, () => {
            const selected = board.rows[board.selected];
            [board.rows[index], board.rows[index + offset]] = [board.rows[index + offset], board.rows[index]];
            board.selected = board.rows.indexOf(selected);
            draw();
            list.children[index + offset]?.querySelector('input')?.focus();
          });
          reorder.disabled = !board.rows[index + offset];
          reorder.setAttribute('aria-label', label + ' for shot ' + (index + 1));
          controls.append(reorder);
        }
        const remove = button('Remove shot', () => {
          board.rows.splice(index, 1);
          board.selected = Math.min(board.selected - Number(board.selected > index), board.rows.length - 1);
          draw();
          (list.children[index] ?? list.lastElementChild)?.querySelector('input')?.focus();
        });
        remove.setAttribute('aria-label', 'Remove shot ' + (index + 1));
        controls.append(remove);
        group.append(controls);
        list.append(group);
      });
    }
    draw();
  }

  return {
    show(search) {
      actions.replaceChildren();
      if (search?.phase === 'complete' && !search.result.library && (candidatesFor(search).length || search.result.report?.localTrace)) {
        const setup = button('Make it work on my setup', () => void openSetup({ target: search }));
        setup.setAttribute('aria-haspopup', 'dialog');
        actions.append(setup);
      }
      if (shotSources(search).length) {
        const shots = button('Build a sourced shot list', () => openShots(search));
        shots.setAttribute('aria-haspopup', 'dialog');
        actions.append(shots);
      }
      actions.hidden = !actions.childElementCount;
    },
    openSetup,
    bind(context) {
      if (owner && (!sameViewer(owner, context) || owner.scopes?.includes(QUOTE_SCOPE) && !context.scopes?.includes(QUOTE_SCOPE))) {
        cancelPrice();
        sheet = sourceBoard = owner = from = undefined;
        clipEvidence.clear();
        exported?.close();
        exported = undefined;
        if (dialog.open) dialog.close();
        content.replaceChildren();
      }
    },
    collect(run, snapshot) {
      if (!run?.shot || !snapshot || snapshot.restricted || !sourceBoard?.rows.some(item => item.source.link === run.shot.link)) return;
      for (const step of snapshot.steps) if (step.status === 'succeeded' && step.lines.length) {
        const label = step.name === 'shot_audio' ? 'Music and speech estimates' : step.name === 'shot_words' ? 'Whole-clip transcript' :
          step.purpose ?? 'Civitai source analysis';
        const seconds = step.seconds;
        clipEvidence.set([run.shot.link, step.name, seconds].join('#'), { link: run.shot.link, seconds, label, lines: step.lines });
      }
      while (clipEvidence.size > 60) clipEvidence.delete(clipEvidence.keys().next().value);
    },
  };
}
