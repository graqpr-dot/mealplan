import {
  getRecipes, getRecipe, getProducts, getProduct, getCategories, getCategory,
  addProduct, addRecipe, updateRecipe, deleteRecipe,
  getDishes, getDish, addDish, updateDish,
  getPlanPositions, getCurrentWeek, setCurrentWeek,
  slugify, uniqueSlug,
} from './storage.js';
import { calcDishNutrition } from './dishes.js';
import { toast, openModal, closeModal, escapeHtml } from './ui.js';

const DISH_TYPES = ['завтрак', 'обед', 'ужин', 'сладкое', 'перекус'];
const UNITS = ['г', 'кг', 'мл', 'л', 'шт'];
const UNIT_RE_SRC = 'килограмм[а-я]*|кг|грамм[а-я]*|гр|г|миллилитр[а-я]*|мл|литр[а-я]*|л|штук[а-я]*|шт\\.?|ст\\.?\\s*л\\.?|ч\\.?\\s*л\\.?|щепотк[а-я]*';

let uiState = { search: '', type: '', onlyFromPlan: false };

// ============ Утилиты единиц ============

function stepForUnit(unit) {
  if (unit === 'шт') return 1;
  if (unit === 'кг' || unit === 'л') return 0.1;
  if (unit === 'г' || unit === 'мл') return 10;
  return 1;
}

// ============ Парсер ингредиентов ============

