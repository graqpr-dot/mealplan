import {
  getProducts, getProduct, getCategories, getCategory,
  addProduct, updateProduct, deleteProduct, slugify, uniqueSlug,
} from './storage.js';
import { toast, openModal, closeModal, escapeHtml } from './ui.js';

let uiState = { search: '', category: '' };

export function renderProductsTab(container) {
  container.innerHTML = `
    <div class="toolbar">
      <input type="search" id="prod-search" class="search"
             placeholder="Поиск по названию или алиасу…"
             value="${escapeHtml(uiState.search)}">
      <select id="prod-category" class="select">
        <option value="">Все категории</option>
        ${getCategories().slice().sort((a,b)=>a.order-b.order).map(c =>
          `<option value="${c.slug}" ${uiState.category===c.slug?'selected':''}>${escapeHtml(c.name)}</option>`
        ).join('')}
      </select>
      <button class="btn btn-primary" id="prod-add">+ Продукт</button>
    </div>
    <div id="prod-list" class="list"></div>
  `;
  container.querySelector('#prod-search').addEventListener('input', e => {
    uiState.search = e.target.value; renderList();
  });
  container.querySelector('#prod-category').addEventListener('change', e => {
    uiState.category = e.target.value; renderList();
  });
  container.querySelector('#prod-add').addEventListener('click', () => openProductForm(null));
  renderList();
}

function renderList() {
  const listEl = document.getElementById('prod-list');
  if (!listEl) return;

  const q = uiState.search.trim().toLowerCase();
  let items = getProducts().slice();

  if (uiState.category) items = items.filter(p => p.category === uiState.category);
  if (q) {
    items = items.filter(p =>
      p.name.toLowerCase().includes(q) ||
      (p.aliases || []).some(a => a.toLowerCase().includes(q))
    );
  }

  const catOrder = {};
  getCategories().forEach(c => { catOrder[c.slug] = c.order; });
  items.sort((a, b) =>
    (catOrder[a.category] || 99) - (catOrder[b.category] || 99) ||
    a.name.localeCompare(b.name, 'ru')
  );

  if (items.length === 0) {
    listEl.innerHTML = `<div class="empty">Ничего не найдено</div>`;
    return;
  }

  listEl.innerHTML = items.map(p => {
    const cat = getCategory(p.category);
    const badges = [];
    const hasKcal = p.kcal100 != null;
    const hasMacros = p.protein100 != null && p.fat100 != null && p.carbs100 != null;
    if (!hasKcal && !hasMacros) badges.push('<span class="badge badge-warn">нет ккал</span>');
    else if (!hasMacros) badges.push('<span class="badge badge-warn">нет БЖУ</span>');
    if (p.price == null) badges.push('<span class="badge badge-muted">нет цены</span>');

    const subParts = [cat?.name || 'Прочее', p.unit];
    if (p.price != null) subParts.push(`${p.price} ₽/${p.unit}`);

    return `
      <div class="card-row" data-slug="${p.slug}">
        <div class="card-row-main">
          <div class="card-row-title">${escapeHtml(p.name)}</div>
          <div class="card-row-sub">${escapeHtml(subParts.join(' · '))}</div>
        </div>
        <div class="card-row-badges">${badges.join('')}</div>
      </div>
    `;
  }).join('');

  listEl.querySelectorAll('.card-row').forEach(el => {
    el.addEventListener('click', () => openProductForm(el.dataset.slug));
  });
}

