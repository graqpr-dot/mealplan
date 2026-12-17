import {
  getDishes, getDish, getRecipes, getPeople, setPeople,
  getPlanPositions, addPlanPosition, updatePlanPosition, deletePlanPosition,
  clearWeekPlan, generatePlanId,
  getCurrentWeek, setCurrentWeek,
  updateWeekServings,
} from './storage.js';
import { calcDishNutrition } from './dishes.js';
import { toast, openModal, closeModal, escapeHtml } from './ui.js';

const DAYS = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const DAY_NAMES = {
  'пн': 'Понедельник', 'вт': 'Вторник', 'ср': 'Среда',
  'чт': 'Четверг', 'пт': 'Пятница', 'сб': 'Суббота', 'вс': 'Воскресенье',
};
const MEALS = ['завтрак', 'обед', 'ужин', 'сладкое', 'перекус'];
const MEAL_NAMES = {
  'завтрак': 'Завтрак', 'обед': 'Обед', 'ужин': 'Ужин',
  'сладкое': 'Сладкое', 'перекус': 'Перекус',
};

let uiState = { collapsed: new Set() };

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
  return many;
}

function normStr(s) {
  return (s || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

function findRecipeForDish(dish) {
  if (!dish) return null;
  const recipes = getRecipes();
  if (dish.recipeSlug) {
    const r = recipes.find(x => x.slug === dish.recipeSlug);
    if (r) return r;
  }
  return recipes.find(r =>
    r.slug === dish.slug || normStr(r.name) === normStr(dish.name)
  ) || null;
}

function calcPositionNutrition(dish, servings) {
  if (!dish) return { kcal: null, protein: null, fat: null, carbs: null, complete: false };
  const calc = calcDishNutrition(dish);
  const useKcal = dish.useManualKcal && dish.manualKcal != null;
  const useMacros = dish.useManualMacros && (
    dish.manualProtein != null || dish.manualFat != null || dish.manualCarbs != null
  );
  const kcal = useKcal ? dish.manualKcal : calc.kcal;
  const protein = useMacros ? dish.manualProtein : calc.protein;
  const fat = useMacros ? dish.manualFat : calc.fat;
  const carbs = useMacros ? dish.manualCarbs : calc.carbs;
  const complete = kcal != null && protein != null && fat != null && carbs != null;
  return {
    kcal: kcal != null ? Math.round(kcal * servings) : null,
    protein: protein != null ? Math.round(protein * servings * 10) / 10 : null,
    fat: fat != null ? Math.round(fat * servings * 10) / 10 : null,
    carbs: carbs != null ? Math.round(carbs * servings * 10) / 10 : null,
    complete,
  };
}

function calcDayNutrition(positions) {
  let kcal = 0, protein = 0, fat = 0, carbs = 0;
  let complete = true, hasAny = false;

  positions.filter(p => p.enabled).forEach(p => {
    const dish = getDish(p.dishSlug);
    if (!dish) { complete = false; return; }
    const n = calcPositionNutrition(dish, p.servings);
    if (n.kcal != null) kcal += n.kcal; else complete = false;
    if (n.protein != null) protein += n.protein; else complete = false;
    if (n.fat != null) fat += n.fat; else complete = false;
    if (n.carbs != null) carbs += n.carbs; else complete = false;
    hasAny = true;
  });

  if (!hasAny) return { kcal: null, protein: null, fat: null, carbs: null, complete: false, hasAny: false };
  return {
    kcal: Math.round(kcal / 10) * 10,
    protein: Math.round(protein),
    fat: Math.round(fat),
    carbs: Math.round(carbs),
    complete,
    hasAny: true,
  };
}

function formatDayNutrition(n, people) {
  if (!n.hasAny) return { main: '—', sub: '' };

  const ppl = people > 0 ? people : 1;
  const perKcal = n.kcal != null ? Math.round(n.kcal / ppl / 10) * 10 : null;
  const perProtein = n.protein != null ? Math.round(n.protein / ppl * 10) / 10 : null;
  const perFat = n.fat != null ? Math.round(n.fat / ppl * 10) / 10 : null;
  const perCarbs = n.carbs != null ? Math.round(n.carbs / ppl * 10) / 10 : null;

  const mainParts = [];
  mainParts.push(perKcal != null ? `≈ ${perKcal} ккал/чел.` : '—');
  const m = [];
  if (perProtein != null) m.push(`Б ${perProtein}`);
  if (perFat != null) m.push(`Ж ${perFat}`);
  if (perCarbs != null) m.push(`У ${perCarbs}`);
  if (m.length) mainParts.push(m.join(' · '));
  let main = mainParts.join(' · ');

  let sub = '';
  if (ppl > 1) {
    const subParts = [];
    if (n.kcal != null) subParts.push(`всего ≈ ${n.kcal} ккал`);
    const sm = [];
    if (n.protein != null) sm.push(`Б ${n.protein}`);
    if (n.fat != null) sm.push(`Ж ${n.fat}`);
    if (n.carbs != null) sm.push(`У ${n.carbs}`);
    if (sm.length) subParts.push(sm.join(' · '));
    sub = subParts.join(' · ');
  }

  if (!n.complete) main += ' (неполные)';
  return { main, sub };
}

function calcWeekSummary(positions, people) {
  const ppl = people > 0 ? people : 1;
  let daysWithData = 0;
  let totalKcal = 0, totalP = 0, totalF = 0, totalC = 0;
  let incomplete = false;

  DAYS.forEach(day => {
    const dayPos = positions.filter(p => p.day === day);
    const n = calcDayNutrition(dayPos);
    if (n.hasAny) {
      daysWithData++;
      if (!n.complete) incomplete = true;
      if (n.kcal != null) totalKcal += n.kcal / ppl;
      if (n.protein != null) totalP += n.protein / ppl;
      if (n.fat != null) totalF += n.fat / ppl;
      if (n.carbs != null) totalC += n.carbs / ppl;
    }
  });

  if (daysWithData === 0) return null;
  return {
    days: daysWithData,
    avgKcal: Math.round(totalKcal / daysWithData / 10) * 10,
    avgP: Math.round(totalP / daysWithData),
    avgF: Math.round(totalF / daysWithData),
    avgC: Math.round(totalC / daysWithData),
    incomplete,
  };
}

export function renderPlanTab(container) {
  container.innerHTML = `
    <div class="toolbar" style="justify-content:space-between;align-items:center">
      <div style="display:flex;gap:6px;align-items:center">
        <button class="btn btn-ghost" id="week-prev">←</button>
        <span id="week-label" style="font-weight:600;min-width:90px;text-align:center">Неделя ${getCurrentWeek()}</span>
        <button class="btn btn-ghost" id="week-next">→</button>
      </div>
      <div style="display:flex;gap:6px;align-items:center">
        <label style="font-size:13px;color:var(--muted)">Человек:</label>
        <input type="number" id="people-input" class="input" style="width:70px" min="1" step="1" value="${getPeople()}">
      </div>
    </div>
    <div class="toolbar">
      <button class="btn btn-ghost" id="week-copy-prev">Скопировать прошлую неделю</button>
      <button class="btn btn-ghost" id="week-clear">Очистить неделю</button>
    </div>
    <div id="plan-summary"></div>
    <div id="plan-grid"></div>
  `;

  container.querySelector('#week-prev').addEventListener('click', () => {
    const w = getCurrentWeek();
    if (w > 1) { setCurrentWeek(w - 1); updateWeekLabel(); renderGrid(); }
  });
  container.querySelector('#week-next').addEventListener('click', () => {
    setCurrentWeek(getCurrentWeek() + 1); updateWeekLabel(); renderGrid();
  });
  container.querySelector('#people-input').addEventListener('change', e => {
    const n = parseInt(e.target.value, 10);
    const old = getPeople();
    if (!(n > 0)) { e.target.value = old; return; }
    if (n === old) return;

    setPeople(n);
    const week = getCurrentWeek();
    const positions = getPlanPositions(week);

    if (positions.length > 0) {
      const ok = confirm(`Обновить порции во всех позициях недели ${week} на ${n} чел.?`);
      if (ok) updateWeekServings(week, n);
    }
    renderGrid();
  });
  container.querySelector('#week-copy-prev').addEventListener('click', () => {
    const w = getCurrentWeek();
    if (w <= 1) { toast('Это первая неделя — копировать нечего', 'error'); return; }
    const prev = getPlanPositions(w - 1);
    if (prev.length === 0) { toast('На прошлой неделе нет позиций', 'error'); return; }
    const curr = getPlanPositions(w);
    if (curr.length > 0 && !confirm('Текущая неделя не пустая. Добавить позиции из прошлой недели?')) return;
    prev.forEach(p => {
      addPlanPosition({
        id: generatePlanId(),
        week: w,
        day: p.day,
        meal: p.meal,
        dishSlug: p.dishSlug,
        servings: p.servings,
        enabled: p.enabled,
      });
    });
    toast(`Скопировано позиций: ${prev.length}`, 'success');
    renderGrid();
  });
  container.querySelector('#week-clear').addEventListener('click', () => {
    const w = getCurrentWeek();
    if (confirm('Очистить неделю ' + w + '?')) {
      clearWeekPlan(w);
      renderGrid();
    }
  });

  updateWeekLabel();
  renderGrid();
}

function updateWeekLabel() {
  const el = document.getElementById('week-label');
  if (el) el.textContent = 'Неделя ' + getCurrentWeek();
}

function renderPosition(p) {
  const dish = getDish(p.dishSlug);
  const dishName = dish ? dish.name : '⚠ Блюдо удалено';
  const recipe = dish ? findRecipeForDish(dish) : null;

  let nutritionText = '';
  if (dish) {
    const perServing = calcPositionNutrition(dish, 1);
    const total = calcPositionNutrition(dish, p.servings);
    const parts = [];
    if (perServing.kcal != null) parts.push(`≈ ${perServing.kcal} ккал/порция`);
    if (p.servings > 1 && total.kcal != null) parts.push(`≈ ${total.kcal} ккал всего`);
    nutritionText = parts.join(' · ');
  }

  const servingsText = `${p.servings} ${plural(p.servings, 'порция', 'порции', 'порций')}`;
  const disabledClass = p.enabled ? '' : 'position-disabled';

  return `
    <div class="position ${disabledClass}" data-id="${p.id}">
      <div class="position-main">
        <div class="position-title">${escapeHtml(dishName)}</div>
        <div class="position-sub">${servingsText}${nutritionText ? ' · ' + nutritionText : ''}</div>
      </div>
      <div class="position-right">
        ${recipe ? `<button type="button" class="btn btn-ghost recipe-view-btn" data-recipe="${escapeHtml(recipe.slug)}" title="Открыть рецепт">📖</button>` : ''}
        <label class="position-toggle">
          <input type="checkbox" ${p.enabled ? 'checked' : ''}>
        </label>
      </div>
    </div>
  `;
}

function toggleDay(day) {
  if (uiState.collapsed.has(day)) uiState.collapsed.delete(day);
  else uiState.collapsed.add(day);
  renderGrid();
}

function renderGrid() {
  const grid = document.getElementById('plan-grid');
  if (!grid) return;

  const positions = getPlanPositions(getCurrentWeek());
  const people = getPeople();

  const summaryEl = document.getElementById('plan-summary');
  if (summaryEl) {
    const sum = calcWeekSummary(positions, people);
    if (!sum) {
      summaryEl.innerHTML = '';
    } else {
      summaryEl.innerHTML = `
        <div class="summary-card">
          <div><b>Сводка недели</b> (дней с планом: ${sum.days})</div>
          <div class="muted" style="font-size:13px">
            В среднем на человека в день: ≈ ${sum.avgKcal} ккал · Б ${sum.avgP} · Ж ${sum.avgF} · У ${sum.avgC}
            ${sum.incomplete ? ' <span style="color:var(--warn)">(неполные данные)</span>' : ''}
          </div>
        </div>
      `;
    }
  }

  grid.innerHTML = DAYS.map(day => {
    const dayPositions = positions.filter(p => p.day === day);
    const dayNutrition = calcDayNutrition(dayPositions);
    const n = formatDayNutrition(dayNutrition, people);
    const isCollapsed = uiState.collapsed.has(day);

    return `
      <div class="day-card ${isCollapsed ? 'day-collapsed' : ''}" data-day="${day}">
        <div class="day-header">
          <div class="day-header-left">
            <button type="button" class="btn btn-ghost day-collapse-btn" data-day="${day}" title="Свернуть/развернуть">
              ${isCollapsed ? '▸' : '▾'}
            </button>
            <div class="day-name">${DAY_NAMES[day]}</div>
          </div>
          <div class="day-nutrition">
            <div>${n.main}</div>
            ${n.sub ? `<div class="muted" style="font-size:11px">${n.sub}</div>` : ''}
          </div>
        </div>
        <div class="day-body">
          ${MEALS.map(meal => {
            const mealPositions = dayPositions.filter(p => p.meal === meal);
            return `
              <div class="meal-section">
                <div class="meal-header">
                  <span class="meal-name">${MEAL_NAMES[meal]}</span>
                  <button class="btn btn-ghost meal-add" data-day="${day}" data-meal="${meal}">+</button>
                </div>
                <div class="meal-positions">
                  ${mealPositions.map(p => renderPosition(p)).join('')}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }).join('');

  grid.querySelectorAll('.day-collapse-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      toggleDay(btn.dataset.day);
    });
  });

  grid.querySelectorAll('.day-header').forEach(header => {
    header.addEventListener('click', (e) => {
      if (e.target.closest('.day-collapse-btn')) return;
      const day = header.closest('.day-card').dataset.day;
      toggleDay(day);
    });
  });

  grid.querySelectorAll('.meal-add').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      openPositionForm(null, btn.dataset.day, btn.dataset.meal);
    });
  });
  grid.querySelectorAll('.recipe-view-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      window.dispatchEvent(new CustomEvent('open-recipe', { detail: btn.dataset.recipe }));
    });
  });
  grid.querySelectorAll('.position').forEach(el => {
    el.querySelector('.position-main').addEventListener('click', () => {
      openPositionForm(el.dataset.id);
    });
  });
  grid.querySelectorAll('.position-toggle input').forEach(input => {
    input.addEventListener('change', e => {
      const id = e.target.closest('.position').dataset.id;
      updatePlanPosition(id, { enabled: e.target.checked });
      renderGrid();
    });
  });
}