function parseIngredientLine(line) {
  const raw = line.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('по вкусу')) {
    return { raw, name: raw.replace(/по\s+вкусу/i, '').trim(), qty: null, unit: '' };
  }

  const re = new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_RE_SRC})?`, 'i');
  const m = raw.match(re);
  let qty = null;
  let unit = '';
  let usedStr = '';

  if (m) {
    qty = parseFloat(m[1].replace(',', '.'));
    usedStr = m[0];
    const u = (m[2] || '').toLowerCase();
    if (u) {
      if (u.startsWith('кг') || u.startsWith('килограм')) unit = 'кг';
      else if (u.startsWith('гр') || u.startsWith('грам') || u === 'г') unit = 'г';
      else if (u.startsWith('мл') || u.startsWith('миллилитр')) unit = 'мл';
      else if (u.startsWith('л') || u.startsWith('литр')) unit = 'л';
      else if (u.startsWith('шт') || u.startsWith('штук')) unit = 'шт';
      else if (u.startsWith('ст')) { unit = 'г'; qty *= 15; }
      else if (u.startsWith('ч')) { unit = 'г'; qty *= 5; }
      else if (u.startsWith('щепотк')) { unit = 'г'; qty *= 1; }
    }
  }

  let name = raw.replace(usedStr, '').replace(/\s+/g, ' ').trim();
  name = name.replace(/^[-—:,•*\d.)\s]+|[-—:,•*\s]+$/g, '').trim();

  return { raw, name, qty, unit };
}

function parseIngredientsText(text) {
  if (!text) return [];
  return text.split(/[,;\n]+/).map(parseIngredientLine).filter(Boolean);
}

function formatNum(v) {
  const r = Math.round(v * 100) / 100;
  return String(r).replace('.', ',');
}

function scaleIngText(ingText, multiplier) {
  if (!ingText) return '';
  if (multiplier === 1) return ingText;
  const parsed = parseIngredientsText(ingText);
  if (!parsed.length) return ingText;
  return parsed.map(p => {
    if (p.qty != null && p.qty > 0 && p.unit) {
      return `${p.name} ${formatNum(p.qty * multiplier)} ${p.unit}`;
    }
    if (p.qty != null && p.qty > 0 && !p.unit) {
      return `${p.name} ${formatNum(p.qty * multiplier)}`;
    }
    return p.raw;
  }).join(', ');
}

function findProductByName(name) {
  const n = (name || '').toLowerCase().trim();
  if (!n) return null;
  const products = getProducts();

  let matches = products.filter(p =>
    p.name.toLowerCase() === n ||
    (p.aliases || []).some(a => a.toLowerCase() === n)
  );
  if (matches.length === 1) return matches[0];

  matches = products.filter(p =>
    p.name.toLowerCase().includes(n) ||
    n.includes(p.name.toLowerCase()) ||
    (p.aliases || []).some(a => {
      const al = a.toLowerCase();
      return al.includes(n) || n.includes(al);
    })
  );
  if (matches.length > 0) {
    const score = p => Math.max(p.name.length, ...(p.aliases || []).map(x => x.length));
    matches.sort((a, b) => score(b) - score(a));
    return matches[0];
  }
  return null;
}

function normalizeUnit(unit, product) {
  if (['г', 'кг', 'мл', 'л', 'шт'].includes(unit)) return unit;
  if (product?.unit === 'шт') return 'шт';
  return 'г';
}

function findDishByRecipe(recipeSlug) {
  return getDishes().find(d => d.recipeSlug === recipeSlug);
}

function normStr(s) {
  return (s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

// ============ Связь рецепта с планом ============

function getRecipePlanStats(recipe, week) {
  const positions = getPlanPositions(week).filter(p => p.enabled !== false);
  let totalServings = 0;
  const days = new Set();
  const details = [];

  positions.forEach(pos => {
    const dish = getDish(pos.dishSlug);
    if (!dish) return;
    const matches =
      dish.recipeSlug === recipe.slug ||
      dish.slug === recipe.slug ||
      normStr(dish.name) === normStr(recipe.name);
    if (!matches) return;

    totalServings += pos.servings;
    days.add(pos.day);
    details.push(`${pos.day} (${pos.meal}) — ${pos.servings} порц.`);
  });

  return { totalServings, daysCount: days.size, details };
}

function getPlanRecipeStatsMap(week) {
  const map = {};
  const allRecipes = getRecipes();
  allRecipes.forEach(r => {
    const stats = getRecipePlanStats(r, week);
    if (stats.totalServings > 0) map[r.slug] = stats;
  });
  return map;
}

// ============ Разбор полного текста рецепта ============

function guessType(text) {
  const t = (text || '').toLowerCase();
  if (/(завтрак|каша|овсян|сырник|омлет|блин|творог)/.test(t)) return 'завтрак';
  if (/(суп|борщ|щи|солянк|рассольник)/.test(t)) return 'обед';
  if (/(салат|перекус)/.test(t)) return 'перекус';
  if (/(десерт|сладк|торт|печень|запеканк|панкейк|шарлотк|кекс)/.test(t)) return 'сладкое';
  if (/(ужин|запеч|котлет|плов|гуляш|жарк)/.test(t)) return 'ужин';
  return 'обед';
}

function parseRecipeText(rawText) {
  const lines = (rawText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;

  let name = lines[0].replace(/^рецепт[:\s-]+/i, '').trim();
  if (name.length > 90) name = name.slice(0, 87) + '…';

  let baseServings = 2;
  let time = '';
  const allText = lines.join('\n');

  const servMatch = allText.match(/на\s+(\d+(?:[.,]\d+)?)\s*порц/i)
    || allText.match(/(\d+(?:[.,]\d+)?)\s*порц/i);
  if (servMatch) {
    const n = parseFloat(servMatch[1].replace(',', '.'));
    if (n > 0 && n <= 50) baseServings = n;
  }

  const timeMatch = allText.match(/(\d+)\s*(мин|минут[ы]?|ч|час[а]?)/i);
  if (timeMatch) {
    time = timeMatch[0].trim();
  }

  const ingredientLines = [];
  const instructionLines = [];
  let section = 'unknown'; // 'ingredients' | 'instructions' | 'unknown'
  let startedInstructions = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const lower = line.toLowerCase();

    if (/^(ингредиенты|состав|продукты)[:\s]*$/i.test(line) ||
        lower.startsWith('ингредиенты:') || lower.startsWith('состав:')) {
      section = 'ingredients';
      const rest = line.replace(/^(ингредиенты|состав|продукты)[:\s]*/i, '').trim();
      if (rest) ingredientLines.push(rest);
      continue;
    }

    if (/^(приготовление|способ приготовления|инструкция|шаги)[:\s]*$/i.test(line) ||
        lower.startsWith('приготовление:') || lower.startsWith('способ приготовления:')) {
      section = 'instructions';
      startedInstructions = true;
      const rest = line.replace(/^(приготовление|способ приготовления|инструкция|шаги)[:\s]*/i, '').trim();
      if (rest) instructionLines.push(rest);
      continue;
    }

    if (startedInstructions || section === 'instructions') {
      instructionLines.push(line);
      continue;
    }

    const looksLikeIngredient =
      new RegExp(`(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_RE_SRC})`, 'i').test(line) ||
      /по\s+вкусу/i.test(line);

    if (section === 'ingredients' || looksLikeIngredient) {
      if (looksLikeIngredient) {
        ingredientLines.push(line);
        section = 'ingredients';
      } else if (section === 'ingredients') {
        // строка внутри блока ингредиентов без цифр — всё равно добавляем (например, «соль»)
        if (line.length < 60) ingredientLines.push(line);
        else { section = 'instructions'; instructionLines.push(line); }
      }
      continue;
    }

    // Строка с порциями/временем в шапке — пропускаем
    if (/на\s+\d+\s*порц/i.test(line) || /^\d+\s*(мин|час)/i.test(line)) {
      continue;
    }

    // Остальное считаем инструкцией
    instructionLines.push(line);
  }

  const ingText = ingredientLines
    .map(l => l.replace(/^[-—•*\d.)\s]+/, '').trim())
    .filter(Boolean)
    .join(', ');

  const instructions = instructionLines
    .map(l => l.replace(/^[-—•*\d.)\s]+/, '').trim())
    .filter(Boolean)
    .join('\n');

  return {
    name,
    type: guessType(name + ' ' + instructions),
    time,
    baseServings,
    ingText,
    instructions,
  };
}

// ============ Вкладка ============

export function renderRecipesTab(container) {
  const week = getCurrentWeek();

  container.innerHTML = `
    <div class="toolbar">
      <input type="search" id="rec-search" class="search"
             placeholder="Поиск по названию…" value="${escapeHtml(uiState.search)}">
      <select id="rec-type" class="select">
        <option value="">Все типы</option>
        ${DISH_TYPES.map(t =>
          `<option value="${t}" ${uiState.type === t ? 'selected' : ''}>${t}</option>`
        ).join('')}
      </select>
      <button class="btn" id="rec-import-text">+ Из текста</button>
      <button class="btn btn-primary" id="rec-add">+ Рецепт</button>
    </div>
    <div class="toolbar" style="margin-top:-8px;align-items:center;flex-wrap:wrap;gap:10px">
      <div style="display:flex;gap:6px;align-items:center">
        <button class="btn btn-ghost" id="rec-week-prev">←</button>
        <span id="rec-week-label" class="muted">Нед. ${week}</span>
        <button class="btn btn-ghost" id="rec-week-next">→</button>
      </div>
      <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer">
        <input type="checkbox" id="rec-only-plan" ${uiState.onlyFromPlan ? 'checked' : ''}>
        Только из плана
      </label>
      <span id="rec-plan-info" class="muted" style="font-size:12px"></span>
    </div>
    <div id="rec-list" class="list"></div>
  `;

  container.querySelector('#rec-search').addEventListener('input', e => {
    uiState.search = e.target.value; renderRecipeList();
  });
  container.querySelector('#rec-type').addEventListener('change', e => {
    uiState.type = e.target.value; renderRecipeList();
  });
  container.querySelector('#rec-add').addEventListener('click', () => openRecipeForm(null));
  container.querySelector('#rec-import-text').addEventListener('click', () => openTextImportModal());

  container.querySelector('#rec-week-prev').addEventListener('click', () => {
    const w = getCurrentWeek();
    if (w > 1) { setCurrentWeek(w - 1); renderRecipesTab(container); }
  });
  container.querySelector('#rec-week-next').addEventListener('click', () => {
    setCurrentWeek(getCurrentWeek() + 1); renderRecipesTab(container);
  });
  container.querySelector('#rec-only-plan').addEventListener('change', e => {
    uiState.onlyFromPlan = e.target.checked;
    renderRecipeList();
  });

  renderRecipeList();
}

function renderRecipeList() {
  const listEl = document.getElementById('rec-list');
  if (!listEl) return;

  const week = getCurrentWeek();
  const statsMap = getPlanRecipeStatsMap(week);
  const planRecipeSlugs = new Set(Object.keys(statsMap));

  const infoEl = document.getElementById('rec-plan-info');
  if (infoEl) {
    infoEl.textContent = `В плане на нед. ${week}: рецептов ${planRecipeSlugs.size}`;
  }

  const q = uiState.search.trim().toLowerCase();
  let items = getRecipes().slice();

  if (uiState.type) items = items.filter(r => r.type === uiState.type);
  if (q) items = items.filter(r => r.name.toLowerCase().includes(q));
  if (uiState.onlyFromPlan) items = items.filter(r => planRecipeSlugs.has(r.slug));

  items.sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  if (items.length === 0) {
    if (uiState.onlyFromPlan) {
      listEl.innerHTML = `<div class="empty">В плане на неделю ${week} нет рецептов.<br><span class="muted">Добавьте блюда на вкладке «План» или снимите галочку «Только из плана».</span></div>`;
    } else {
      listEl.innerHTML = `<div class="empty">Рецептов нет</div>`;
    }
    return;
  }

  listEl.innerHTML = items.map(r => {
    const stat = statsMap[r.slug];
    const inPlan = !!stat;
    const imported = !!findDishByRecipe(r.slug);
    const badges = [];
    if (inPlan) badges.push(`<span class="badge" style="background:#dcfce7;color:#166534">в плане · ${stat.totalServings} порц.</span>`);
    if (imported) badges.push('<span class="badge" style="background:#e0f2fe;color:#0369a1">в блюдах</span>');
    if (r.source === 'manual') badges.push('<span class="badge">моё</span>');

    return `
      <div class="card-row" data-slug="${r.slug}">
        <div class="card-row-main">
          <div class="card-row-title">${escapeHtml(r.name)}</div>
          <div class="card-row-sub">${escapeHtml(r.type || '')}${r.time ? ' · ' + escapeHtml(r.time) : ''} · рецепт на ${r.baseServings || 1} порц.</div>
        </div>
        <div class="card-row-badges">${badges.join('')}</div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card-row').forEach(el => {
    el.addEventListener('click', () => openRecipeView(el.dataset.slug));
  });
}

