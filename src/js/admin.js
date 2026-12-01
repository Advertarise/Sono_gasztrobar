/* Sono Gasztrobár – tartalomkezelő (admin). No dependencies. */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const MAX_SIDE = { weekly: 1200, menu: 2400 };
  const MAX_PDF_BYTES = 15 * 1024 * 1024;
  const DRAFT_KEY = 'sono-admin-draft-v1';
  const TAB_HASH = { weekly: 'heti-ajanlat', menu: 'etlap', info: 'nyitvatartas', messages: 'uzenetek' };
  const LOGIN_URL = '/.auth/login/aad?post_login_redirect_uri=/admin/';

  const state = {
    me: null,
    content: null, // working copy being edited
    saved: '', // JSON of the last loaded / saved version
    etag: null,
    uploads: 0,
    saving: false,
    pending: new Set(), // ids of items whose file is uploading
    messages: null,
  };

  /* ---------- Helpers ---------- */

  class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
    }
  }

  async function api(method, url, body) {
    const headers = { Accept: 'application/json' };
    if (method !== 'GET') headers['x-sono-admin'] = '1';
    let payload;
    if (body instanceof Blob) {
      payload = body;
      headers['Content-Type'] = body.type || 'application/octet-stream';
    } else if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
    }
    let res;
    try {
      res = await fetch(url, { method, headers, body: payload, credentials: 'same-origin', cache: 'no-store' });
    } catch {
      throw new ApiError(0, 'Nincs kapcsolat a szerverrel. Ellenőrizd az internetkapcsolatot, és próbáld újra.');
    }
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await res.json().catch(() => null) : null;
    if (!res.ok) {
      if (res.status === 401) throw new ApiError(401, 'Lejárt a bejelentkezés. Jelentkezz be újra.');
      throw new ApiError(res.status, (data && data.error) || `Hiba történt (${res.status}). Próbáld újra.`);
    }
    if (!data) throw new ApiError(res.status, 'Váratlan válasz érkezett a szervertől. Frissítsd az oldalt.');
    return data;
  }

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const newId = (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
  const str = (value) => (typeof value === 'string' ? value : '');

  function move(list, from, to) {
    if (to < 0 || to >= list.length) return false;
    const [item] = list.splice(from, 1);
    list.splice(to, 0, item);
    return true;
  }

  function titleFromFileName(name) {
    const base = name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    return base ? base.charAt(0).toUpperCase() + base.slice(1) : 'Étlap';
  }

  function formatDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('hu-HU', { dateStyle: 'medium', timeStyle: 'short' });
  }

  /* ---------- Screens, toast ---------- */

  function showScreen(name) {
    for (const screen of $$('[data-screen]')) screen.hidden = screen.dataset.screen !== name;
  }

  function showError(message) {
    $('[data-error-text]').textContent = message;
    showScreen('error');
  }

  let toastTimer = null;
  function toast(message, kind = 'info', ms = 4500) {
    const box = $('[data-toast]');
    box.textContent = message;
    box.className = `toast${kind === 'info' ? '' : ` is-${kind}`}`;
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      box.hidden = true;
    }, ms);
  }

  /* ---------- Content model ---------- */

  function normalize(input) {
    const c = input && typeof input === 'object' ? input : {};
    const weekly = c.weekly || {};
    const menu = c.menu || {};
    const announcement = c.announcement || {};
    return {
      ...c,
      weekly: {
        title: str(weekly.title),
        subtitle: str(weekly.subtitle),
        period: str(weekly.period),
        items: (Array.isArray(weekly.items) ? weekly.items : []).map((i) => ({
          id: str(i.id) || newId('w'),
          name: str(i.name),
          description: str(i.description),
          price: str(i.price),
          tags: Array.isArray(i.tags) ? i.tags.filter((t) => typeof t === 'string') : [],
          image: str(i.image),
          visible: i.visible !== false,
        })),
      },
      menu: {
        note: str(menu.note),
        pages: (Array.isArray(menu.pages) ? menu.pages : []).map((p) => ({ ...p, id: str(p.id) || newId('m'), title: str(p.title) })),
      },
      hours: (Array.isArray(c.hours) ? c.hours : []).map((r) => ({ label: str(r.label), value: str(r.value) })),
      announcement: { enabled: announcement.enabled === true, text: str(announcement.text) },
    };
  }

  function setContent(content, etag) {
    state.content = normalize(clone(content));
    state.saved = JSON.stringify(state.content);
    if (etag !== undefined) state.etag = etag;
    renderAll();
    updateSaveBar();
  }

  const isDirty = () => Boolean(state.content) && JSON.stringify(state.content) !== state.saved;

  function changed() {
    updateSaveBar();
    saveDraft();
  }

  function updateSaveBar() {
    const dirty = isDirty();
    $('[data-savebar]').hidden = !dirty && !state.saving && state.uploads === 0;
    const text = $('[data-save-text]');
    if (state.saving) text.textContent = 'Mentés folyamatban…';
    else if (state.uploads > 0) text.textContent = 'Feltöltés folyamatban…';
    else text.textContent = 'Nem mentett módosítások';
    $('[data-action="save"]').disabled = state.saving || state.uploads > 0 || !dirty;
    $('[data-action="discard"]').disabled = state.saving || !dirty;
  }

  /* Draft in localStorage: protects edits if the session expires or the tab is closed. */
  let draftTimer = null;
  function saveDraft() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        if (isDirty()) localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), content: state.content }));
        else localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* storage not available */
      }
    }, 400);
  }

  function clearDraft() {
    clearTimeout(draftTimer);
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  }

  function readDraft() {
    try {
      const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
      return draft && draft.content ? draft : null;
    } catch {
      return null;
    }
  }

  /* ---------- Simple bound fields (data-bind="weekly.title" …) ---------- */

  function getPath(obj, path) {
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }

  function setPath(obj, path, value) {
    const keys = path.split('.');
    const last = keys.pop();
    keys.reduce((o, k) => o[k], obj)[last] = value;
  }

  function renderBindings() {
    for (const input of $$('[data-bind]')) {
      const value = getPath(state.content, input.dataset.bind);
      if (input.type === 'checkbox') input.checked = Boolean(value);
      else input.value = value || '';
    }
  }

  function onBoundInput(e) {
    const input = e.target.closest('[data-bind]');
    if (!input || !state.content) return;
    setPath(state.content, input.dataset.bind, input.type === 'checkbox' ? input.checked : input.value);
    changed();
  }

  /* ---------- File handling (resize in the browser, then upload) ---------- */

  function canvasToBlob(canvas, type, quality) {
    return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
  }

  async function resizeImage(file, maxSide) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      try {
        await img.decode();
      } catch {
        throw new Error('Ezt a képet a böngésző nem tudja megnyitni. Mentsd el JPG vagy PNG formátumban, és próbáld újra.');
      }
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const width = Math.max(1, Math.round(img.naturalWidth * scale));
      const height = Math.max(1, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      let blob = await canvasToBlob(canvas, 'image/webp', 0.86);
      if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
      if (!blob) throw new Error('A kép feldolgozása nem sikerült.');
      return { blob, width, height };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function prepareFile(file, kind) {
    const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
    if (isPdf) {
      if (kind !== 'menu') throw new Error('Ide csak kép tölthető fel.');
      if (file.size > MAX_PDF_BYTES) throw new Error('A PDF túl nagy (legfeljebb 15 MB lehet).');
      return { blob: file, type: 'pdf' };
    }
    if (file.type && !file.type.startsWith('image/')) {
      throw new Error('Csak kép (JPG, PNG, WebP) vagy PDF tölthető fel.');
    }
    const { blob, width, height } = await resizeImage(file, MAX_SIDE[kind]);
    return { blob, type: 'image', width, height };
  }

  async function upload(prepared) {
    const res = await api('POST', '/api/manage/upload', prepared.blob);
    return res.src;
  }

  function beginUpload(id) {
    state.uploads += 1;
    state.pending.add(id);
    updateSaveBar();
  }

  function endUpload(id) {
    state.uploads = Math.max(0, state.uploads - 1);
    state.pending.delete(id);
    updateSaveBar();
  }

  const picker = document.createElement('input');
  picker.type = 'file';
  picker.className = 'visually-hidden';
  picker.tabIndex = -1;
  picker.setAttribute('aria-hidden', 'true');

  function pickFiles(accept, multiple, onFiles) {
    picker.accept = accept;
    picker.multiple = multiple;
    picker.value = '';
    picker.onchange = () => {
      const files = Array.from(picker.files || []);
      if (files.length) onFiles(files);
    };
    picker.click();
  }

  /* ---------- Weekly offers ---------- */

  function renderWeekly() {
    const list = $('[data-weekly-list]');
    const tpl = $('#tpl-weekly-item');
    const items = state.content.weekly.items;
    list.replaceChildren(
      ...items.map((item, i) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        node.dataset.index = String(i);
        $('[data-field="name"]', node).value = item.name;
        $('[data-field="description"]', node).value = item.description;
        $('[data-field="price"]', node).value = item.price;
        $('[data-field="tags"]', node).value = item.tags.join(', ');
        $('[data-field="visible"]', node).checked = item.visible;
        node.classList.toggle('is-hidden-item', !item.visible);
        const btn = $('.photo-btn', node);
        if (item.image) {
          const img = $('[data-photo]', node);
          img.src = item.image;
          img.hidden = false;
          $('[data-photo-empty]', node).hidden = true;
          $('[data-photo-change]', node).hidden = false;
          btn.classList.add('has-photo');
        }
        btn.classList.toggle('is-uploading', state.pending.has(item.id));
        $('[data-item-action="up"]', node).disabled = i === 0;
        $('[data-item-action="down"]', node).disabled = i === items.length - 1;
        return node;
      }),
    );
    $('[data-weekly-empty]').hidden = items.length > 0;
  }

  async function uploadWeeklyPhoto(id, file) {
    beginUpload(id);
    renderWeekly();
    try {
      const prepared = await prepareFile(file, 'weekly');
      const src = await upload(prepared);
      const item = state.content.weekly.items.find((x) => x.id === id);
      if (item) item.image = src;
      toast('Fotó feltöltve. A közzétételhez kattints a Mentés gombra!', 'success');
    } catch (err) {
      toast(err.message, 'error', 8000);
    } finally {
      endUpload(id);
      renderWeekly();
      changed();
    }
  }

  function addWeeklyItem() {
    const item = { id: newId('w'), name: '', description: '', price: '', tags: [], image: '', visible: true };
    state.content.weekly.items.unshift(item);
    renderWeekly();
    changed();
    const first = $('[data-weekly-list] li');
    if (first) {
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('[data-field="name"]', first).focus({ preventScroll: true });
    }
  }

  function onWeeklyInput(e) {
    const li = e.target.closest('li[data-index]');
    const field = e.target.dataset.field;
    if (!li || !field) return;
    const item = state.content.weekly.items[Number(li.dataset.index)];
    if (!item) return;
    if (field === 'tags') {
      item.tags = e.target.value.split(',').map((t) => t.trim()).filter(Boolean);
    } else if (field === 'visible') {
      item.visible = e.target.checked;
      li.classList.toggle('is-hidden-item', !item.visible);
    } else {
      item[field] = e.target.value;
    }
    changed();
  }

  function onWeeklyClick(e) {
    const btn = e.target.closest('[data-item-action]');
    if (!btn) return;
    const li = btn.closest('li[data-index]');
    const index = Number(li.dataset.index);
    const items = state.content.weekly.items;
    const item = items[index];
    if (!item) return;
    switch (btn.dataset.itemAction) {
      case 'up':
      case 'down': {
        const to = btn.dataset.itemAction === 'up' ? index - 1 : index + 1;
        if (move(items, index, to)) {
          renderWeekly();
          const moved = $(`[data-weekly-list] li[data-index="${to}"] [data-item-action="${btn.dataset.itemAction}"]`);
          (moved && !moved.disabled ? moved : $(`[data-weekly-list] li[data-index="${to}"] [data-field="name"]`)).focus();
        }
        break;
      }
      case 'remove':
        if (window.confirm(`Biztosan törlöd ezt az ételt: „${item.name || 'névtelen'}”?`)) {
          items.splice(index, 1);
          renderWeekly();
        }
        break;
      case 'photo':
        if (state.pending.has(item.id)) return;
        pickFiles('image/*', false, (files) => uploadWeeklyPhoto(item.id, files[0]));
        return;
      default:
        return;
    }
    changed();
  }

  /* ---------- Menu pages ---------- */

  function renderMenu() {
    const list = $('[data-menu-list]');
    const tpl = $('#tpl-menu-page');
    const pages = state.content.menu.pages;
    list.replaceChildren(
      ...pages.map((page, i) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        node.dataset.index = String(i);
        $('[data-page-number]', node).textContent = String(i + 1);
        const img = $('[data-thumb]', node);
        if (page.type === 'pdf') {
          img.hidden = true;
          $('[data-pdf]', node).hidden = false;
        } else if (page.src) {
          img.src = page.src;
          img.alt = page.title;
        } else {
          img.hidden = true;
        }
        $('[data-field="title"]', node).value = page.title;
        node.classList.toggle('is-uploading', state.pending.has(page.id));
        $('[data-item-action="up"]', node).disabled = i === 0;
        $('[data-item-action="down"]', node).disabled = i === pages.length - 1;
        $('[data-item-action="replace"]', node).disabled = state.pending.has(page.id);
        return node;
      }),
    );
    $('[data-menu-empty]').hidden = pages.length > 0;
  }

  async function uploadMenuFiles(files, replaceId) {
    let failed = 0;
    for (const file of files) {
      const id = replaceId || newId('m');
      if (!replaceId) state.content.menu.pages.push({ id, title: titleFromFileName(file.name), type: 'pending', src: '' });
      beginUpload(id);
      renderMenu();
      try {
        const prepared = await prepareFile(file, 'menu');
        const src = await upload(prepared);
        const page = state.content.menu.pages.find((p) => p.id === id);
        if (page) {
          page.type = prepared.type;
          page.src = src;
          if (prepared.type === 'image') Object.assign(page, { w: prepared.width, h: prepared.height });
          else {
            delete page.w;
            delete page.h;
          }
        }
      } catch (err) {
        failed += 1;
        if (!replaceId) state.content.menu.pages = state.content.menu.pages.filter((p) => p.id !== id);
        toast(`${file.name}: ${err.message}`, 'error', 9000);
      } finally {
        endUpload(id);
        renderMenu();
        changed();
      }
    }
    if (failed === 0 && state.uploads === 0) toast('Feltöltés kész. A közzétételhez kattints a Mentés gombra!', 'success');
  }

  function onMenuClick(e) {
    const btn = e.target.closest('[data-item-action]');
    if (!btn) return;
    const li = btn.closest('li[data-index]');
    const index = Number(li.dataset.index);
    const pages = state.content.menu.pages;
    const page = pages[index];
    if (!page) return;
    switch (btn.dataset.itemAction) {
      case 'up':
      case 'down': {
        const to = btn.dataset.itemAction === 'up' ? index - 1 : index + 1;
        if (move(pages, index, to)) {
          renderMenu();
          const moved = $(`[data-menu-list] li[data-index="${to}"] [data-item-action="${btn.dataset.itemAction}"]`);
          (moved && !moved.disabled ? moved : $(`[data-menu-list] li[data-index="${to}"] [data-field="title"]`)).focus();
        }
        break;
      }
      case 'remove':
        if (state.pending.has(page.id)) return;
        if (window.confirm(`Biztosan törlöd ezt az oldalt: „${page.title || index + 1 + '. oldal'}”?`)) {
          pages.splice(index, 1);
          renderMenu();
        }
        break;
      case 'replace':
        pickFiles('image/jpeg,image/png,image/webp,application/pdf,.pdf', false, (files) => uploadMenuFiles(files, page.id));
        return;
      default:
        return;
    }
    changed();
  }

  function onMenuInput(e) {
    const li = e.target.closest('li[data-index]');
    if (!li || e.target.dataset.field !== 'title') return;
    const page = state.content.menu.pages[Number(li.dataset.index)];
    if (!page) return;
    page.title = e.target.value;
    const img = $('[data-thumb]', li);
    if (img) img.alt = page.title;
    changed();
  }

  function initDropzone() {
    const zone = $('[data-dropzone]');
    const input = $('[data-menu-input]');
    input.addEventListener('change', () => {
      const files = Array.from(input.files || []);
      input.value = '';
      if (files.length) uploadMenuFiles(files);
    });
    zone.addEventListener('dragover', (e) => {
      e.preventDefault();
      zone.classList.add('is-over');
    });
    zone.addEventListener('dragleave', () => zone.classList.remove('is-over'));
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      zone.classList.remove('is-over');
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (files.length) uploadMenuFiles(files);
    });
  }

  /* ---------- Opening hours ---------- */

  function renderHours() {
    const list = $('[data-hours-list]');
    const tpl = $('#tpl-hours-row');
    list.replaceChildren(
      ...state.content.hours.map((row, i) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        node.dataset.index = String(i);
        $('[data-field="label"]', node).value = row.label;
        $('[data-field="value"]', node).value = row.value;
        return node;
      }),
    );
  }

  function onHoursInput(e) {
    const row = e.target.closest('[data-index]');
    const field = e.target.dataset.field;
    if (!row || !field) return;
    state.content.hours[Number(row.dataset.index)][field] = e.target.value;
    changed();
  }

  function onHoursClick(e) {
    const btn = e.target.closest('[data-item-action="remove"]');
    if (!btn) return;
    state.content.hours.splice(Number(btn.closest('[data-index]').dataset.index), 1);
    renderHours();
    changed();
  }

  /* ---------- Messages ---------- */

  function renderMessages() {
    const list = $('[data-messages-list]');
    const tpl = $('#tpl-message');
    const messages = state.messages || [];
    const badge = $('[data-messages-badge]');
    badge.textContent = String(messages.length);
    badge.hidden = messages.length === 0;
    list.replaceChildren(
      ...messages.map((m) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        node.dataset.id = m.id;
        $('[data-m="name"]', node).textContent = m.name || '';
        const time = $('[data-m="date"]', node);
        time.textContent = formatDate(m.createdAt);
        time.dateTime = m.createdAt || '';
        const email = $('[data-m="email"]', node);
        email.textContent = m.email || '';
        email.href = `mailto:${m.email || ''}`;
        const phone = $('[data-m="phone"]', node);
        if (m.phone) {
          phone.textContent = m.phone;
          phone.href = `tel:${m.phone.replace(/[^\d+]/g, '')}`;
        } else {
          phone.hidden = true;
        }
        $('[data-m="message"]', node).textContent = m.message || '';
        $('[data-m="reply"]', node).href = `mailto:${m.email || ''}?subject=${encodeURIComponent('Re: Üzenet a Sono Gasztrobár weboldaláról')}`;
        return node;
      }),
    );
    $('[data-messages-empty]').hidden = messages.length > 0;
  }

  async function loadMessages(showErrors) {
    try {
      const res = await api('GET', '/api/manage/messages');
      state.messages = Array.isArray(res.messages) ? res.messages : [];
      renderMessages();
    } catch (err) {
      if (showErrors) toast(err.message, 'error');
    }
  }

  async function onMessagesClick(e) {
    const btn = e.target.closest('[data-item-action="delete"]');
    if (!btn) return;
    const li = btn.closest('[data-id]');
    if (!window.confirm('Biztosan törlöd ezt az üzenetet?')) return;
    btn.disabled = true;
    try {
      await api('DELETE', `/api/manage/messages/${encodeURIComponent(li.dataset.id)}`);
      state.messages = (state.messages || []).filter((m) => m.id !== li.dataset.id);
      renderMessages();
      toast('Üzenet törölve.');
    } catch (err) {
      btn.disabled = false;
      toast(err.message, 'error');
    }
  }

  /* ---------- Tabs ---------- */

  function selectTab(name, focus) {
    if (!TAB_HASH[name]) name = 'weekly';
    for (const tab of $$('[data-tab]')) {
      const on = tab.dataset.tab === name;
      tab.setAttribute('aria-selected', String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    }
    for (const panel of $$('[data-panel]')) panel.hidden = panel.dataset.panel !== name;
    history.replaceState(null, '', `#${TAB_HASH[name]}`);
    if (name === 'messages') loadMessages(true);
  }

  function tabFromHash() {
    const hash = location.hash.replace('#', '');
    return Object.keys(TAB_HASH).find((k) => TAB_HASH[k] === hash) || 'weekly';
  }

  function onTabKeydown(e) {
    const tabs = $$('[data-tab]');
    const current = tabs.indexOf(e.target.closest('[data-tab]'));
    if (current < 0) return;
    let next = null;
    if (e.key === 'ArrowRight') next = (current + 1) % tabs.length;
    if (e.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    if (e.key === 'Home') next = 0;
    if (e.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    selectTab(tabs[next].dataset.tab, true);
  }

  /* ---------- Save / discard ---------- */

  async function save() {
    if (state.saving) return;
    if (state.uploads > 0) {
      toast('Várd meg, amíg a feltöltés befejeződik.', 'error');
      return;
    }
    const unnamed = state.content.weekly.items.findIndex((i) => !i.name.trim());
    if (unnamed >= 0) {
      selectTab('weekly');
      const input = $(`[data-weekly-list] li[data-index="${unnamed}"] [data-field="name"]`);
      if (input) {
        input.scrollIntoView({ behavior: 'smooth', block: 'center' });
        input.focus({ preventScroll: true });
      }
      toast('Minden ételnek adj nevet, vagy töröld az üres sort.', 'error');
      return;
    }

    const payload = clone(state.content);
    payload.menu.pages = payload.menu.pages.filter((p) => p.src && p.type !== 'pending');

    state.saving = true;
    updateSaveBar();
    try {
      const res = await api('PUT', '/api/manage/content', { content: payload, etag: state.etag });
      setContent(res.content, res.etag);
      clearDraft();
      toast('Mentve! A változások már láthatók a weboldalon.', 'success', 6000);
    } catch (err) {
      if (err.status === 409) {
        if (window.confirm(`${err.message}\n\nÚjratöltöd most az oldalt?`)) {
          clearDraft();
          state.saved = JSON.stringify(state.content);
          location.reload();
        }
      } else if (err.status === 401) {
        saveDraft();
        toast('Lejárt a bejelentkezés. A módosításaidat ez a böngésző megőrizte: jelentkezz be újra, és visszaállíthatod őket.', 'error', 12000);
        setTimeout(() => {
          if (window.confirm('Bejelentkezel most újra? A módosításaid megmaradnak ebben a böngészőben.')) {
            state.saved = JSON.stringify(state.content);
            location.href = LOGIN_URL;
          }
        }, 400);
      } else {
        toast(err.message, 'error', 9000);
      }
    } finally {
      state.saving = false;
      updateSaveBar();
    }
  }

  function discard() {
    if (!window.confirm('Elveted a nem mentett módosításokat?')) return;
    clearDraft();
    setContent(JSON.parse(state.saved));
    toast('A módosítások elvetve.');
  }

  /* ---------- Rendering & boot ---------- */

  function renderAll() {
    renderBindings();
    renderWeekly();
    renderMenu();
    renderHours();
  }

  function bindEvents() {
    document.body.append(picker);
    document.addEventListener('input', onBoundInput);
    document.addEventListener('change', onBoundInput);
    $('[data-weekly-list]').addEventListener('input', onWeeklyInput);
    $('[data-weekly-list]').addEventListener('change', onWeeklyInput);
    $('[data-weekly-list]').addEventListener('click', onWeeklyClick);
    $('[data-menu-list]').addEventListener('input', onMenuInput);
    $('[data-menu-list]').addEventListener('click', onMenuClick);
    $('[data-hours-list]').addEventListener('input', onHoursInput);
    $('[data-hours-list]').addEventListener('click', onHoursClick);
    $('[data-messages-list]').addEventListener('click', onMessagesClick);
    $('.tabs').addEventListener('keydown', onTabKeydown);
    initDropzone();

    document.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-tab]');
      if (tab) {
        selectTab(tab.dataset.tab);
        return;
      }
      const action = e.target.closest('[data-action]');
      if (!action) return;
      switch (action.dataset.action) {
        case 'reload':
          location.reload();
          break;
        case 'add-weekly':
          addWeeklyItem();
          break;
        case 'clear-weekly':
          if (state.content.weekly.items.length && window.confirm('Biztosan törlöd az összes ételt a heti ajánlatból? (A Mentésig visszavonható az Elvetés gombbal.)')) {
            state.content.weekly.items = [];
            renderWeekly();
            changed();
          }
          break;
        case 'add-hours':
          state.content.hours.push({ label: '', value: '' });
          renderHours();
          changed();
          $('[data-hours-list] .hours-row:last-child input').focus();
          break;
        case 'reload-messages':
          loadMessages(true);
          break;
        case 'save':
          save();
          break;
        case 'discard':
          discard();
          break;
        default:
      }
    });

    window.addEventListener('beforeunload', (e) => {
      if (isDirty() || state.uploads > 0) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
  }

  async function boot() {
    showScreen('loading');
    let principal = null;
    try {
      const res = await fetch('/.auth/me', { cache: 'no-store', credentials: 'same-origin' });
      if (res.ok) principal = (await res.json()).clientPrincipal || null;
    } catch {
      principal = null;
    }
    if (!principal) {
      showScreen('login');
      return;
    }

    $('[data-user-name]').textContent = principal.userDetails || '';
    $('[data-user]').hidden = false;

    try {
      state.me = await api('GET', '/api/manage/me');
    } catch (err) {
      showError(err.message);
      return;
    }
    if (!state.me.isAdmin) {
      $('[data-forbidden-user]').textContent = state.me.user || principal.userDetails || '(ismeretlen)';
      showScreen('forbidden');
      return;
    }
    if (!state.me.storageConfigured) {
      showError('A tárhely még nincs beállítva (STORAGE_CONNECTION_STRING), ezért a módosításokat nem lehet elmenteni. Szólj a weboldal üzemeltetőjének.');
      return;
    }

    try {
      const res = await api('GET', '/api/manage/content');
      let content = res.content;
      if (!content) {
        // Nothing saved yet: start from the content that ships with the site.
        const fallback = await fetch('/data/content.json', { cache: 'no-cache' });
        content = fallback.ok ? await fallback.json() : {};
      }
      setContent(content, res.etag);
    } catch (err) {
      showError(err.message);
      return;
    }

    const draft = readDraft();
    if (draft && JSON.stringify(normalize(draft.content)) !== state.saved) {
      const when = new Date(draft.at).toLocaleString('hu-HU', { dateStyle: 'medium', timeStyle: 'short' });
      if (window.confirm(`Van egy nem mentett módosításod (${when}). Visszaállítod?\n\nOK = visszaállítás, Mégse = eldobás`)) {
        state.content = normalize(draft.content);
        renderAll();
        updateSaveBar();
        toast('Piszkozat visszaállítva. Ne felejtsd el menteni!', 'success');
      } else {
        clearDraft();
      }
    }

    $('[data-mail-hint]').textContent = state.me.mailConfigured
      ? 'Az űrlapon érkező üzenetekről e-mail értesítés is megy.'
      : 'A weboldal kapcsolat űrlapján érkező üzenetek itt jelennek meg.';
    showScreen('editor');
    selectTab(tabFromHash());
    if (tabFromHash() !== 'messages') loadMessages(false);
  }

  bindEvents();
  boot();
})();
