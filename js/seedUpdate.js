import {
  getState, saveState,
} from './storage.js';
import { openModal, closeModal, toast, escapeHtml } from './ui.js';

const PRODUCT_FIELDS = [
  'name', 'category', 'unit', 'price', 'perishable', 'aliases',
  'kcal100', 'protein100', 'fat100', 'carbs100', 'pieceWeight', 'note',
];
const DISH_FIELDS = [
  'name', 'type', 'baseServings', 'recipeSlug', 'note',
  'useManualKcal', 'manualKcal', 'useManualMacros',
  'manualProtein', 'manualFat', 'manualCarbs', 'manualNote',
];
const RECIPE_FIELDS = [
  'name', 'type', 'time', 'baseServings', 'ingText', 'instructions',
];

function valEq(a, b) {
  if (a === b) return true;
  if ((a == null || a === '') && (b == null || b === '')) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) < 1e-9;
  if (Array.isArray(a) && Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b);
  return false;
}

function fieldsEqual(obj1, obj2, fields) {
  return fields.every(f => valEq(obj1?.[f], obj2?.[f]));
}

function ingredientsEqual(a, b) {
  const norm = arr => (arr || []).map(i => `${i.product}|${i.qty}|${i.unit}`);
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

function isProductModified(current, snapshot) {
  return !fieldsEqual(current, snapshot, PRODUCT_FIELDS);
}
function isDishModified(current, snapshot) {
  if (!fieldsEqual(current, snapshot, DISH_FIELDS)) return true;
  return !ingredientsEqual(current.ingredients, snapshot.ingredients);
}
function isRecipeModified(current, snapshot) {
  return !fieldsEqual(current, snapshot, RECIPE_FIELDS);
}

function isSeedProductChanged(oldSnap, newSeed) {
  return !fieldsEqual(oldSnap, newSeed, PRODUCT_FIELDS);
}
function isSeedDishChanged(oldSnap, newSeed) {
  if (!fieldsEqual(oldSnap, newSeed, DISH_FIELDS)) return true;
  return !ingredientsEqual(oldSnap.ingredients, newSeed.ingredients);
}
function isSeedRecipeChanged(oldSnap, newSeed) {
  return !fieldsEqual(oldSnap, newSeed, RECIPE_FIELDS);
}

function makeProductSnapshot(p) {
  return {
    slug: p.slug, name: p.name, category: p.category, unit: p.unit,
    price: p.price, perishable: p.perishable, aliases: [...(p.aliases || [])],
    kcal100: p.kcal100, protein100: p.protein100, fat100: p.fat100, carbs100: p.carbs100,
    pieceWeight: p.pieceWeight, note: p.note || '',
  };
}
function makeDishSnapshot(d) {
  return {
    slug: d.slug, name: d.name, type: d.type, baseServings: d.baseServings,
    ingredients: (d.ingredients || []).map(i => ({ product: i.product, qty: i.qty, unit: i.unit })),
    recipeSlug: d.recipeSlug || '',
    note: d.note || '',
  };
}
function makeRecipeSnapshot(r) {
  return {
    slug: r.slug, name: r.name, type: r.type, time: r.time || '',
    baseServings: r.baseServings, ingText: r.ingText || '', instructions: r.instructions || '',
  };
}

function isDeleted(deletedList, type, slug) {
  return (deletedList || []).some(d => d.type === type && d.slug === slug);
}

export function checkForSeedUpdates(seedData) {
  const state = getState();
  const deleted = state.settings?.deletedSeed || [];

  const plan = {
    hasUpdates: false,
    versionOld: state.settings?.seedVersion || '0.0.0',
    versionNew: seedData.version,
    dateNew: seedData.date,
    changelog: seedData.changelog || [],
    add: { categories: [], products: [], dishes: [], recipes: [] },
    update: { products: [], dishes: [], recipes: [] },
    conflicts: { products: [], dishes: [], recipes: [] },
  };

  // Категории
  (seedData.categories || []).forEach(c => {
    const cur = state.categories.find(x => x.slug === c.slug);
    if (!cur) {
      plan.add.categories.push(c);
    } else if (cur.name !== c.name || cur.order !== c.order) {
      // категории обновляем молча, если нет пользовательских (их нельзя менять в UI)
      plan.add.categories.push({ ...cur, ...c, _update: true });
    }
  });

  // Продукты
  (seedData.products || []).forEach(sp => {
    if (isDeleted(deleted, 'product', sp.slug)) return;
    const cur = state.products.find(x => x.slug === sp.slug);
    if (!cur) {
      plan.add.products.push(sp);
      return;
    }
    if (cur.source !== 'seed') return; // пользовательский

    const snap = cur.seedSnapshot || makeProductSnapshot(cur);
    if (isProductModified(cur, snap)) {
      // пользователь менял — проверить, изменился ли seed
      if (isSeedProductChanged(snap, sp)) {
        plan.conflicts.products.push({ current: cur, newSeed: sp, snapshot: snap });
      }
    } else {
      if (isSeedProductChanged(snap, sp)) {
        plan.update.products.push({ current: cur, newSeed: sp });
      }
    }
  });

  // Блюда
  (seedData.dishes || []).forEach(sd => {
    if (isDeleted(deleted, 'dish', sd.slug)) return;
    const cur = (state.dishes || []).find(x => x.slug === sd.slug);
    if (!cur) {
      plan.add.dishes.push(sd);
      return;
    }
    if (cur.source !== 'seed') return;

    const snap = cur.seedSnapshot || makeDishSnapshot(cur);
    if (isDishModified(cur, snap)) {
      if (isSeedDishChanged(snap, sd)) {
        plan.conflicts.dishes.push({ current: cur, newSeed: sd, snapshot: snap });
      }
    } else {
      if (isSeedDishChanged(snap, sd)) {
        plan.update.dishes.push({ current: cur, newSeed: sd });
      }
    }
  });

  // Рецепты
  (seedData.recipes || []).forEach(sr => {
    if (isDeleted(deleted, 'recipe', sr.slug)) return;
    const cur = (state.recipes || []).find(x => x.slug === sr.slug);
    if (!cur) {
      plan.add.recipes.push(sr);
      return;
    }
    if (cur.source !== 'seed') return;

    const snap = cur.seedSnapshot || makeRecipeSnapshot(cur);
    if (isRecipeModified(cur, snap)) {
      if (isSeedRecipeChanged(snap, sr)) {
        plan.conflicts.recipes.push({ current: cur, newSeed: sr, snapshot: snap });
      }
    } else {
      if (isSeedRecipeChanged(snap, sr)) {
        plan.update.recipes.push({ current: cur, newSeed: sr });
      }
    }
  });

  plan.hasUpdates =
    plan.add.categories.length > 0 ||
    plan.add.products.length > 0 ||
    plan.add.dishes.length > 0 ||
    plan.add.recipes.length > 0 ||
    plan.update.products.length > 0 ||
    plan.update.dishes.length > 0 ||
    plan.update.recipes.length > 0 ||
    plan.conflicts.products.length > 0 ||
    plan.conflicts.dishes.length > 0 ||
    plan.conflicts.recipes.length > 0;

  return plan;
}

export function applySeedUpdates(plan, choices, seedData) {
  const state = getState();

  // Категории
  plan.add.categories.forEach(c => {
    const idx = state.categories.findIndex(x => x.slug === c.slug);
    if (idx === -1) state.categories.push({ slug: c.slug, name: c.name, order: c.order });
    else state.categories[idx] = { ...state.categories[idx], name: c.name, order: c.order };
  });

  // Новые продукты
  plan.add.products.forEach(sp => {
    state.products.push({
      ...sp,
      aliases: [...(sp.aliases || [])],
      atHome: false,
      source: 'seed',
      seedSnapshot: makeProductSnapshot(sp),
    });
  });

  // Обновление чистых продуктов
  plan.update.products.forEach(({ current, newSeed }) => {
    const idx = state.products.findIndex(x => x.slug === current.slug);
    if (idx === -1) return;
    state.products[idx] = {
      ...state.products[idx],
      ...newSeed,
      aliases: [...(newSeed.aliases || [])],
      source: 'seed',
      seedSnapshot: makeProductSnapshot(newSeed),
    };
  });

  // Конфликты продуктов
  plan.conflicts.products.forEach(({ current, newSeed }) => {
    const key = 'product:' + current.slug;
    const choice = choices[key] || 'mine';
    const idx = state.products.findIndex(x => x.slug === current.slug);
    if (idx === -1) return;
    if (choice === 'new') {
      state.products[idx] = {
        ...state.products[idx],
        ...newSeed,
        aliases: [...(newSeed.aliases || [])],
        source: 'seed',
        seedSnapshot: makeProductSnapshot(newSeed),
      };
    } else {
      state.products[idx].seedSnapshot = makeProductSnapshot(newSeed);
    }
  });

  // Новые блюда
  plan.add.dishes.forEach(sd => {
    state.dishes.push({
      ...sd,
      ingredients: (sd.ingredients || []).map(i => ({ ...i })),
      source: 'seed',
      useManualKcal: false,
      useManualMacros: false,
      manualKcal: null,
      manualProtein: null,
      manualFat: null,
      manualCarbs: null,
      manualNote: '',
      seedSnapshot: makeDishSnapshot(sd),
    });
  });

  // Обновление чистых блюд
  plan.update.dishes.forEach(({ current, newSeed }) => {
    const idx = state.dishes.findIndex(x => x.slug === current.slug);
    if (idx === -1) return;
    state.dishes[idx] = {
      ...state.dishes[idx],
      ...newSeed,
      ingredients: (newSeed.ingredients || []).map(i => ({ ...i })),
      source: 'seed',
      seedSnapshot: makeDishSnapshot(newSeed),
    };
  });

  // Конфликты блюд
  plan.conflicts.dishes.forEach(({ current, newSeed }) => {
    const key = 'dish:' + current.slug;
    const choice = choices[key] || 'mine';
    const idx = state.dishes.findIndex(x => x.slug === current.slug);
    if (idx === -1) return;
    if (choice === 'new') {
      state.dishes[idx] = {
        ...state.dishes[idx],
        ...newSeed,
        ingredients: (newSeed.ingredients || []).map(i => ({ ...i })),
        source: 'seed',
        seedSnapshot: makeDishSnapshot(newSeed),
      };
    } else {
      state.dishes[idx].seedSnapshot = makeDishSnapshot(newSeed);
    }
  });

  // Новые рецепты
  plan.add.recipes.forEach(sr => {
    state.recipes.push({
      ...sr,
      source: 'seed',
      seedSnapshot: makeRecipeSnapshot(sr),
    });
  });

  // Обновление чистых рецептов
  plan.update.recipes.forEach(({ current, newSeed }) => {
    const idx = state.recipes.findIndex(x => x.slug === current.slug);
    if (idx === -1) return;
    state.recipes[idx] = {
      ...state.recipes[idx],
      ...newSeed,
      source: 'seed',
      seedSnapshot: makeRecipeSnapshot(newSeed),
    };
  });

  // Конфликты рецептов
  plan.conflicts.recipes.forEach(({ current, newSeed }) => {
    const key = 'recipe:' + current.slug;
    const choice = choices[key] || 'mine';
    const idx = state.recipes.findIndex(x => x.slug === current.slug);
    if (idx === -1) return;
    if (choice === 'new') {
      state.recipes[idx] = {
        ...state.recipes[idx],
        ...newSeed,
        source: 'seed',
        seedSnapshot: makeRecipeSnapshot(newSeed),
      };
    } else {
      state.recipes[idx].seedSnapshot = makeRecipeSnapshot(newSeed);
    }
  });

  // Версия seed
  if (!state.settings) state.settings = {};
  state.settings.seedVersion = seedData.version;
  state.settings.seedDate = seedData.date;

  saveState();
}

function listNames(items) {
  if (!items.length) return '';
  return '<ul style="margin:4px 0 0 18px;padding:0;font-size:13px">' +
    items.map(x => `<li>${escapeHtml(x.name || x.slug)}</li>`).join('') + '</ul>';
}

export function showSeedUpdateModal(plan, seedData, onComplete) {
  const choices = {};

  const totalAdd = plan.add.categories.length + plan.add.products.length + plan.add.dishes.length + plan.add.recipes.length;
  const totalUpd = plan.update.products.length + plan.update.dishes.length + plan.update.recipes.length;
  const totalConf = plan.conflicts.products.length + plan.conflicts.dishes.length + plan.conflicts.recipes.length;

  const content = document.createElement('div');
  content.className = 'form';
  content.style.maxHeight = '70vh';
  content.style.overflowY = 'auto';
  content.innerHTML = `
    <div class="muted" style="font-size:13px">
      Версия стартового набора: <b>${escapeHtml(plan.versionOld)}</b> → <b>${escapeHtml(plan.versionNew)}</b>
    </div>
    <div style="font-size:14px">
      Новых: <b>${totalAdd}</b> · Обновлений: <b>${totalUpd}</b> · Конфликтов: <b>${totalConf}</b>
    </div>

    ${plan.add.categories.length ? `<div><div class="form-section-title">Новые категории</div>${listNames(plan.add.categories)}</div>` : ''}
    ${plan.add.products.length ? `<div><div class="form-section-title">Новые продукты</div>${listNames(plan.add.products)}</div>` : ''}
    ${plan.add.dishes.length ? `<div><div class="form-section-title">Новые блюда</div>${listNames(plan.add.dishes)}</div>` : ''}
    ${plan.add.recipes.length ? `<div><div class="form-section-title">Новые рецепты</div>${listNames(plan.add.recipes)}</div>` : ''}

    ${plan.update.products.length ? `<div><div class="form-section-title">Обновления продуктов</div>${listNames(plan.update.products.map(x => x.newSeed))}</div>` : ''}
    ${plan.update.dishes.length ? `<div><div class="form-section-title">Обновления блюд</div>${listNames(plan.update.dishes.map(x => x.newSeed))}</div>` : ''}
    ${plan.update.recipes.length ? `<div><div class="form-section-title">Обновления рецептов</div>${listNames(plan.update.recipes.map(x => x.newSeed))}</div>` : ''}

    ${totalConf ? `
      <div>
        <div class="form-section-title" style="color:var(--warn)">Конфликты (вы меняли эти записи)</div>
        <div class="muted" style="font-size:12px;margin-bottom:6px">Выберите, что оставить. По умолчанию — ваши значения.</div>
        ${plan.conflicts.products.map(c => conflictHtml('product', c)).join('')}
        ${plan.conflicts.dishes.map(c => conflictHtml('dish', c)).join('')}
        ${plan.conflicts.recipes.map(c => conflictHtml('recipe', c)).join('')}
      </div>
    ` : ''}
  `;

  function conflictHtml(type, c) {
    const key = `${type}:${c.current.slug}`;
    const name = c.current.name || c.current.slug;
    return `
      <div class="conflict-item" data-key="${escapeHtml(key)}" style="border-top:1px dashed var(--border);padding:6px 0">
        <div style="font-weight:500;font-size:13px">${escapeHtml(name)}</div>
        <div style="display:flex;gap:12px;margin-top:4px;font-size:13px">
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer">
            <input type="radio" name="cf-${escapeHtml(key)}" value="mine" checked> Оставить мои
          </label>
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer">
            <input type="radio" name="cf-${escapeHtml(key)}" value="new"> Принять новые
          </label>
        </div>
      </div>
    `;
  }

  function saveChoices() {
    content.querySelectorAll('.conflict-item').forEach(el => {
      const key = el.dataset.key;
      const checked = el.querySelector('input[type="radio"]:checked');
      if (checked) choices[key] = checked.value;
    });
  }

  openModal({
    title: 'Обновление стартового набора',
    content,
    actions: [
      { label: 'Позже', className: 'btn-ghost', onClick: () => {
          closeModal();
        }
      },
      { label: 'Применить обновления', className: 'btn-primary', onClick: () => {
          saveChoices();
          applySeedUpdates(plan, choices, seedData);
          toast('Стартовый набор обновлён', 'success');
          closeModal();
          if (typeof onComplete === 'function') onComplete();
          else window.location.reload();
        }
      },
    ],
  });
}

export function runAutoSeedCheck(seedData) {
  const state = getState();
  if (!state || !state.settings) return;
  const curVer = state.settings.seedVersion || '0.0.0';
  if (curVer === seedData.version) return;

  const plan = checkForSeedUpdates(seedData);
  if (plan.hasUpdates) {
    setTimeout(() => showSeedUpdateModal(plan, seedData), 400);
  } else {
    // Только версия изменилась, данных для обновления нет — тихо фиксируем версию
    state.settings.seedVersion = seedData.version;
    state.settings.seedDate = seedData.date;
    saveState();
  }
}