export function openRecipeBySlug(slug) {
  openRecipeView(slug);
}

// ============ Импорт из текста ============

function openTextImportModal() {
  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="muted" style="font-size:13px">
      Вставьте текст рецепта: первая строка — название, далее ингредиенты с количеством и единицами, затем приготовление.
    </div>
    <div class="form-row">
      <label>Текст рецепта</label>
      <textarea id="ti-text" class="input" rows="12" placeholder="Куриный суп с лапшой
На 4 порции, 40 минут

Ингредиенты:
- куриные бёдра 400 г
- картофель 3 шт
- морковь 1 шт
- лук 1 шт
- вермишель 100 г
- соль по вкусу

Приготовление:
Залить курицу водой, варить 20 минут..."></textarea>
    </div>
  `;

  openModal({
    title: 'Импорт рецепта из текста',
    content,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: closeModal },
      { label: 'Разобрать', className: 'btn-primary', onClick: () => {
          const raw = content.querySelector('#ti-text').value.trim();
          if (!raw) { toast('Вставьте текст рецепта', 'error'); return; }

          const parsed = parseRecipeText(raw);
          if (!parsed || !parsed.name) {
            toast('Не удалось разобрать текст', 'error');
            return;
          }

          closeModal();
          openRecipeForm(null, parsed);
        }
      },
    ],
  });
}

// ============ Карточка рецепта ============

function openRecipeView(slug) {
  const recipe = getRecipe(slug);
  if (!recipe) { toast('Рецепт не найден', 'error'); return; }

  const week = getCurrentWeek();
  const stats = getRecipePlanStats(recipe, week);
  const base = recipe.baseServings || 1;
  const hasPlan = stats.totalServings > 0;
  const multiplier = hasPlan ? stats.totalServings / base : 1;

  const onePortionText = scaleIngText(recipe.ingText, 1 / base);
  const scaledText = hasPlan
    ? scaleIngText(recipe.ingText, multiplier)
    : (recipe.ingText || '—');

  const importedDish = findDishByRecipe(recipe.slug);
  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="muted" style="font-size:13px">
      ${escapeHtml(recipe.type || '')}${recipe.time ? ' · ' + escapeHtml(recipe.time) : ''} · рецепт на ${base} порц.
    </div>

    ${hasPlan ? `
      <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:8px 10px;font-size:13px">
        <div><b>В плане на неделю ${week}:</b> ${stats.daysCount} дн. · всего ${stats.totalServings} порц.${
          multiplier !== 1 ? ` <span class="muted">(пересчёт ×${formatNum(multiplier)} от рецепта)</span>` : ''
        }</div>
        <div class="muted" style="font-size:11px;margin-top:3px">${escapeHtml(stats.details.join('; '))}</div>
      </div>
    ` : `
      <div class="muted" style="font-size:12px">В плане на неделю ${week} этого блюда нет — показан исходный рецепт на ${base} порц.</div>
    `}

    <div class="form-section-title">Ингредиенты на 1 порцию</div>
    <div style="white-space:pre-wrap;font-size:14px">${escapeHtml(onePortionText || '—')}</div>

    ${hasPlan ? `
      <div class="form-section-title">Ингредиенты на ${stats.totalServings} порц. (по плану)</div>
      <div style="white-space:pre-wrap;font-size:14px">${escapeHtml(scaledText)}</div>
    ` : `
      <div class="form-section-title">Ингредиенты на ${base} порц. (рецепт)</div>
      <div style="white-space:pre-wrap;font-size:14px">${escapeHtml(recipe.ingText || '—')}</div>
    `}

    <div class="form-section-title">Приготовление</div>
    <div style="white-space:pre-wrap;font-size:14px">${escapeHtml(recipe.instructions || '—')}</div>

    ${importedDish ? `<div class="muted" style="color:var(--success)">Уже импортирован в блюдо: «${escapeHtml(importedDish.name)}»</div>` : ''}
  `;

  const actions = [
    { label: 'Закрыть', className: 'btn-ghost', onClick: closeModal },
  ];
  if (!importedDish) {
    actions.push({
      label: 'Импортировать в блюда',
      className: 'btn-primary',
      onClick: () => {
        closeModal();
        openImportModal(recipe);
      },
    });
  }

  const modal = openModal({
    title: recipe.name,
    content,
    actions,
  });

  if (recipe.source === 'manual') {
    const footer = modal.querySelector('.modal-footer');
    const editBtn = document.createElement('button');
    editBtn.className = 'btn';
    editBtn.textContent = 'Редактировать';
    editBtn.onclick = () => { closeModal(); openRecipeForm(recipe.slug); };
    const delBtn = document.createElement('button');
    delBtn.className = 'btn btn-danger';
    delBtn.textContent = 'Удалить';
    delBtn.onclick = () => {
      if (confirm('Удалить рецепт «' + recipe.name + '»?')) {
        deleteRecipe(slug);
        toast('Удалено', 'success');
        closeModal();
        renderRecipeList();
      }
    };
    footer.prepend(editBtn, delBtn);
  }
}

