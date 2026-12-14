/* ============================================================
   Карточные знаки (SVG вместо эмодзи) — один общий рендерер.

   Данные лежат в tarot-icons.js (генерируется Cards/demo/build_icons.py):
     window.TAROT_ICONS.sprite  — 30 базовых знаков + 78 карт, один <defs>
     window.TAROT_ICONS.cards   — card id -> {k,s,r}

   Спрайт вставляется в документ ОДИН раз, поэтому:
     * ни одного отдельного HTTP-запроса на карту;
     * currentColor наследуется от контейнера (.ticon -> var(--gold));
     * <use href="#ti-c02"> работает одинаково в Chrome и WebKit.

   Компактный режим (28–32px) для младших арканов собирается здесь, а не в
   SVG: в 30px невозможно разложить 7–10 крошечных символов, гравюра станет
   шумом. Поэтому:
     Старший аркан — уникальный знак;
     Туз           — один крупный знак масти;
     Числовая 2–10 — знак масти + маленькая цифра ранга;
     Фигурная      — знак ранга + маленький знак масти в углу.
   Крупный режим (64px) берёт готовую pip-композицию из спрайта.

   Перевёрнутая карта — поворот только художественной части (.ticon-art svg),
   цифра ранга и угол масти остаются читаемыми.
   ============================================================ */
