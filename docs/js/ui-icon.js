/* ============================================================
   UI-знаки (SVG вместо эмодзи) — один общий рендерер.

   Данные лежат в ui-icons.js (генерируется Cards/demo/build_ui_icons.py):
     window.UI_ICONS.sprite  — 54 <symbol>, один <defs>
     window.UI_ICONS.map     — canonical id -> symbol id

   Спрайт вставляется в документ ОДИН раз, поэтому ни одного отдельного
   HTTP-запроса на знак; повторное использование — через <use href="#ui-…">,
   базовая геометрия живёт в спрайте один раз.

   Цвет знак НЕ задаёт сам: SVG использует currentColor и красится цветом
   родителя.
     * функциональные иконки (таб, кнопка, действие) следуют за состояниями
       родителя — обычное / active / disabled;
     * сюжетные знаки (трактователь, звание, колода, награда) получают
       акцентный токен темы классом контекста (.uicon-ctx-story) — это тот же
       --card-icon, что у карточных знаков; новых токенов нет.

   renderUiIcon(iconId, {context, label, className, size})

     context   'tab' | 'currency' | 'interpreter' | 'rank' | 'reward' |
               'deck' | 'season' | 'action'   (размер по умолчанию)
     label     доступное имя. Без него знак декоративный: aria-hidden.
     className доп. классы на контейнер
     size      явный размер в px (перебивает контекст)
     fallback  текст для неизвестного id (по умолчанию знак пуст)

   Возвращает <span class="uicon …">. Для неизвестного id — пустой
   нейтральный знак (никакой случайной иконки) + console.warn в dev-режиме.
   ============================================================ */
(function (window, document) {
  "use strict";

  var DATA = window.UI_ICONS || { sprite: "", map: {} };
  var MAP = DATA.map || {};
  var BOX = 100;

  var DEV = (function () {
    try {
      var host = (window.location && window.location.hostname) || "";
      return !!(window.TAROT_CONFIG && window.TAROT_CONFIG.DEV) ||
        host === "localhost" || host === "127.0.0.1" || host === "[::1]" ||
        host === "";
    } catch (e) { return false; }
  })();

  // Сюжетные контексты: знак берёт акцентный токен темы.
  var STORY = { interpreter: 1, rank: 1, reward: 1, deck: 1, season: 1 };

  // Размер по умолчанию для контекста (px). Ориентиры ТЗ: валюта 16,
  // таббар 22, действия 22, трактователи/звания/награды 28.
  var SIZE = {
    tab: 22, currency: 16, interpreter: 28, rank: 28, reward: 28,
    deck: 28, season: 28, action: 22
  };

  var injected = false;
  var warned = {};

  function injectSprite() {
    if (injected || !DATA.sprite) return;
    if (document.getElementById("ui-icons-sprite")) { injected = true; return; }
    injected = true;
    var holder = document.createElement("div");
    holder.id = "ui-icons-sprite";
    holder.setAttribute("aria-hidden", "true");
    holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
    holder.innerHTML = DATA.sprite;
    if (document.body) document.body.insertBefore(holder, document.body.firstChild);
    else document.addEventListener("DOMContentLoaded", function () {
      document.body.insertBefore(holder, document.body.firstChild);
    });
  }

  function warnOnce(iconId, entity) {
    if (!DEV || !window.console || !console.warn) return;
    // Один раз на связку «знак + сущность», чтобы список не захламлял консоль.
    var key = String(iconId) + "|" + String(entity || "");
    if (warned[key]) return;
    warned[key] = true;
    console.warn("[ui-icons] нет знака для id:", iconId, entity ? "(сущность: " + entity + ")" : "");
  }

  function has(iconId) {
    return !!(iconId && MAP[iconId]);
  }

  function svgFor(ref) {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + BOX + " " + BOX);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var use = document.createElementNS(NS, "use");
    use.setAttribute("href", "#" + ref);
    svg.appendChild(use);
    return svg;
  }

  function renderUiIcon(iconId, opts) {
    opts = opts || {};
    injectSprite();

    var ctx = opts.context || "action";
    var wrap = document.createElement("span");
    wrap.className = "uicon uicon-ctx-" + ctx;
    if (opts.className) wrap.className += " " + opts.className;
    // Явные размеры: загрузка спрайта не вызывает layout shift.
    var size = opts.size || SIZE[ctx] || 22;
    wrap.style.width = size + "px";
    wrap.style.height = size + "px";

    var ref = MAP[iconId];
    if (!ref) {
      // В предупреждении полезен исходный id сущности, а не «undefined»:
      // иначе не понять, какую связь нужно добавить в карту.
      warnOnce(iconId, opts.entity);
      wrap.classList.add("uicon--fallback");
      wrap.setAttribute("data-icon", String(iconId || ""));
      // Нейтральный фолбэк: пустой знак (видимый текст рядом остаётся).
      if (opts.fallback) wrap.textContent = opts.fallback;
      wrap.setAttribute("aria-hidden", "true");
      return wrap;
    }

    wrap.setAttribute("data-icon", iconId);
    wrap.appendChild(svgFor(ref));

    if (opts.label) {
      wrap.setAttribute("role", "img");
      wrap.setAttribute("aria-label", opts.label);
    } else {
      wrap.setAttribute("aria-hidden", "true");
    }
    return wrap;
  }

  /** Кладёт знак в контейнер, заменяя прежнее содержимое. */
  function putUiIcon(host, iconId, opts) {
    if (!host) return false;
    host.textContent = "";
    host.appendChild(renderUiIcon(iconId, opts));
    return true;
  }

  window.renderUiIcon = renderUiIcon;
  window.putUiIcon = putUiIcon;
  window.uiIconHas = has;
  window.UI_ICONS_READY = true;
  injectSprite();
})(window, document);
