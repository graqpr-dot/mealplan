const STORAGE_KEY = 'mealplan_state_v1';
const SCHEMA_VERSION = '1.0.0';

let state = null;

export function getState() { return state; }

export function saveState() {
  if (!state) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch (e) { console.error('save failed', e); }
}

export function loadState(seed) {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    state = JSON.parse(raw);
    if (!state.categories) state.categories = [];
    if (!state.products) state.products = [];
    if (!state.dishes) state.dishes = [];
    if (!state.recipes) state.recipes = [];
    if (!state.plan) state.plan = [];
    if (!state.purchases) state.purchases = {};
    if (!state.settings) state.settings = {};
    migrateSeed(state, seed);
    return state;
  } catch (e) {
    console.error('load failed', e);
    return null;
  }
}

export function initStateFromSeed(seed) {
  state = {
    schemaVersion: SCHEMA_VERSION,
    categories: (seed.categories || []).map(c => ({ ...c })),
    products: (seed.products || []).map(p => ({
      ...p,
      aliases: [...(p.aliases || [])],
      atHome: false,
      source: 'seed',
      seedSnapshot: { ...p },
    })),
    dishes: (seed.dishes || []).map(d => ({
      ...d,
      ingredients: (d.ingredients || []).map(i => ({ ...i })),
      source: 'seed',
      useManualKcal: false,
      useManualMacros: false,
      manualKcal: null,
      manualProtein: null,
      manualFat: null,
      manualCarbs: null,
      manualNote: '',
      seedSnapshot: { ...d },
    })),
    recipes: (seed.recipes || []).map(r => ({
      ...r,
      source: 'seed',
      seedSnapshot: { ...r },
    })),
    plan: [],
    purchases: {},
    settings: {
      people: 2,
      defaultUnit: 'кг',
      checkUpdates: true,
      seedVersion: seed.version || '1.0.0',
      seedDate: seed.date || '',
      currentWeek: 1,
      deletedSeed: [],
      theme: 'auto',
    },
  };
  saveState();
  return state;
}

function migrateSeed(s, seed) {
  let changed = false;

  if (!s.settings) { s.settings = {}; changed = true; }
  if (!s.settings.deletedSeed) { s.settings.deletedSeed = []; changed = true; }
  if (!s.settings.theme) { s.settings.theme = 'auto'; changed = true; }
  if (!s.settings.currentWeek) { s.settings.currentWeek = 1; changed = true; }

  // Категория «Фрукты»
  if (!s.categories.some(c => c.slug === 'fruits')) {
    s.categories.push({ slug: 'fruits', name: 'Фрукты', order: 2.5 });
    changed = true;
  }

  // Банан в фрукты
  const banana = s.products.find(p => p.slug === 'banana');
  if (banana && banana.category === 'other' && banana.source === 'seed') {
    banana.category = 'fruits';
    if (banana.seedSnapshot) banana.seedSnapshot.category = 'fruits';
    changed = true;
  }

  // Новые фрукты
  const newFruits = [
    { slug: 'apple', name: 'Яблоко', category: 'fruits', unit: 'кг', price: 100, perishable: true,
      aliases: ['яблоко', 'яблоки', 'яблок'], kcal100: 52, protein100: 0.3, fat100: 0.2, carbs100: 14 },
    { slug: 'orange', name: 'Апельсин', category: 'fruits', unit: 'кг', price: 150, perishable: true,
      aliases: ['апельсин', 'апельсины', 'цитрус'], kcal100: 47, protein100: 0.9, fat100: 0.1, carbs100: 12 },
    { slug: 'lemon', name: 'Лимон', category: 'fruits', unit: 'шт', price: 20, perishable: true,
      aliases: ['лимон'], kcal100: 34, protein100: 0.9, fat100: 0.1, carbs100: 3, pieceWeight: 100 },
  ];
  newFruits.forEach(nf => {
    if (!s.products.some(p => p.slug === nf.slug)) {
      s.products.push({ ...nf, atHome: false, source: 'seed', seedSnapshot: { ...nf } });
      changed = true;
    }
  });

  // Рецепты, если их ещё нет
  if (!s.recipes) {
    s.recipes = (seed?.recipes || []).map(r => ({
      ...r, source: 'seed', seedSnapshot: { ...r },
    }));
    changed = true;
  }

  // Автопривязка блюд к рецептам
  if (s.recipes && s.dishes) {
    s.dishes.forEach(d => {
      if (!d.recipeSlug) {
        const rec = s.recipes.find(r =>
          r.slug === d.slug ||
          (r.name || '').toLowerCase() === (d.name || '').toLowerCase()
        );
        if (rec) {
          d.recipeSlug = rec.slug;
          if (d.seedSnapshot) d.seedSnapshot.recipeSlug = rec.slug;
          changed = true;
        }
      }
    });
  }

  // Снимки seed-записей, если отсутствуют
  (s.products || []).forEach(p => {
    if (p.source === 'seed' && !p.seedSnapshot) {
      p.seedSnapshot = { ...p };
      delete p.seedSnapshot.atHome;
      delete p.seedSnapshot.source;
      delete p.seedSnapshot.seedSnapshot;
      changed = true;
    }
  });
  (s.dishes || []).forEach(d => {
    if (d.source === 'seed' && !d.seedSnapshot) {
      d.seedSnapshot = { ...d };
      delete d.seedSnapshot.source;
      delete d.seedSnapshot.seedSnapshot;
      delete d.seedSnapshot.useManualKcal;
      delete d.seedSnapshot.useManualMacros;
      delete d.seedSnapshot.manualKcal;
      delete d.seedSnapshot.manualProtein;
      delete d.seedSnapshot.manualFat;
      delete d.seedSnapshot.manualCarbs;
      delete d.seedSnapshot.manualNote;
      changed = true;
    }
  });
  (s.recipes || []).forEach(r => {
    if (r.source === 'seed' && !r.seedSnapshot) {
      r.seedSnapshot = { ...r };
      delete r.seedSnapshot.source;
      delete r.seedSnapshot.seedSnapshot;
      changed = true;
    }
  });

  if (changed) saveState();
  return changed;
}