(function (window, document) {
  "use strict";

  var DATA = window.TAROT_ICONS || { sprite: "", cards: {} };
  var CARDS = DATA.cards || {};
  var DEV = (function () {
    try {
      var host = (window.location && window.location.hostname) || "";
      return !!(window.TAROT_CONFIG && window.TAROT_CONFIG.DEV) ||
        host === "localhost" || host === "127.0.0.1" || host === "[::1]" ||
        host === "";
    } catch (e) { return false; }
  })();

  var RANK_RU = {
    page: "Паж", knight: "Рыцарь", queen: "Королева", king: "Король"
  };
  var SUIT_RU = {
    wands: "Жезлы", cups: "Кубки", swords: "Мечи", pents: "Пентакли"
  };
  var SUIT_ONE = {
    "Жезлы": "Жезлов", "Кубки": "Кубков", "Мечи": "Мечей", "Пентакли": "Пентаклей"
  };
  var NUM_WORD = {
    1: "Туз", 2: "Двойка", 3: "Тройка", 4: "Четвёрка", 5: "Пятёрка",
    6: "Шестёрка", 7: "Семёрка", 8: "Восьмёрка", 9: "Девятка", 10: "Десятка"
  };

  var injected = false;

  function injectSprite() {
    if (injected || !DATA.sprite) return;
    injected = true;
    var holder = document.createElement("div");
    holder.setAttribute("aria-hidden", "true");
    holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
    holder.innerHTML = DATA.sprite;
    // Спрайт — первым узлом в body: <use> находится при первом же рендере.
    if (document.body) document.body.insertBefore(holder, document.body.firstChild);
    else document.addEventListener("DOMContentLoaded", function () {
      document.body.insertBefore(holder, document.body.firstChild);
    });
  }

  function has(cardId) {
    return !!(cardId && CARDS[cardId]);
  }

  function svgFor(ref, box) {
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + box + " " + box);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    var use = document.createElementNS(NS, "use");
    use.setAttribute("href", "#" + ref);
    svg.appendChild(use);
    return svg;
  }

  function artEl(ref, box) {
    var art = document.createElement("span");
    art.className = "ticon-art";
    art.appendChild(svgFor(ref, box));
    return art;
  }

  var shineSeq = 0;
  /**
   * Второй слой ровно той же геометрии, залитый градиентом из currentColor
   * с меняющейся прозрачностью. CSS анимирует только opacity/transform
   * этого слоя — сами path не трогаются. ID градиента уникален на экземпляр,
   * поэтому несколько знаков на странице не конфликтуют.
   */
  function shineEl(ref, box) {
    var NS = "http://www.w3.org/2000/svg";
    var gid = "tg" + (++shineSeq) + "-" + ref;
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + box + " " + box);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    var defs = document.createElementNS(NS, "defs");
    var grad = document.createElementNS(NS, "linearGradient");
    grad.setAttribute("id", gid);
    grad.setAttribute("x1", "0"); grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "1"); grad.setAttribute("y2", ".35");
    [["0", "0"], [".42", ".1"], [".5", "1"], [".58", ".1"], ["1", "0"]].forEach(
      function (pair) {
        var stop = document.createElementNS(NS, "stop");
        stop.setAttribute("offset", pair[0]);
        stop.setAttribute("stop-color", "currentColor");
        stop.setAttribute("stop-opacity", pair[1]);
        grad.appendChild(stop);
      });
    defs.appendChild(grad);
    svg.appendChild(defs);

    var use = document.createElementNS(NS, "use");
    use.setAttribute("href", "#" + ref);
    use.setAttribute("fill", "url(#" + gid + ")");
    svg.appendChild(use);

    var wrap = document.createElement("span");
    wrap.className = "ticon-shine";
    wrap.appendChild(svg);
    return wrap;
  }

  /**
   * renderCardIcon(cardId, opts)
   *
   * opts.context  'history' | 'picker' | 'calendar' | 'manual' | 'hero'
   * opts.reversed перевёрнутая карта (поворот художественной части)
   * opts.label    доступное имя; без него знак считается декоративным
   * opts.fallbackEmoji  фолбэк для действительно неизвестного id
   * opts.className      доп. классы на контейнер
   *
   * Возвращает элемент <span class="ticon …"> — его и вставляют в DOM.
   * Для неизвестного id: эмодзи-фолбэк + предупреждение в dev-режиме.
   */
  function renderCardIcon(cardId, opts) {
    opts = opts || {};
    injectSprite();

    var ctx = opts.context || "history";
    var reversed = !!opts.reversed;
    var info = CARDS[cardId];

    var wrap = document.createElement("span");
    wrap.className = "ticon";
    if (opts.className) wrap.className += " " + opts.className;

    if (!info) {
      if (DEV && window.console && console.warn) {
        console.warn("[tarot-icons] нет знака для карты:", cardId);
      }
      wrap.className += " ticon--fallback";
      wrap.textContent = opts.fallbackEmoji || "\uD83C\uDCA0";
      return wrap;
    }

    wrap.setAttribute("data-card", cardId);
    wrap.setAttribute("data-context", ctx);
    wrap.classList.add("ticon--" + info.k);
    if (reversed && ctx !== "hero") wrap.classList.add("is-rev");

    // 64px и крупный акцент: готовая композиция целиком из спрайта.
    if (ctx === "hero") {
      wrap.classList.add("ticon--full");
      if (reversed) wrap.classList.add("is-rev");
      wrap.appendChild(artEl("ti-" + cardId, 350));
      // Слой перелива — только у крупного акцента, не больше одного на экран.
      if (opts.shine !== false) {
        wrap.appendChild(shineEl("ti-" + cardId, 350));
      }
    } else if (info.k === "major" || info.k === "ace") {
      // Старший аркан и Туз — один знак, без подписи.
      wrap.appendChild(artEl(info.k === "major" ? "ti-" + cardId : "ti-suit-" + info.s, 350));
    } else if (info.k === "num") {
      wrap.classList.add("ticon--num");
      wrap.appendChild(artEl("ti-suit-" + info.s, 100));
      var digit = document.createElement("span");
      digit.className = "ticon-rank";
      digit.textContent = String(info.r);
      wrap.appendChild(digit);
    } else if (info.k === "court") {
      wrap.classList.add("ticon--court");
      wrap.appendChild(artEl("ti-rank-" + info.r, 100));
      var corner = document.createElement("span");
      corner.className = "ticon-corner";
      corner.appendChild(svgFor("ti-suit-" + info.s, 100));
      wrap.appendChild(corner);
    }

    if (opts.label) {
      wrap.setAttribute("role", "img");
      wrap.setAttribute("aria-label", opts.label + (reversed ? ", перевёрнутая" : ""));
    } else {
      wrap.setAttribute("aria-hidden", "true");
    }
    return wrap;
  }

  /** Человеческое имя знака для aria-label — без сети и без i18n-ключа.
   * Локализованное имя карты (fallbackName) главнее: API уже отдал его на
   * языке пользователя. Своя сборка из id — только запасной вариант. */
  function iconLabel(cardId, fallbackName) {
    if (fallbackName) return fallbackName;
    var info = CARDS[cardId];
    if (!info) return "";
    if (info.k === "major") return "";
    var suit = SUIT_RU[info.s] || "";
    if (info.k === "ace") return "Туз " + (SUIT_ONE[suit] || suit);
    if (info.k === "num") return (NUM_WORD[info.r] || String(info.r)) + " " + (SUIT_ONE[suit] || suit);
    if (info.k === "court") return (RANK_RU[info.r] || "") + " " + (SUIT_ONE[suit] || suit);
    return "";
  }

  window.renderCardIcon = renderCardIcon;
  window.tarotIconLabel = iconLabel;
  window.tarotIconHas = has;
  window.TAROT_ICONS_READY = true;
  injectSprite();
})(window, document);