function openPositionForm(id, presetDay, presetMeal) {
  const isNew = !id;
  let position;

  if (isNew) {
    position = {
      id: '',
      week: getCurrentWeek(),
      day: presetDay || 'пн',
      meal: presetMeal || 'обед',
      dishSlug: '',
      servings: getPeople(),
      enabled: true,
    };
  } else {
    const positions = getPlanPositions(getCurrentWeek());
    position = positions.find(p => p.id === id);
    if (!position) { toast('Позиция не найдена', 'error'); return; }
    position = { ...position };
  }

  const dishes = getDishes().slice().sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  if (dishes.length === 0) {
    toast('Сначала добавьте блюда на вкладке «Блюда»', 'error');
    return;
  }

  if (isNew && !position.dishSlug) {
    const match = dishes.find(d => d.type === position.meal);
    position.dishSlug = match ? match.slug : dishes[0].slug;
  }

  const dishOptions = dishes.map(d =>
    `<option value="${d.slug}" ${position.dishSlug === d.slug ? 'selected' : ''}>${escapeHtml(d.name)} (${d.type})</option>`
  ).join('');

  const dayOptions = DAYS.map(d =>
    `<option value="${d}" ${position.day === d ? 'selected' : ''}>${DAY_NAMES[d]}</option>`
  ).join('');

  const mealOptions = MEALS.map(m =>
    `<option value="${m}" ${position.meal === m ? 'selected' : ''}>${MEAL_NAMES[m]}</option>`
  ).join('');

  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="form-row">
      <label>Блюдо</label>
      <select id="p-dish" class="select">${dishOptions}</select>
    </div>
    <div class="form-grid">
      <div class="form-row">
        <label>День</label>
        <select id="p-day" class="select">${dayOptions}</select>
      </div>
      <div class="form-row">
        <label>Приём</label>
        <select id="p-meal" class="select">${mealOptions}</select>
      </div>
    </div>
    <div class="form-row">
      <label>Порций</label>
      <input id="p-servings" class="input" type="number" min="1" step="1" value="${position.servings}">
    </div>
    ${isNew ? `
      <div class="form-row">
        <label>Повторить на другие дни</label>
        <div class="repeat-days">
          ${DAYS.map(d => `
            <label class="repeat-day">
              <input type="checkbox" class="p-repeat" value="${d}">
              <span>${d}</span>
            </label>
          `).join('')}
        </div>
      </div>
    ` : ''}
  `;

  const modal = openModal({
    title: isNew ? 'Добавить позицию' : 'Позиция',
    content,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: closeModal },
      { label: 'Сохранить', className: 'btn-primary', onClick: save },
    ],
  });

  // Переносим чекбокс «Учитывать в закупке» в шапку модалки
  const headerEl = modal.querySelector('.modal-header');
  if (headerEl) {
    const toggle = document.createElement('label');
    toggle.className = 'header-toggle';
    toggle.innerHTML = `
      <span>В закупке</span>
      <input type="checkbox" id="p-enabled" ${position.enabled ? 'checked' : ''}>
    `;
    headerEl.appendChild(toggle);
  }

  function save() {
    const dishSlug = content.querySelector('#p-dish').value;
    const day = content.querySelector('#p-day').value;
    const meal = content.querySelector('#p-meal').value;
    const servings = parseFloat(content.querySelector('#p-servings').value);
    const enabledInput = modal.querySelector('#p-enabled');
    const enabled = enabledInput ? enabledInput.checked : true;

    if (!dishSlug) { toast('Выберите блюдо', 'error'); return; }
    if (!(servings > 0)) { toast('Порций должно быть больше нуля', 'error'); return; }

    if (isNew) {
      const repeat = [];
      content.querySelectorAll('.p-repeat:checked').forEach(cb => repeat.push(cb.value));
      const days = [day, ...repeat.filter(d => d !== day)];

      days.forEach(d => {
        addPlanPosition({
          id: generatePlanId(),
          week: getCurrentWeek(),
          day: d,
          meal,
          dishSlug,
          servings,
          enabled,
        });
      });
      toast(days.length > 1 ? `Добавлено на ${days.length} дн.` : 'Добавлено', 'success');
    } else {
      updatePlanPosition(position.id, { dishSlug, day, meal, servings, enabled });
      toast('Сохранено', 'success');
    }
    closeModal();
    renderGrid();
  }

  if (!isNew) {
    const footer = modal.querySelector('.modal-footer');
    const del = document.createElement('button');
    del.className = 'btn btn-danger';
    del.textContent = 'Удалить';
    del.onclick = () => {
      if (confirm('Удалить позицию?')) {
        deletePlanPosition(position.id);
        toast('Удалено', 'success');
        closeModal();
        renderGrid();
      }
    };
    footer.prepend(del);
  }
}