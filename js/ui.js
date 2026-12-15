export function toast(message, type = 'info') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = 'toast toast-' + type;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .3s';
    setTimeout(() => el.remove(), 300);
  }, 2500);
}

export function openModal({ title, content, actions = [] }) {
  const root = document.getElementById('modal-root');
  root.innerHTML = '';
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const modal = document.createElement('div');
  modal.className = 'modal';

  const header = document.createElement('div');
  header.className = 'modal-header';
  header.textContent = title;

  const body = document.createElement('div');
  body.className = 'modal-body';
  if (typeof content === 'string') body.innerHTML = content;
  else body.appendChild(content);

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  actions.forEach(a => {
    const btn = document.createElement('button');
    btn.className = 'btn ' + (a.className || '');
    btn.textContent = a.label;
    btn.onclick = () => a.onClick?.();
    footer.appendChild(btn);
  });

  modal.append(header, body, footer);
  overlay.appendChild(modal);
  root.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) closeModal(); };
  return modal;
}

export function closeModal() {
  document.getElementById('modal-root').innerHTML = '';
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;',
  }[c]));
}