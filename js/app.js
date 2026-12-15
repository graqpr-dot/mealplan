import { loadState, initStateFromSeed, getPlanPositions } from './storage.js';
import * as seed from './seed.js';
import { renderProductsTab } from './products.js';
import { renderDishesTab } from './dishes.js';
import { renderPlanTab } from './plan.js';
import { renderShoppingTab, setShoppingWeek } from './shopping.js';

const TABS = {
  products: { title: 'Продукты', render: renderProductsTab },
  dishes:   { title: 'Блюда',    render: renderDishesTab },
  plan:     { title: 'План',     render: renderPlanTab },
  shopping: { title: 'Закупка',  render: renderShoppingTab },
  recipes:  { title: 'Рецепты',  render: placeholder('Рецепты', 'Этап 5') },
};

let currentTab = 'products';
let currentWeek = 1;

function placeholder(title, stage) {
  return function (container) {
    container.innerHTML = `<div class="empty"><div>${title}</div><div class="muted">${stage} — будет реализовано позже</div></div>`;
  };
}

function init() {
  let state = loadState();
  if (!state) {
    state = initStateFromSeed({
      categories: seed.SEED_CATEGORIES,
      products: seed.SEED_PRODUCTS,
      dishes: seed.SEED_DISHES,
      version: seed.SEED_VERSION,
      date: seed.SEED_DATE,
    });
  }

  // Восстанавливаем неделю из последней позиции плана, если есть
  const positions = getPlanPositions ? null : null; // placeholder

  document.querySelectorAll('#app-nav button').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      if (!TABS[tab]) return;
      currentTab = tab;
      document.querySelectorAll('#app-nav button').forEach(b =>
        b.classList.toggle('active', b === btn)
      );
      document.getElementById('app-title').textContent = TABS[tab].title;
      const main = document.getElementById('app-main');
      main.innerHTML = '';
      TABS[tab].render(main);
    });
  });

  const main = document.getElementById('app-main');
  TABS[currentTab].render(main);
  document.getElementById('app-title').textContent = TABS[currentTab].title;
}

init();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js')
      .catch(err => console.error('SW registration failed', err));
  });
}