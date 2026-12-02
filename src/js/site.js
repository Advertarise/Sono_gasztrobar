/* Sono Gasztrobár – public site script (no dependencies). */
(() => {
  'use strict';

  // Set on <html> by the GitHub Pages build (scripts/build-pages.mjs): the site lives under a
  // sub-path there (data-base) and has no API (data-static). Both are absent on Azure.
  const BASE = document.documentElement.dataset.base || '';
  const STATIC = document.documentElement.hasAttribute('data-static');
  const ICONS = `${BASE}/images/icons.svg`;
  const CACHE_KEY = 'sono-content-v1';
  const CACHE_MAX_AGE = 12 * 60 * 60 * 1000;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [key, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (key === 'class') node.className = value;
        else if (key === 'text') node.textContent = value;
        else node.setAttribute(key, value === true ? '' : String(value));
      }
    }
    for (const child of [].concat(children || [])) {
      if (child) node.append(child);
    }
    return node;
  }

  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'icon');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', `${ICONS}#${name}`);
    svg.append(use);
    return svg;
  }

  // Only same-site absolute paths ("/images/…", "/api/media/…") are rendered.
  function safeSrc(value) {
    return typeof value === 'string' && /^\/(?!\/)[\w\-./]+$/.test(value) ? value : '';
  }

  /* ---------- Navigation ---------- */

  function initNav() {
    const toggle = $('[data-nav-toggle]');
    const nav = $('[data-nav]');
    if (!toggle || !nav) return;

    const setOpen = (open) => {
      toggle.setAttribute('aria-expanded', String(open));
      nav.classList.toggle('is-open', open);
      toggle.querySelector('.visually-hidden').textContent = open ? 'Menü bezárása' : 'Menü';
    };

    toggle.addEventListener('click', () => setOpen(toggle.getAttribute('aria-expanded') !== 'true'));
    nav.addEventListener('click', (e) => {
      if (e.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && nav.classList.contains('is-open')) {
        setOpen(false);
        toggle.focus();
      }
    });
    window.matchMedia('(min-width: 1024px)').addEventListener('change', (e) => {
      if (e.matches) setOpen(false);
    });
  }

  /* ---------- Content (weekly offers, menu, hours, announcement) ---------- */

  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const cached = JSON.parse(raw);
      if (!cached || Date.now() - cached.t > CACHE_MAX_AGE) return null;
      return cached.c || null;
    } catch {
      return null;
    }
  }

  function writeCache(content) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), c: content }));
    } catch {
      /* storage unavailable (private mode etc.) – not important */
    }
  }

  async function fetchWithTimeout(url, ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    try {
      return await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-cache', signal: ctrl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchContent() {
    let res = null;
    if (!STATIC) {
      try {
        res = await fetchWithTimeout('/api/content', 20000);
      } catch {
        res = null; // network error / timeout
      }
    }
    if (res && res.status === 200) return res.json();
    // 204 = nothing has been saved in the admin yet, 404 = no API (e.g. plain static preview):
    // use the defaults that ship with the site.
    if (res && res.status !== 204 && res.status !== 404) throw new Error(`content api ${res.status}`);
    const fallback = await fetch(`${BASE}/data/content.json`, { cache: 'no-cache' });
    if (!fallback.ok) throw new Error(`default content ${fallback.status}`);
    return fallback.json();
  }

  function renderAnnouncement(content) {
    const bar = $('[data-announcement]');
    if (!bar) return;
    const a = content.announcement || {};
    const show = Boolean(a.enabled && a.text);
    bar.textContent = show ? a.text : '';
    bar.hidden = !show;
  }

  function renderHours(content) {
    const rows = Array.isArray(content.hours) ? content.hours.filter((r) => r && (r.label || r.value)) : [];
    if (!rows.length) return;
    for (const list of $$('[data-hours]')) {
      list.replaceChildren(...rows.flatMap((r) => [el('dt', { text: r.label || '' }), el('dd', { text: r.value || '' })]));
    }
  }

  function dishCard(item) {
    const src = safeSrc(item.image);
    const media = el('div', { class: 'dish-media' }, [
      src
        ? el('img', { src, alt: item.name || '', width: 900, height: 1200, loading: 'lazy', decoding: 'async' })
        : el('span', { class: 'placeholder' }, icon('utensils')),
    ]);
    const meta = el('div', { class: 'dish-meta' }, [
      ...(item.tags || []).map((t) => el('span', { class: 'tag', text: t })),
      item.price ? el('span', { class: 'price', text: item.price }) : null,
    ]);
    return el('li', { class: 'dish-card' }, [
      media,
      el('div', { class: 'dish-body' }, [
        el('h3', { class: 'dish-name', text: item.name || '' }),
        item.description ? el('p', { class: 'dish-desc', text: item.description }) : null,
        meta.childElementCount ? meta : null,
      ]),
    ]);
  }

  let updateCarousel = () => {};

  function renderWeekly(content) {
    const root = $('[data-weekly]');
    if (!root) return;
    const weekly = content.weekly || {};
    const items = (weekly.items || []).filter((i) => i && i.visible !== false && (i.name || i.image));
    if (!items.length) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    $('[data-weekly-title]', root).textContent = weekly.title || 'Heti Ajánlataink';
    const subtitle = $('[data-weekly-subtitle]', root);
    subtitle.textContent = weekly.subtitle || '';
    subtitle.hidden = !weekly.subtitle;
    const period = $('[data-weekly-period]', root);
    period.textContent = weekly.period || '';
    period.hidden = !weekly.period;
    const list = $('[data-weekly-list]', root);
    list.replaceChildren(...items.map(dishCard));
    list.removeAttribute('aria-busy');
    list.scrollLeft = 0;
    updateCarousel();
  }

  function initCarousel() {
    const root = $('[data-weekly]');
    if (!root) return;
    const track = $('[data-weekly-list]', root);
    const prev = $('[data-carousel-prev]', root);
    const next = $('[data-carousel-next]', root);
    const step = () => {
      const card = $('.dish-card', track);
      return card ? card.getBoundingClientRect().width + 20 : track.clientWidth * 0.8;
    };
    updateCarousel = () => {
      const max = track.scrollWidth - track.clientWidth - 2;
      prev.disabled = track.scrollLeft <= 2;
      next.disabled = track.scrollLeft >= max;
    };
    prev.addEventListener('click', () => track.scrollBy({ left: -step(), behavior: 'smooth' }));
    next.addEventListener('click', () => track.scrollBy({ left: step(), behavior: 'smooth' }));
    track.addEventListener('scroll', updateCarousel, { passive: true });
    window.addEventListener('resize', updateCarousel);
    updateCarousel();
  }

  function stateMessage(text, withRetry) {
    return el('div', { class: 'state-message' }, [
      el('p', { text }),
      withRetry ? el('button', { class: 'btn btn-primary btn-sm', type: 'button', 'data-retry': true, text: 'Újrapróbálom' }) : null,
    ]);
  }

  function menuItem(page, imageIndex, eager) {
    const src = safeSrc(page.src);
    const title = page.title || 'Étlap';
    if (page.type === 'pdf') {
      return el('li', null, [
        el('a', { class: 'menu-pdf', href: src, target: '_blank', rel: 'noopener' }, [
          icon('file-text'),
          el('strong', { text: title }),
          el('span', { class: 'btn btn-primary btn-sm', text: 'PDF megnyitása' }),
        ]),
      ]);
    }
    const img = el('img', {
      src,
      alt: title,
      width: page.w || undefined,
      height: page.h || undefined,
      loading: eager ? 'eager' : 'lazy',
      decoding: 'async',
    });
    return el('li', null, [
      el('figure', { class: 'menu-page' }, [
        el('button', { class: 'menu-open', type: 'button', 'data-lightbox-index': imageIndex, 'aria-label': `${title} – nagyítás` }, [
          img,
          el('span', { class: 'zoom-hint', 'aria-hidden': 'true' }, [icon('zoom-in'), 'Nagyítás']),
        ]),
        el('figcaption', { text: title }),
      ]),
    ]);
  }

  function renderMenu(content) {
    const root = $('[data-menu]');
    if (!root) return;
    const list = $('[data-menu-list]', root);
    const pages = ((content.menu && content.menu.pages) || []).filter((p) => p && safeSrc(p.src));
    const images = pages.filter((p) => p.type !== 'pdf');
    list.removeAttribute('aria-busy');
    if (!pages.length) {
      list.replaceChildren(el('li', null, stateMessage('Az étlap hamarosan felkerül. Addig hívj minket bizalommal: +36 30 226 7525')));
    } else {
      list.replaceChildren(...pages.map((p, i) => menuItem(p, images.indexOf(p), i < 2)));
    }
    const note = $('[data-menu-note]', root);
    const noteText = (content.menu && content.menu.note) || '';
    note.textContent = noteText;
    note.hidden = !noteText;
    lightbox.setItems(images.map((p) => ({ src: safeSrc(p.src), title: p.title || 'Étlap' })));
  }

  function renderContentError() {
    const weekly = $('[data-weekly]');
    if (weekly) weekly.hidden = true;
    const menuList = $('[data-menu] [data-menu-list]');
    if (menuList) {
      menuList.removeAttribute('aria-busy');
      menuList.replaceChildren(el('li', null, stateMessage('Az étlap most nem tölthető be. Kérjük, próbáld újra egy kicsit később.', true)));
    }
  }

  function renderAll(content) {
    renderAnnouncement(content);
    renderHours(content);
    renderWeekly(content);
    renderMenu(content);
  }

  async function initContent() {
    if (!$('[data-weekly], [data-menu], [data-hours], [data-announcement]')) return;
    const cached = readCache();
    if (cached) renderAll(cached);
    try {
      const fresh = await fetchContent();
      if (!cached || JSON.stringify(cached) !== JSON.stringify(fresh)) renderAll(fresh);
      writeCache(fresh);
    } catch (err) {
      console.warn('Sono: content could not be loaded', err);
      if (!cached) renderContentError();
    }
  }

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-retry]')) window.location.reload();
  });

  /* ---------- Lightbox for menu pages ---------- */

  const lightbox = (() => {
    const dialog = $('[data-lightbox]');
    let items = [];
    let index = 0;
    if (!dialog || typeof dialog.showModal !== 'function') {
      return { setItems() {} };
    }
    const img = $('[data-lb-img]', dialog);
    const stage = $('[data-lb-stage]', dialog);
    const title = $('[data-lb-title]', dialog);
    const openLink = $('[data-lb-open]', dialog);
    const prev = $('[data-lb-prev]', dialog);
    const next = $('[data-lb-next]', dialog);

    function show(i) {
      if (!items.length) return;
      index = (i + items.length) % items.length;
      const item = items[index];
      dialog.classList.remove('is-zoomed');
      img.src = item.src;
      img.alt = item.title;
      title.textContent = items.length > 1 ? `${item.title} · ${index + 1}/${items.length}` : item.title;
      openLink.href = item.src;
      prev.hidden = next.hidden = items.length < 2;
      stage.scrollTo(0, 0);
    }

    function toggleZoom(e) {
      const rect = img.getBoundingClientRect();
      const rx = e && rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
      const ry = e && rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
      const zoomed = dialog.classList.toggle('is-zoomed');
      if (zoomed) {
        requestAnimationFrame(() => {
          stage.scrollLeft = img.offsetWidth * rx - stage.clientWidth / 2;
          stage.scrollTop = img.offsetHeight * ry - stage.clientHeight / 2;
        });
      }
    }

    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-lightbox-index]');
      if (!trigger) return;
      show(Number(trigger.getAttribute('data-lightbox-index')) || 0);
      dialog.showModal();
    });
    img.addEventListener('click', toggleZoom);
    stage.addEventListener('click', (e) => {
      if (e.target === stage && !dialog.classList.contains('is-zoomed')) dialog.close();
    });
    $('[data-lb-close]', dialog).addEventListener('click', () => dialog.close());
    prev.addEventListener('click', () => show(index - 1));
    next.addEventListener('click', () => show(index + 1));
    dialog.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft') show(index - 1);
      if (e.key === 'ArrowRight') show(index + 1);
    });
    dialog.addEventListener('close', () => {
      dialog.classList.remove('is-zoomed');
      img.removeAttribute('src');
    });

    let touchX = null;
    stage.addEventListener('touchstart', (e) => {
      touchX = e.touches.length === 1 && !dialog.classList.contains('is-zoomed') ? e.touches[0].clientX : null;
    }, { passive: true });
    stage.addEventListener('touchend', (e) => {
      if (touchX === null || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - touchX;
      touchX = null;
      if (Math.abs(dx) > 60 && items.length > 1) show(index + (dx < 0 ? 1 : -1));
    });

    return {
      setItems(list) {
        items = list;
      },
    };
  })();

  /* ---------- Contact form ---------- */

  function initContactForm() {
    const form = $('[data-contact-form]');
    if (!form) return;
    const startedAt = Date.now();
    const status = $('[data-form-status]', form);
    const button = $('button[type="submit"]', form);
    const buttonText = button.textContent;

    const showStatus = (kind, text) => {
      status.className = `form-status is-${kind}`;
      status.textContent = text;
      status.hidden = false;
      status.focus();
    };

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!form.checkValidity()) {
        form.reportValidity();
        return;
      }
      const data = Object.fromEntries(new FormData(form).entries());
      if (STATIC) {
        // No backend on the static build: hand the message to the visitor's mail app.
        if (data.website) return; // honeypot
        const body = [data.message, '', `${data.name}`, data.phone ? `Tel.: ${data.phone}` : '', data.email]
          .filter((line, i) => line || i === 1)
          .join('\n');
        const subject = `Üzenet a weboldalról – ${data.name}`;
        window.location.href = `mailto:info@sonogasztrobar.hu?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
        showStatus('success', 'Megnyitottuk a levelezőprogramját a kitöltött üzenettel – ott tudja elküldeni. Ha nem nyílt meg, írjon nekünk közvetlenül az info@sonogasztrobar.hu címre, vagy hívjon minket.');
        return;
      }
      data.elapsed = Date.now() - startedAt;
      status.hidden = true;
      button.disabled = true;
      button.textContent = 'Küldés…';
      try {
        const res = await fetch('/api/contact', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(data),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || '');
        form.reset();
        showStatus('success', 'Köszönjük! Megkaptuk üzenetét, hamarosan válaszolunk.');
      } catch (err) {
        // TypeError = network failure; its message is a browser text in English.
        const reason = err instanceof TypeError || !err.message ? 'Az üzenetet nem sikerült elküldeni.' : err.message;
        showStatus('error', `${reason} Ha a hiba továbbra is fennáll, írjon nekünk az info@sonogasztrobar.hu címre, vagy hívjon minket.`);
      } finally {
        button.disabled = false;
        button.textContent = buttonText;
      }
    });
  }

  /* ---------- Boot ---------- */

  for (const node of $$('[data-year]')) node.textContent = String(new Date().getFullYear());
  initNav();
  initCarousel();
  initContactForm();
  initContent();
})();