// ============ Категории ============

export function getCategories() { return state.categories || []; }
export function getCategory(slug) { return (state.categories || []).find(c => c.slug === slug); }

// ============ Продукты ============

export function getProducts() { return state.products || []; }
export function getProduct(slug) { return (state.products || []).find(p => p.slug === slug); }

export function addProduct(product) {
  if (!state.products) state.products = [];
  state.products.push(product);
  saveState();
}

export function updateProduct(slug, patch) {
  const idx = (state.products || []).findIndex(p => p.slug === slug);
  if (idx === -1) return false;
  state.products[idx] = { ...state.products[idx], ...patch };
  saveState();
  return true;
}

function trackDeletedSeed(type, slug) {
  if (!state.settings) state.settings = {};
  if (!state.settings.deletedSeed) state.settings.deletedSeed = [];
  if (!state.settings.deletedSeed.some(d => d.type === type && d.slug === slug)) {
    state.settings.deletedSeed.push({ type, slug });
  }
}

export function deleteProduct(slug) {
  const p = (state.products || []).find(x => x.slug === slug);
  if (p && p.source === 'seed') trackDeletedSeed('product', slug);
  state.products = (state.products || []).filter(x => x.slug !== slug);
  Object.keys(state.purchases || {}).forEach(w => {
    if (state.purchases[w]) delete state.purchases[w][slug];
  });
  saveState();
}

export function slugify(str) {
  const map = {
    'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh','з':'z',
    'и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o','п':'p','р':'r',
    'с':'s','т':'t','у':'u','ф':'f','х':'h','ц':'ts','ч':'ch','ш':'sh','щ':'sch',
    'ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya',
  };
  return (str || '').toLowerCase().split('').map(c => map[c] ?? c).join('')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';
}

export function uniqueSlug(base, existing) {
  let slug = base;
  let i = 2;
  while (existing.includes(slug)) { slug = base + '-' + i; i++; }
  return slug;
}

export function getSchemaVersion() { return SCHEMA_VERSION; }

// ============ Блюда ============

export function getDishes() { return state.dishes || []; }
export function getDish(slug) { return (state.dishes || []).find(d => d.slug === slug); }

export function addDish(dish) {
  if (!state.dishes) state.dishes = [];
  state.dishes.push(dish);
  saveState();
}

export function updateDish(slug, patch) {
  const idx = (state.dishes || []).findIndex(d => d.slug === slug);
  if (idx === -1) return false;
  state.dishes[idx] = { ...state.dishes[idx], ...patch };
  saveState();
  return true;
}

export function deleteDish(slug) {
  const d = (state.dishes || []).find(x => x.slug === slug);
  if (d && d.source === 'seed') trackDeletedSeed('dish', slug);
  state.dishes = (state.dishes || []).filter(x => x.slug !== slug);
  saveState();
}

// ============ Рецепты ============

