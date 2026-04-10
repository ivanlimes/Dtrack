(function () {
  const STORAGE_KEY = 'dcc_paid_cards_by_month_v1';
  const CURRENT_MONTH = new Date().toISOString().slice(0, 7);
  function loadState() { try { const raw = localStorage.getItem(STORAGE_KEY); const parsed = raw ? JSON.parse(raw) : {}; return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; } }
  function saveState(state) { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  function slugify(text) { return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
  function getRowId(row) {
    const firstCell = row.querySelector('td:first-child');
    if (!firstCell) return null;
    const strong = firstCell.querySelector('strong');
    const primary = strong ? strong.textContent.trim() : '';
    if (primary) return slugify(primary);
    const text = firstCell.textContent.trim().split(/\s{2,}|\n/)[0];
    return text ? slugify(text) : null;
  }
  function getMonthState() { const state = loadState(); return state[CURRENT_MONTH] && typeof state[CURRENT_MONTH] === 'object' ? state[CURRENT_MONTH] : {}; }
  function setPaid(accountId, isPaid) { const state = loadState(); state[CURRENT_MONTH] = state[CURRENT_MONTH] && typeof state[CURRENT_MONTH] === 'object' ? state[CURRENT_MONTH] : {}; if (isPaid) state[CURRENT_MONTH][accountId] = true; else delete state[CURRENT_MONTH][accountId]; saveState(state); }
  function applyPaidVisual(row, accountId) {
    const isPaid = !!getMonthState()[accountId];
    row.classList.toggle('dcc-paid-row', isPaid);
    const statusCell = row.children[10];
    if (statusCell) {
      let badge = statusCell.querySelector('.dcc-paid-badge');
      if (isPaid && !badge) { badge = document.createElement('span'); badge.className = 'dcc-paid-badge'; badge.textContent = 'Paid this month'; statusCell.appendChild(badge); }
      else if (!isPaid && badge) badge.remove();
    }
    const actionCell = row.children[11];
    if (actionCell) {
      let note = actionCell.querySelector('.dcc-paid-note');
      if (isPaid && !note) { note = document.createElement('div'); note.className = 'dcc-paid-note'; note.textContent = 'Marked paid this month'; actionCell.appendChild(note); }
      else if (!isPaid && note) note.remove();
      let btn = actionCell.querySelector('.dcc-paid-toggle');
      if (!btn) {
        btn = document.createElement('button'); btn.type = 'button'; btn.className = 'dcc-paid-toggle';
        btn.addEventListener('click', function (event) { event.preventDefault(); event.stopPropagation(); const currentlyPaid = !!getMonthState()[accountId]; setPaid(accountId, !currentlyPaid); renderPaidButtons(); });
        actionCell.insertBefore(btn, actionCell.firstChild);
      }
      btn.textContent = isPaid ? 'Paid' : 'Mark paid';
      btn.setAttribute('aria-pressed', String(isPaid));
      btn.classList.toggle('is-paid', isPaid);
    }
  }
  function renderPaidButtons() {
    const rows = Array.from(document.querySelectorAll('table tbody tr'));
    rows.forEach(row => { const accountId = getRowId(row); if (accountId) applyPaidVisual(row, accountId); });
  }
  const observer = new MutationObserver(() => renderPaidButtons());
  function start() { observer.observe(document.documentElement, { childList: true, subtree: true }); renderPaidButtons(); window.addEventListener('storage', renderPaidButtons); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();
})();
