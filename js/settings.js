import {
  getState, getPeople, setPeople, saveState,
  exportState, importState, resetToSeed,
  getSchemaVersion, getTheme, setTheme,
} from './storage.js';
import { applyTheme } from './theme.js';
import * as seed from './seed.js';
import { toast, escapeHtml } from './ui.js';
import { checkForSeedUpdates, showSeedUpdateModal } from './seedUpdate.js';
const SEED_DATA = {
  categories: seed.SEED_CATEGORIES,
  products: seed.SEED_PRODUCTS,
  dishes: seed.SEED_DISHES,
  recipes: seed.SEED_RECIPES,
  version: seed.SEED_VERSION,
  date: seed.SEED_DATE,
};

export function renderSettingsTab(container) {
  const state = getState();
  const settings = state.settings || {};

  container.innerHTML = `
    <div class="settings-section">
      <div class="settings-title">Основное</div>
      <div class="settings-row">
        <div>
          <div>Количество человек</div>
          <div class="muted" style="font-size:12px">По умолчанию для новых позиций плана</div>
        </div>
        <input type="number" id="set-people" class="input" style="width:80px" min="1" step="1" value="${getPeople()}">
      </div>
      <div class="settings-row">
        <div>
          <div>Единица по умолчанию</div>
          <div class="muted" style="font-size:12px">Для новых продуктов</div>
        </div>
        <select id="set-unit" class="select" style="width:100px">
          ${['кг', 'г'].map(u => `<option value="${u}" ${settings.defaultUnit === u ? 'selected' : ''}>${u}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="settings-row">
        <div>
          <div>Тема оформления</div>
          <div class="muted" style="font-size:12px">Светлая, тёмная или как в системе</div>
        </div>
        <select id="set-theme" class="select" style="width:130px">
          <option value="auto" ${settings.theme === 'auto' ? 'selected' : ''}>Авто</option>
          <option value="light" ${settings.theme === 'light' ? 'selected' : ''}>Светлая</option>
          <option value="dark" ${settings.theme === 'dark' ? 'selected' : ''}>Тёмная</option>
        </select>
      </div>
    <div class="settings-section">
      <div class="settings-title">База данных</div>
      <div class="settings-row">
        <div>
          <div>Экспорт базы</div>
          <div class="muted" style="font-size:12px">Скачать все продукты, блюда, план и рецепты в JSON</div>
        </div>
        <button class="btn" id="set-export">Экспорт</button>
      </div>
      <div class="settings-row">
        <div>
          <div>Импорт базы</div>
          <div class="muted" style="font-size:12px">Заменить текущую базу из файла JSON</div>
        </div>
        <button class="btn" id="set-import">Импорт</button>
        <input type="file" id="set-import-file" accept=".json,application/json" style="display:none">
      </div>
      <div class="settings-row">
        <div>
          <div style="color:var(--danger)">Сбросить к стартовому набору</div>
          <div class="muted" style="font-size:12px">Удалит все ваши продукты, блюда, план и рецепты</div>
        </div>
        <button class="btn btn-danger" id="set-reset">Сбросить</button>
      </div>
    </div>

    <div class="settings-section">
      <div class="settings-title">Информация</div>
      <div class="settings-row">
        <div>
          <div>Версия seed в базе</div>
          <div class="muted" style="font-size:12px">В приложении: ${escapeHtml(SEED_DATA.version)}</div>
        </div>
        <div class="muted">${escapeHtml(settings.seedVersion || '—')}${settings.seedVersion !== SEED_DATA.version ? ' → ' + escapeHtml(SEED_DATA.version) : ''}</div>
      </div>
      <div class="settings-row">
        <div>Дата сборки seed</div>
        <div class="muted">${escapeHtml(settings.seedDate || '—')}</div>
      </div>
      <div class="settings-row">
        <div>Дата сборки seed</div>
        <div class="muted">${escapeHtml(settings.seedDate || '—')}</div>
      </div>
      <div class="settings-row">
        <div>Версия схемы</div>
        <div class="muted">${escapeHtml(getSchemaVersion())}</div>
      </div>
      <div class="settings-row">
        <div>Текущая неделя</div>
        <div class="muted">${settings.currentWeek || 1}</div>
      </div>
      <div class="settings-row">
        <div>
          <div>Обновления стартового набора</div>
          <div class="muted" style="font-size:12px">Проверить новые продукты, блюда и рецепты</div>
        </div>
        <button class="btn" id="set-check-seed">Проверить</button>
      </div>
    </div>
  `;
  container.querySelector('#set-theme').addEventListener('change', e => {
    setTheme(e.target.value);
    applyTheme(e.target.value);
    toast('Тема изменена', 'success');
  });
  container.querySelector('#set-people').addEventListener('change', e => {
    const n = parseInt(e.target.value, 10);
    if (n > 0) { setPeople(n); toast('Сохранено', 'success'); }
    else e.target.value = getPeople();
  });

  container.querySelector('#set-unit').addEventListener('change', e => {
    const s = getState();
    if (!s.settings) s.settings = {};
    s.settings.defaultUnit = e.target.value;
    saveState();
    toast('Сохранено', 'success');
  });

  container.querySelector('#set-export').addEventListener('click', () => {
    const json = exportState();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const date = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `mealplan-backup-${date}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('Файл скачан', 'success');
  });

  const fileInput = container.querySelector('#set-import-file');
  container.querySelector('#set-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (!confirm('Заменить текущую базу данными из файла?')) return;
      const res = importState(String(reader.result || ''));
      if (!res.ok) { toast(res.error, 'error'); return; }
      toast('База импортирована', 'success');
      setTimeout(() => location.reload(), 600);
    };
    reader.readAsText(file);
  });

  container.querySelector('#set-reset').addEventListener('click', () => {
    if (!confirm('Сбросить к стартовому набору?\nВсе ваши продукты, блюда, план и рецепты будут удалены.')) return;
    resetToSeed(SEED_DATA);
    toast('Сброшено к стартовому набору', 'success');
    setTimeout(() => location.reload(), 600);
  });
  container.querySelector('#set-check-seed').addEventListener('click', () => {
    const plan = checkForSeedUpdates(SEED_DATA);
    if (!plan.hasUpdates && plan.versionOld === plan.versionNew) {
      toast('У вас актуальная версия стартового набора', 'success');
      return;
    }
    if (!plan.hasUpdates) {
      // только версия измениласьSS
      const st = getState();
      if (!st.settings) st.settings = {};
      st.settings.seedVersion = plan.versionNew;
      st.settings.seedDate = plan.dateNew;
      saveState();
      toast('Стартовый набор актуален (версия обновлена)', 'success');
      renderSettingsTab(container);
      return;
    }
    showSeedUpdateModal(plan, SEED_DATA, () => {
      renderSettingsTab(container);
    });
  });
}