export function getRecipes() { return state.recipes || []; }
export function getRecipe(slug) { return (state.recipes || []).find(r => r.slug === slug); }

export function addRecipe(recipe) {
  if (!state.recipes) state.recipes = [];
  state.recipes.push(recipe);
  saveState();
}

export function updateRecipe(slug, patch) {
  const idx = (state.recipes || []).findIndex(r => r.slug === slug);
  if (idx === -1) return false;
  state.recipes[idx] = { ...state.recipes[idx], ...patch };
  saveState();
  return true;
}

export function deleteRecipe(slug) {
  const r = (state.recipes || []).find(x => x.slug === slug);
  if (r && r.source === 'seed') trackDeletedSeed('recipe', slug);
  state.recipes = (state.recipes || []).filter(x => x.slug !== slug);
  saveState();
}

// ============ Текущая неделя ============

export function getCurrentWeek() {
  return state?.settings?.currentWeek || 1;
}

export function setCurrentWeek(n) {
  if (!state.settings) state.settings = {};
  state.settings.currentWeek = n;
  saveState();
}

// ============ План ============

export function getPlanPositions(week) {
  return (state.plan || []).filter(p => p.week === week);
}

export function addPlanPosition(pos) {
  if (!state.plan) state.plan = [];
  state.plan.push(pos);
  saveState();
}

export function updatePlanPosition(id, patch) {
  const idx = (state.plan || []).findIndex(p => p.id === id);
  if (idx === -1) return false;
  state.plan[idx] = { ...state.plan[idx], ...patch };
  saveState();
  return true;
}

export function deletePlanPosition(id) {
  state.plan = (state.plan || []).filter(p => p.id !== id);
  saveState();
}

export function clearWeekPlan(week) {
  state.plan = (state.plan || []).filter(p => p.week !== week);
  saveState();
}

export function updateWeekServings(week, servings) {
  (state.plan || []).forEach(p => {
    if (p.week === week) p.servings = servings;
  });
  saveState();
}

export function getPeople() {
  return state?.settings?.people || 2;
}

export function setPeople(n) {
  if (!state.settings) state.settings = {};
  state.settings.people = n;
  saveState();
}

export function generatePlanId() {
  return 'p-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
}

// ============ Закупка ============

export function getPurchases(week) {
  if (!state.purchases) state.purchases = {};
  if (!state.purchases[week]) state.purchases[week] = {};
  return state.purchases[week];
}

export function setBought(week, productSlug, bought) {
  if (!state.purchases) state.purchases = {};
  if (!state.purchases[week]) state.purchases[week] = {};
  if (!state.purchases[week][productSlug]) state.purchases[week][productSlug] = {};
  state.purchases[week][productSlug].bought = !!bought;
  saveState();
}

export function resetBought(week) {
  if (!state.purchases) return;
  state.purchases[week] = {};
  saveState();
}

export function setAtHome(slug, value) {
  const p = (state.products || []).find(x => x.slug === slug);
  if (!p) return false;
  p.atHome = !!value;
  saveState();
  return true;
}

export function resetAtHome() {
  (state.products || []).forEach(p => { p.atHome = false; });
  saveState();
}

// ============ Тема ============

export function getTheme() {
  return state?.settings?.theme || 'auto';
}

export function setTheme(theme) {
  if (!state.settings) state.settings = {};
  state.settings.theme = theme;
  saveState();
}

// ============ Экспорт / Импорт / Сброс ============

export function exportState() {
  return JSON.stringify(state, null, 2);
}

export function importState(jsonStr) {
  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== 'object' ||
        !Array.isArray(parsed.products) || !Array.isArray(parsed.dishes)) {
      return { ok: false, error: 'Некорректный формат файла базы' };
    }
    state = parsed;
    if (!state.categories) state.categories = [];
    if (!state.plan) state.plan = [];
    if (!state.purchases) state.purchases = {};
    if (!state.recipes) state.recipes = [];
    if (!state.settings) state.settings = {};
    if (!state.settings.people) state.settings.people = 2;
    if (!state.settings.defaultUnit) state.settings.defaultUnit = 'кг';
    if (!state.settings.currentWeek) state.settings.currentWeek = 1;
    if (!state.settings.deletedSeed) state.settings.deletedSeed = [];
    if (!state.settings.theme) state.settings.theme = 'auto';
    saveState();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: 'Ошибка чтения JSON: ' + e.message };
  }
}

export function resetToSeed(seedData) {
  state = null;
  localStorage.removeItem(STORAGE_KEY);
  return initStateFromSeed(seedData);
}