// ============ Форма рецепта ============

function openRecipeForm(slug, preset = null) {
  const isNew = !slug;
  const r = isNew
    ? {
        slug: '',
        name: preset?.name || '',
        type: preset?.type || 'обед',
        time: preset?.time || '',
        baseServings: preset?.baseServings || 2,
        ingText: preset?.ingText || '',
        instructions: preset?.instructions || '',
      }
    : { ...getRecipe(slug) };

  if (!r || (!isNew && !r.slug)) { toast('Рецепт не найден', 'error'); return; }

  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="form-row">
      <label>Название</label>
      <input id="r-name" class="input" value="${escapeHtml(r.name)}">
    </div>
    <div class="form-grid">
      <div class="form-row">
        <label>Тип</label>
        <select id="r-type" class="select">
          ${DISH_TYPES.map(t => `<option value="${t}" ${r.type === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select>
      </div>
      <div class="form-row">
        <label>Время</label>
        <input id="r-time" class="input" value="${escapeHtml(r.time || '')}" placeholder="например, 40 мин">
      </div>
      <div class="form-row">
        <label>Порций в рецепте</label>
        <input id="r-base" class="input" type="number" min="1" step="1" value="${r.baseServings || 1}">
      </div>
    </div>
    <div class="form-row">
      <label>Ингредиенты (через запятую или с новой строки)</label>
      <textarea id="r-ing" class="input" rows="3" placeholder="курица 300 г, гречка 160 г, морковь 80 г">${escapeHtml(r.ingText || '')}</textarea>
    </div>
    <div class="form-row">
      <label>Инструкция</label>
      <textarea id="r-instr" class="input" rows="4">${escapeHtml(r.instructions || '')}</textarea>
    </div>
  `;

  openModal({
    title: isNew ? 'Новый рецепт' : 'Рецепт',
    content,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: closeModal },
      { label: 'Сохранить', className: 'btn-primary', onClick: () => {
          const name = content.querySelector('#r-name').value.trim();
          const type = content.querySelector('#r-type').value;
          const time = content.querySelector('#r-time').value.trim();
          const baseServings = parseFloat(content.querySelector('#r-base').value) || 1;
          const ingText = content.querySelector('#r-ing').value.trim();
          const instructions = content.querySelector('#r-instr').value.trim();

          if (!name) { toast('Укажите название', 'error'); return; }
          if (!ingText) { toast('Добавьте ингредиенты', 'error'); return; }

          if (isNew) {
            const existing = getRecipes().map(x => x.slug);
            addRecipe({
              slug: uniqueSlug(slugify(name), existing),
              name, type, time, baseServings, ingText, instructions,
              source: 'manual',
            });
            toast('Рецепт добавлен', 'success');
          } else {
            updateRecipe(slug, { name, type, time, baseServings, ingText, instructions });
            toast('Сохранено', 'success');
          }
          closeModal();
          renderRecipeList();
        } },
    ],
  });
}

