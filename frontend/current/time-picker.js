/* time-picker.js — Outlook-style time list for <input type="time" data-time-picker>.
 *
 * The field stays a real time input: typing works as before and every caller
 * keeps reading and writing .value as "HH:MM" (24-h). This adds a chevron and
 * a list of times every 15 minutes; picking one sets the value and fires the
 * same input + change events typing does, so the field's own handlers run.
 *
 *   data-time-picker                 turn it on
 *   data-time-from="<input id>"      an end field: the list starts after that
 *                                    field's time and shows each duration
 *
 * One list for the page, placed beside the field (position: fixed), so no
 * layout around the field changes. Delegated listeners: fields rendered
 * later (event panels, drawers) work with no set-up call.
 */
(function () {
  'use strict';
  if (window.TimePicker) return;

  var STEP = 15;
  var SEL = 'input[type="time"][data-time-picker]';
  var pop = null, field = null, opts = [], active = -1;
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');

  function toMin(v) {
    var m = /^(\d{1,2}):(\d{2})/.exec(String(v || ''));
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  }
  function hhmm(min) {
    return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
  }
  function label(min) {
    var h = Math.floor(min / 60), m = min % 60;
    return (h % 12 || 12) + ':' + String(m).padStart(2, '0') + ' ' + (h < 12 ? 'am' : 'pm');
  }
  function dur(min) {
    var h = Math.floor(min / 60), m = min % 60;
    if (!h) return m + ' min';
    return h + (h === 1 ? ' hr' : ' hrs') + (m ? ' ' + m + ' min' : '');
  }
  function fromField(el) {
    var id = el.getAttribute('data-time-from');
    var src = id ? document.getElementById(id) : null;
    return src ? toMin(src.value) : null;
  }

  function ensurePop() {
    if (pop) return pop;
    pop = document.createElement('div');
    pop.className = 'tp-pop';
    pop.id = 'tp-pop';
    pop.setAttribute('role', 'listbox');
    pop.hidden = true;
    // Keep focus in the field while the list is used with the mouse.
    pop.addEventListener('mousedown', function (e) { e.preventDefault(); });
    pop.addEventListener('click', function (e) {
      var o = e.target.closest('.tp-opt');
      if (o && !o.hasAttribute('aria-disabled')) choose(Number(o.dataset.i));
    });
    pop.addEventListener('mousemove', function (e) {
      var o = e.target.closest('.tp-opt');
      if (o) setActive(Number(o.dataset.i), false);
    });
    document.body.appendChild(pop);
    return pop;
  }

  function build(el) {
    var from = fromField(el);
    var first = from != null ? from + STEP : 0;
    first = Math.ceil(first / STEP) * STEP;
    opts = [];
    for (var t = first; t < 24 * 60; t += STEP) opts.push(t);
    var cur = toMin(el.value);
    if (cur != null && opts.indexOf(cur) < 0 && (from == null || cur > from)) {
      opts.push(cur); opts.sort(function (a, b) { return a - b; });
    }
    pop.innerHTML = opts.map(function (t, i) {
      return '<div class="tp-opt" role="option" id="tp-opt-' + i + '" data-i="' + i + '" aria-selected="' + (t === cur) + '">' +
        '<span class="tp-time">' + label(t) + '</span>' +
        (from != null ? '<span class="tp-dur">' + dur(t - from) + '</span>' : '') + '</div>';
    }).join('');
    pop.classList.toggle('tp-has-dur', from != null);
  }

  function nearest(el) {
    var cur = toMin(el.value);
    if (cur == null || !opts.length) return 0;
    var best = 0;
    for (var i = 0; i < opts.length; i++) if (Math.abs(opts[i] - cur) < Math.abs(opts[best] - cur)) best = i;
    return best;
  }

  function place() {
    if (!pop || !field) return;
    var r = field.getBoundingClientRect();
    if (!r.width && !r.height) return close();
    var w = Math.max(r.width, pop.classList.contains('tp-has-dur') ? 196 : 148);
    var left = Math.min(r.left, window.innerWidth - w - 8);
    var h = pop.offsetHeight || 228;
    var below = window.innerHeight - r.bottom;
    var up = below < h + 12 && r.top > below;
    pop.style.width = w + 'px';
    pop.style.left = Math.max(8, left) + 'px';
    pop.style.top = (up ? r.top - h - 4 : r.bottom + 4) + 'px';
    pop.classList.toggle('tp-up', up);
  }

  function scrollTo(i, centre) {
    var o = pop.children[i];
    if (!o) return;
    if (centre) pop.scrollTop = o.offsetTop - (pop.clientHeight - o.offsetHeight) / 2;
    else if (o.offsetTop < pop.scrollTop) pop.scrollTop = o.offsetTop;
    else if (o.offsetTop + o.offsetHeight > pop.scrollTop + pop.clientHeight) pop.scrollTop = o.offsetTop + o.offsetHeight - pop.clientHeight;
  }

  function setActive(i, scroll) {
    if (!opts.length) return;
    i = Math.max(0, Math.min(opts.length - 1, i));
    if (pop.children[active]) pop.children[active].classList.remove('tp-active');
    active = i;
    pop.children[i].classList.add('tp-active');
    if (field) field.setAttribute('aria-activedescendant', 'tp-opt-' + i);
    if (scroll) scrollTo(i, false);
  }

  function open(el) {
    if (el.disabled || el.readOnly) return;
    ensurePop();
    if (field && field !== el) close();
    field = el;
    build(el);
    el.setAttribute('aria-expanded', 'true');
    el.setAttribute('aria-controls', 'tp-pop');
    el.classList.add('tp-open');
    pop.hidden = false;
    place();
    var i = nearest(el);
    setActive(i, false);
    scrollTo(i, true);
    if (!(reduce && reduce.matches)) {
      pop.classList.remove('tp-in');
      void pop.offsetWidth;
      pop.classList.add('tp-in');
    }
  }

  function close() {
    if (!pop || pop.hidden) { field = null; return; }
    pop.hidden = true;
    pop.classList.remove('tp-in');
    if (field) {
      field.setAttribute('aria-expanded', 'false');
      field.removeAttribute('aria-activedescendant');
      field.classList.remove('tp-open');
    }
    field = null; active = -1;
  }

  function choose(i) {
    var el = field, t = opts[i];
    if (!el || t == null) return;
    close();
    if (el.value !== hhmm(t)) {
      el.value = hhmm(t);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    el.focus();
  }

  function isOpen(el) { return pop && !pop.hidden && field === el; }

  // Mouse: a click on the field opens the list; a click on the chevron toggles it.
  document.addEventListener('mousedown', function (e) {
    var el = e.target.closest && e.target.closest(SEL);
    if (!el) { if (pop && !pop.hidden && !pop.contains(e.target)) close(); return; }
    var r = el.getBoundingClientRect();
    var onChevron = e.clientX > r.right - 30;
    if (isOpen(el)) { if (onChevron) { e.preventDefault(); close(); } return; }
    if (onChevron) { e.preventDefault(); el.focus(); }
    open(el);
  }, true);

  document.addEventListener('keydown', function (e) {
    var el = e.target.closest && e.target.closest(SEL);
    if (!el) return;
    if (!isOpen(el)) {
      if ((e.altKey && e.key === 'ArrowDown') || e.key === 'F4') { e.preventDefault(); open(el); }
      return;
    }
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); setActive(active + 1, true); break;
      case 'ArrowUp': e.preventDefault(); setActive(active - 1, true); break;
      case 'PageDown': e.preventDefault(); setActive(active + 6, true); break;
      case 'PageUp': e.preventDefault(); setActive(active - 6, true); break;
      case 'Home': if (e.altKey || e.ctrlKey) { e.preventDefault(); setActive(0, true); } break;
      case 'End': if (e.altKey || e.ctrlKey) { e.preventDefault(); setActive(opts.length - 1, true); } break;
      case 'Enter': e.preventDefault(); e.stopPropagation(); choose(active); break;
      case 'Escape': e.preventDefault(); e.stopPropagation(); close(); break;
      case 'Tab': close(); break;
    }
  }, true);

  // Typing a time moves the highlight to it; an end list follows its start.
  document.addEventListener('input', function (e) {
    if (!pop || pop.hidden || !field) return;
    if (e.target === field) { var i = nearest(field); setActive(i, false); scrollTo(i, true); return; }
    if (e.target.id && field.getAttribute('data-time-from') === e.target.id) open(field);
  }, true);

  document.addEventListener('focusout', function (e) {
    if (field && e.target === field) setTimeout(function () { if (field && document.activeElement !== field) close(); }, 0);
  }, true);

  window.addEventListener('resize', close);
  document.addEventListener('scroll', function (e) {
    if (!pop || pop.hidden) return;
    if (e.target === pop) return;
    place();
  }, true);

  window.TimePicker = { open: open, close: close };
})();
