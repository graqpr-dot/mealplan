import {
  getDishes, getDish, getProducts, getProduct, getCategories,
  addDish, updateDish, deleteDish, slugify, uniqueSlug,
} from './storage.js';
import { toast, openModal, closeModal, escapeHtml } from './ui.js';

let uiState = { search: '', type: '' };

const DISH_TYPES = ['завтрак', 'обед', 'ужин', 'сладкое', 'перекус'];
const UNITS = ['г', 'кг', 'мл', 'л', 'шт'];
function stepForUnit(unit) {
  if (unit === 'шт') return 1;
  if (unit === 'кг' || unit === 'л') return 0.1;
  if (unit === 'г' || unit === 'мл') return 10;
  return 1;
}

// ============ Расчёт питательности ============

function toGrams(qty, unit, product) {
  if (qty == null || isNaN(qty)) return null;
  switch (unit) {
    case 'г': return qty;
    case 'кг': return qty * 1000;
    case 'мл': return qty; // MVP: 1 мл ≈ 1 г
    case 'л': return qty * 1000;
    case 'шт':
      if (product?.pieceWeight == null) return null;
      return qty * product.pieceWeight;
    default: return null;
  }
}

export function calcDishNutrition(dish) {
  const missing = [];
  let kcal = 0, protein = 0, fat = 0, carbs = 0;
  let completeKcal = true, completeMacros = true;

  (dish.ingredients || []).forEach(ing => {
    const product = getProduct(ing.product);
    if (!product) {
      missing.push(`продукт «${ing.product}» не найден`);
      completeKcal = false; completeMacros = false;
      return;
    }
    const grams = toGrams(ing.qty, ing.unit, product);
    if (grams == null) {
      missing.push(`«${product.name}» — не переводится в граммы`);
      completeKcal = false; completeMacros = false;
      return;
    }
    if (product.kcal100 != null) kcal += grams * product.kcal100 / 100;
    else { completeKcal = false; missing.push(`«${product.name}» — нет ккал`); }

    const hasMacros =
      product.protein100 != null && product.fat100 != null && product.carbs100 != null;
    if (hasMacros) {
      protein += grams * product.protein100 / 100;
      fat     += grams * product.fat100 / 100;
      carbs   += grams * product.carbs100 / 100;
    } else {
      completeMacros = false;
      missing.push(`«${product.name}» — нет БЖУ`);
    }
  });

  return {
    kcal: completeKcal ? Math.round(kcal / 10) * 10 : null,
    protein: completeMacros ? Math.round(protein) : null,
    fat: completeMacros ? Math.round(fat) : null,
    carbs: completeMacros ? Math.round(carbs) : null,
    completeKcal,
    completeMacros,
    missing,
  };
}

export function formatNutrition(dish) {
  const calc = calcDishNutrition(dish);

  const useKcal = dish.useManualKcal && dish.manualKcal != null;
  const useMacros = dish.useManualMacros &&
    (dish.manualProtein != null || dish.manualFat != null || dish.manualCarbs != null);

  const kcal = useKcal ? dish.manualKcal : calc.kcal;
  const protein = useMacros ? dish.manualProtein : calc.protein;
  const fat = useMacros ? dish.manualFat : calc.fat;
  const carbs = useMacros ? dish.manualCarbs : calc.carbs;

  const parts = [];
  parts.push(kcal != null ? `≈ ${kcal} ккал` : '—');
  const macros = [];
  if (protein != null) macros.push(`Б ${protein}`);
  if (fat != null) macros.push(`Ж ${fat}`);
  if (carbs != null) macros.push(`У ${carbs}`);
  if (macros.length) parts.push(macros.join(' · '));

  let tag;
  if (useKcal || useMacros) tag = 'вручную';
  else if (!calc.completeKcal && !calc.completeMacros) tag = 'неполные данные';
  else tag = 'расчёт';

  return { text: parts.join(' · '), tag, calc, useKcal, useMacros };
}

// ============ Вкладка ============

export function renderDishesTab(container) {
  container.innerHTML = `
    <div class="toolbar">
      <input type="search" id="dish-search" class="search"
             placeholder="Поиск по названию…" value="${escapeHtml(uiState.search)}">
      <select id="dish-type" class="select">
        <option value="">Все типы</option>
        ${DISH_TYPES.map(t =>
          `<option value="${t}" ${uiState.type===t?'selected':''}>${t}</option>`
        ).join('')}
      </select>
      <button class="btn btn-primary" id="dish-add">+ Блюдо</button>
    </div>
    <div id="dish-list" class="list"></div>
  `;
  container.querySelector('#dish-search').addEventListener('input', e => {
    uiState.search = e.target.value; renderDishList();
  });
  container.querySelector('#dish-type').addEventListener('change', e => {
    uiState.type = e.target.value; renderDishList();
  });
  container.querySelector('#dish-add').addEventListener('click', () => openDishForm(null));
  renderDishList();
}

