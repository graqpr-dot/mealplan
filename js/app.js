import { loadState, initStateFromSeed } from './storage.js';
import * as seed from './seed.js';
import { renderProductsTab } from './products.js';
import { renderDishesTab } from './dishes.js';
import { renderPlanTab } from './plan.js';
import { renderShoppingTab } from './shopping.js';
import { renderRecipesTab, openRecipeBySlug } from './recipes.js';
import { renderSettingsTab } from './settings.js';
import { runAutoSeedCheck } from './seedUpdate.js';
import { loadState, initStateFromSeed, getTheme } from './storage.js';
import { applyTheme } from './theme.js';

const TABS = {
  products: { title: 'Продукты',  render: renderProductsTab },
  dishes:   { title: 'Блюда',     render: renderDishesTab },
  plan:     { title: 'План',      render: renderPlanTab },
  shopping: { title: 'Закупка',   render: renderShoppingTab },
  recipes:  { title: 'Рецепты',   render: renderRecipesTab },
  settings: { title: 'Настройки', render: renderSettingsTab },
};

let currentTab = 'products';

function switchTab(tab) {
  if (!TABS[tab]) return;
  currentTab = tab;
  document.querySelectorAll('#app-nav button').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === tab)
  );
  document.getElementById('app-title').textContent = TABS[tab].title;
  const main = document.getElementById('app-main');
  main.innerHTML = '';
  TABS[tab].render(main);
}

function init() {
  const seedData = {
    categories: seed.SEED_CATEGORIES,
    products: seed.SEED_PRODUCTS,
    dishes: seed.SEED_DISHES,
    recipes: seed.SEED_RECIPES,
    version: seed.SEED_VERSION,
    date: seed.SEED_DATE,
  };

  let state = loadState(seedData);
  if (!state) {
    state = initStateFromSeed(seedData);
  }

  document.querySelectorAll('#app-nav button').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  window.addEventListener('open-recipe', e => {
    switchTab('recipes');
    openRecipeBySlug(e.detail);
  });

  switchTab(currentTab);
  runAutoSeedCheck(seedData);
}

init();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .catch(err => console.error('SW registration failed', err));
  });
  applyTheme(getTheme());
}