// ============ Импорт рецепта в блюдо ============

function openImportModal(recipe) {
  const baseServings = recipe.baseServings || 1;
  const parsed = parseIngredientsText(recipe.ingText || '');

  if (parsed.length === 0) {
    toast('В рецепте нет ингредиентов для разбора', 'error');
    return;
  }

  let rows = parsed.map(p => {
    const prod = findProductByName(p.name);
    const qty1 = p.qty != null ? Math.round((p.qty / baseServings) * 100) / 100 : null;
    return {
      raw: p.raw,
      name: p.name,
      productSlug: prod?.slug || '',
      qty: qty1,
      unit: normalizeUnit(p.unit, prod),
    };
  });

  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="muted" style="font-size:13px">
      Рецепт на ${baseServings} порц. Количества ниже пересчитаны на 1 порцию (так хранится блюдо в базе).
    </div>
    <div id="imp-rows"></div>
    <button type="button" class="btn" id="imp-add-row">+ Добавить строку</button>
    <div class="form-section-title">Питательность на 1 порцию (предпросмотр)</div>
    <div id="imp-preview" class="muted"></div>
  `;

  openModal({
    title: 'Импорт: ' + recipe.name,
    content,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: closeModal },
      { label: 'Сохранить как блюдо', className: 'btn-primary', onClick: saveImport },
    ],
  });

  function productOptions(selected) {
    const products = getProducts().slice().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const cats = getCategories().slice().sort((a, b) => a.order - b.order);
    let html = `<option value="">— не выбран —</option>`;
    cats.forEach(c => {
      const list = products.filter(p => p.category === c.slug);
      if (!list.length) return;
      html += `<optgroup label="${escapeHtml(c.name)}">` +
        list.map(p => `<option value="${p.slug}" ${selected === p.slug ? 'selected' : ''}>${escapeHtml(p.name)}</option>`).join('') +
        `</optgroup>`;
    });
    return html;
  }

  function renderRows() {
    const box = content.querySelector('#imp-rows');
    box.innerHTML = rows.map((r, idx) => `
      <div class="import-row" data-idx="${idx}">
        <div class="muted" style="font-size:11px">${escapeHtml(r.raw)}</div>
        <div style="display:flex;gap:6px;align-items:center;margin-top:4px">
          <select class="imp-product select" style="flex:2;min-width:120px">
            ${productOptions(r.productSlug)}
          </select>
          <input class="imp-qty input" type="number" step="${stepForUnit(r.unit)}" min="0"
                 style="flex:1;min-width:70px" value="${r.qty ?? ''}">
          <select class="imp-unit select" style="flex:1;min-width:65px">
            ${UNITS.map(u => `<option value="${u}" ${r.unit === u ? 'selected' : ''}>${u}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-ghost imp-remove" title="Удалить">×</button>
        </div>
        ${!r.productSlug ? `<button type="button" class="btn btn-ghost imp-create" style="padding:4px 8px;font-size:12px;margin-top:4px">+ Создать продукт «${escapeHtml(r.name || 'без названия')}»</button>` : ''}
      </div>
    `).join('');

    box.querySelectorAll('.import-row').forEach(rowEl => {
      const idx = +rowEl.dataset.idx;
      rowEl.querySelector('.imp-product').addEventListener('change', e => {
        rows[idx].productSlug = e.target.value;
        const prod = getProduct(e.target.value);
        if (prod) {
          if (prod.unit === 'шт') rows[idx].unit = 'шт';
          else if (['мл', 'л'].includes(prod.unit) && !['мл', 'л'].includes(rows[idx].unit)) rows[idx].unit = 'мл';
          else if (prod.unit === 'кг' && rows[idx].unit === '') rows[idx].unit = 'г';
        }
        renderRows();
        renderPreview();
      });
      rowEl.querySelector('.imp-qty').addEventListener('input', e => {
        rows[idx].qty = e.target.value === '' ? null : parseFloat(e.target.value);
        renderPreview();
      });
      rowEl.querySelector('.imp-unit').addEventListener('change', e => {
        rows[idx].unit = e.target.value;
        rowEl.querySelector('.imp-qty').step = stepForUnit(e.target.value);
        renderPreview();
      });
      rowEl.querySelector('.imp-remove').addEventListener('click', () => {
        rows.splice(idx, 1);
        renderRows();
        renderPreview();
      });
      const createBtn = rowEl.querySelector('.imp-create');
      if (createBtn) {
        createBtn.addEventListener('click', () => {
          const name = (rows[idx].name || '').trim() || 'Новый продукт';
          const existingSlugs = getProducts().map(p => p.slug);
          const unitBase = rows[idx].unit === 'шт' ? 'шт' : (['мл', 'л'].includes(rows[idx].unit) ? 'л' : 'кг');
          const newProd = {
            slug: uniqueSlug(slugify(name), existingSlugs),
            name,
            category: 'other',
            unit: unitBase,
            price: null,
            perishable: false,
            aliases: [name.toLowerCase()],
            kcal100: null, protein100: null, fat100: null, carbs100: null,
            pieceWeight: null,
            note: '',
            atHome: false,
            source: 'imported',
          };
          addProduct(newProd);
          rows[idx].productSlug = newProd.slug;
          if (unitBase === 'шт') rows[idx].unit = 'шт';
          toast('Продукт «' + name + '» создан', 'success');
          renderRows();
          renderPreview();
        });
      }
    });
  }

  function currentIngredients() {
    return rows
      .filter(r => r.productSlug && r.qty > 0 && UNITS.includes(r.unit))
      .map(r => ({ product: r.productSlug, qty: r.qty, unit: r.unit }));
  }

  function renderPreview() {
    const box = content.querySelector('#imp-preview');
    const ing = currentIngredients();
    const calc = calcDishNutrition({ ingredients: ing });

    let html = '';
    if (calc.kcal != null) html += `≈ ${calc.kcal} ккал`;
    else html += '—';
    const m = [];
    if (calc.protein != null) m.push(`Б ${calc.protein}`);
    if (calc.fat != null) m.push(`Ж ${calc.fat}`);
    if (calc.carbs != null) m.push(`У ${calc.carbs}`);
    if (m.length) html += ` · ${m.join(' · ')}`;

    if (calc.missing.length) {
      const uniq = [...new Set(calc.missing)];
      html += `<div style="color:var(--warn);margin-top:4px">Не хватает: ${escapeHtml(uniq.join('; '))}</div>`;
    }
    box.innerHTML = html;
  }

  function saveImport() {
    const ingredients = currentIngredients();

    if (ingredients.length === 0) {
      toast('Добавьте хотя бы один ингредиент с продуктом и количеством', 'error');
      return;
    }
    for (let i = 0; i < rows.length; i++) {
      if (!rows[i].productSlug) { toast('Выберите продукт для «' + (rows[i].name || rows[i].raw) + '»', 'error'); return; }
      if (!(rows[i].qty > 0)) { toast('Укажите количество для «' + (rows[i].name || rows[i].raw) + '»', 'error'); return; }
    }

    const merged = {};
    ingredients.forEach(ing => {
      const key = ing.product + '|' + ing.unit;
      if (!merged[key]) merged[key] = { ...ing };
      else merged[key].qty += ing.qty;
    });
    const finalIngredients = Object.values(merged).map(x => ({
      product: x.product,
      qty: Math.round(x.qty * 100) / 100,
      unit: x.unit,
    }));

    const existing = findDishByRecipe(recipe.slug);
    let action = 'create';
    if (existing) {
      const ok = confirm(`Блюдо «${existing.name}» уже импортировано.\nОК — обновить его, Отмена — создать новое блюдо.`);
      action = ok ? 'update' : 'create';
    }

    const baseDish = {
      name: recipe.name,
      type: recipe.type || 'обед',
      baseServings: recipe.baseServings || 1,
      ingredients: finalIngredients,
      recipeSlug: recipe.slug,
      source: 'imported-from-recipe',
    };

    if (action === 'update' && existing) {
      updateDish(existing.slug, baseDish);
      toast('Блюдо обновлено', 'success');
    } else {
      const existingSlugs = getDishes().map(d => d.slug);
      const slug = uniqueSlug(slugify(recipe.slug || recipe.name), existingSlugs);
      addDish({
        slug,
        ...baseDish,
        useManualKcal: false,
        useManualMacros: false,
        manualKcal: null,
        manualProtein: null,
        manualFat: null,
        manualCarbs: null,
        manualNote: '',
      });
      toast('Блюдо создано', 'success');
    }

    closeModal();
  }

  content.querySelector('#imp-add-row').addEventListener('click', () => {
    const first = getProducts()[0];
    rows.push({
      raw: '', name: '',
      productSlug: first?.slug || '',
      qty: 100,
      unit: first?.unit === 'шт' ? 'шт' : 'г',
    });
    renderRows();
    renderPreview();
  });

  renderRows();
  renderPreview();
}