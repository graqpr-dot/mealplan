import {
  getPlanPositions, getDish, getProduct, getProducts,
  getCategories, getCategory, getPeople, getPurchases,
  setBought, resetBought, setAtHome, resetAtHome,
} from './storage.js';
import { toast, escapeHtml } from './ui.js';

let uiState = { week: 1, expanded: new Set() };

// ============ Утилиты ============

function convertToBaseUnit(qty, fromUnit, product) {
  if (qty == null || isNaN(qty)) return null;
  const to = product.unit;
  if (fromUnit === to) return qty;
  if (to === 'кг' && fromUnit === 'г') return qty / 1000;
  if (to === 'г' && fromUnit === 'кг') return qty * 1000;
  if (to === 'л' && fromUnit === 'мл') return qty / 1000;
  if (to === 'мл' && fromUnit === 'л') return qty * 1000;
  if (to === 'кг' && fromUnit === 'мл') return qty / 1000; // 1 мл ≈ 1 г
  if (to === 'кг' && fromUnit === 'л') return qty;
  if (to === 'л' && fromUnit === 'г') return qty / 1000; // 1 г ≈ 1 мл
  if (to === 'л' && fromUnit === 'кг') return qty;
  return null;
}

function formatQty(qty, unit) {
  if (qty == null) return '—';
  if (unit === 'кг') {
    if (qty < 1) return `${Math.round(qty * 1000)} г`;
    return `${(Math.round(qty * 100) / 100).toString().replace('.', ',')} кг`;
  }
  if (unit === 'л') {
    if (qty < 1) return `${Math.round(qty * 1000)} мл`;
    return `${(Math.round(qty * 100) / 100).toString().replace('.', ',')} л`;
  }
  if (unit === 'г') return `${Math.round(qty)} г`;
  if (unit === 'мл') return `${Math.round(qty)} мл`;
  if (unit === 'шт') {
    if (Number.isInteger(qty)) return `${qty} шт`;
    return `${(Math.round(qty * 10) / 10).toString().replace('.', ',')} шт`;
  }
  return `${qty} ${unit}`;
}

function formatMoney(n) {
  if (n == null) return '—';
  const rounded = Math.round(n * 100) / 100;
  return rounded.toFixed(2).replace(/\.?0+$/, '').replace('.', ',') + ' ₽';
}

const DAY_SHORT = { 'пн': 'Пн', 'вт': 'Вт', 'ср': 'Ср', 'чт': 'Чт', 'пт': 'Пт', 'сб': 'Сб', 'вс': 'Вс' };

// ============ Агрегация ============

function aggregate(week) {
  const agg = {};
  let skipped = 0;

  getPlanPositions(week).forEach(pos => {
    if (!pos.enabled) return;
    const dish = getDish(pos.dishSlug);
    if (!dish) return;
    (dish.ingredients || []).forEach(ing => {
      const product = getProduct(ing.product);
      if (!product) return;
      const baseQty = convertToBaseUnit(ing.qty, ing.unit, product);
      if (baseQty == null) { skipped++; return; }
      const total = baseQty * pos.servings;
      if (!agg[product.slug]) agg[product.slug] = { product, qty: 0, sources: [] };
      agg[product.slug].qty += total;
      agg[product.slug].sources.push({
        dishName: dish.name,
        day: pos.day,
        meal: pos.meal,
        servings: pos.servings,
        qty: total,
      });
    });
  });

  return { agg, skipped };
}

// ============ Вкладка ============