function renderDishList() {
  const listEl = document.getElementById('dish-list');
  if (!listEl) return;

  const q = uiState.search.trim().toLowerCase();
  let items = getDishes().slice();
  if (uiState.type) items = items.filter(d => d.type === uiState.type);
  if (q) items = items.filter(d => d.name.toLowerCase().includes(q));
  items.sort((a, b) => a.name.localeCompare(b.name, 'ru'));

  if (items.length === 0) {
    listEl.innerHTML = `<div class="empty">Ничего не найдено</div>`;
    return;
  }

  listEl.innerHTML = items.map(d => {
    const n = formatNutrition(d);
    const tagClass = n.tag === 'неполные данные' ? 'badge-warn' : 'badge';
    const recipeBadge = d.recipeSlug
      ? '<span class="badge" style="background:#e0f2fe;color:#0369a1">из рецепта</span>'
      : '';
    return `
      <div class="card-row" data-slug="${d.slug}">
        <div class="card-row-main">
          <div class="card-row-title">${escapeHtml(d.name)}</div>
          <div class="card-row-sub">${escapeHtml(d.type)} · ${escapeHtml(n.text)}</div>
        </div>
        <div class="card-row-badges">
          ${recipeBadge}
          <span class="${tagClass}">${n.tag}</span>
        </div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card-row').forEach(el => {
    el.addEventListener('click', () => openDishForm(el.dataset.slug));
  });
}

// ============ Форма блюда ============

function openDishForm(slug) {
  const isNew = !slug;
  const dish = isNew
    ? {
        slug: '', name: '', type: 'обед', baseServings: 1, ingredients: [],
        useManualKcal: false, useManualMacros: false,
        manualKcal: null, manualProtein: null, manualFat: null, manualCarbs: null,
        manualNote: '',
      }
    : JSON.parse(JSON.stringify(getDish(slug)));

  if (!dish || (!isNew && !dish.slug)) {
    toast('Блюдо не найдено', 'error'); return;
  }

  // рабочая копия ингредиентов
    // рабочая копия ингредиентов
  let ingredients = dish.ingredients.map(i => ({ ...i }));
  let lastBase = dish.baseServings || 1;

  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="form-row">
      <label>Название</label>
      <input id="d-name" class="input" value="${escapeHtml(dish.name)}">
    </div>
    <div class="form-grid">
      <div class="form-row">
        <label>Тип</label>
        <select id="d-type" class="select">
          ${DISH_TYPES.map(t =>
            `<option value="${t}" ${dish.type===t?'selected':''}>${t}</option>`
          ).join('')}
        </select>
      </div>
      <div class="form-row">
        <label>Исходное число порций</label>
        <input id="d-base" class="input" type="number" step="1" min="1"
         value="${dish.baseServings ?? 1}">
      <div class="muted" style="font-size:12px">Состав уже на 1 порцию. Поле справочное — пригодится при импорте рецепта.</div>
</div>
    </div>

    <div class="form-section-title">Состав на 1 порцию</div>
    <div id="ing-list" class="form"></div>
    <button type="button" class="btn" id="ing-add">+ Ингредиент</button>

    <div class="form-section-title">Питательность на 1 порцию</div>
    <div id="nut-block"></div>
    <label style="display:flex;align-items:center;gap:8px;margin-top:8px">
      <input type="checkbox" id="d-manual-toggle" ${dish.useManualKcal||dish.useManualMacros?'checked':''}>
      <span>Уточнить вручную</span>
    </label>
    <div id="manual-block" style="${dish.useManualKcal||dish.useManualMacros?'':'display:none'}">
      <div class="form-grid">
        <div class="form-row">
          <label>Ккал</label>
          <input id="d-mkcal" class="input" type="number" step="10" value="${dish.manualKcal ?? ''}">
        </div>
        <div class="form-row">
          <label>Белки</label>
          <input id="d-mprotein" class="input" type="number" step="1" value="${dish.manualProtein ?? ''}">
        </div>
        <div class="form-row">
          <label>Жиры</label>
          <input id="d-mfat" class="input" type="number" step="1" value="${dish.manualFat ?? ''}">
        </div>
        <div class="form-row">
          <label>Углеводы</label>
          <input id="d-mcarbs" class="input" type="number" step="1" value="${dish.manualCarbs ?? ''}">
        </div>
      </div>
      <div class="form-row">
        <label>Комментарий</label>
        <input id="d-mnote" class="input" value="${escapeHtml(dish.manualNote||'')}">
      </div>
    </div>
  `;

  const modal = openModal({
    title: isNew ? 'Новое блюдо' : 'Блюдо',
    content,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: closeModal },
      { label: 'Сохранить', className: 'btn-primary', onClick: save },
    ],
  });
    // Пересчёт ингредиентов при изменении baseServings
  const baseInput = content.querySelector('#d-base');
  if (baseInput) {
    baseInput.addEventListener('change', () => {
      const newBase = parseFloat(baseInput.value);
      if (!(newBase > 0) || newBase === lastBase) return;

      if (ingredients.length > 0) {
        const factor = newBase / lastBase;
        const ok = confirm(
          `Пересчитать ингредиенты?\nБыло на ${lastBase} порц., станет на ${newBase} (×${Math.round(factor * 100) / 100}).`
        );
        if (ok) {
          ingredients.forEach(ing => {
            if (ing.qty != null) ing.qty = Math.round(ing.qty * factor * 100) / 100;
          });
          renderIngredients();
          renderNutrition();
        }
      }
      lastBase = newBase;
    });
  }

  // --- Ингредиенты ---

  function renderIngredients() {
    const list = content.querySelector('#ing-list');
    if (ingredients.length === 0) {
      list.innerHTML = `<div class="muted">Ингредиентов пока нет</div>`;
      return;
    }
    const products = getProducts().slice().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const cats = getCategories().slice().sort((a, b) => a.order - b.order);

    list.innerHTML = ingredients.map((ing, idx) => {
      const prod = getProduct(ing.product);
      const unitDefault = prod?.unit || 'г';

      const options = cats.map(c => {
        const list = products.filter(p => p.category === c.slug);
        if (!list.length) return '';
        return `<optgroup label="${escapeHtml(c.name)}">` +
          list.map(p => `<option value="${p.slug}" ${ing.product===p.slug?'selected':''}>${escapeHtml(p.name)}</option>`).join('') +
          `</optgroup>`;
      }).join('');

      return `
        <div class="ingredient-row" data-idx="${idx}" style="display:flex;gap:6px;align-items:center">
          <select class="ing-product select" style="flex:2">${options}</select>
          <input class="ing-qty input" type="number" step="${stepForUnit(ing.unit)}" min="0"
             style="flex:1;min-width:70px" value="${ing.qty ?? ''}">
          <select class="ing-unit select" style="flex:1;min-width:70px">
            ${UNITS.map(u => `<option value="${u}" ${ing.unit===u?'selected':''}>${u}</option>`).join('')}
          </select>
          <button type="button" class="btn btn-ghost ing-remove" title="Удалить">×</button>
        </div>
      `;
    }).join('');

    list.querySelectorAll('.ingredient-row').forEach(row => {
      const idx = +row.dataset.idx;
      row.querySelector('.ing-product').addEventListener('change', e => {
        ingredients[idx].product = e.target.value;
        const prod = getProduct(e.target.value);
        if (prod) ingredients[idx].unit = prod.unit;
        renderIngredients(); renderNutrition();
      });
      row.querySelector('.ing-qty').addEventListener('input', e => {
        ingredients[idx].qty = e.target.value === '' ? null : parseFloat(e.target.value);
        renderNutrition();
      });
      row.querySelector('.ing-unit').addEventListener('change', e => {
        ingredients[idx].unit = e.target.value;
        row.querySelector('.ing-qty').step = stepForUnit(e.target.value);
        renderNutrition();
      });
      row.querySelector('.ing-remove').addEventListener('click', () => {
        ingredients.splice(idx, 1);
        renderIngredients(); renderNutrition();
      });
    });
  }

  // --- Питательность (живой пересчёт) ---

  function currentDish() {
    return {
      ...dish,
      name: content.querySelector('#d-name').value.trim(),
      type: content.querySelector('#d-type').value,
      baseServings: parseFloat(content.querySelector('#d-base').value) || 1,
      ingredients,
      useManualKcal: content.querySelector('#d-manual-toggle').checked && content.querySelector('#d-mkcal').value !== '',
      useManualMacros: content.querySelector('#d-manual-toggle').checked && (
        content.querySelector('#d-mprotein').value !== '' ||
        content.querySelector('#d-mfat').value !== '' ||
        content.querySelector('#d-mcarbs').value !== ''
      ),
      manualKcal: numOrNull('#d-mkcal'),
      manualProtein: numOrNull('#d-mprotein'),
      manualFat: numOrNull('#d-mfat'),
      manualCarbs: numOrNull('#d-mcarbs'),
      manualNote: content.querySelector('#d-mnote').value.trim(),
    };
  }

  function numOrNull(sel) {
    const v = content.querySelector(sel).value.trim();
    return v === '' ? null : parseFloat(v);
  }

  function renderNutrition() {
    const d = currentDish();
    const calc = calcDishNutrition(d);
    const block = content.querySelector('#nut-block');

    let html = `<div class="muted" style="margin-bottom:4px">Расчёт: `;
    if (calc.kcal != null) html += `≈ ${calc.kcal} ккал`;
    else html += `—`;
    const m = [];
    if (calc.protein != null) m.push(`Б ${calc.protein}`);
    if (calc.fat != null) m.push(`Ж ${calc.fat}`);
    if (calc.carbs != null) m.push(`У ${calc.carbs}`);
    if (m.length) html += ` · ${m.join(' · ')}`;
    html += `</div>`;

    if (calc.missing.length) {
      const uniq = [...new Set(calc.missing)];
      html += `<div class="muted" style="color:var(--warn)">Не хватает: ${escapeHtml(uniq.join('; '))}</div>`;
    }
    block.innerHTML = html;
  }

  // --- обработчики ---

  content.querySelector('#ing-add').addEventListener('click', () => {
    const first = getProducts()[0];
    ingredients.push({ product: first?.slug || '', qty: 100, unit: first?.unit || 'г' });
    renderIngredients(); renderNutrition();
  });

  content.querySelector('#d-manual-toggle').addEventListener('change', e => {
    content.querySelector('#manual-block').style.display = e.target.checked ? '' : 'none';
  });
  ['#d-mkcal','#d-mprotein','#d-mfat','#d-mcarbs'].forEach(sel => {
    content.querySelector(sel).addEventListener('input', renderNutrition);
  });

  // --- сохранение ---

  function save() {
    const d = currentDish();

    if (!d.name) { toast('Укажите название', 'error'); return; }
    if (!DISH_TYPES.includes(d.type)) { toast('Некорректный тип', 'error'); return; }
    if (!(d.baseServings > 0)) { toast('Порций должно быть больше нуля', 'error'); return; }

    // валидация ингредиентов
    for (const ing of d.ingredients) {
      if (!ing.product) { toast('Выберите продукт для ингредиента', 'error'); return; }
      if (!(ing.qty > 0)) { toast('Количество должно быть больше нуля', 'error'); return; }
      if (!UNITS.includes(ing.unit)) { toast('Некорректная единица', 'error'); return; }
    }

    const dup = getDishes().find(x =>
      x.name.toLowerCase() === d.name.toLowerCase() && x.slug !== slug
    );
    if (dup) { toast('Блюдо с таким названием уже есть', 'error'); return; }

    if (isNew) {
      const existing = getDishes().map(x => x.slug);
      d.slug = uniqueSlug(slugify(d.name), existing);
      d.source = 'manual';
      addDish(d);
      toast('Блюдо добавлено', 'success');
    } else {
      updateDish(slug, d);
      toast('Сохранено', 'success');
    }
    closeModal();
    renderDishList();
  }

  // --- удаление ---

  if (!isNew) {
    const footer = modal.querySelector('.modal-footer');
    if (dish.recipeSlug) {
      const recBtn = document.createElement('button');
      recBtn.className = 'btn';
      recBtn.textContent = 'Рецепт';
      recBtn.onclick = () => {
        closeModal();
        window.dispatchEvent(new CustomEvent('open-recipe', { detail: dish.recipeSlug }));
      };
      footer.prepend(recBtn);
    }
    const del = document.createElement('button');
    del.className = 'btn btn-danger';
    del.textContent = 'Удалить';
    del.onclick = () => {
      if (confirm('Удалить блюдо "' + dish.name + '"?')) {
        deleteDish(slug);
        toast('Удалено', 'success');
        closeModal();
        renderDishList();
      }
    };
    footer.prepend(del);
  }

  renderIngredients();
  renderNutrition();
}