function openProductForm(slug) {
  const isNew = !slug;
  const p = isNew
    ? {
        slug: '', name: '', category: 'other', unit: 'кг',
        price: null, perishable: false, aliases: [],
        kcal100: null, protein100: null, fat100: null, carbs100: null,
        pieceWeight: null, note: '',
      }
    : { ...getProduct(slug) };

  if (!p || (!isNew && !p.slug)) {
    toast('Продукт не найден', 'error');
    return;
  }

  const content = document.createElement('div');
  content.className = 'form';
  content.innerHTML = `
    <div class="form-row">
      <label>Название</label>
      <input id="f-name" class="input" value="${escapeHtml(p.name)}">
    </div>
    <div class="form-grid">
      <div class="form-row">
        <label>Категория</label>
        <select id="f-category" class="select">
          ${getCategories().slice().sort((a,b)=>a.order-b.order).map(c =>
            `<option value="${c.slug}" ${p.category===c.slug?'selected':''}>${escapeHtml(c.name)}</option>`
          ).join('')}
        </select>
      </div>
      <div class="form-row">
        <label>Единица</label>
        <select id="f-unit" class="select">
          ${['кг','г','л','мл','шт'].map(u =>
            `<option value="${u}" ${p.unit===u?'selected':''}>${u}</option>`
          ).join('')}
        </select>
      </div>
      <div class="form-row">
        <label>Цена за единицу</label>
        <input id="f-price" class="input" type="number" step="0.01" value="${p.price ?? ''}">
      </div>
      <div class="form-row">
        <label>Скоропортящийся</label>
        <input id="f-perishable" type="checkbox" ${p.perishable?'checked':''}>
      </div>
    </div>
    <div class="form-row">
      <label>Алиасы (через запятую)</label>
      <input id="f-aliases" class="input" value="${escapeHtml((p.aliases||[]).join(', '))}">
    </div>
    <div class="form-section-title">Питательность на 100 г</div>
    <div class="form-grid">
      <div class="form-row">
        <label>Ккал</label>
        <input id="f-kcal" class="input" type="number" step="0.1" value="${p.kcal100 ?? ''}">
      </div>
      <div class="form-row">
        <label>Белки</label>
        <input id="f-protein" class="input" type="number" step="0.1" value="${p.protein100 ?? ''}">
      </div>
      <div class="form-row">
        <label>Жиры</label>
        <input id="f-fat" class="input" type="number" step="0.1" value="${p.fat100 ?? ''}">
      </div>
      <div class="form-row">
        <label>Углеводы</label>
        <input id="f-carbs" class="input" type="number" step="0.1" value="${p.carbs100 ?? ''}">
      </div>
      <div class="form-row" id="f-piece-row" style="${p.unit==='шт'?'':'display:none'}">
        <label>Вес одной штуки, г</label>
        <input id="f-piece" class="input" type="number" step="1" value="${p.pieceWeight ?? ''}">
      </div>
    </div>
    <div class="form-row">
      <label>Заметка</label>
      <textarea id="f-note" class="input" rows="2">${escapeHtml(p.note||'')}</textarea>
    </div>
  `;

  const modal = openModal({
    title: isNew ? 'Новый продукт' : 'Продукт',
    content,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: closeModal },
      { label: 'Сохранить', className: 'btn-primary', onClick: () => {
          const data = readForm();
          const err = validate(data, slug);
          if (err) { toast(err, 'error'); return; }
          if (isNew) {
            const baseSlug = slugify(data.name);
            const existing = getProducts().map(x => x.slug);
            data.slug = uniqueSlug(baseSlug, existing);
            data.source = 'manual';
            data.atHome = false;
            addProduct(data);
            toast('Продукт добавлен', 'success');
          } else {
            updateProduct(slug, data);
            toast('Сохранено', 'success');
          }
          closeModal();
          renderList();
        }
      },
    ],
  });

  content.querySelector('#f-unit').addEventListener('change', e => {
    content.querySelector('#f-piece-row').style.display = e.target.value === 'шт' ? '' : 'none';
  });

  if (!isNew) {
    const footer = modal.querySelector('.modal-footer');
    const del = document.createElement('button');
    del.className = 'btn btn-danger';
    del.textContent = 'Удалить';
    del.onclick = () => {
      if (confirm('Удалить продукт "' + p.name + '"?')) {
        deleteProduct(slug);
        toast('Удалено', 'success');
        closeModal();
        renderList();
      }
    };
    footer.prepend(del);
  }
}

function readForm() {
  const num = id => {
    const v = document.getElementById(id).value.trim();
    return v === '' ? null : parseFloat(v);
  };
  return {
    name: document.getElementById('f-name').value.trim(),
    category: document.getElementById('f-category').value,
    unit: document.getElementById('f-unit').value,
    price: num('f-price'),
    perishable: document.getElementById('f-perishable').checked,
    aliases: document.getElementById('f-aliases').value
      .split(',').map(s => s.trim().toLowerCase()).filter(Boolean),
    kcal100: num('f-kcal'),
    protein100: num('f-protein'),
    fat100: num('f-fat'),
    carbs100: num('f-carbs'),
    pieceWeight: num('f-piece'),
    note: document.getElementById('f-note').value.trim(),
  };
}

function validate(data, slug) {
  if (!data.name) return 'Укажите название';
  if (!data.category) return 'Выберите категорию';
  if (!['кг','г','л','мл','шт'].includes(data.unit)) return 'Некорректная единица';
  if (data.price != null && data.price < 0) return 'Цена не может быть отрицательной';
  if (data.kcal100 != null && data.kcal100 < 0) return 'Ккал не может быть отрицательной';
  for (const k of ['protein100','fat100','carbs100']) {
    if (data[k] != null && data[k] < 0) return 'БЖУ не могут быть отрицательными';
  }
  const dup = getProducts().find(x =>
    x.name.toLowerCase() === data.name.toLowerCase() && x.slug !== slug
  );
  if (dup) return 'Продукт с таким названием уже есть';
  return null;
}