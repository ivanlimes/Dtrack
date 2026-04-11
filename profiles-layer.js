
(function () {
  const BASE_DB_NAME = 'debt-command-center';
  const PROFILES_KEY = 'dcc_profiles_v1';
  const ACTIVE_PROFILE_KEY = 'dcc_active_profile_id_v1';
  const DESTINATION_KEY = 'dcc_profile_last_destination_v1';
  const NEW_PROFILE_PREFIX = 'debt-command-center__profile__';
  const DESTINATIONS = ['Dashboard', 'Cards', 'Payment Plan', 'Calendar', 'Settings'];
  const SNAPSHOT_PREFIX = 'dcc_profile_snapshot_v2_';
  const STORES = ['accounts','payments','payoffPlans','preferences','appMeta'];

  function nowIso(){ return new Date().toISOString(); }
  function uid(prefix){ return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2,10); }
  function normalizeText(v){ return String(v || '').replace(/\s+/g,' ').trim(); }
  function slugify(value) {
    return String(value || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profile';
  }
  function safeParse(raw, fallback){ try{ const p=JSON.parse(raw); return p && typeof p==='object' ? p : fallback; }catch{ return fallback; } }

  function buildDefaultProfile(){
    const t = nowIso();
    return { id:'profile_default', displayName:'Default profile', notes:null, isArchived:false, createdAt:t, updatedAt:t, dbName:BASE_DB_NAME, isLegacyBase:true };
  }
  function loadState(){
    const raw = localStorage.getItem(PROFILES_KEY);
    if(!raw) return null;
    const parsed = safeParse(raw, null);
    if(!parsed || !Array.isArray(parsed.profiles)) return null;
    return parsed;
  }
  function saveState(state){ localStorage.setItem(PROFILES_KEY, JSON.stringify(state)); }
  function ensureState(){
    let state = loadState();
    let mutated = false;
    if(!state){ state = { version:1, profiles:[buildDefaultProfile()] }; mutated = true; }
    state.profiles = (state.profiles || []).map((profile, index) => {
      if(!profile || typeof profile !== 'object') return null;
      const isBase = index === 0 && (!profile.dbName || profile.dbName === BASE_DB_NAME || profile.id === 'profile_default');
      return {
        id: typeof profile.id === 'string' && profile.id ? profile.id : uid('profile'),
        displayName: typeof profile.displayName === 'string' && profile.displayName.trim() ? profile.displayName.trim() : 'Untitled profile',
        notes: typeof profile.notes === 'string' ? profile.notes : null,
        isArchived: !!profile.isArchived,
        createdAt: typeof profile.createdAt === 'string' ? profile.createdAt : nowIso(),
        updatedAt: typeof profile.updatedAt === 'string' ? profile.updatedAt : nowIso(),
        dbName: typeof profile.dbName === 'string' && profile.dbName ? profile.dbName : (isBase ? BASE_DB_NAME : NEW_PROFILE_PREFIX + slugify(profile.id || uid('profile'))),
        isLegacyBase: profile.isLegacyBase === true || isBase,
      };
    }).filter(Boolean);
    if(!state.profiles.length){ state.profiles = [buildDefaultProfile()]; mutated = true; }
    const active = localStorage.getItem(ACTIVE_PROFILE_KEY);
    if(!active || !state.profiles.some(p => p.id === active && !p.isArchived)){
      const fallback = state.profiles.find(p=>!p.isArchived) || state.profiles[0];
      localStorage.setItem(ACTIVE_PROFILE_KEY, fallback.id);
      mutated = true;
    }
    if(mutated) saveState(state);
    return state;
  }
  function getState(){ return ensureState(); }
  function getActiveProfile(){
    const state = ensureState();
    const activeId = localStorage.getItem(ACTIVE_PROFILE_KEY);
    return state.profiles.find(p => p.id === activeId && !p.isArchived) || state.profiles.find(p => !p.isArchived) || state.profiles[0];
  }
  function createProfile(displayName){
    const state = ensureState();
    const t = nowIso();
    const id = uid('profile');
    const profile = { id, displayName: String(displayName || '').trim() || 'New profile', notes:null, isArchived:false, createdAt:t, updatedAt:t, dbName: NEW_PROFILE_PREFIX + slugify(id), isLegacyBase:false };
    state.profiles.push(profile); saveState(state); return profile;
  }
  function renameProfile(profileId, nextName){
    const state = ensureState(); const p = state.profiles.find(x => x.id === profileId); const name = String(nextName||'').trim();
    if(!p || !name) return false; p.displayName = name; p.updatedAt = nowIso(); saveState(state); return true;
  }
  function activeCount(state){ return state.profiles.filter(p => !p.isArchived).length; }
  function archiveProfile(profileId){
    const state = ensureState(); const p = state.profiles.find(x => x.id === profileId);
    if(!p || p.isArchived) return {ok:false, reason:'Profile not found.'};
    if(activeCount(state) <= 1) return {ok:false, reason:'Keep at least one active profile.'};
    p.isArchived = true; p.updatedAt = nowIso();
    if(localStorage.getItem(ACTIVE_PROFILE_KEY) === profileId){
      const fallback = state.profiles.find(x => !x.isArchived && x.id !== profileId) || state.profiles.find(x => !x.isArchived);
      if(fallback) localStorage.setItem(ACTIVE_PROFILE_KEY, fallback.id);
    }
    saveState(state); return {ok:true};
  }
  function restoreProfile(profileId){
    const state = ensureState(); const p = state.profiles.find(x => x.id === profileId);
    if(!p || !p.isArchived) return false; p.isArchived = false; p.updatedAt = nowIso(); saveState(state); return true;
  }
  function setActiveProfile(profileId){ localStorage.setItem(ACTIVE_PROFILE_KEY, profileId); }

  function snapshotKey(profileId){ return SNAPSHOT_PREFIX + profileId; }
  function openExplicitDb(dbName){
    return new Promise((resolve, reject) => {
      const req = window.indexedDB.open(dbName, 1);
      req.onerror = () => reject(req.error || new Error('Unable to open profile database.'));
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const store of STORES) {
          if (!db.objectStoreNames.contains(store)) {
            db.createObjectStore(store, { keyPath: store === 'appMeta' ? 'key' : 'id' });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
    });
  }
  function txDone(tx){ return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  }); }
  async function readAllStore(db, store){
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    const rows = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('Unable to read store.'));
    });
    await txDone(tx); return rows;
  }
  async function countStore(db, store){
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).count();
    const count = await new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(Number(req.result || 0));
      req.onerror = () => reject(req.error || new Error('Unable to count store.'));
    });
    await txDone(tx); return count;
  }
  async function profileDbHasData(dbName){
    const db = await openExplicitDb(dbName);
    try {
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) continue;
        const count = await countStore(db, store);
        if (count > 0) return true;
      }
      return false;
    } finally { db.close(); }
  }
  async function snapshotProfileDb(profile){
    if (!profile || !profile.dbName || !window.indexedDB) return false;
    const db = await openExplicitDb(profile.dbName);
    try {
      const payload = { profileId: profile.id, dbName: profile.dbName, capturedAt: nowIso(), stores: {} };
      for (const store of STORES) {
        if (!db.objectStoreNames.contains(store)) { payload.stores[store] = []; continue; }
        payload.stores[store] = await readAllStore(db, store);
      }
      localStorage.setItem(snapshotKey(profile.id), JSON.stringify(payload));
      return true;
    } catch (err) {
      return false;
    } finally { db.close(); }
  }
  async function restoreSnapshotIntoProfile(profile){
    if (!profile || !profile.dbName || !window.indexedDB) return false;
    const raw = localStorage.getItem(snapshotKey(profile.id));
    if (!raw) return false;
    const snapshot = safeParse(raw, null);
    if (!snapshot || !snapshot.stores || typeof snapshot.stores !== 'object') return false;
    const hasData = await profileDbHasData(profile.dbName);
    if (hasData) return false;
    const db = await openExplicitDb(profile.dbName);
    try {
      const tx = db.transaction(STORES, 'readwrite');
      for (const store of STORES) {
        const objectStore = tx.objectStore(store);
        objectStore.clear();
        const rows = Array.isArray(snapshot.stores[store]) ? snapshot.stores[store] : [];
        for (const row of rows) objectStore.put(row);
      }
      await txDone(tx);
      return true;
    } catch (err) {
      return false;
    } finally { db.close(); }
  }


  function currentDestination(){
    const candidates = Array.from(document.querySelectorAll('nav button, nav a, [role="tab"], button, a'));
    for(const el of candidates){
      const text = normalizeText(el.textContent); if(!DESTINATIONS.includes(text)) continue;
      const ariaCurrent = el.getAttribute('aria-current'); const ariaSelected = el.getAttribute('aria-selected'); const cls = String(el.className || '');
      if(ariaCurrent === 'page' || ariaSelected === 'true' || /active|selected|current/i.test(cls)) return text;
    }
    const headings = Array.from(document.querySelectorAll('h1, h2, [data-page-title], .topbar-title, .shell-topbar h1'));
    for(const el of headings){ const t = normalizeText(el.textContent); if(DESTINATIONS.includes(t)) return t; }
    return 'Dashboard';
  }
  function rememberDestination(){ try{ localStorage.setItem(DESTINATION_KEY, currentDestination()); }catch{} }
  function clickDestinationByLabel(wanted){
    const candidates = Array.from(document.querySelectorAll('nav button, nav a, button, a')).filter(el => normalizeText(el.textContent) === wanted);
    if(!candidates.length) return false;
    try{ candidates[0].click(); return true; }catch{ return false; }
  }
  function tryRestoreDestination(){
    const wanted = localStorage.getItem("dcc_force_destination_v1") || localStorage.getItem(DESTINATION_KEY);
    if(!wanted) return false;
    if(currentDestination() === wanted){
      try{ localStorage.removeItem("dcc_force_destination_v1"); localStorage.removeItem(DESTINATION_KEY); }catch{}
      return true;
    }
    let attempts = 0;
    const tick = () => {
      attempts += 1;
      clickDestinationByLabel(wanted);
      if(currentDestination() === wanted){
        try{ localStorage.removeItem("dcc_force_destination_v1"); localStorage.removeItem(DESTINATION_KEY); }catch{}
        return;
      }
      if(attempts < 20) setTimeout(tick, 100);
    };
    tick();
    return true;
  }
  function patchIndexedDbRouting(){
    const idb = window.indexedDB; if(!idb || idb.__dccProfilesPatched__) return;
    const open = idb.open.bind(idb); const del = idb.deleteDatabase ? idb.deleteDatabase.bind(idb) : null;
    function resolve(name){ if(name !== BASE_DB_NAME) return name; const p = getActiveProfile(); return p && p.dbName ? p.dbName : BASE_DB_NAME; }
    idb.open = function(name, version){ return open(resolve(name), version); };
    if(del) idb.deleteDatabase = function(name){ return del(resolve(name)); };
    idb.__dccProfilesPatched__ = true;
  }

  function closeManager(){ const overlay = document.querySelector('.dcc-profile-manager-overlay'); if(overlay) overlay.remove(); }
  function escapeHtml(v){ return String(v || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] || c)); }
  function openManager(){
    closeManager();
    const state = ensureState(); const active = getActiveProfile();
    const overlay = document.createElement('div'); overlay.className='dcc-profile-manager-overlay';
    overlay.innerHTML = '<div class="dcc-profile-manager" role="dialog" aria-modal="true" aria-label="Manage profiles"></div>';
    overlay.addEventListener('click', (e)=>{ if(e.target===overlay) closeManager(); });
    const modal = overlay.firstElementChild;
    const activeRows = state.profiles.filter(p=>!p.isArchived).map(profile => `
      <div class="dcc-profile-row" data-profile-id="${profile.id}">
        <div class="dcc-profile-row__meta"><strong>${escapeHtml(profile.displayName)}</strong><div class="dcc-profile-row__sub">${profile.id===active.id?'<span class="dcc-profile-badge">Active</span>':''}</div></div>
        <div class="dcc-profile-row__actions">
          <button type="button" data-action="rename" data-profile-id="${profile.id}">Rename</button>
          ${profile.id!==active.id?`<button type="button" data-action="switch" data-profile-id="${profile.id}">Switch</button>`:''}
          <button type="button" data-action="archive" data-profile-id="${profile.id}">Archive</button>
        </div>
      </div>`).join('');
    const archivedRows = state.profiles.filter(p=>p.isArchived).map(profile => `
      <div class="dcc-profile-row is-archived" data-profile-id="${profile.id}">
        <div class="dcc-profile-row__meta"><strong>${escapeHtml(profile.displayName)}</strong><div class="dcc-profile-row__sub">Archived</div></div>
        <div class="dcc-profile-row__actions"><button type="button" data-action="restore" data-profile-id="${profile.id}">Restore</button></div>
      </div>`).join('');
    modal.innerHTML = `
      <div class="dcc-profile-manager__header"><div><h2>Profiles</h2><p>Manage local profiles without changing the app shell.</p></div><button type="button" class="dcc-profile-manager__close" data-action="close">Close</button></div>
      <div class="dcc-profile-manager__section"><label class="dcc-profile-manager__newlabel">New profile</label><div class="dcc-profile-manager__newrow"><input type="text" class="dcc-profile-manager__input" placeholder="Profile name" /><button type="button" data-action="create">Create</button></div></div>
      <div class="dcc-profile-manager__section"><h3>Active profiles</h3><div class="dcc-profile-manager__list">${activeRows || '<p class="dcc-profile-manager__empty">No active profiles.</p>'}</div></div>
      <div class="dcc-profile-manager__section"><h3>Archived profiles</h3><div class="dcc-profile-manager__list">${archivedRows || '<p class="dcc-profile-manager__empty">No archived profiles.</p>'}</div></div>
      <div class="dcc-profile-manager__status" aria-live="polite"></div>`;
    modal.addEventListener('click', (e)=>{
      const btn = e.target.closest('button[data-action]'); if(!btn) return;
      const action = btn.getAttribute('data-action'); const profileId = btn.getAttribute('data-profile-id'); const status = modal.querySelector('.dcc-profile-manager__status');
      if(action==='close'){ closeManager(); return; }
      if(action==='switch' && profileId){ rememberDestination(); const current=getActiveProfile(); snapshotProfileDb(current).finally(()=>{ setActiveProfile(profileId); window.location.reload(); }); return; }
      if(action==='rename' && profileId){ const p = ensureState().profiles.find(x=>x.id===profileId); const next = window.prompt('Rename profile', p ? p.displayName : ''); if(next==null) return; if(!renameProfile(profileId, next)){ status.textContent='Rename failed. Use a non-empty name.'; return; } refreshSwitcher(); openManager(); return; }
      if(action==='archive' && profileId){ const result=archiveProfile(profileId); if(!result.ok){ status.textContent=result.reason || 'Archive failed.'; return; } refreshSwitcher(); if(profileId===active.id){ window.location.reload(); } else { openManager(); } return; }
      if(action==='restore' && profileId){ if(!restoreProfile(profileId)){ status.textContent='Restore failed.'; return; } refreshSwitcher(); openManager(); return; }
      if(action==='create'){
        const input = modal.querySelector('.dcc-profile-manager__input'); const value = input ? input.value : '';
        if(!String(value).trim()){ status.textContent='Enter a profile name first.'; return; }
        const created = createProfile(String(value).trim());
        rememberDestination(); const current=getActiveProfile(); snapshotProfileDb(current).finally(()=>{ setActiveProfile(created.id); window.location.reload(); });
      }
    });
    document.body.appendChild(overlay);
  }

  function buildSwitcher(){
    if(document.querySelector('.dcc-profile-switcher')) return;
    const state = ensureState(); const active = getActiveProfile() || {id:'profile_default', displayName:'Default profile'};
    const wrap = document.createElement('div'); wrap.className='dcc-profile-switcher'; wrap.setAttribute('role','group'); wrap.setAttribute('aria-label','Profile switcher');
    const label = document.createElement('span'); label.className='dcc-profile-switcher__label'; label.textContent='Profile';
    const select = document.createElement('select'); select.className='dcc-profile-switcher__select';
    state.profiles.filter(p=>!p.isArchived).forEach(profile => { const opt = document.createElement('option'); opt.value=profile.id; opt.textContent=profile.displayName; if(profile.id===active.id) opt.selected=true; select.appendChild(opt); });
    select.addEventListener('change', ()=>{ rememberDestination(); const current=getActiveProfile(); snapshotProfileDb(current).finally(()=>{ setActiveProfile(select.value); window.location.reload(); }); });
    const addButton = document.createElement('button'); addButton.type='button'; addButton.className='dcc-profile-switcher__add'; addButton.textContent='New'; addButton.addEventListener('click', ()=>{ const name = window.prompt('New profile name'); if(name==null) return; const trimmed = name.trim(); if(!trimmed) return; const created=createProfile(trimmed); rememberDestination(); const current=getActiveProfile(); snapshotProfileDb(current).finally(()=>{ setActiveProfile(created.id); window.location.reload(); }); });
    const manageButton = document.createElement('button'); manageButton.type='button'; manageButton.className='dcc-profile-switcher__manage'; manageButton.textContent='Manage'; manageButton.addEventListener('click', openManager);
    wrap.appendChild(label); wrap.appendChild(select); wrap.appendChild(addButton); wrap.appendChild(manageButton);
    const topbarIdentity = document.querySelector('.shell-topbar__identity');
    const titleBlock = topbarIdentity ? topbarIdentity.querySelector(':scope > div:last-child') : null;
    if (topbarIdentity) {
      if (titleBlock && titleBlock.parentElement === topbarIdentity) {
        topbarIdentity.appendChild(wrap);
      } else {
        topbarIdentity.appendChild(wrap);
      }
    } else {
      document.body.appendChild(wrap);
    }
  }
  function refreshSwitcher(){ const e=document.querySelector('.dcc-profile-switcher'); if(e) e.remove(); buildSwitcher(); }

  function ensureSettingsProfileTransferNote(){
    const active = getActiveProfile();
    const host = Array.from(document.querySelectorAll('p')).find((el) => normalizeText(el.textContent).includes('Use the advanced workbook path for bucket-aware'));
    const existing = document.querySelector('.dcc-profile-transfer-note');
    if(!host){ if(existing) existing.remove(); return; }
    if(existing){ const name = existing.querySelector('.dcc-profile-transfer-note__name'); if(name) name.textContent = active ? active.displayName : 'Default profile'; return; }
    const note = document.createElement('div'); note.className='dcc-profile-transfer-note';
    note.innerHTML='<strong>Profile transfer scope</strong><p>JSON and workbook import/export apply to the active profile only. Switch to <span class="dcc-profile-transfer-note__name"></span> before transferring data. Create a new empty profile first when you want the next import isolated.</p>';
    note.querySelector('.dcc-profile-transfer-note__name').textContent = active ? active.displayName : 'Default profile';
    host.parentElement && host.parentElement.insertAdjacentElement('afterend', note);
  }

  function parseCurrencyText(text){
    const n = Number(String(text||'').replace(/[^0-9.-]/g,''));
    return Number.isFinite(n) ? n : 0;
  }
  function formatCurrency(n){
    try {
      return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(Number(n)||0);
    } catch {
      return '$' + (Number(n)||0).toFixed(2);
    }
  }
  function updateDashboardProgressFromEvent(detail){
    if(!detail || !Number.isFinite(Number(detail.amount))) return;
    const amount = Number(detail.amount) || 0;
    const progressCard = document.querySelector('.dashboard-progress-card');
    if(progressCard){
      const strong = progressCard.querySelector('.dashboard-progress-card__value-row strong');
      const remainingSpan = progressCard.querySelector('.dashboard-progress-card__value-row span');
      const percentEl = progressCard.querySelector('.dashboard-progress-card__percent');
      const fillEl = progressCard.querySelector('.dashboard-progress-card__bar-fill');
      if(strong){
        const raw = strong.textContent || '';
        const parts = raw.split('/');
        if(parts.length===2){
          let paid = parseCurrencyText(parts[0]);
          const due = parseCurrencyText(parts[1]);
          paid = detail.paid ? paid + amount : Math.max(0, paid - amount);
          strong.textContent = formatCurrency(paid) + ' / ' + formatCurrency(due);
          const remaining = Math.max(0, due - paid);
          if(remainingSpan) remainingSpan.textContent = 'Remaining: ' + formatCurrency(remaining);
          const pct = due > 0 ? Math.max(0, Math.min(100, Math.round((paid / due) * 100))) : 0;
          if(percentEl) percentEl.textContent = pct + '% paid';
          if(fillEl) fillEl.style.width = pct + '%';
        }
      }
    }
    const dueCard = Array.from(document.querySelectorAll('[class*="metric-card"], .dashboard-metric-card, .card, section, article, div')).find((el)=>{
      const txt=(el.textContent||'').toLowerCase();
      return txt.includes('due this month') && txt.includes('still due this month') && txt.includes('paid');
    });
    if(dueCard){
      const textNodes = Array.from(dueCard.querySelectorAll('p, .supporting-text, .metric-card__supporting, .card__supporting, div, span'));
      const target = textNodes.find((el)=>{
        const t=(el.textContent||'');
        return /still due this month/i.test(t) && /Paid/i.test(t) && /Remaining/i.test(t);
      });
      if(target){
        const raw = target.textContent || '';
        const paidMatch = raw.match(/Paid\s+([^·]+)/i);
        const remMatch = raw.match(/Remaining\s+(.+)$/i);
        if(paidMatch){
          let paid = parseCurrencyText(paidMatch[1]);
          paid = detail.paid ? paid + amount : Math.max(0, paid - amount);
          let remaining = remMatch ? parseCurrencyText(remMatch[1]) : 0;
          remaining = detail.paid ? Math.max(0, remaining - amount) : remaining + amount;
          target.textContent = raw
            .replace(/Paid\s+([^·]+)/i, 'Paid ' + formatCurrency(paid))
            .replace(/Remaining\s+(.+)$/i, 'Remaining ' + formatCurrency(remaining));
        }
      }
    }
  }


  const PENDING_DASHBOARD_KEY = 'dcc_paid_pending_dashboard_v1';
  function getPendingPaidDelta(){
    try{
      const raw = localStorage.getItem(PENDING_DASHBOARD_KEY);
      if(!raw) return null;
      const parsed = JSON.parse(raw);
      if(!parsed || typeof parsed !== 'object') return null;
      const active = getActiveProfile();
      if(!active || parsed.profileKey !== active.id) return null;
      return parsed;
    }catch{return null}
  }
  function clearPendingPaidDelta(){ try{ localStorage.removeItem(PENDING_DASHBOARD_KEY); }catch{} }
  function parseCurrencyText(text){
    const n = Number(String(text||'').replace(/[^0-9.-]/g,''));
    return Number.isFinite(n) ? n : 0;
  }
  function formatCurrency(n){
    try { return new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:2}).format(Number(n)||0); }
    catch { return '$' + (Number(n)||0).toFixed(2); }
  }
  function applyPendingPaidDeltaToDashboard(){
    const detail = getPendingPaidDelta();
    if(!detail) return false;
    const progressCard = document.querySelector('.dashboard-progress-card');
    if(!progressCard) return false;
    const amount = Number(detail.amount)||0;
    const strong = progressCard.querySelector('.dashboard-progress-card__value-row strong');
    const remainingSpan = progressCard.querySelector('.dashboard-progress-card__value-row span');
    const percentEl = progressCard.querySelector('.dashboard-progress-card__percent');
    const fillEl = progressCard.querySelector('.dashboard-progress-card__bar-fill');
    if(!strong) return false;
    const parts = (strong.textContent||'').split('/');
    if(parts.length !== 2) return false;
    let paid = parseCurrencyText(parts[0]);
    const due = parseCurrencyText(parts[1]);
    paid = detail.paid ? paid + amount : Math.max(0, paid - amount);
    strong.textContent = formatCurrency(paid) + ' / ' + formatCurrency(due);
    const remaining = Math.max(0, due - paid);
    if(remainingSpan) remainingSpan.textContent = 'Remaining: ' + formatCurrency(remaining);
    const pct = due > 0 ? Math.max(0, Math.min(100, Math.round((paid / due) * 100))) : 0;
    if(percentEl) percentEl.textContent = pct + '% paid';
    if(fillEl) fillEl.style.width = pct + '%';
    const dueCard = Array.from(document.querySelectorAll('*')).find((el)=> {
      const t=(el.textContent||'').toLowerCase();
      return t.includes('due this month') && t.includes('still due this month') && t.includes('paid') && t.includes('remaining');
    });
    if(dueCard){
      const candidates = Array.from(dueCard.querySelectorAll('p, span, div'));
      const target = candidates.find((el)=>/still due this month/i.test(el.textContent||'') && /Paid/i.test(el.textContent||'') && /Remaining/i.test(el.textContent||''));
      if(target){
        const raw = target.textContent || '';
        const paidMatch = raw.match(/Paid\s+([^·]+)/i);
        const remMatch = raw.match(/Remaining\s+(.+)$/i);
        if(paidMatch){
          let p = parseCurrencyText(paidMatch[1]);
          p = detail.paid ? p + amount : Math.max(0, p - amount);
          let rem = remMatch ? parseCurrencyText(remMatch[1]) : Math.max(0, due - p);
          rem = detail.paid ? Math.max(0, rem - amount) : rem + amount;
          target.textContent = raw.replace(/Paid\s+([^·]+)/i,'Paid '+formatCurrency(p)).replace(/Remaining\s+(.+)$/i,'Remaining '+formatCurrency(rem));
        }
      }
    }
    clearPendingPaidDelta();
    return true;
  }

  function startUi(){
    const activeProfile = getActiveProfile();
    restoreSnapshotIntoProfile(activeProfile).finally(() => {
      refreshSwitcher();
      ensureSettingsProfileTransferNote();
      setTimeout(() => { tryRestoreDestination(); }, 0);
    });
    window.addEventListener('beforeunload', () => { try { snapshotProfileDb(getActiveProfile()); } catch {} });



    window.addEventListener('dcc-paid-toggle-finished', () => {
      setTimeout(() => { try { applyPendingPaidDeltaToDashboard(); } catch {} }, 0);
    });

    let scheduled = false;
    const safeTick = () => {
      scheduled = false;
      if(!document.querySelector('.dcc-profile-switcher')) buildSwitcher();
      ensureSettingsProfileTransferNote();
      applyPendingPaidDeltaToDashboard();
    };
    const scheduleTick = () => {
      if(scheduled) return;
      scheduled = true;
      requestAnimationFrame(safeTick);
    };

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') { scheduleTick(); break; }
      }
    });
    observer.observe(document.body || document.documentElement, {childList:true, subtree:true});
  }
  window.DCCProfiles = { getState, getActiveProfile, createProfile, renameProfile, archiveProfile, restoreProfile, openManager, setActiveProfile };
  ensureState(); patchIndexedDbRouting();
  if(document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startUi, {once:true}); else startUi();
})();