export function renderShoppingTab(container) {
  container.innerHTML = `
    <div class="shopping-header">
      <div class="shopping-summary" id="shopping-summary"></div>
      <div class="shopping-actions">
        <button class="btn btn-ghost" id="shop-reset-bought">Сбросить галочки</button>
        <button class="btn btn-ghost" id="shop-reset-athome">Сбросить «есть дома»</button>
      </div>
    </div>
    <div id="shop-list"></div>
    <div class="shopping-total" id="shop-total"></div>
  `;

  container.querySelector('#shop-reset-bought').addEventListener('click', () => {
    if (confirm('Сбросить все галочки «куплено» на неделе ' + uiState.week + '?')) {
      resetBought(uiState.week);
      renderList();
    }
  });
  container.querySelector('#shop-reset-athome').addEventListener('click', () => {
    if (confirm('Сбросить «есть дома» у всех продуктов?')) {
      resetAtHome();
      renderList();
    }
  });

  renderList();
}

function renderList() {
  const listEl = document.getElementById('shop-list');
  const summaryEl = document.getElementById('shopping-summary');
  const totalEl = document.getElementById('shop-total');
  if (!listEl) return;

  const week = uiState.week;
  const people = getPeople();
  const purchases = getPurchases(week);
  const { agg, skipped } = aggregate(week);

  const entries = Object.values(agg).filter(e => e.qty > 0);
  if (entries.length === 0) {
    summaryEl.innerHTML = `<div class="muted">План: неделя ${week} · Чел.: ${people}</div>`;
    listEl.innerHTML = `<div class="empty">Нет продуктов. Добавьте блюда в план на вкладке «План».</div>`;
    totalEl.innerHTML = '';
    return;
  }

  summaryEl.innerHTML = `
    <div><b>План: неделя ${week}</b> · Чел.: ${people}</div>
    ${skipped > 0 ? `<div class="muted" style="color:var(--warn)">${skipped} ингредиент(ов) не переведены в единицы продуктов</div>` : ''}
  `;

  // Группировка: категория → perishable (true/false)
  const groups = {};
  entries.forEach(e => {
    const cat = e.product.category || 'other';
    const perish = e.product.perishable ? 'week' : 'once';
    if (!groups[cat]) groups[cat] = { week: [], once: [] };
    groups[cat][perish].push(e);
  });

  const cats = getCategories().slice().sort((a, b) => a.order - b.order);
  const orderedCats = cats.filter(c => groups[c.slug])
    .concat(Object.keys(groups).filter(s => !cats.find(c => c.slug === s))
      .map(s => ({ slug: s, name: 'Прочее', order: 999 })));

  const catOrder = {};
  getCategories().forEach(c => { catOrder[c.slug] = c.order; });

  let totalSum = 0;
  let noPriceCount = 0;
  let atHomeCount = 0;

  const html = orderedCats.map(cat => {
    const g = groups[cat.slug];
    if (!g) return '';
    const hasWeek = g.week.length > 0;
    const hasOnce = g.once.length > 0;
    if (!hasWeek && !hasOnce) return '';

    const renderGroup = (list, title) => {
      if (!list.length) return '';
      list.sort((a, b) => a.product.name.localeCompare(b.product.name, 'ru'));
      return `
        <div class="shopping-subsection">
          <div class="shopping-subtitle">${title}</div>
          ${list.map(e => renderRow(e, week, purchases, (sum, noPrice, atHome) => {
            totalSum += sum;
            if (noPrice) noPriceCount++;
            if (atHome) atHomeCount++;
          })).join('')}
        </div>
      `;
    };

    return `
      <div class="shopping-category">
        <div class="shopping-category-title">${escapeHtml(cat.name)}</div>
        ${renderGroup(g.week, 'Каждую неделю')}
        ${renderGroup(g.once, 'Один раз на неделю')}
      </div>
    `;
  }).join('');

  listEl.innerHTML = html;

  // Пересчёт суммы — нужно вызвать renderRow с коллбэком ещё раз
  // (см. renderRow ниже — она возвращает html и вызывает callback)
  // Поэтому пересчитаем сумму по данным
  recomputeTotals(entries, week, purchases);

  totalEl.innerHTML = `
    <div class="shopping-total-sum">Итого: <b>${formatMoney(uiState._totalSum || 0)}</b></div>
    <div class="muted" style="font-size:12px">
      ${uiState._noPriceCount ? `Без цены: ${uiState._noPriceCount} · ` : ''}
      ${uiState._atHomeCount ? `Есть дома: ${uiState._atHomeCount}` : ''}
    </div>
  `;

  // Обработчики
    // Обработчики
  listEl.querySelectorAll('.bought-check').forEach(cb => {
    cb.addEventListener('click', e => e.stopPropagation());
    cb.addEventListener('change', e => {
      const slug = e.target.closest('.shopping-row').dataset.slug;
      setBought(week, slug, e.target.checked);
      if (e.target.checked) setAtHome(slug, false);
      renderList();
    });
  });

  listEl.querySelectorAll('.athome-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const slug = btn.closest('.shopping-row').dataset.slug;
      const product = getProduct(slug);
      const newVal = !product?.atHome;
      setAtHome(slug, newVal);
      if (newVal) setBought(week, slug, false);
      renderList();
    });
  });

  listEl.querySelectorAll('.row-main').forEach(main => {
    main.addEventListener('click', (e) => {
      if (e.target.closest('.bought-check')) return;
      if (e.target.closest('.athome-btn')) return;
      const slug = main.closest('.shopping-row').dataset.slug;
      if (uiState.expanded.has(slug)) uiState.expanded.delete(slug);
      else uiState.expanded.add(slug);
      renderList();
    });
  });
}
function renderRow(e, week, purchases, _ignored) {
  const { product, qty, sources } = e;
  const bought = !!(purchases[product.slug]?.bought);
  const atHome = !!product.atHome;
  const price = product.price != null ? qty * product.price : null;
  const expanded = uiState.expanded.has(product.slug);

  const rowClass = [
    'shopping-row',
    bought ? 'row-bought' : '',
    atHome ? 'row-athome' : '',
  ].filter(Boolean).join(' ');

  const priceHtml = price != null
    ? `<div class="row-price">${formatMoney(price)}</div>`
    : `<div class="row-price row-noprice">цена не указана</div>`;

  let expandHtml = '';
  if (expanded) {
    const srcHtml = sources
      .map(s => `<div class="src-row">${escapeHtml(s.dishName)} — ${DAY_SHORT[s.day]}, ${s.meal} — ${s.servings} порц. — ${formatQty(s.qty, product.unit)}</div>`)
      .join('');
    expandHtml = `
      <div class="row-expand">
        <div class="muted" style="font-size:12px;margin-bottom:4px">Из блюд:</div>
        ${srcHtml}
      </div>
    `;
  }

  return `
    <div class="${rowClass}" data-slug="${product.slug}">
      <div class="row-main-wrap">
        <div class="row-main">
          <input type="checkbox" class="bought-check" ${bought ? 'checked' : ''}>
          <div class="row-title-wrap">
            <div class="row-title">${escapeHtml(product.name)}${atHome ? ' <span class="athome-badge">есть дома</span>' : ''}</div>
            <div class="row-sub">${formatQty(qty, product.unit)}</div>
          </div>
          <button class="athome-btn ${atHome ? 'active' : ''}" title="Есть дома">🏠</button>
        </div>
        ${priceHtml}
      </div>
      ${expandHtml}
    </div>
  `;
}

function recomputeTotals(entries, week, purchases) {
  let sum = 0, noPrice = 0, atHome = 0;
  entries.forEach(e => {
    const { product, qty } = e;
    const bought = !!(purchases[product.slug]?.bought);
    const home = !!product.atHome;
    if (home) { atHome++; return; }
    if (bought) return;
    if (product.price == null) { noPrice++; return; }
    sum += qty * product.price;
  });
  uiState._totalSum = sum;
  uiState._noPriceCount = noPrice;
  uiState._atHomeCount = atHome;
}

// ============ Внешний API ============

export function setShoppingWeek(week) {
  uiState.week = week;
  uiState.expanded.clear();
}