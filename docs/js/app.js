/* ============================================================
   Tarot MiniApp — front-end logic (Milestone 2: ритуал вариант А)
   Talks to api.py. Auth via Telegram WebApp initData.

   Ритуал:
     1) на главной можно ввести вопрос (по желанию) и выбрать расклад;
     2) POST /api/spread/draw — карты приходят рубашкой вверх;
     3) тап по каждой карте — переворот; подпись позиции видна сразу;
     4) когда раскрыты ВСЕ карты — POST /api/spread/interpret и показ трактовки.
   ============================================================ */
(function () {
  "use strict";

  var CFG = window.TAROT_CONFIG || {};
  //  Адрес API: на локальной машине его можно перебить (?api= или
  //  localStorage), чтобы не править config.js после каждого рестарта
  //  туннеля. На боевом хосте override игнорируется: ссылка вида
  //  ?api=чужой-сервер увезла бы initData постороннему человеку.
  var API = (function () {
    var base = CFG.API_BASE || "";
    var host = (window.location && window.location.hostname) || "";
    var isLocal = host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "";
    if (isLocal) {
      try {
        var fromQuery = new URLSearchParams(window.location.search).get("api") || "";
        if (fromQuery) window.localStorage.setItem("tarot_api_base", fromQuery);
        base = fromQuery || window.localStorage.getItem("tarot_api_base") || base;
      } catch (e) { /* приватный режим без localStorage — остаёмся на config.js */ }
    }
    return base.replace(/\/+$/, "");
  })();
  var TG = window.Telegram && window.Telegram.WebApp ? window.Telegram.WebApp : null;

  // Запасные лейблы (каталог /api/spreads перекроет их живыми данными).
  var LABELS = {
    single: "Карта дня",
    one: "Одна карта",
    three: "Прошлое · Настоящее · Будущее",
    three_sit: "Ситуация · Препятствие · Совет",
    three_mind: "Мысли · Чувства · Действия",
    three_cause: "Причина · Настоящее · Итог",
    cross4: "Крест (4 карты)",
    cross5: "Крест (5 карт)",
    celtic: "Кельтский крест",
    auto_1: "Карта дня", auto_3: "Три карты", auto_10: "Кельтский крест",
    manual_1: "Карта дня", manual_3: "Три карты", manual_10: "Крест",
    daily_auto: "Карта дня", daily_manual: "Карта дня"
  };
  var GROUP_TITLES = {
    daily: "На день",
    triple: "Три карты",
    cross: "Кресты",
    celtic: "Кельтский крест"
  };
  var GROUP_ORDER = ["daily", "triple", "cross", "celtic"];

  // ---- State ----
  var state = {
    me: null, features: null, catalog: [], catalogLabels: {},
    current: null, chat: null, coins: null,
    // Прайс из /api/me: {spread_one: {price_stars, price_coins}, ...}
    prices: null
  };

  // ---- DOM helpers ----
  function $(sel) { return document.querySelector(sel); }
  function $all(sel) { return Array.prototype.slice.call(document.querySelectorAll(sel)); }
  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  // Для кликабельных элементов, которые не <button>: клавиатура + роль для читалки.
  // Идемпотентен: повторный вызов заменяет прежний обработчик, как делал onclick.
  function onActivate(node, fn, role) {
    if (node._activateClick) {
      node.removeEventListener("click", node._activateClick);
      node.removeEventListener("keydown", node._activateKey);
    }
    node._activateClick = function (e) { fn.call(node, e); };
    node._activateKey = function (e) {
      if (e.key === "Enter" || e.key === " " || e.key === "Spacebar") {
        e.preventDefault();
        fn.call(node, e);
      }
    };
    node.addEventListener("click", node._activateClick);
    node.addEventListener("keydown", node._activateKey);
    node.setAttribute("role", role || "button");
    if (!node.hasAttribute("tabindex")) node.setAttribute("tabindex", "0");
    return node;
  }

  function haptic(kind) {
    try {
      if (!TG || !TG.HapticFeedback) return;
      if (kind === "error" || kind === "success" || kind === "warning") TG.HapticFeedback.notificationOccurred(kind);
      else if (kind === "selection") TG.HapticFeedback.selectionChanged();
      else TG.HapticFeedback.impactOccurred(kind || "light");
    } catch (e) {}
  }

  function overlay(show, text) {
    var o = $("#overlay");
    if (text) $("#overlay-text").textContent = text;
    o.hidden = !show;
  }

  // ========================================================
  //  Жизненный цикл экрана: единый реестр таймеров и fetch-запросов.
  //
  //  Одна причина у четырёх разных багов: асинхронщина (поллинг интерпретации,
  //  обратный отсчёт квеста, любой fetch) не была привязана к экрану и жила
  //  дальше после ухода человека — мутировала отсоединённый DOM, держала сеть,
  //  а устаревший ответ перезаписывал свежее состояние.
  //
  //  Правило: всё, что тикает или ждёт сеть, регистрируется здесь через
  //  trackTimer / новый запрос (автоматически в apiFetch). showScreen() при
  //  смене экрана отменяет накопленное. navSeq — защита от гонки «медленный
  //  ответ пришёл после того, как человек уже ушёл на другой экран».
  // ========================================================
  var navSeq = 0;
  var screenResources = { timers: [], controllers: [] };

  function trackTimer(id) {
    screenResources.timers.push(id);
    return id;
  }
  function untrackTimer(id) {
    var i = screenResources.timers.indexOf(id);
    if (i >= 0) screenResources.timers.splice(i, 1);
  }
  function releaseScreenResources() {
    screenResources.timers.forEach(function (id) { clearTimeout(id); clearInterval(id); });
    screenResources.controllers.forEach(function (c) { try { c.abort(); } catch (e) {} });
    screenResources = { timers: [], controllers: [] };
  }

  var toastTimer = null;
  // kind: "ok" (по умолчанию) | "warn" | "err". Раньше ВСЕ тосты были винно-
  // красными (.toast на var(--accent)), поэтому даже «Оплата прошла ✨»
  // выглядела как ошибка. Цвет выбираем по смыслу сообщения.
  function toast(msg, kind) {
    var t = $("#toast");
    if (!t) return;
    t.classList.remove("ok", "warn", "err");
    t.classList.add(kind || "ok");
    t.textContent = msg;
    t.hidden = false;
    // Сначала отменяем прежний таймер и обнуляем ссылку — и только потом
    // перезаписываем. Иначе при двух быстрых тостах подряд вторая запись
    // затирала ссылку до отмены первого таймера, и тот скрывал новый тост раньше.
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
    toastTimer = setTimeout(function () { t.hidden = true; toastTimer = null; }, 3200);
  }

  // ---- API ----
  function authHeader() {
    if (TG && TG.initData) return { Authorization: "tma " + TG.initData };
    return {};
  }

  function apiFetch(path, opts) {
    opts = opts || {};
    var headers = Object.assign({ "Content-Type": "application/json" }, authHeader(), opts.headers || {});
    // Каждый запрос привязан к текущему экрану: showScreen() при навигации
    // обрывает ещё летящие fetch через AbortController (см. releaseScreenResources).
    // keep: true — запрос переживает смену экрана (ответ при этом всё равно
    // проверяется на актуальность через navSeq у вызывающего).
    var controller = (typeof AbortController !== "undefined") ? new AbortController() : null;
    if (controller && !opts.keep) screenResources.controllers.push(controller);
    return fetch(API + path, {
      method: opts.method || "GET",
      headers: headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: controller ? controller.signal : undefined
    }).then(function (r) {
      return r.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = { raw: txt }; }
        if (!r.ok) {
          var err = new Error("http_" + r.status);
          err.status = r.status;
          err.detail = data && data.detail !== undefined ? data.detail : data;
          throw err;
        }
        return data;
      });
    });
  }

  // ---- Navigation ----
  // Звёздная пыль на главном экране — лёгкий CSS-слой из мерцающих частиц.
  function initStardust() {
    var home = document.getElementById("screen-home");
    if (!home || home.querySelector(".stardust")) return;
    var layer = document.createElement("div");
    layer.className = "stardust";
    for (var i = 0; i < 24; i++) {
      var s = document.createElement("span");
      s.className = "dust";
      s.style.left = (Math.random() * 100).toFixed(2) + "%";
      s.style.top = (Math.random() * 100).toFixed(2) + "%";
      var dur = (6 + Math.random() * 9);
      s.style.animationDuration = dur.toFixed(2) + "s";
      s.style.animationDelay = (-Math.random() * dur).toFixed(2) + "s";
      var sz = (1 + Math.random() * 2.6).toFixed(2);
      s.style.width = sz + "px";
      s.style.height = sz + "px";
      layer.appendChild(s);
    }
    home.insertBefore(layer, home.firstChild);
  }

  function showScreen(name) {
    // Новый экран = новая эпоха: отменяем всё, что тикало или ждало сеть на
    // прежнем, и инвалидируем ещё не пришедшие ответы (они проверяют navSeq).
    navSeq++;
    releaseScreenResources();
    $all(".screen").forEach(function (s) { s.classList.remove("active"); });
    var scr = $("#screen-" + name);
    if (scr) scr.classList.add("active");
    $all(".tab").forEach(function (t) {
      t.classList.toggle("active", t.getAttribute("data-nav") === name);
    });
    var sc = $(".scroll"); if (sc) sc.scrollTop = 0;
  }

  function navigate(name) {
    haptic("light");
    showScreen(name);
    if (name === "decks") loadDecks();
    else if (name === "history") loadHistory();
    else if (name === "week") loadWeek();
    else if (name === "settings") renderSettings();
    else if (name === "manual") setupManual();
    else if (name === "calendar") loadCalendar();
    else if (name === "collection") loadCollection();
    else if (name === "readers") loadReaders();
    else if (name === "quests") loadQuests();
    else if (name === "coins-help") renderCoinsHelp();
    else if (name === "admin") loadAdminStats();
    else if (name === "home") loadMe();
  }

  // ---- Theme ----
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme === "violet" ? "violet" : "noir");
    $all(".theme-opt").forEach(function (b) {
      b.classList.toggle("active", b.getAttribute("data-theme-opt") === theme);
    });
    // Темы отличаются не только цветом, но и набором глифов — обновляем их
    // в разметке и перерисовываем каталог (группы/подкарточки берут глифы из темы).
    refreshThemeGlyphs();
    if (state.catalog && state.catalog.length) renderCatalog();
  }

  // ---- Лимиты текста (единый счётчик для вопросов и диалога) ----
  // Было две беды: в разметке стояли магические maxlength=240/500, которые
  // молча обрезали ввод, а сервер при этом разрешал 1000/2000 — человек не
  // понимал, почему текст «не влезает». Теперь лимит приходит из config
  // (через /api/me) и рядом с полем виден честный счётчик символов.
  function charCounter(input, counterEl) {
    if (!input || !counterEl) return;
    if (input.__counterBound) return;
    input.__counterBound = true;
    function paint() {
      var max = parseInt(input.getAttribute("maxlength") || "0", 10) || 0;
      var n = (input.value || "").length;
      counterEl.textContent = max ? (n + " / " + max) : String(n);
      counterEl.classList.toggle("near", max > 0 && n >= max * 0.9);
      counterEl.classList.toggle("full", max > 0 && n >= max);
    }
    input.addEventListener("input", paint);
    paint();
  }

  function applyTextLimits(me) {
    var limits = (me && me.text_limits) || {};
    var qLimit = limits.question || 1000;
    var cLimit = limits.chat || 2000;
    [["#q-sheet-input", qLimit], ["#manual-q", qLimit], ["#chat-input", cLimit]]
      .forEach(function (pair) {
        var inp = $(pair[0]);
        if (!inp) return;
        inp.setAttribute("maxlength", String(pair[1]));
      });
    charCounter($("#q-sheet-input"), $("#q-sheet-count"));
    charCounter($("#manual-q"), $("#manual-q-count"));
    charCounter($("#chat-input"), $("#chat-count"));
  }

  // ---- Limits / chips ----
  function fmtRemaining(v) { return v < 0 ? "∞" : String(v); }

  function renderLimits(limits) {
    if (!limits) return;
    // Ищем по data-chip: обычные .sc-chip и чип hero «Карта дня».
    $all("[data-chip]").forEach(function (chip) {
      var action = chip.getAttribute("data-chip");
      if (!action || !limits[action]) return;
      var lim = limits[action];
      // Бонусы (отметки/сюрприз) — тоже доступные расклады сверх лимита.
      var rem = (lim.remaining || 0) + (lim.bonuses || 0);
      var card = chip.closest ? chip.closest(".spread-card") : null;
      var price = card ? card.querySelector(".spread-price") : null;
      if (!lim.unlimited && rem <= 0) {
        // Столбец нулей вдоль экрана и место съедал, и давил «у тебя везде
        // по нулям». Ноль не показываем вообще: цена на карточке и так
        // объясняет, что расклад платный.
        chip.hidden = true;
        chip.textContent = "";
        if (price) price.hidden = false;
        return;
      }
      chip.hidden = false;
      chip.textContent = lim.unlimited ? "∞" : fmtRemaining(rem);
      // Бесплатный остаток/бонус — это подарок, красим в теме (нуар — зелень,
      // фиолет — родной акцент). Hero «Карты дня» оставляем золотым: это не
      // бонус, а главный ежедневный ритуал, и зелень рядом с золотом спорит.
      if (!chip.classList.contains("day-hero-chip")) chip.classList.add("grant");
      chip.classList.toggle("unlimited", !!lim.unlimited);
      // Счётчик и ценник не показываем одновременно: слева от чипа уже
      // сказано «бесплатно/осталось N», цена тут была бы второй цифрой.
      if (price) price.hidden = true;
    });
    // Hero «Карта дня»: когда лимит на сегодня исчерпан — приглушаем CTA,
    // но баннер остаётся (карту можно докупить зёрнами/звёздами из шторки).
    var dayHero = $("#day-hero");
    if (dayHero && limits.spread_single) {
      dayHero.classList.toggle("done",
        !limits.spread_single.unlimited && limits.spread_single.remaining === 0);
    }
    syncGroupPrices();
  }

  function labelFor(type) {
    return state.catalogLabels[type] || LABELS[type] || type;
  }

  // ---- Цена расклада: единый формат для карточек и шторки ----
  // Сервер — единственный источник цен (state.prices из /api/me и поля
  // price_stars/price_coins в /api/spreads). Фронт ничего не считает сам:
  // он только выбирает, что показать.
  function priceOf(key) {
    var cat = (state.catalog || []).filter(function (s) { return s.key === key; })[0];
    var action = cat ? cat.action : null;
    var p = action && state.prices ? state.prices[action] : null;
    if (p) return p;
    return cat ? { price_stars: cat.price_stars, price_coins: cat.price_coins } : null;
  }

  // Сколько бесплатных/бонусных раскладов доступно по action. remaining уже
  // включает купленные кредиты; бонусы (отметки/сюрприз) сервер отдаёт отдельно.
  function limitInfo(action, limits) {
    var src = limits || (state.me && state.me.limits);
    var lim = src && action ? src[action] : null;
    if (!lim) return null;
    return {
      unlimited: !!lim.unlimited,
      total: lim.unlimited ? Infinity : (lim.remaining || 0) + (lim.bonuses || 0)
    };
  }

  function freeLeftOf(key) {
    var cat = (state.catalog || []).filter(function (s) { return s.key === key; })[0];
    if (!cat) return null;
    var info = limitInfo(cat.action);
    if (info) return info.total;
    // Каталог мог прийти раньше /api/me — используем free_remaining из него.
    return (cat.free_remaining === null || cat.free_remaining === undefined)
      ? null : cat.free_remaining;
  }

  function coinsBalance() {
    return (state.coins && state.coins.balance) || 0;
  }

  function fmtCoins(n) { return "🌾 " + n; }
  function fmtStars(n) { return "⭐ " + n; }

  // Подпись цены для второй строки кнопки: «бесплатно» / «за 25 🌾» / «за 5 ⭐».
  function drawPriceLabel(key) {
    var free = freeLeftOf(key);
    if (free === Infinity || (free !== null && free > 0)) return "бесплатно";
    var p = priceOf(key);
    if (!p) return "";
    if (state.coins && state.coins.active && p.price_coins > 0 && coinsBalance() >= p.price_coins) {
      return "за " + p.price_coins + " 🌾";
    }
    return "за " + (p.price_stars || 0) + " ⭐";
  }

  /* Бейдж цены на карточке: «🌾 25 · ⭐ 5».
   muted=true — цену уже показали в шапке группы, второй раз не дублируем. */
  function spreadPriceBadge(key, muted) {
    if (muted) return null;
    var p = priceOf(key);
    if (!p) return null;
    var box = el("div", "spread-price");
    if (state.coins && state.coins.active && p.price_coins > 0) {
      box.appendChild(el("b", null, fmtCoins(p.price_coins)));
    }
    box.appendChild(el("span", null, fmtStars(p.price_stars || 0)));
    // Есть бесплатный остаток/бонус — ценник не нужен, справа встанет счётчик.
    // Прячем, а не не создаём: когда лимит кончится, renderLimits вернёт цену.
    var free = freeLeftOf(key);
    if (free === Infinity || (free !== null && free > 0)) box.hidden = true;
    return box;
  }

  // ---- /api/me ----
  function loadMe() {
    // keep: профиль нужен всем экранам — не обрываем его при навигации, но
    // перед применением всё равно проверяем, что эпоха не сменилась.
    var seq = navSeq;
    return apiFetch("/api/me", { keep: true }).then(function (me) {
      if (seq !== navSeq) return;
      state.me = me;
      state.features = me.features;
      state.prices = me.prices || null;
      state.backs = me.backs || null;
      state.backUrl = (me.backs && me.backs.url) ? me.backs.url : null;
      if (state.backUrl) preloadImage(API + state.backUrl);
      applyTheme(me.theme);
      applyLang(me.language);
      renderDayHero();
      renderRank(me.rank);
      renderPendingSpread(me.pending_spreads || (me.pending_spread ? [me.pending_spread] : []));
      $("#admin-badge").hidden = !me.is_admin;
      updateStars(me.limits);
      applyTextLimits(me);
      loadCatalog(me.limits);
      loadDeckPill();
      loadWeekBanner();
      renderPremium(me);
      renderReaderPill(me.interpreter);
      renderCoins(me.coins);
      syncTimezone(me);
    }).catch(handleError);
  }

  // ---- Трактователи (interpreter personas) ----
  // Виджет в hero повторяет структуру звания: шапка с иконкой, имя, характер
  // и нижняя строка-«метрика». Раньше под именем был пустой блок.
  function renderReaderPill(it) {
    if (!it) return;
    var em = $("#reader-pill-emoji");
    var nm = $("#reader-pill-name");
    var tone = $("#reader-pill-tone");
    var state = $("#reader-pill-state");
    var fill = $("#reader-pill-bar-fill");
    if (em) em.textContent = it.emoji || "\uD83D\uDD2E";
    if (nm) nm.textContent = it.name || "Таролог";
    if (tone) tone.textContent = it.tagline || "";
    if (state) {
      // Бесплатный голос — «всегда доступен», премиальный — «в подписке».
      // Это честнее пустого места и объясняет, почему виджет вообще кликабелен.
      state.textContent = it.free ? "базовый" : "в коллекции";
    }
    if (fill) fill.style.width = "100%";
  }

  function readerActionLabel(r) {
    if (r.selected) return "✓ Выбран";
    if (r.available) return "Выбрать";
    if (r.premium_selectable) return "Включить в Premium";
    return "Купить · ⭐ " + (r.price_stars || 0);
  }

  function loadReaders() {
    var seq = navSeq;
    var wrap = $("#readers-list");
    if (wrap) { wrap.innerHTML = ""; wrap.appendChild(el("div", "empty-note", "Загружаю трактователей…")); }
    return apiFetch("/api/interpreters").then(function (res) {
      if (seq !== navSeq) return;
      renderReaders(res);
    }).catch(function (err) {
      if (wrap) { wrap.innerHTML = ""; wrap.appendChild(el("div", "empty-note", "Не удалось загрузить трактователей.")); }
      handleError(err);
    });
  }

  function renderReaders(res) {
    var wrap = $("#readers-list");
    if (!wrap) return;
    wrap.innerHTML = "";
    var list = (res && res.interpreters) || [];
    // Подсказку про «один трактователь входит в Premium» показывает только
    // действующим подписчикам: бесплатному она читалась как реклама посреди
    // списка, а про саму подписку он узнаёт из карточки на главной.
    if (res && res.premium_includes_one && res.is_premium) {
      wrap.appendChild(el("div", "readers-hint",
        "Premium активен — выбери здесь одного платного трактователя, он будет работать, пока жива подписка. Остальные покупаются навсегда."));
    }
    list.forEach(function (r) {
      var card = el("div", "reader-card");
      if (r.selected) card.classList.add("selected");
      if (!r.available && !r.premium_selectable) card.classList.add("locked");

      var head = el("div", "reader-head");
      head.appendChild(el("span", "reader-emoji", r.emoji || "\uD83D\uDD2E"));
      var titleWrap = el("div", "reader-title-wrap");
      titleWrap.appendChild(el("div", "reader-name", r.name || ""));
      if (r.tagline) titleWrap.appendChild(el("div", "reader-tagline", r.tagline));
      head.appendChild(titleWrap);
      var badge = "";
      if (r.free) badge = "Базовый";
      else if (r.owned) badge = "Куплен";
      else if (r.in_premium_slot) badge = "Premium";
      if (badge) head.appendChild(el("span", "reader-badge", badge));
      head.setAttribute("aria-expanded", card.classList.contains("open") ? "true" : "false");
      onActivate(head, function () {
        var open = card.classList.toggle("open");
        head.setAttribute("aria-expanded", open ? "true" : "false");
      });
      card.appendChild(head);

      if (r.desc) card.appendChild(el("div", "reader-desc", r.desc));

      var btn = el("button", "reader-action", readerActionLabel(r));
      if (r.selected) btn.disabled = true;
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        selectReader(r.id);
      });
      card.appendChild(btn);
      wrap.appendChild(card);
    });
  }

  function selectReader(id) {
    if (!id) return;
    overlay(true, "Минутку…");
    apiFetch("/api/interpreters/select", { method: "POST", body: { id: id } })
      .then(function () {
        overlay(false);
        haptic("success");
        toast("Трактователь выбран ✨");
        loadReaders();
        loadMe();
      })
      .catch(function (err) {
        overlay(false);
        var detail = err && err.detail;
        if (err && err.status === 402 && detail && detail.product) {
          startPurchase(detail.product, function () { loadReaders(); loadMe(); });
          return;
        }
        handleError(err);
      });
  }

  // ---- Payments (Telegram Stars) ----
  // Ask the API for an invoice link, then hand it to Telegram.WebApp.openInvoice.
  // Telegram charges the user and pushes successful_payment to the BOT, which
  // fulfils the product; here we just refresh state once the popup says "paid".
  //
  // Важный нюанс времени: колбэк "paid" приходит из клиента сразу после оплаты,
  // а кредит начисляет БОТ, когда до него дойдёт successful_payment. Разница
  // может быть в секунды. Раньше мы сразу дёргали drawSpread — и человек видел
  // «лимит исчерпан» уже ПОСЛЕ оплаты. Теперь ждём, пока кредит реально появится.
  function startPurchase(product, onPaid) {
    if (!product) return;
    overlay(true, "Готовлю оплату…");
    apiFetch("/api/pay/invoice", { method: "POST", body: { product: product } })
      .then(function (res) {
        overlay(false);
        if (!res || !res.link) { toast("Не удалось создать счёт. Попробуй позже.", "err"); return; }
        if (TG && typeof TG.openInvoice === "function") {
          TG.openInvoice(res.link, function (status) {
            if (status === "paid") {
              haptic("success");
              toast("Оплата прошла ✨");
              if (onPaid) {
                // Даём боту время исполнить платёж, затем сверяем лимиты.
                overlay(true, "Зачисляю…");
                waitForCredit(product, function (ready) {
                  overlay(false);
                  if (!ready) {
                    toast("Оплата прошла. Расклад появится через несколько секунд — обнови экран.");
                    loadMe();
                    return;
                  }
                  try { onPaid(); } catch (e) {}
                });
              }
              loadMe();
            } else if (status === "failed") {
              haptic("error"); toast("Оплата не удалась.", "err");
            } else if (status === "cancelled") {
              toast("Оплата отменена.");
            }
          });
        } else {
          window.open(res.link, "_blank");
        }
      })
      .catch(function (err) { overlay(false); handleError(err); });
  }

  // Ждём, пока /api/me покажет новый кредит по продукту extra:<action>.
  // Поллим недолго (до ~10 с) и не блокируем интерфейс дольше, чем нужно.
  function waitForCredit(product, cb) {
    var action = String(product || "").replace(/^extra:/, "");
    if (!action || action === product) { cb(true); return; }
    var tries = 0;
    var before = (freeLeftOfByAction(action) || 0);
    function poll() {
      tries += 1;
      apiFetch("/api/me", { keep: true }).then(function (me) {
        state.me = me;
        state.prices = me.prices || state.prices;
        var nowLeft = freeLeftOfByAction(action) || 0;
        if (nowLeft > before || tries >= 8) {
          renderLimits(me.limits);
          renderCoins(me.coins);
          cb(nowLeft > before);
          return;
        }
        setTimeout(poll, 1200);
      }).catch(function () { cb(false); });
    }
    setTimeout(poll, 900);
  }

  function freeLeftOfByAction(action) {
    if (!action) return null;
    var info = limitInfo(action);
    return info ? info.total : null;
  }

  // Buy whatever the API said is required (à-la-carte spread / feature unlock).
  function offerPurchase(detail, onPaid) {
    if (!detail || !detail.product) return false;
    startPurchase(detail.product, onPaid);
    return true;
  }

  function fmtDate(iso) {
    if (!iso) return "";
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return "";
      return d.toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
    } catch (e) { return ""; }
  }

  // ---- Premium: свёрнутая строка, которая разворачивается по тапу ----
  // Состояние живёт в модуле: при перерисовке (loadMe после оплаты) карточка
  // не «захлопывается» под руками человека.
  var premiumOpen = false;

  // Прокрутка вверх закрывает развёрнутую подписку: жест «назад к началу»
  // не должен оставлять на экране открытую форму оплаты.
  var premiumRevealTimer = null;
  var premiumHeightTimer = null;

  // Раскрытие: max-height в пикселях по реальной высоте контента. Чистый CSS
  // (grid 0fr→1fr) в WebView Telegram схлопывался, поэтому высоту считаем сами.
  // Небольшой запас 6px — чтобы тень/округление последнего абзаца не обрезались.
  function premiumContentHeight() {
    var inner = $("#premium-body .pc-body-inner");
    return inner ? (inner.offsetHeight + 6) : 0;
  }

  function setPremiumOpen(open) {
    var card = $("#premium-card");
    var toggle = $("#premium-toggle");
    var body = $("#premium-body");
    if (!card || !body || !toggle) return;
    premiumOpen = !!open;
    card.classList.toggle("is-open", premiumOpen);
    toggle.setAttribute("aria-expanded", premiumOpen ? "true" : "false");
    if (premiumRevealTimer) { clearTimeout(premiumRevealTimer); premiumRevealTimer = null; }
    if (premiumHeightTimer) { clearTimeout(premiumHeightTimer); premiumHeightTimer = null; }
    if (premiumOpen) {
      // Две ступени: конкретная высота (чтобы сработал transition), затем
      // "none" — иначе смена текста (цена, дата) обрежется старой высотой.
      body.style.maxHeight = premiumContentHeight() + "px";
      premiumHeightTimer = setTimeout(function () {
        premiumHeightTimer = null;
        if (premiumOpen) body.style.maxHeight = "none";
      }, 320);
      premiumAnchor();
      return;
    }
    // Из "none" переход не стартует: фиксируем текущую высоту, форсируем
    // reflow и только потом обнуляем.
    body.style.maxHeight = (body.getBoundingClientRect().height || premiumContentHeight()) + "px";
    void body.offsetHeight;
    body.style.maxHeight = "0px";
    premiumScrollWatch.anchor = null;
  }

  // Раскрытая карточка должна пережить перерисовку и смену текста (цена, дата).
  function syncPremiumHeight() {
    if (!premiumOpen) return;
    var body = $("#premium-body");
    if (!body) return;
    var card = $("#premium-card");
    if (card) card.classList.add("is-open");
    body.style.maxHeight = "none";
  }

  function togglePremium() {
    haptic("light");
    setPremiumOpen(!premiumOpen);
    if (!premiumOpen) return;
    // Раскрытую карточку подтягиваем в видимую зону: иначе форма оплаты
    // окажется ниже края экрана и человек не поймёт, что произошло.
    var card = $("#premium-card");
    var sc = $(".scroll");
    if (!card || !sc) return;
    premiumRevealTimer = setTimeout(function () {
      premiumRevealTimer = null;
      if (!premiumOpen) return;
      var cardBox = card.getBoundingClientRect();
      var scBox = sc.getBoundingClientRect();
      var overflow = cardBox.bottom - scBox.bottom;
      if (overflow <= 0) return;
      // Докручиваем ровно недостающую часть, а не scrollIntoView:
      // он на iOS/Telegram дёргает страницу целиком.
      sc.scrollTop += overflow + 12;
      // Новая позиция становится точкой отсчёта жеста «вверх».
      premiumAnchor();
    }, 340);
  }

  // Прокрутка вверх закрывает развёрнутую подписку: жест «назад к началу»
  // не должен оставлять на экране открытую форму оплаты.
  //
  // Считаем не дельту одного события (она зависит от того, как браузер
  // разбил движение на кадры), а абсолютное смещение от позиции раскрытия:
  // ушёл выше неё на PREMIUM_CLOSE_DISTANCE — карточка свернулась.
  var PREMIUM_CLOSE_DISTANCE = 40;
  var premiumScrollWatch = { attached: false, lockUntil: 0, anchor: null };

  function premiumAnchor() {
    var sc = $(".scroll");
    premiumScrollWatch.anchor = sc ? sc.scrollTop : null;
    premiumScrollWatch.lockUntil = Date.now() + 600;
  }

  function watchPremiumScroll() {
    if (premiumScrollWatch.attached) return;
    var sc = $(".scroll");
    if (!sc) return;
    premiumScrollWatch.attached = true;
    sc.addEventListener("scroll", function () {
      if (!premiumOpen) return;
      // Пока карточка доезжает в видимую зону после раскрытия, её собственный
      // программный скролл не должен засчитаться как «человек листает вверх».
      if (Date.now() < premiumScrollWatch.lockUntil) return;
      var anchor = premiumScrollWatch.anchor;
      if (anchor == null) return;
      if (sc.scrollTop > anchor - PREMIUM_CLOSE_DISTANCE) return;
      setPremiumOpen(false);
    }, { passive: true });
  }

  function renderPremium(me) {
    var f = me.features || {};
    var active = !!f.monetization_active;
    var isPrem = !!me.is_premium;
    var card = $("#premium-card");
    // Карточка живёт на главной последней и показывается всем, у кого включена
    // монетизация: бесплатному — как оффер, подписчику — как статус. Админу
    // оффер не нужен, если у него не выключены админские поблажки (тестовый
    // режим оплаты: ADMIN_TEST_PAYMENTS).
    var show = active && !me.admin_bypass;
    if (card) card.hidden = !show;
    if (!show) return;

    var price = (f.subscription && f.subscription.price_stars) || 0;
    var days = (f.subscription && f.subscription.period_days) || 30;

    var badge = $("#premium-badge");
    if (badge) {
      badge.textContent = isPrem ? "PREMIUM" : "FREE";
      badge.classList.toggle("is-premium", isPrem);
    }
    var sub = $("#premium-card-sub");
    if (sub) {
      // Тексты описывают РЕАЛЬНЫЕ лимиты: без «безлимита», которого нет.
      var ddl = (f.deep_dive && f.deep_dive.daily_premium) || 3;
      var cdl = (f.chat && f.chat.premium_daily_limit) || 3;
      var cturns = (f.chat && f.chat.max_turns) || 10;
      var limitsLine = "все расклады, до " + ddl + " разборов и до " + cdl +
        " диалогов в день (до " + cturns + " ходов в каждом)";
      sub.textContent = isPrem
        ? ("Подписка активна: " + limitsLine + ", итог недели — без ограничений.")
        : ("Premium: " + limitsLine + ".");
    }
    // Подпись свёрнутой строки: коротко объясняет, что даёт подписка,
    // без открытия карточки.
    var subline = $("#premium-subline");
    if (subline) {
      subline.textContent = isPrem
        ? "Активна · расклады, разборы и диалоги"
        : "Расклады, разборы и диалоги с лимитом";
    }
    var until = $("#premium-until");
    if (until) {
      var hasUntil = !!(isPrem && me.premium_until);
      until.hidden = !hasUntil;
      until.textContent = hasUntil ? ("Активна до " + fmtDate(me.premium_until)) : "";
    }

    // Абзац про «один трактователь входит» — только там, где это правда
    // (сервер может выключить флаг INTERP_INCLUDED_IN_PREMIUM).
    var foot = $("#premium-card-foot");
    if (foot) {
      var included = !!(f.interp_included_in_premium);
      foot.hidden = !included;
      if (included) {
        foot.textContent = "Оформляется здесь, оплата — звёздами Telegram, " +
          "автопродление раз в " + days + " дней. Отменить можно в любой момент. " +
          "В подписку входит один платный трактователь на выбор — " +
          "выбери его в «Трактователях».";
      }
    }

    var btn = $("#premium-subscribe");
    if (btn) {
      btn.classList.toggle("is-active", isPrem);
      if (isPrem) {
        btn.textContent = "✓ Premium активен";
        btn.disabled = true;
        btn.onclick = null;
      } else {
        btn.textContent = "Оформить · ⭐ " + price + " / " + days + " дн.";
        btn.disabled = false;
        btn.onclick = function () { startPurchase("premium_sub"); };
      }
    }
    // Перерисовка при открытой карточке не должна её схлопывать,
    // а после смены текста (цена, дата) высота должна пересчитаться.
    if (premiumOpen) syncPremiumHeight();
  }

  function updateStars(limits) {
    // При включённой валюте шапку занимает 🌾-пилюля, а остаток бесплатных
    // раскладов уходит на карточки каталога (бейдж «Бесплатно»/остаток).
    // Иначе в шапке рядом стояли две конкурирующие цифры.
    var slot = $("#stars");
    if (!slot) return;
    var coinsOn = !!(state.coins && state.coins.active);
    if (coinsOn) { slot.textContent = ""; slot.hidden = true; return; }
    slot.hidden = false;
    if (!limits) { slot.textContent = ""; return; }
    var total = 0, unlimited = false;
    Object.keys(limits).forEach(function (k) {
      if (limits[k].unlimited) unlimited = true;
      else total += Math.max(0, limits[k].remaining);
    });
    slot.textContent = unlimited ? "∞ раскладов" : (total + " раскл.");
  }

  function loadDeckPill() {
    if (!state.me) return;
    apiFetch("/api/decks").then(function (res) {
      var decks = res.decks || [];
      var sel = decks.filter(function (d) { return d.selected; })[0] || decks[0];
      var nameEl = $("#deck-pill-name");
      if (sel && nameEl) nameEl.textContent = sel.name;
      // Счётчик коллекции вместо «инвентаря»: мотивирует докупать колоды.
      var sub = $("#deck-pill-sub");
      if (sub) {
        var total = decks.length;
        sub.textContent = "В коллекции " + total + " " + deckPlural(total);
      }
      // Мини-превью рубашки выбранной колоды (та же картинка, что на hero).
      var thumb = $("#deck-pill-back");
      var glyph = $(".dv-thumb-glyph");
      if (thumb && glyph) {
        if (state.backUrl) {
          thumb.onload = function () { thumb.hidden = false; glyph.style.display = "none"; };
          thumb.onerror = function () { thumb.hidden = true; glyph.style.display = ""; };
          thumb.src = API + state.backUrl;
          if (thumb.complete && thumb.naturalWidth) { thumb.hidden = false; glyph.style.display = "none"; }
        } else {
          thumb.hidden = true;
          glyph.style.display = "";
        }
      }
    }).catch(function () {});
  }
  function deckPlural(n) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return "колода";
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return "колоды";
    return "колод";
  }

  // ---- Spread catalog (все расклады из /api/spreads) ----
  function loadCatalog(limits) {
    return apiFetch("/api/spreads").then(function (res) {
      state.catalog = res.spreads || [];
      state.catalogLabels = {};
      state.catalog.forEach(function (s) {
        // В шторке/на столе тоже тема («Линия времени»), а не «Три карты».
        var meta = spreadTitle(s);
        state.catalogLabels[s.key] = meta ? meta.name : s.label;
      });
      renderCatalog();
      renderLimits(limits || (state.me && state.me.limits));
    }).catch(function (err) {
      $("#spread-groups").innerHTML = "";
      $("#spread-groups").appendChild(el("div", "empty-note", "Не удалось загрузить расклады."));
      handleError(err);
    });
  }

  // Группы, свёрнутые по умолчанию (тройки/кресты/большие). «Карта дня»
  // (daily) всегда раскрыта — это главное ежедневное действие.
  var DEFAULT_OPEN_GROUP = "daily";

  // Темы отличаются не только цветом, но и иконками: нуар — антикварные
  // плотные глифы, фиолет — лёгкие «звёздные». Один источник для групп,
  // подкарточек и hero, чтобы набор всегда менялся согласованно.
  var THEME_GLYPHS = {
    noir: {
      heroDaily: "\u263E",   // ☾
      groups: {
        daily: "\u263E",     // ☾ — полумесяц
        triple: "\u2736",    // ✶ — шестилучевая звезда
        cross: "\u271A",     // ✚ — плотный крест
        celtic: "\u2748"     // ❈ — розетка
      },
      spreads: {
        single: "\u263E",     // ☾ — полумесяц (карта дня)
        one: "\u25C8",        // ◈ — ромб с точкой
        three: "\u2736",      // ✶ — звезда
        three_sit: "\u25C7",  // ◇ — ромб
        three_mind: "\u2756", // ❖ — ромб с точками
        three_cause: "\u29D7", // ⧗ — песочные часы (время)
        cross4: "\u271A",     // ✚ — крест
        cross5: "\u271B",     // ✛ — крест с каплями
        celtic: "\u2748"      // ❈ — розетка
      }
    },
    violet: {
      heroDaily: "\u263D",   // ☽
      groups: {
        daily: "\u263D",     // ☽ — тонкий полумесяц
        triple: "\u2727",    // ✧ — восьмилучевая искра
        cross: "\u22B9",     // ⊹ — звёздочка-крест
        celtic: "\u2726"     // ✦ — четырёхлучевая звезда
      },
      spreads: {
        single: "\u263D",     // ☽ — полумесяц
        one: "\u25C8",        // ◈ — ромб с точкой
        three: "\u2727",      // ✧ — искра
        three_sit: "\u25C7",  // ◇ — ромб
        three_mind: "\u2756", // ❖ — ромб с точками
        three_cause: "\u29D7", // ⧗ — песочные часы
        cross4: "\u22B9",     // ⊹ — звёздочка
        cross5: "\u2042",     // ⁂ — астеризм
        celtic: "\u2726"      // ✦ — звезда
      }
    }
  };

  function currentTheme() {
    return (document.documentElement.getAttribute("data-theme") === "violet") ? "violet" : "noir";
  }
  function groupGlyph(g) {
    var set = THEME_GLYPHS[currentTheme()];
    return (set.groups && set.groups[g]) || "\u2726";
  }
  function spreadGlyph(key, fallbackEmoji) {
    var set = THEME_GLYPHS[currentTheme()];
    return (set.spreads && set.spreads[key]) || fallbackEmoji || "\u2726";
  }
  // Перекраска «иконок» при смене темы: все элементы с data-glyph в разметке.
  function refreshThemeGlyphs() {
    var set = THEME_GLYPHS[currentTheme()];
    $all("[data-glyph]").forEach(function (n) {
      n.textContent = set[n.getAttribute("data-glyph")] || n.textContent;
    });
  }

  // ---- Атмосферные line-иконки раскладов (SVG) ----
  // Единый стиль: viewBox 24, stroke = currentColor (цвет даёт тема),
  // обводка 1.5, без заливки. Геометрические глифы заменяем метафорами:
  // карта, часы, компас, зеркало, спираль, узел.
  var SVG_OPEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">';
  var ICON_CARD = SVG_OPEN
    + '<rect x="5.5" y="3.2" width="13" height="17.6" rx="2"/>'
    + '<path d="M12 7.4l1.2 2.4 2.6.4-1.9 1.8.5 2.6L12 13.4l-2.4 1.2.5-2.6-1.9-1.8 2.6-.4z"/></svg>';
  var ICON_HOURGLASS = SVG_OPEN
    + '<path d="M6.5 3.5h11M6.5 20.5h11"/>'
    + '<path d="M8 3.5v2.4c0 2.5 4 3.4 4 6.1s-4 3.6-4 6.1v2.4M16 3.5v2.4c0 2.5-4 3.4-4 6.1s4 3.6 4 6.1v2.4"/></svg>';
  var ICON_COMPASS = SVG_OPEN
    + '<circle cx="12" cy="12" r="8.5"/>'
    + '<path d="M12 3.5v2.2M20.5 12h-2.2M12 20.5v-2.2M3.5 12h2.2"/>'
    + '<path d="M12 7.6l1.7 4.4-1.7 4.4-1.7-4.4z"/></svg>';
  var ICON_MIRROR = SVG_OPEN
    + '<ellipse cx="12" cy="8.8" rx="5.6" ry="5.3"/>'
    + '<path d="M12 14.1v3.4"/>'
    + '<path d="M8.2 20.5c1.1-2 2.4-3 3.8-3s2.7 1 3.8 3"/>'
    + '<path d="M9.2 6.4c.5-1 1.3-1.8 2.3-2.2"/></svg>';
  var ICON_SPIRAL = SVG_OPEN
    + '<path d="M12 12c.9-.8 2.3-.4 2.6.7.4 1.4-.8 2.7-2.2 2.8-2.1.2-3.8-1.5-3.9-3.6-.1-2.8 2.2-5 5-5 3.5 0 6.3 2.9 6.2 6.4-.1 4.1-3.5 7.3-7.6 7.2"/></svg>';
  var ICON_CROSSLET = SVG_OPEN
    + '<path d="M12 4.5v15M4.5 12h15M9.75 4.5h4.5M9.75 19.5h4.5M4.5 9.75v4.5M19.5 9.75v4.5"/></svg>';
  var ICON_CROSS5 = SVG_OPEN
    + '<path d="M12 4.5v15M4.5 12h15M9.75 4.5h4.5M9.75 19.5h4.5M4.5 9.75v4.5M19.5 9.75v4.5"/>'
    + '<circle cx="12" cy="12" r="1.4"/></svg>';
  var ICON_TRIQUETRA = SVG_OPEN
    + '<path d="M12 4.6A6.3 6.3 0 0 1 17.6 15.2A6.3 6.3 0 0 1 6.4 15.2A6.3 6.3 0 0 1 12 4.6z"/>'
    + '<circle cx="12" cy="12.4" r="1.5"/></svg>';
  var ICON_FAN = SVG_OPEN
    + '<rect x="4.2" y="6.5" width="6.2" height="10.5" rx="1.2" transform="rotate(-12 7.3 11.75)"/>'
    + '<rect x="8.9" y="5.5" width="6.2" height="10.5" rx="1.2"/>'
    + '<rect x="13.6" y="6.5" width="6.2" height="10.5" rx="1.2" transform="rotate(12 16.7 11.75)"/></svg>';

  // Иконка по ключу расклада / группы. Нет своей — работает текстовый глиф темы.
  var SPREAD_ICONS = {
    one: ICON_CARD,
    three: ICON_HOURGLASS,
    three_sit: ICON_COMPASS,
    three_mind: ICON_MIRROR,
    three_cause: ICON_SPIRAL,
    cross4: ICON_CROSSLET,
    cross5: ICON_CROSS5,
    celtic: ICON_TRIQUETRA
  };
  var GROUP_ICONS = {
    triple: ICON_FAN,
    cross: ICON_CROSSLET
  };
  function iconSvg(key) {
    return SPREAD_ICONS[key] || GROUP_ICONS[key] || null;
  }
  // Кладёт в кружок-иконку SVG; если своего нет — текстовый глиф темы.
  function fillIcon(node, key, fallbackGlyph) {
    var svg = iconSvg(key);
    if (svg) {
      node.innerHTML = svg;
      node.classList.add("ico-svg");
    } else {
      node.textContent = fallbackGlyph;
    }
    return node;
  }

  // ---- Именование раскладов ----
  // Заголовок карточки = тема расклада, подпись = короткая суть (не список
  // позиций). Подписи выровнены по длине, чтобы карточки в группе были
  // одной высоты без min-height. sub-функция получает расклад (для числа карт).
  // Кресты — суть из именованных позиций cards.py, без тавтологии «· N карт».
  var SPREAD_TITLES = {
    one: {
      name: "Одна карта",
      sub: function (s) { return "Один прямой вопрос · " + s.n + cardWord(s.n); }
    },
    three:       { name: "Линия времени",     sub: "Прошлое, настоящее и грядущее" },
    three_sit:   { name: "Ситуация и совет",  sub: "Что происходит и как поступить" },
    three_mind:  { name: "Разум и чувства",   sub: "Мысли, чувства и поступки" },
    three_cause: { name: "Причина и следствие", sub: "Откуда это и к чему ведёт" },
    // Кресты: суть из именованных позиций (cards.py), без тавтологии «· 4 карты».
    // cross4: Что помогает / Что мешает / Причина ситуации / К чему всё идёт.
    // cross5: Ситуация / Прошлое / Будущее / Что помогает / Что мешает.
    cross4:      { name: "Крест · 4", sub: "Что помогает, что мешает, итог" },
    cross5:      { name: "Крест · 5", sub: "Ситуация во времени и факторы" },
    celtic: {
      name: "Кельтский крест",
      sub: function (s) { return "Глубокий разбор пути · " + s.n + cardWord(s.n); }
    }
  };
  function spreadTitle(s) {
    return (s && SPREAD_TITLES[s.key]) || null;
  }
  function spreadSub(s) {
    var m = spreadTitle(s);
    if (!m) return null;
    return typeof m.sub === "function" ? m.sub(s) : m.sub;
  }

  // Если в группе сейчас есть бесплатные/бонусные расклады, цену в шапке не
  // показываем: у человека всё бесплатно, цифры только путают.
  function groupHasFree(items) {
    return items.some(function (s) {
      var f = freeLeftOf(s.key);
      return f === Infinity || (f !== null && f > 0);
    });
  }

  // Карта дня не продаётся вовсе (0/0) — в цену группы она не идёт.
  function pricedItems(items) {
    return (items || []).filter(function (s) {
      var p = priceOf(s.key);
      return p && (p.price_coins > 0 || (p.price_stars || 0) > 0);
    });
  }

  // Групповая цена: «🌾 25 · ⭐ 5» одной строкой. Возвращает null, если цены
  // внутри группы разные — тогда ценник остаётся на карточках.
  function groupPriceNode(items) {
    items = pricedItems(items);
    if (!items || items.length < 2) return null;
    var first = priceOf(items[0].key);
    if (!first) return null;
    var same = items.every(function (s) {
      var p = priceOf(s.key);
      return p && p.price_stars === first.price_stars &&
        p.price_coins === first.price_coins;
    });
    if (!same) return null;
    var box = el("div", "group-price");
    if (state.coins && state.coins.active && first.price_coins > 0) {
      box.appendChild(el("b", null, fmtCoins(first.price_coins)));
      box.appendChild(el("span", "gp-sep", "·"));
    }
    box.appendChild(el("span", null, fmtStars(first.price_stars || 0)));
    // Пока в группе есть бесплатный/бонусный расклад, цену не показываем:
    // у человека всё бесплатно, цифры только путают. renderLimits обновит.
    if (groupHasFree(items)) box.hidden = true;
    return box;
  }

  // Мягкая цена для группы с разными ценами (кресты): «от 40 🌾».
  // Видна только у свёрнутого аккордеона — в раскрытом цены стоят на карточках.
  function groupSoftPriceNode(items) {
    // Карта дня (0/0) не продаётся — в «от N» она не участвует, иначе
    // группа «На день» показывала бы бессмысленное «от ⭐ 0».
    items = pricedItems(items);
    if (!items || items.length < 2) return null;
    var minCoins = null, minStars = null, coinsOn = !!(state.coins && state.coins.active);
    items.forEach(function (s) {
      var p = priceOf(s.key);
      if (!p) return;
      if (minCoins === null || p.price_coins < minCoins) minCoins = p.price_coins;
      if (minStars === null || (p.price_stars || 0) < minStars) minStars = p.price_stars || 0;
    });
    if (minCoins === null) return null;
    var box = el("div", "group-price group-price-soft");
    box.appendChild(el("span", "gp-from", "от"));
    if (coinsOn && minCoins > 0) {
      box.appendChild(el("b", null, fmtCoins(minCoins)));
    } else {
      box.appendChild(el("b", null, fmtStars(minStars || 0)));
    }
    return box;
  }

  // Шапка группы зависит от лимитов: если внутри появился бесплатный/бонусный
  // расклад, общая цена в шапке врёт («всё платно») — прячем её.
  function syncGroupPrices() {
    $all(".spread-group").forEach(function (group) {
      var free = Array.prototype.some.call(
        group.querySelectorAll("[data-chip]"),
        function (chip) { return !chip.hidden; }
      );
      var price = group.querySelector(".group-head-side .group-price:not(.group-price-soft)");
      if (price) price.hidden = free;
      var soft = group.querySelector(".group-price-soft");
      if (soft) {
        var collapsed = group.classList.contains("collapsed");
        soft.hidden = free;
        soft.classList.toggle("show", collapsed && !free);
      }
    });
  }

  // Строит сворачиваемую группу: шапка-кнопка + список карточек.
  function buildSpreadGroup(g, items, cardFactory) {
    var collapsed = g !== DEFAULT_OPEN_GROUP;
    var group = el("div", "spread-group" + (collapsed ? " collapsed" : ""));
    group.setAttribute("data-group", g);

    var head = el("button", "group-head");
    head.setAttribute("type", "button");
    head.setAttribute("aria-expanded", collapsed ? "false" : "true");
    var main = el("div", "group-head-main");
    // Иконка в кружке слева от заголовка (SVG-метафора или глиф темы)
    main.appendChild(fillIcon(el("div", "group-glyph"), g, groupGlyph(g)));
    main.appendChild(el("span", "group-title", GROUP_TITLES[g] || g));
    main.appendChild(el("span", "group-count", String(items.length)));
    head.appendChild(main);

    // Правая часть: цена группы (если у всех карточек одна) + стрелка.
    // Повторять один и тот же ценник на четырёх карточках — тавтология и
    // теснота; в шапке он читается сразу и освобождает карточки.
    var side = el("div", "group-head-side");
    var price = groupPriceNode(items);
    if (price) side.appendChild(price);
    else {
      // Разные цены (кресты): общая цена не имеет смысла внутри раскрытого
      // списка, но у свёрнутой шапки «от 40 🌾» даёт порядок величины.
      var soft = groupSoftPriceNode(items);
      if (soft) {
        if (collapsed) soft.classList.add("show");
        side.appendChild(soft);
      }
    }
    side.appendChild(el("span", "group-chevron", "\u203a"));
    head.appendChild(side);

    // Тройки делят ОДИН суточный лимит (spread_three): счётчик в каждой из
    // четырёх карточек — тот же столбец одинаковых цифр. Показываем его один
    // раз в шапке, а карточки оставляем чистыми.
    var sharedAction = items.every(function (s) { return s.action === items[0].action; });
    var headChip = null;
    if (sharedAction) {
      headChip = el("div", "sc-chip head-chip", "");
      headChip.setAttribute("data-chip", items[0].action);
      headChip.hidden = true;
      side.insertBefore(headChip, side.querySelector(".group-chevron"));
    }

    var list = el("div", "spreads group-list");
    items.forEach(function (s) {
      list.appendChild(cardFactory(s, {
        priceInHead: !!price,
        hideChip: sharedAction
      }));
    });

    head.addEventListener("click", function () {
      var willCollapse = !group.classList.contains("collapsed");
      group.classList.toggle("collapsed");
      head.setAttribute("aria-expanded", willCollapse ? "false" : "true");
      // «от 40 🌾» показываем только в свёрнутом виде: у раскрытой группы
      // цены стоят на карточках, и мягкая цифра в шапке только мешает.
      var soft = side.querySelector(".group-price-soft");
      if (soft) soft.classList.toggle("show", willCollapse);
      haptic("light");
    });

    group.appendChild(head);
    group.appendChild(list);
    return group;
  }

  function renderCatalog() {
    var wrap = $("#spread-groups");
    wrap.innerHTML = "";
    var byGroup = {};
    state.catalog.forEach(function (s) {
      // «Карта дня» живёт в hero-баннере наверху — из списка её убираем,
      // чтобы главный ритуал не тонул в плоском перечне.
      if (s.key === "single") return;
      (byGroup[s.group] = byGroup[s.group] || []).push(s);
    });
    GROUP_ORDER.forEach(function (g) {
      var items = byGroup[g];
      if (!items || !items.length) return;
      // Один расклад в группе — прямой пункт без «спойлера»: разворачивать
      // аккордеон ради единственной кнопки — лишний тап (Одна карта,
      // одиночный Кельтский крест). Аккордеон оставлен тройкам и крестам.
      if (items.length === 1) {
        var flat = spreadCard(items[0]);
        flat.classList.add("spread-flat");
        wrap.appendChild(flat);
        return;
      }
      wrap.appendChild(buildSpreadGroup(g, items, spreadCard));
    });
    // Hero показываем только если «Карта дня» вообще есть в каталоге.
    var hero = $("#day-hero");
    if (hero) hero.hidden = !state.catalog.some(function (s) { return s.key === "single"; });
    // Чипы/бейджи зависят от лимитов и баланса — перерисовываем после сборки.
    renderLimits(state.me && state.me.limits);
  }

  function spreadCard(s, opts) {
    var priceInHead = !!(opts && opts.priceInHead);
    var hideChip = !!(opts && opts.hideChip);
    var btn = el("button", "spread-card");
    // Цена группы в шапке — карточке больше не нужен собственный правый
    // столбец цен: он и теснил длинные названия («Причина и следствие»).
    if (priceInHead) btn.classList.add("price-in-head");
    btn.setAttribute("data-spread", s.key);
    // SVG-метафора в кружке; нет своей — текстовый глиф темы
    var ico = fillIcon(el("div", "spread-ico"), s.key, spreadGlyph(s.key, s.emoji));
    btn.appendChild(ico);
    var body = el("div", "spread-body");
    var meta = spreadTitle(s);
    body.appendChild(el("div", "spread-name", meta ? meta.name : shortName(s)));
    body.appendChild(el("div", "spread-desc", meta ? spreadSub(s) : (s.label + " · " + s.n + cardWord(s.n))));
    btn.appendChild(body);
    // Справа — что-то одно, чтобы не было двух конкурирующих цифр:
    // есть бесплатный остаток/бонус → только счётчик (зелёный/фиолетовый);
    // иначе → только цена (и то не дублируем её, если она уже в шапке).
    var badge = spreadPriceBadge(s.key, priceInHead);
    if (badge) btn.appendChild(badge);
    if (!hideChip) {
      var chip = el("div", "sc-chip", "");
      chip.setAttribute("data-chip", s.action);
      chip.hidden = true; // покажет renderLimits, если есть бесплатное/бонус
      btn.appendChild(chip);
    }
    btn.addEventListener("click", function () { openQuestionSheet(s.key); });
    return btn;
  }

  function shortName(s) {
    var meta = spreadTitle(s);
    if (meta) return meta.name;
    if (s.key === "single") return "Карта дня";
    if (s.key === "one") return "Одна карта";
    if (s.group === "triple") return "Три карты";
    if (s.key === "cross4") return "Крест · 4";
    if (s.key === "cross5") return "Крест · 5";
    if (s.group === "celtic") return "Кельтский крест";
    return s.label;
  }
  function cardWord(n) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return " карта";
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return " карты";
    return " карт";
  }

  // ---- Неоткрытые расклады: плашка / группа «Ждут открытия» ----
  // Расклад оплачен и карты вытянуты, но человек ушёл до переворота. Раньше
  // он «терялся»: в истории выглядел обычным, а трактовки не было. Теперь
  // бэкенд отдаёт ВСЕ такие расклады (TTL 72 ч), а не только самый свежий:
  //   • 0  — блок скрыт;
  //   • 1  — одна компактная карточка с «Открыть»;
  //   • 2+ — сворачиваемый аккордеон в стиле «ТРИ КАРТЫ» / «КРЕСТЫ»,
  //          где человек сам выбирает, что открыть.
  // Цвета берём из переменных темы (noir — золото, violet — фиолет+золото),
  // без хардкода зелёного.
  function pendingItems(list) {
    return (list || []).filter(function (p) { return p && p.id; });
  }

  // Плашка/карточка одного неоткрытого расклада: акцентный хлястик + точка.
  function pendingCardNode(p, compact) {
    var btn = el("button", "pending-spread" + (compact ? " ps-compact" : ""));
    btn.setAttribute("type", "button");
    btn.appendChild(el("span", "ps-flag", ""));
    var ico = el("span", "ps-ico", "🃏");
    ico.setAttribute("aria-hidden", "true");
    btn.appendChild(ico);
    var main = el("span", "ps-main");
    main.appendChild(el("span", "ps-label",
      compact ? "Неоткрытый расклад" : "Ждёт открытия"));
    main.appendChild(el("span", "ps-name",
      (p.title || p.label || "Расклад") + " · " +
      (p.cards_count || 1) + " " + cardWord(p.cards_count || 1)));
    var sub = pendingSub(p);
    if (sub) main.appendChild(el("span", "ps-sub", sub));
    btn.appendChild(main);
    btn.appendChild(el("span", "ps-dot", ""));
    btn.appendChild(el("span", "ps-cta", "Открыть"));
    btn.addEventListener("click", function (e) {
      if (e) e.stopPropagation();
      haptic("light");
      openPendingSpread(p.id);
    });
    return btn;
  }

  // Подпись, чтобы отличать два одинаковых расклада: превью вопроса, иначе
  // время создания. Вопрос важнее — по нему человек помнит, что спрашивал.
  function pendingSub(p) {
    var q = (p.question || "").trim();
    if (q) return q;
    return fmtPendingTime(p.created_at);
  }

  function fmtPendingTime(raw) {
    if (!raw) return "";
    // SQLite CURRENT_TIMESTAMP — «YYYY-MM-DD HH:MM:SS» в UTC.
    var m = String(raw).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) return "";
    var dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
    var now = new Date();
    var diff = (now.getTime() - dt.getTime()) / 60000;
    if (diff >= 0 && diff < 60) return "только что";
    if (diff >= 0 && diff < 24 * 60) return Math.max(1, Math.round(diff / 60)) + " ч назад";
    try {
      return dt.toLocaleDateString("ru-RU", { day: "numeric", month: "short" }) +
        ", " + dt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    } catch (e) {
      return m[3] + "." + m[2];
    }
  }

  function renderPendingSpread(list) {
    var box = $("#pending-spread");
    if (!box) return;
    var items = pendingItems(list);
    box.innerHTML = "";
    box.hidden = !items.length;
    box.className = "pending-block";
    delete box.dataset.group;
    if (!items.length) return;

    if (items.length === 1) {
      box.appendChild(pendingCardNode(items[0], true));
      return;
    }

    // 2+: аккордеон в одном ряду с «ТРИ КАРТЫ» / «КРЕСТЫ» — свёрнут по умолчанию,
    // человек сам раскрывает и выбирает, что открыть.
    var group = el("div", "spread-group pending-group collapsed");
    group.setAttribute("data-group", "pending");
    var head = el("button", "group-head");
    head.setAttribute("type", "button");
    head.setAttribute("aria-expanded", "false");
    var main = el("div", "group-head-main");
    main.appendChild(el("div", "group-glyph ps-head-glyph", "🃏"));
    main.appendChild(el("span", "group-title", "Ждут открытия"));
    main.appendChild(el("span", "group-count", String(items.length)));
    head.appendChild(main);
    var side = el("div", "group-head-side");
    side.appendChild(el("span", "ps-dot", ""));
    side.appendChild(el("span", "group-chevron", "\u203a"));
    head.appendChild(side);

    var psSpreads = el("div", "spreads group-list ps-list");
    items.forEach(function (p) { psSpreads.appendChild(pendingCardNode(p, false)); });

    head.addEventListener("click", function () {
      var willCollapse = !group.classList.contains("collapsed");
      group.classList.toggle("collapsed");
      head.setAttribute("aria-expanded", willCollapse ? "false" : "true");
      haptic("light");
    });
    group.appendChild(head);
    group.appendChild(psSpreads);
    box.appendChild(group);
  }

  function openPendingSpread(id) {
    overlay(true, "Открываю расклад…");
    apiFetch("/api/history/" + id).then(function (row) {
      overlay(false);
      state.current = {
        id: row.id, type: row.type, label: labelFor(row.type),
        question: row.question, cards: row.cards || [],
        revealed: {}, done: !!row.interpreted, interpreting: false,
        fromHistory: !row.interpreted,
        interpretation: row.interpretation || ""
      };
      renderTable(state.current, { done: !!row.interpreted });
      showScreen("table");
    }).catch(function (err) { overlay(false); handleError(err); });
  }

  // ---- Hero «Карта дня» ----
  // Рубашка в hero — ВИТРИНА: раз в день строго чередуется между двумя
  // рубашками Gothic Rose («Чёрная роза» / «Лунный ключ»). Осознанно БЕЗ
  // проверки открытости ключа: hero ничего не разблокирует и на стол
  // не влияет — стол берёт рубашку из ручного выбора (state.backUrl).
  // День — локальная полночь, тот же ритм «нового дня», что у карты дня;
  // чётный день — роза, нечётный — ключ, без второго таймера.
  function heroBackUrl() {
    var now = new Date();
    var localDay = Math.round(
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 86400000
    );
    return "/api/card-back/gothic_rose" + ((localDay % 2 !== 0) ? "?variant=key" : "");
  }
  function renderDayHero() {
    var img = $("#day-hero-back");
    var glyph = $(".day-hero-card-glyph");
    if (!img || !glyph) return;
    var url = heroBackUrl();
    preloadImage(API + url); // чтобы орнамент-заглушка не мелькал при первом рендере
    img.onload = function () { img.hidden = false; glyph.style.display = "none"; };
    img.onerror = function () { img.hidden = true; glyph.style.display = ""; };
    img.src = API + url;
    if (img.complete && img.naturalWidth) { img.hidden = false; glyph.style.display = "none"; }
  }

  // ---- Звание (rank) на главной ----
  function renderRank(rank) {
    if (!rank) return;
    var em = $("#rank-emoji"); if (em) em.textContent = rank.title_emoji || "✦";
    var t = $("#rank-title"); if (t) t.textContent = rank.title || "";
    var d = $("#rank-degree"); if (d) d.textContent = "Степень " + (rank.degree_roman || "");
    var f = $("#rank-bar-fill"); if (f) f.style.width = (rank.progress_pct || 0) + "%";
    var s = $("#rank-sub");
    if (s) {
      if (rank.is_max) s.textContent = rank.total_cards + " карт · вершина пути ✨";
      else s.textContent = rank.total_cards + " карт · ещё " + rank.cards_to_next + " до степени " +
        nextDegreeRoman(rank);
    }
  }
  function nextDegreeRoman(rank) {
    // Внутри звания степень растёт XIII→I; на стыке званий — снова XIII.
    if (!rank) return "";
    if (rank.degree > 1) return ROMAN[rank.degree - 1] || "";
    return "XIII";
  }
  var ROMAN = { 1: "I", 2: "II", 3: "III", 4: "IV", 5: "V", 6: "VI", 7: "VII",
    8: "VIII", 9: "IX", 10: "X", 11: "XI", 12: "XII", 13: "XIII" };

  // ---- Вопрос перед раскладом (по желанию, для любого расклада/карты дня) ----
  var pendingSpread = null;
  // Чем платим по нажатию главной кнопки шторки: free | coins | stars | null.
  // Подпись кнопки и её действие обязаны совпадать.
  var sheetPayMode = null;

  // Если бесплатного остатка нет — показываем внутри шторки явный выбор:
  // платить зёрнами (если хватает) или звёздами. Молчаливого автосписания
  // больше нет: раньше 429 сам списывал зёрна без подтверждения.
  //
  // Главная кнопка обязана делать ИМЕННО то, что написано у неё подписью.
  // Раньше при нехватке зёрен она всё равно звала drawSpread → 429, поэтому
  // оплата звёздами «не вызывалась вообще».
  function renderQuestionSheetPrice(type) {
    var go = $("#q-sheet-go");
    var priceEl = $("#q-sheet-price");
    var starsBtn = $("#q-sheet-stars");
    var note = $("#q-sheet-note");
    if (!go || !priceEl || !starsBtn || !note) return;

    var free = freeLeftOf(type);
    var isFree = (free === Infinity) || (free !== null && free > 0);
    var p = priceOf(type) || {};
    var priceCoins = p.price_coins || 0;
    var priceStars = p.price_stars || 0;
    var coinsOn = !!(state.coins && state.coins.active);
    var bal = coinsBalance();
    var canCoins = coinsOn && priceCoins > 0 && bal >= priceCoins;
    var canStars = priceStars > 0;

    starsBtn.hidden = true;
    note.hidden = true;
    note.textContent = "";
    go.disabled = false;

    if (isFree) {
      sheetPayMode = "free";
      priceEl.textContent = "бесплатно";
      return;
    }
    // Карта дня не продаётся: докупить её нельзя ни зёрнами, ни звёздами.
    if (!canStars && !canCoins) {
      sheetPayMode = null;
      go.disabled = true;
      priceEl.textContent = "на сегодня всё";
      note.hidden = false;
      note.textContent = "Лимит на сегодня исчерпан. Возвращайся завтра.";
      return;
    }
    if (canCoins) {
      // Основная кнопка — зёрна. Звёзды остаются аккуратной ссылкой ниже.
      sheetPayMode = "coins";
      priceEl.textContent = "за " + priceCoins + " 🌾 · баланс " + bal + " 🌾";
      if (canStars) {
        starsBtn.hidden = false;
        starsBtn.textContent = "или оплатить " + priceStars + " ⭐";
      }
      return;
    }
    // Зёрен не хватает — платим звёздами, и кнопка делает именно это.
    sheetPayMode = "stars";
    priceEl.textContent = "за " + priceStars + " ⭐";
    if (coinsOn && priceCoins > 0) {
      note.hidden = false;
      note.textContent = "не хватает " + Math.max(0, priceCoins - bal) + " 🌾";
    }
  }

  function openQuestionSheet(type) {
    pendingSpread = type;
    var s = null;
    for (var i = 0; i < (state.catalog || []).length; i++) {
      if (state.catalog[i].key === type) { s = state.catalog[i]; break; }
    }
    var title = $("#q-sheet-title");
    if (title) title.textContent = s ? shortName(s) : "Расклад";
    var inp = $("#q-sheet-input"); if (inp) inp.value = "";
    renderQuestionSheetPrice(type);
    $("#q-sheet").hidden = false;
    haptic("light");
    setTimeout(function () { try { inp && inp.focus(); } catch (e) {} }, 60);
  }
  function closeQuestionSheet() {
    $("#q-sheet").hidden = true;
    pendingSpread = null;
    sheetPayMode = null;
  }

  // Главная кнопка шторки. Режим выбрал renderQuestionSheetPrice — здесь мы
  // только исполняем его буквально, без «попробуем всё равно».
  function confirmQuestionSheet() {
    var t = pendingSpread;
    if (!t) return;
    var inp = $("#q-sheet-input");
    var q = inp ? (inp.value || "").trim() || null : null;
    var mode = sheetPayMode;
    if (sheetPayMode === "stars") {
      // Не закрываем шторку до ответа Telegram: человек должен видеть, что
      // оплата реально началась, а не «ничего не произошло».
      closeQuestionSheet();
      startPurchase("extra:" + actionFor(t), function () { drawSpread(t, q); });
      return;
    }
    closeQuestionSheet();
    if (mode === "coins") {
      payWithCoins(actionFor(t), function () { drawSpread(t, q); });
      return;
    }
    if (mode === null) return; // кнопка была disabled — сюда не попадаем
    drawSpread(t, q);
  }
  function actionFor(key) {
    var cat = (state.catalog || []).filter(function (s) { return s.key === key; })[0];
    return cat ? cat.action : null;
  }
  function confirmQuestionSheetStars() {
    var t = pendingSpread;
    if (!t) return;
    var p = priceOf(t);
    closeQuestionSheet();
    if (!p) return;
    startPurchase("extra:" + actionFor(t), function () { drawSpread(t, null); });
  }

  // ---- DRAW (шаг 1: карты рубашкой вверх) ----
  function drawSpread(type, question) {
    haptic("medium");
    overlay(true, "Тасую колоду…");
    apiFetch("/api/spread/draw", { method: "POST", body: { type: type, question: question || null } })
      .then(function (res) {
        state.current = {
          id: res.id, type: res.type,
          // На столе тоже тема («Линия времени»), а не «Три карты».
          label: (SPREAD_TITLES[res.type] && SPREAD_TITLES[res.type].name) || res.label || labelFor(res.type),
          question: res.question, cards: res.cards || [],
          revealed: {}, done: false, interpreting: false, interpretation: ""
        };
        (res.cards || []).forEach(function (c) {
          if (c.back) preloadImage(API + c.back);
          if (c.image) preloadImage(API + c.image);
        });
        renderTable(state.current);
        renderLimits(res.limits);
        updateStars(res.limits);
        overlay(false);
        showScreen("table");
        haptic("success");
      })
      .catch(function (err) {
        overlay(false);
        if (err.status === 429) {
          // Никакого молчаливого списания: оплата выбирается в шторке ДО
          // запроса. Сюда попадаем, только если лимит кончился между открытием
          // шторки и нажатием — возвращаем человека к выбору оплаты.
          haptic("error");
          var dd = err.detail || {};
          if (state.me) loadMe();
          openQuestionSheet(type);
          if (dd.product) toast("Лимит исчерпан — выбери оплату выше.", "warn");
          else toast("Лимит на сегодня исчерпан. Сброс в 00:00 UTC.", "warn");
        } else if (err.status === 403) {
          toast("Этот расклад сейчас недоступен.");
        } else handleError(err);
      });
  }

  // Предзагрузка картинок: браузер декодирует их заранее, поэтому кастомная
  // рубашка/арт появляются сразу, без мелькания фона-заглушки.
  var _preloaded = {};
  function preloadImage(url) {
    if (!url || _preloaded[url]) return;
    _preloaded[url] = true;
    try { var im = new Image(); im.decoding = "async"; im.src = url; } catch (e) {}
  }

  // ---- TABLE render ----
  // layoutFor → CSS-класс раскладки. Кресты получают grid-area на широких экранах.
  function layoutFor(type, n) {
    if (type === "cross4") return "layout-cross4";
    if (type === "cross5") return "layout-cross5";
    if (n >= 6) return "layout-grid";
    if (n === 1) return "layout-single";
    if (n === 3) return "layout-three";
    return "layout-line";
  }
  var CROSS4_AREAS = ["pTop", "pBottom", "pLeft", "pRight"];
  var CROSS5_AREAS = ["pCenter", "pLeft", "pRight", "pTop", "pBottom"];

  function renderTable(cur, opts) {
    opts = opts || {};
    $("#table-title").textContent = cur.label || labelFor(cur.type);
    $("#table-question").textContent = cur.question ? "«" + cur.question + "»" : "";

    var row = $("#table-cards");
    row.className = "table-cards " + layoutFor(cur.type, cur.cards.length);
    row.innerHTML = "";

    cur.cards.forEach(function (card, i) {
      var slot = cardSlot(card, i, cur, opts);
      if (cur.type === "cross4") slot.style.gridArea = CROSS4_AREAS[i] || "";
      if (cur.type === "cross5") slot.style.gridArea = CROSS5_AREAS[i] || "";
      // Анимация раздачи: карты «вылетают» и ложатся поочерёдно (только при свежем раскладе).
      if (!opts.done) {
        slot.classList.add("dealing");
        slot.style.animationDelay = (i * 0.14).toFixed(2) + "s";
      }
      row.appendChild(slot);
    });

    // Сброс блоков трактовки/премиума
    $("#interp").textContent = "";
    $("#interp-wrap").hidden = true;
    $("#chat-hint").hidden = true;
    $("#deep-wrap").hidden = true;
    $("#deep-text").hidden = true;
    $("#deep-text").textContent = "";
    $("#spread-chat-btn").hidden = true;

    if (opts.done) {
      // История: карты уже раскрыты, трактовка готова.
      $("#table-hint").hidden = true;
      showInterpretation(cur.interpretation || "");
      showChatHint(cur);
    } else if (cur.fromHistory) {
      // Купленный, но не открытый расклад: карты лежат рубашкой вверх, и
      // человек может докрутить ритуал позже, а не смотреть пустой экран.
      $("#table-hint").hidden = true;
      renderPendingReveal(cur);
    } else {
      $("#table-hint").hidden = false;
    }
  }

  // Плашка «Открыть карты» для расклада, который вернули из истории/плашки.
  function renderPendingReveal(cur) {
    var wrap = $("#interp-wrap");
    wrap.hidden = false;
    var host = $("#interp");
    host.innerHTML = "";
    host.appendChild(el("div", "pending-reveal-hint",
      "Карты уже вытянуты и ждут. Открой их — трактовка придёт сразу."));
    var btn = el("button", "btn-premium btn-draw", "");
    btn.appendChild(el("span", "bp-label bp-label-center", "Открыть карты"));
    btn.addEventListener("click", function () {
      haptic("medium");
      cur.fromHistory = false;
      cur.done = false;
      cur.revealed = {};
      renderTable(cur, {});
      // Небольшая пауза, чтобы человек увидел карты до начала трактовки.
      setTimeout(function () { maybeInterpret(); }, 900);
    });
    host.appendChild(btn);
  }

  function cardSlot(card, idx, cur, opts) {
    var revealed = opts.done || cur.revealed[idx];
    var slot = el("div", "slot");

    var tc = el("div", "tcard" + (card.reversed ? " reversed" : "") + (revealed ? " revealed" : ""));
    var inner = el("div", "tcard-inner");

    // Рубашка (back)
    var back = el("div", "face back");
    var backSrc = state.backUrl || card.back;
    if (backSrc) {
      var bimg = document.createElement("img");
      bimg.alt = "";
      bimg.onload = function () { bimg.classList.add("loaded"); };
      bimg.onerror = function () { back.classList.add("noimg"); back.textContent = "✧"; bimg.remove(); };
      bimg.src = API + backSrc;
      if (bimg.complete && bimg.naturalWidth) bimg.classList.add("loaded");
      back.appendChild(bimg);
    } else { back.classList.add("noimg"); back.textContent = "✧"; }

    // Лицо (front) — картинка уже повёрнута на сервере при rev=1
    var front = el("div", "face front");
    if (card.image) {
      var fimg = document.createElement("img");
      fimg.alt = card.name || "";
      fimg.onload = function () { fimg.classList.add("loaded"); };
      fimg.onerror = function () { front.classList.add("noimg"); front.textContent = card.emoji || "🃏"; fimg.remove(); };
      // ol=0 — без нижней тарелки «прямая/перевёрнутая», которую дорисовывает
      // сервер: на столе ориентацию показывает верхний .orient-flag (QA-3).
      fimg.src = API + card.image + (card.image.indexOf("?") >= 0 ? "&ol=0" : "?ol=0");
      if (fimg.complete && fimg.naturalWidth) fimg.classList.add("loaded");
      front.appendChild(fimg);
    } else { front.classList.add("noimg"); front.textContent = card.emoji || "🃏"; }
    // Ориентация — лёгкая подпись ВВЕРХУ карты: внизу у самой PNG-рубашки
    // своя тарелка «ПЕРЕВЁРНУТАЯ/ПРЯМАЯ», жёлтая пилюля снизу дублировала её
    // и выбивалась из стиля (QA-3, скриншот владельца).
    front.appendChild(el("span", "orient-flag", card.reversed ? "⇅ перевёрнутая" : "↑ прямая"));

    inner.appendChild(back);
    inner.appendChild(front);
    tc.appendChild(inner);
    slot.appendChild(tc);

    // Подпись позиции — видна сразу, даже пока карта закрыта
    if (card.position) slot.appendChild(el("div", "slot-pos", card.position));
    // Имя карты показываем только после раскрытия
    var nameEl = el("div", "slot-name", revealed ? (card.name || "") : "");
    slot.appendChild(nameEl);

    onActivate(tc, function () {
      var cur2 = state.current;
      if (!cur2) return;
      if (!cur2.revealed[idx] && !cur2.done) {
        // Переворот
        cur2.revealed[idx] = true;
        tc.classList.add("revealed");
        nameEl.textContent = card.name || "";
        haptic("light");
        maybeInterpret();
      } else if (cur2.done && cur2.cards.length === 1) {
        // После трактовки — диалог с картой (только у расклада из одной карты)
        haptic("light");
        openChat(cur2.id, card);
      }
    });

    return slot;
  }

  function revealedCount(cur) {
    var n = 0;
    for (var k in cur.revealed) if (cur.revealed[k]) n++;
    return n;
  }

  // ---- INTERPRET (шаг 2: только после раскрытия ВСЕХ карт) ----
  function maybeInterpret() {
    var cur = state.current;
    if (!cur || cur.done || cur.interpreting) return;
    if (revealedCount(cur) < cur.cards.length) return;
    cur.interpreting = true;
    $("#table-hint").hidden = true;
    var wrap = $("#interp-wrap");
    wrap.hidden = false;
    $("#interp").innerHTML = "";
    startRitual(cur, wrap);
    wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });

    interpAsk(cur);
  }

  // Долгий расклад считается фоном: сервер отвечает pending, мы опрашиваем статус.
  // Обрыв связи не теряет готовый текст.
  var INTERP_POLL_TRIES = 120;   // ~5 min
  var INTERP_POLL_MS = 2500;

  function interpOk(cur, text) {
    cur.interpretation = text || "";
    cur.done = true;
    cur.interpreting = false;
    finishRitual(function () {
      showInterpretation(cur.interpretation, { animate: true });
      showChatHint(cur);
    });
    haptic("success");
  }

  function interpErr(cur, msg, err) {
    cur.interpreting = false;
    stopRitual();
    $("#interp").textContent = msg || "Не удалось получить трактовку. Попробуй ещё раз.";
    var retry = el("button", "btn-mini", "Повторить");
    retry.onclick = function () { cur.done = false; maybeInterpret(); };
    $("#interp").appendChild(document.createElement("br"));
    $("#interp").appendChild(retry);
    if (err) handleError(err);
  }

  function interpAsk(cur) {
    var seq = navSeq;  // эпоха экрана: если человек ушёл, ответ уже не актуален
    apiFetch("/api/spread/interpret", { method: "POST", body: { spread_id: cur.id } })
      .then(function (res) {
        if (seq !== navSeq || state.current !== cur) return;  // экран/расклад сменился
        if (res && res.status === "pending") {
          interpPoll(cur, 0, res.poll_after_ms || INTERP_POLL_MS);
          return;
        }
        interpOk(cur, (res && res.interpretation) || "");
      })
      .catch(function (err) {
        if (err && err.name === "AbortError") return;  // ушли с экрана — это норма
        if (seq !== navSeq || state.current !== cur) return;
        interpErr(cur, null, err);
      });
  }

  function interpPoll(cur, tries, delay) {
    if (!cur.interpreting) return;
    if (tries > INTERP_POLL_TRIES) { interpErr(cur, "Разбор ещё считается — загляни в историю через пару минут."); return; }
    var seq = navSeq;
    // Таймер в реестре экрана: showScreen() при уходе очистит его, поллинг умрёт.
    trackTimer(setTimeout(function () {
      if (!cur.interpreting) return;
      if (seq !== navSeq || state.current !== cur) return;
      apiFetch("/api/spread/interpret/status", { method: "POST", body: { spread_id: cur.id } })
        .then(function (res) {
          if (seq !== navSeq || state.current !== cur) return;
          if (res.status === "done") { interpOk(cur, res.interpretation || ""); return; }
          if (res.status === "pending") {
            interpPoll(cur, tries + 1, res.poll_after_ms || INTERP_POLL_MS);
            return;
          }
          interpErr(cur, res.message || null);
        })
        .catch(function (err) {
          if (err && err.name === "AbortError") return;
          if (seq !== navSeq || state.current !== cur) return;
          // Сеть моргнула — пробуем дальше.
          if (tries > INTERP_POLL_TRIES - 4) { interpErr(cur, null, err); return; }
          interpPoll(cur, tries + 3, INTERP_POLL_MS);
        });
    }, delay || INTERP_POLL_MS));
  }

  // Статусы ожидания: третья формулировка честно говорит, что дольше обычного.
  var RITUAL_STATUS = [
    "Тасую колоду…",
    "Смотрю, как карты легли…",
    "Складываю ответ — в этот раз дольше обычного…"
  ];
  var ritualTimers = [];

  function clearRitualStatus() {
    ritualTimers.forEach(function (t) { clearTimeout(t); });
    ritualTimers = [];
  }

  // Сцена живёт только внутри #interp-wrap — стол с картами не трогаем.
  function startRitual(cur, wrap) {
    clearRitualStatus();
    var multi = !!(cur.cards && cur.cards.length > 1);
    wrap.classList.add("ritual-host");
    if (multi) wrap.classList.add("ritual-host-wide");
    var status = el("div", "interp-status", (trList("ui.ritual_status") || RITUAL_STATUS)[0]);
    $("#interp").appendChild(status);
    ritualTimers.push(setTimeout(function () { status.textContent = (trList("ui.ritual_status") || RITUAL_STATUS)[1]; }, 7000));
    ritualTimers.push(setTimeout(function () { status.textContent = (trList("ui.ritual_status") || RITUAL_STATUS)[2]; }, 18000));
    if (!window.Ritual) return;
    var back = state.backUrl || (cur.cards && cur.cards[0] && cur.cards[0].back) || "";
    try {
      Ritual.start(wrap, { type: cur.type, backUrl: back ? (API + back) : "" });
    } catch (e) {}
  }

  function unhostRitual() {
    var wrap = $("#interp-wrap");
    wrap.classList.remove("ritual-host");
    wrap.classList.remove("ritual-host-wide");
  }

  function stopRitual() {
    clearRitualStatus();
    if (window.Ritual) { try { Ritual.stop(); } catch (e) {} }
    unhostRitual();
  }

  // Ответ готов: доигрываем сброс колоды и только потом пускаем текст.
  function finishRitual(done) {
    clearRitualStatus();
    if (!window.Ritual || !Ritual.active()) { unhostRitual(); done(); return; }
    Ritual.finish(function () {
      done();
      setTimeout(unhostRitual, 1200);
    });
  }

  function showInterpretation(text, opts) {
    opts = opts || {};
    var host = $("#interp");
    $("#interp-wrap").hidden = false;
    if (opts.animate && window.Ritual) {
      Ritual.typeInto(host, text || "");
      return;
    }
    host.textContent = text || "";
  }

  // После трактовки: у тройки/крестов — расширенная трактовка и диалог обо
  // всём раскладе; у карты дня — разговор с самой картой (она и есть расклад).
  function showChatHint(cur) {
    if (cur.cards && cur.cards.length > 1) {
      $("#spread-chat-btn").hidden = false;
      showDeepBtn(cur);
    } else {
      $("#chat-hint").hidden = false;
    }
  }

  // ---- Deep-dive (расширенная трактовка, глубокий разбор) ----
  function showDeepBtn(cur) {
    $("#deep-wrap").hidden = false;
    var price = $("#deep-price");
    var f = state.features;
    var dd = (f && f.deep_dive) || {};
    // Premium с остатком дневной квоты — разбор включён, цену не показываем.
    var included = !!dd.included && !dd.free && (dd.daily_premium || 0) > 0;
    if (f && f.monetization_active && !included) {
      price.hidden = false;
      price.textContent = "⭐ " + (dd.price_stars || "");
    } else {
      price.hidden = true;
    }
  }

  function loadDeep() {
    var cur = state.current;
    if (!cur) return;
    var btn = $("#deep-btn");
    var lbl = btn.querySelector(".bp-label");
    var old = lbl.textContent;
    btn.disabled = true;
    lbl.textContent = "Читаю глубже…";
    apiFetch("/api/deep", { method: "POST", body: { spread_id: cur.id } })
      .then(function (res) {
        btn.disabled = false;
        lbl.textContent = old;
        $("#deep-wrap").hidden = true;
        var t = $("#deep-text");
        t.hidden = false;
        t.textContent = res.content || "";
        t.scrollIntoView({ behavior: "smooth", block: "nearest" });
        haptic("success");
      })
      .catch(function (err) {
        btn.disabled = false;
        lbl.textContent = old;
        if (err.status === 402) {
          openDeepPaywall(cur.id, err.detail || {});
        } else handleError(err);
      });
  }

  // Шторка оплаты разбора: тот же паттерн, что у диалога — без молчаливого
  // списания, зёрна основной кнопкой, звёзды вторичной ссылкой.
  function openDeepPaywall(spreadId, d) {
    var sheet = $("#deep-sheet");
    if (!sheet) { deepPayFallback(spreadId, d); return; }
    var fdd = (state.features && state.features.deep_dive) || {};
    var stars = d.price_stars || fdd.price_stars || 0;
    var coins = d.price_coins || fdd.price_coins || 0;
    var bal = coinsBalance();
    var coinsOn = !!(state.coins && state.coins.active);
    var canCoins = coinsOn && coins > 0 && bal >= coins;
    var limitHit = d.reason === "premium_daily_exhausted";

    $("#deep-sheet-title").textContent = "Глубокий разбор";
    $("#deep-sheet-sub").textContent = limitHit
      ? "Дневной лимит разборов по подписке исчерпан — этот можно открыть отдельно."
      : "Расширенный анализ: связи карт, слепые зоны и проверяемые шаги.";

    var main = $("#deep-sheet-main");
    main.innerHTML = "";
    main.appendChild(el("span", "bp-label bp-label-center", "Глубокий разбор"));
    main.appendChild(el("span", "bp-sub", canCoins
      ? ("за " + coins + " 🌾 · баланс " + bal + " 🌾")
      : ("за " + stars + " ⭐")));
    main.onclick = function () {
      closeDeepSheet();
      if (canCoins) payDeepWithCoins(spreadId);
      else startPurchase("deep:" + spreadId, loadDeep);
    };

    var alt = $("#deep-sheet-stars");
    if (canCoins && stars > 0) {
      alt.hidden = false;
      alt.textContent = "или оплатить " + stars + " ⭐";
      alt.onclick = function () {
        closeDeepSheet();
        startPurchase("deep:" + spreadId, loadDeep);
      };
    } else {
      alt.hidden = true;
    }
    var note = $("#deep-sheet-note");
    if (!canCoins && coinsOn && coins > 0) {
      note.hidden = false;
      note.textContent = "не хватает " + Math.max(0, coins - bal) + " 🌾";
    } else {
      note.hidden = true;
    }
    sheet.hidden = false;
    haptic("light");
  }

  function closeDeepSheet() {
    var sheet = $("#deep-sheet");
    if (sheet) sheet.hidden = true;
  }

  function payDeepWithCoins(spreadId) {
    overlay(true, "Открываю разбор…");
    apiFetch("/api/deep/redeem", { method: "POST", body: { spread_id: spreadId } })
      .then(function (res) {
        overlay(false);
        if (res.coins) renderCoins(res.coins);
        haptic("success");
        loadDeep();
      })
      .catch(function (err) {
        overlay(false);
        if (err && err.status === 402) toast("Не хватает зёрен 🌾", "warn");
        else handleError(err);
      });
  }

  function deepPayFallback(spreadId, d) {
    toast("Глубокий разбор за ⭐ " + (d.price_stars || ""), "warn");
    offerPurchase({ product: "deep:" + spreadId, price_stars: d.price_stars }, loadDeep);
  }

  // ---- Card dialogue ----
  // Аватар в шапке диалога: лицо карты из ТОЙ колоды, которую выбрал
  // пользователь (сервер уже отдал card.image с нужным deck_id и rev).
  // Пока картинка грузится/если её нет — эмодзи карты (для «всего расклада» — 🔮).
  function setChatCardAvatar(card, whole) {
    var img = $("#chat-card-img");
    var glyph = $("#chat-card-glyph");
    if (!img || !glyph) return;
    var src = (!whole && card && card.image)
      ? (API + card.image + (card.image.indexOf("?") >= 0 ? "&ol=0" : "?ol=0"))
      : "";
    glyph.textContent = whole ? "🔮" : ((card && card.emoji) || "🃏");
    img.alt = whole ? "" : ((card && card.name) || "");
    if (!src) {
      img.hidden = true;
      img.removeAttribute("src");
      glyph.hidden = false;
      return;
    }
    // До загрузки виден эмодзи, а не «битая» картинка.
    img.hidden = true;
    glyph.hidden = false;
    img.onload = function () { img.hidden = false; glyph.hidden = true; };
    img.onerror = function () { img.hidden = true; glyph.hidden = false; };
    img.src = src;
    if (img.complete && img.naturalWidth) { img.hidden = false; glyph.hidden = true; }
  }

  function openSpreadChat() {
    var cur = state.current;
    if (!cur) return;
    openChat(cur.id, null);
  }

  function openChat(spreadId, card) {
    var whole = !card; // обсуждение всего расклада
    var cid = whole ? "spread" : card.id;
    state.chat = { spreadId: spreadId, card: card, info: null, pendingText: null };
    setChatCardAvatar(card, whole);
    $("#chat-card-name").textContent = whole ? "Весь расклад" : (card.name || "Карта");
    var orient = whole
      ? (state.current ? (state.current.label || "Расклад") : "Расклад")
      : (card.reversed ? "перевёрнутая" : "прямая") + (card.position ? " · " + card.position : "");
    $("#chat-card-orient").textContent = orient;
    $("#chat-input").placeholder = whole ? "Спроси о раскладе…" : "Спроси карту…";
    $("#chat-log").innerHTML = "";
    $("#chat-turns").textContent = "";
    $("#chat-input").value = "";
    $("#chat-input").disabled = false;
    $("#chat-send").disabled = false;
    showScreen("chat");
    // Данные диалога приходят вместе с историей: тир, цена, доступ, остаток.
    apiFetch("/api/chat?spread_id=" + spreadId + "&card_id=" + encodeURIComponent(cid))
      .then(function (res) {
        applyChatInfo(res.chat);
        (res.messages || []).forEach(function (m) { addBubble(m.role, m.content); });
        if (!(res.messages || []).length) {
          addBubble("card", whole
            ? "Я внимательно изучил твой расклад. Спроси о связях карт, скрытых мотивах или о том, что делать дальше."
            : "Я — " + (card.name || "карта") + ". Спроси меня о том, что тебя волнует.");
        }
        updateTurns(res.turns, res.max_turns);
        if (res.chat && !res.chat.unlocked) showChatPaywall(res.chat);
      })
      .catch(function (err) { handleError(err); });
  }

  // Заголовок экрана и подпись «за N ходов» — из серверного тира.
  function applyChatInfo(info) {
    if (!info || !state.chat) return;
    state.chat.info = info;
    var title = $("#chat-title");
    if (title) title.textContent = info.title || "Диалог";
  }

  // Диалог не куплен: показываем выбор оплаты прямо в чате, без молчаливого
  // 402 при первом сообщении.
  function showChatPaywall(info) {
    var log = $("#chat-log");
    var box = el("div", "chat-paywall");
    box.appendChild(el("div", "cp-title", info.title || "Диалог"));
    box.appendChild(el("div", "cp-sub",
      (info.max_turns || 10) + " вопросов к " +
      (info.tier === "card" ? "этой карте" : "этому раскладу")));
    var bal = coinsBalance();
    var coinsOn = !!(state.coins && state.coins.active);
    var canCoins = coinsOn && info.price_coins > 0 && bal >= info.price_coins;
    var main = el("button", "btn-premium btn-draw cp-main");
    main.appendChild(el("span", "bp-label bp-label-center", "Открыть диалог"));
    main.appendChild(el("span", "bp-sub",
      canCoins ? ("за " + info.price_coins + " 🌾 · баланс " + bal + " 🌾")
               : ("за " + (info.price_stars || 0) + " ⭐")));
    main.addEventListener("click", function () {
      if (canCoins) {
        openChatWithCoins(info);
      } else {
        startPurchase("chat:" + info.spread_id, function () {
          loadMe();
          closePaywallAndReload();
        });
      }
    });
    box.appendChild(main);
    if (canCoins && info.price_stars > 0) {
      var alt = el("button", "q-sheet-alt", "или оплатить " + info.price_stars + " ⭐");
      alt.addEventListener("click", function () {
        startPurchase("chat:" + info.spread_id, function () {
          loadMe(); closePaywallAndReload();
        });
      });
      box.appendChild(alt);
    } else if (coinsOn && info.price_coins > 0) {
      box.appendChild(el("div", "cp-note",
        "не хватает " + Math.max(0, info.price_coins - bal) + " 🌾"));
    }
    log.appendChild(box);
    log.scrollTop = log.scrollHeight;
    $("#chat-input").disabled = true;
    $("#chat-send").disabled = true;
  }

  function closePaywallAndReload() {
    var c = state.chat;
    if (!c) return;
    var s = null;
    for (var i = 0; i < (state.catalog || []).length; i++) {
      var cat = state.catalog[i];
      if (cat.key === (state.current && state.current.type)) s = cat;
    }
    openChat(c.spreadId, c.card);
  }

  function openChatWithCoins(info) {
    overlay(true, "Открываю диалог…");
    apiFetch("/api/chat/redeem", { method: "POST", body: { spread_id: info.spread_id } })
      .then(function (res) {
        overlay(false);
        if (res.coins) renderCoins(res.coins);
        haptic("success");
        if (state.chat) {
          if (res.chat) applyChatInfo(res.chat);
          var pw = document.querySelector(".chat-paywall");
          if (pw) pw.remove();
        }
        var c = state.chat;
        if (c) openChat(c.spreadId, c.card);
      })
      .catch(function (err) {
        overlay(false);
        if (err && err.status === 402) toast("Не хватает зёрен 🌾", "warn");
        else handleError(err);
      });
  }

  function addBubble(role, text) {
    var log = $("#chat-log");
    var b = el("div", "bubble " + (role === "user" ? "user" : "card"), text);
    log.appendChild(b);
    log.scrollTop = log.scrollHeight;
    return b;
  }

  function updateTurns(turns, max) {
    if (state.me && state.me.admin_bypass) { $("#chat-turns").textContent = "админ · без лимита"; return; }
    if (turns == null || max == null) { $("#chat-turns").textContent = ""; return; }
    var left = Math.max(0, max - turns);
    $("#chat-turns").textContent = "Осталось вопросов: " + left + " из " + max;
    var exhausted = left === 0;
    $("#chat-input").disabled = exhausted;
    $("#chat-send").disabled = exhausted;
  }

  function sendChat(ev) {
    ev.preventDefault();
    var input = $("#chat-input");
    var msg = (input.value || "").trim();
    if (!msg || !state.chat) return;
    var cid = state.chat.card ? state.chat.card.id : "spread";
    input.value = "";
    var userBubble = addBubble("user", msg);
    var typing = addBubble("card", "");
    typing.classList.add("typing");
    typing.innerHTML = '<span class="tdot"></span><span class="tdot"></span><span class="tdot"></span>';
    $("#chat-send").disabled = true;
    apiFetch("/api/chat", { method: "POST", body: {
      spread_id: state.chat.spreadId, card_id: cid, message: msg
    }}).then(function (res) {
      typing.remove();
      addBubble("card", res.reply || "…");
      updateTurns(res.turns, res.max_turns);
      $("#chat-send").disabled = false;
      haptic("light");
    }).catch(function (err) {
      typing.remove();
      $("#chat-send").disabled = false;
      if (err.status === 429) {
        // Лимит исчерпан: сообщение до модели не дошло — убираем «висящий»
        // пузырь юзера, объясняем прямо в ленте и показываем финальное
        // состояние счётчика без магических чисел (QA: 9999/9999).
        userBubble.remove();
        addBubble("system", "Лимит диалога для этого расклада исчерпан. Возвращайся завтра — или открой другой расклад.");
        var turnsEl = $("#chat-turns");
        if (turnsEl) turnsEl.textContent = "Лимит исчерпан";
        $("#chat-input").disabled = true;
        $("#chat-send").disabled = true;
        toast("Достигнут лимит диалога по этому раскладу.", "warn");
      }
      else if (err.status === 402) {
        var d = err.detail || {};
        // 402 приходит и при гонке (страница устарела) — показываем ту же
        // шторку выбора оплаты, что и до входа в чат.
        var info = d.chat || {
          spread_id: d.spread_id || (state.chat && state.chat.spreadId),
          tier: d.tier || "spread",
          title: d.title || "Обсуждение расклада",
          price_stars: d.price_stars || 15,
          price_coins: d.price_coins || 75,
          max_turns: d.max_turns || 10,
        };
        showChatPaywall(info);
      }
      else handleError(err);
    });
  }

  // ---- Decks ----
  function loadDecks() {
    var seq = navSeq;
    var list = $("#deck-list");
    list.innerHTML = "<div class='empty-note'>Загрузка…</div>";
    apiFetch("/api/decks").then(function (res) {
      if (seq !== navSeq) return;
      list.innerHTML = "";
      res.decks.forEach(function (d) {
        var soon = !!d.coming_soon;
        var item = el("div", "deck-item" + (d.selected ? " selected" : "") + (soon ? " soon" : ""));
        // Витрина колоды — её рубашка. Раньше тут был пустой цветной квадрат
        // (палитра без рисунка), из-за чего список выглядел недоделанным.
        var sw = el("div", "deck-swatch");
        var pal = d.palette || {};
        sw.style.background = pal.bg || "#222";
        sw.style.borderColor = pal.border || pal.text || "#d9c08a";
        // Скоро-колода без арта: настоящей рубашки нет, остаётся палитра.
        if (!soon) {
          var swImg = document.createElement("img");
          swImg.alt = "";
          swImg.loading = "lazy";
          swImg.onload = function () { sw.classList.add("hasimg"); swImg.classList.add("loaded"); };
          swImg.onerror = function () { swImg.remove(); };
          // Старый API не отдаёт поле back — адрес собираем сами, чтобы
          // рубашка появилась без выкатки сервера.
          swImg.src = API + (d.back || ("/api/card-back/" + encodeURIComponent(d.id)));
          sw.appendChild(swImg);
        }
        item.appendChild(sw);
        var info = el("div", "deck-info");
        info.appendChild(el("div", "deck-title", (d.emoji ? d.emoji + " " : "") + d.name));
        info.appendChild(el("div", "deck-desc", d.description || ""));
        item.appendChild(info);
        var action = el("div", "deck-action");
        if (soon) {
          // Колода анонсирована, но ещё не вышла — выбрать нельзя.
          action.appendChild(el("span", "deck-badge soon-badge", "Скоро"));
          onActivate(item, function () {
            haptic("warning");
            toast("Карты говорят скоро…");
          });
        } else if (d.selected) {
          action.appendChild(el("span", "deck-badge", "✓ Выбрана"));
        } else if (d.owned) {
          var use = el("button", "btn-mini", "Выбрать");
          use.onclick = function () { selectDeck(d.id); };
          action.appendChild(use);
        } else {
          var buy = el("button", "btn-mini ghost", "⭐ " + d.price_stars);
          buy.onclick = (function (deck) {
            return function () { startPurchase("deck:" + deck.id, function () { loadDecks(); loadDeckPill(); }); };
          })(d);
          action.appendChild(buy);
        }
        item.appendChild(action);
        list.appendChild(item);
      });
      renderBacks(res.backs);
    }).catch(handleError);
  }

  // Рубашки (card backs) — выбор внутри экрана колод.
  function renderBacks(backs) {
    var block = $("#backs-block");
    var list = $("#back-list");
    if (!block || !list) return;
    if (!backs || !backs.options || !backs.options.length) { block.hidden = true; return; }
    block.hidden = false;
    list.innerHTML = "";
    backs.options.forEach(function (b) {
      var item = el("div", "back-item" + (b.id === backs.selected ? " selected" : "") + (b.unlocked ? "" : " locked"));
      var thumb = el("div", "back-thumb");
      var img = document.createElement("img");
      img.src = API + b.url;
      img.alt = "";
      img.onerror = function () { thumb.classList.add("noimg"); thumb.textContent = b.emoji || "\u2726"; img.remove(); };
      thumb.appendChild(img);
      if (!b.unlocked) thumb.appendChild(el("span", "back-lock", "\uD83D\uDD12"));
      item.appendChild(thumb);
      item.appendChild(el("div", "back-name", (b.emoji ? b.emoji + " " : "") + b.name));
      var status;
      if (b.id === backs.selected) status = el("div", "back-status ok", "\u2713 \u0412\u044b\u0431\u0440\u0430\u043d\u0430");
      else if (b.unlocked) status = el("div", "back-status", "\u041d\u0430\u0436\u043c\u0438, \u0447\u0442\u043e\u0431\u044b \u0432\u044b\u0431\u0440\u0430\u0442\u044c");
      else status = el("div", "back-status", "\u0415\u0449\u0451 " + b.days_left + " " + dayWord(b.days_left) + " \u043a\u0430\u043b\u0435\u043d\u0434\u0430\u0440\u0438\u043a\u0430");
      item.appendChild(status);
      if (b.unlocked && b.id !== backs.selected) {
        onActivate(item, (function (bid) { return function () { selectBack(bid); }; })(b.id));
      } else if (!b.unlocked) {
        onActivate(item, function () { haptic("warning"); toast("\u0420\u0443\u0431\u0430\u0448\u043a\u0430 \u043e\u0442\u043a\u0440\u043e\u0435\u0442\u0441\u044f \u043d\u0430 20-\u0439 \u0434\u0435\u043d\u044c \u043a\u0430\u043b\u0435\u043d\u0434\u0430\u0440\u0438\u043a\u0430."); });
      }
      list.appendChild(item);
    });
  }

  function dayWord(n) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return "\u0434\u0435\u043d\u044c";
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return "\u0434\u043d\u044f";
    return "\u0434\u043d\u0435\u0439";
  }

  function selectBack(id) {
    haptic("light");
    apiFetch("/api/settings", { method: "POST", body: { card_back: id } })
      .then(function () {
        loadDecks();
        loadMe();
        toast("\u0420\u0443\u0431\u0430\u0448\u043a\u0430 \u043e\u0431\u043d\u043e\u0432\u043b\u0435\u043d\u0430.");
      })
      .catch(function (err) {
        if (err.status === 402) toast("\u042d\u0442\u0430 \u0440\u0443\u0431\u0430\u0448\u043a\u0430 \u043f\u043e\u043a\u0430 \u0437\u0430\u043a\u0440\u044b\u0442\u0430.");
        else handleError(err);
      });
  }

  function selectDeck(id) {
    haptic("light");
    apiFetch("/api/settings", { method: "POST", body: { deck: id } })
      .then(function () { loadDecks(); loadDeckPill(); toast("Колода выбрана."); })
      .catch(function (err) {
        if (err.status === 402) toast("Эта колода пока закрыта.");
        else handleError(err);
      });
  }

  // ---- History ----
  function loadHistory() {
    var seq = navSeq;
    var list = $("#hist-list");
    list.innerHTML = "<div class='empty-note'>Загрузка…</div>";
    apiFetch("/api/history").then(function (res) {
      if (seq !== navSeq) return;  // человек уже на другом экране
      list.innerHTML = "";
      if (!res.history.length) { list.innerHTML = "<div class='empty-note'>Пока нет раскладов.<br>Сделай первый на главной.</div>"; return; }
      res.history.forEach(function (h) {
        var item = el("div", "hist-item");
        var top = el("div", "hist-top");
        top.appendChild(el("div", "hist-type", labelFor(h.type)));
        top.appendChild(el("div", "hist-date", fmtDate(h.created_at)));
        if (h.interpreted === false) {
          // Куплен, но карты не перевёрнуты — явная метка, а не пустой экран.
          top.appendChild(el("span", "hist-pending", "Не открыт"));
        }
        if (h.verdict) top.appendChild(el("span", "verdict-dot v-" + h.verdict, ""));
        item.appendChild(top);
        var names = (h.cards || []).map(function (c) { return (c.emoji || "") + c.name + (c.reversed ? " ⇅" : ""); }).join(" · ");
        item.appendChild(el("div", "hist-cards", names));
        onActivate(item, function () { openHistItem(h.id); });
        list.appendChild(item);
      });
    }).catch(handleError);
  }

  function openHistItem(id) {
    overlay(true, "Открываю расклад…");
    apiFetch("/api/history/" + id).then(function (row) {
      overlay(false);
      state.current = {
        id: row.id, type: row.type, label: labelFor(row.type),
        question: row.question, cards: row.cards || [],
        // Неоткрытый расклад: карты рубашкой вверх + кнопка «Открыть карты».
        revealed: {}, done: !!row.interpreted, interpreting: false,
        fromHistory: !row.interpreted,
        interpretation: row.interpretation || ""
      };
      renderTable(state.current, { done: !!row.interpreted });
      showScreen("table");
    }).catch(function (err) { overlay(false); handleError(err); });
  }

  // ---- Collection (коллекция карт) ----
  function loadCollection() {
    var seq = navSeq;
    var grid = $("#coll-grid");
    if (!grid) return;
    grid.innerHTML = "<div class='empty-note'>Загрузка…</div>";
    apiFetch("/api/collection").then(function (res) {
      if (seq !== navSeq) return;
      grid.innerHTML = "";
      var cnt = $("#coll-count");
      if (cnt) cnt.textContent = (res.collected || 0) + " / " + (res.total || 0);
      var hasBackArt = !!res.has_back_art;
      (res.cards || []).forEach(function (c) {
        var cell = el("div", "coll-cell" + (c.seen ? " seen" : " locked"));
        var img = el("div", "coll-img");
        if (c.seen) {
          var im = document.createElement("img");
          im.src = API + c.image;
          im.alt = c.name || "";
          im.loading = "lazy";
          im.onerror = function () { img.classList.add("noimg"); img.textContent = c.emoji || "🃏"; im.remove(); };
          img.appendChild(im);
        } else if (hasBackArt && c.back) {
          // Есть реальная рубашка (webp/png) — показываем её вместо «?».
          var bk = document.createElement("img");
          bk.src = API + c.back;
          bk.alt = "";
          bk.loading = "lazy";
          bk.onerror = function () { img.classList.add("noimg"); img.textContent = "?"; bk.remove(); };
          img.appendChild(bk);
        } else {
          // Пока рубашки нет — силуэт «?».
          img.classList.add("noimg");
          img.textContent = "?";
        }
        cell.appendChild(img);
        cell.appendChild(el("div", "coll-name", c.seen ? (c.name || "") : "—"));
        if (c.seen && c.count > 1) cell.appendChild(el("div", "coll-badge", "×" + c.count));
        if (c.seen) {
          onActivate(cell, function () { openCardView(c); });
        }
        grid.appendChild(cell);
      });
    }).catch(handleError);
  }

  // ---- Card view (увеличенный просмотр найденной карты) ----
  function openCardView(c) {
    var m = $("#cardview");
    if (!m) return;
    haptic("light");
    var im = $("#cardview-img");
    im.src = API + c.image;
    im.alt = c.name || "";
    $("#cardview-name").textContent = c.name || "";
    var meta = [];
    if (c.suit_label) meta.push(c.suit_label);
    if (c.number) meta.push("№ " + c.number);
    if (c.count > 1) meta.push("выпадала ×" + c.count);
    $("#cardview-meta").textContent = meta.join(" · ");
    m.hidden = false;
  }

  function closeCardView() { var m = $("#cardview"); if (m) m.hidden = true; }

  // ---- Week ----
  // Два разных состояния одного экрана (ТЗ Этап 2):
  //   1) Пн–Ср и за прошлую неделю >= 5 карт — показываем именно ПРОШЛУЮ неделю
  //      с её датами, счётом, дедлайном и CTA (получить / купить);
  //   2) иначе — прогресс ТЕКУЩЕЙ недели и «Итог откроется в понедельник».
  // Всю календарную логику считает сервер (/api/week): фронт не угадывает
  // день недели и не решает, открыто ли окно.
  function loadWeekBanner() {
    apiFetch("/api/week").then(function (w) {
      var banner = $("#week-banner");
      banner.hidden = false;
      syncPairLayout(banner);
      var goal = w.goal_days || 7;
      var desc;
      if (w.claimable_week && w.claimed) {
        desc = "Итог недели готов · " + (w.claimable_label || "");
      } else if (w.claimable_week && w.threshold_met_previous) {
        desc = (w.claimable_label || "") + " · " + w.previous_count + "/7 · итог ждёт ✨";
      } else {
        desc = "Дней с картой: " + w.current_count + "/" + goal +
          (w.claimable_week && !w.threshold_met_previous ? "" : "");
      }
      $("#week-desc").textContent = desc;
      var done = w.claimed ? 1 : (w.current_count / goal);
      var pct = Math.min(100, Math.round(done * 100));
      $("#week-bar").style.width = pct + "%";
    }).catch(function () {
      syncPairLayout($("#week-banner"));
    });
  }
  // Пара «Моя неделя + Колода»: если недели нет (скрыта) — колода
  // растягивается на всю ширину, чтобы не висела половинкой.
  function syncPairLayout(banner) {
    var pair = $(".home-pair");
    if (pair && banner) pair.classList.toggle("pair-single", !!banner.hidden);
  }

  // Карточка-заголовок недели: даты и счёт. Ровно 7 дней включительно
  // (`04.10 – 10.10`) — диапазон приходит с сервера, фронт его не склеивает.
  function weekHeadBlock(label, count, minDays, extraClass) {
    var box = el("div", "week-head" + (extraClass ? " " + extraClass : ""));
    box.appendChild(el("div", "week-head-title", label || ""));
    if (count != null) {
      box.appendChild(el("div", "week-head-count",
        count + " из 7 карт" + (count >= minDays ? " · хватает для итога" : "")));
    }
    return box;
  }

  // Универсальная кнопка оплаты итога: подпись и действие всегда совпадают.
  function weekPurchaseButton(w, onDone) {
    var priceCoins = w.price_coins || 0;
    var priceStars = w.price_stars || 0;
    var coinsOn = !!(state.coins && state.coins.active);
    var bal = coinsBalance();
    var canCoins = coinsOn && priceCoins > 0 && bal >= priceCoins;
    var wrap = el("div", "week-actions");

    var btn = el("button", "btn-premium week-cta");
    btn.innerHTML = canCoins
      ? '<span class="bp-ico">🌾</span><span class="bp-label">Получить итог</span>' +
        '<span class="bp-price">за ' + priceCoins + ' 🌾 · баланс ' + bal + ' 🌾</span>'
      : '<span class="bp-ico">⭐</span><span class="bp-label">Получить итог</span>' +
        '<span class="bp-price">за ' + priceStars + ' ⭐</span>';
    btn.onclick = function () {
      // Основная кнопка делает РОВНО то, что написано: зёрна → redeem,
      // звёзды → инвойс. Молчаливого списания нет.
      if (canCoins) weekRedeem(w, onDone);
      else weekPayStars(w, onDone);
    };
    wrap.appendChild(btn);

    if (canCoins) {
      var alt = el("button", "q-sheet-alt", "или оплатить " + priceStars + " ⭐");
      alt.onclick = function () { weekPayStars(w, onDone); };
      wrap.appendChild(alt);
    } else if (coinsOn && priceCoins > 0) {
      var need = Math.max(0, priceCoins - bal);
      wrap.appendChild(el("div", "week-locked-note",
        "не хватает " + need + " 🌾 — можно оплатить звёздами"));
    }
    return wrap;
  }

  function weekRedeem(w, onDone) {
    overlay(true, "Открываю итог недели…");
    apiFetch("/api/week/redeem", { method: "POST", body: { week: w.claimable_week } })
      .then(function () {
        overlay(false); haptic("success");
        if (onDone) onDone();
      })
      .catch(function (err) {
        overlay(false);
        if (err.status === 402) {
          var d = err.detail || {};
          toast("Не хватает зёрен: нужно " + (d.price || w.price_coins) + " 🌾.", "err");
        } else if (err.status === 409) {
          toast("Окно итога уже закрыто — смотри текущую неделю.");
          if (onDone) onDone();
        } else {
          handleError(err);
        }
      });
  }

  function weekPayStars(w, onDone) {
    startPurchase("weekly:" + w.claimable_week, function () {
      if (onDone) onDone();
    });
  }

  function loadWeek() {
    var seq = navSeq;
    var body = $("#week-body");
    body.innerHTML = "<div class='empty-note'>Загрузка…</div>";
    apiFetch("/api/week").then(function (w) {
      if (seq !== navSeq) return;
      body.innerHTML = "";

      // 1) Прошлая неделя в окне догона и итог уже забран → перечитать.
      if (w.claimable_week && w.claimed) {
        body.appendChild(weekHeadBlock(w.claimable_label, w.previous_count, w.min_days));
        var info = el("div", "week-summary");
        info.textContent = w.summary || "Итог недели уже получен.";
        body.appendChild(info);
        body.appendChild(el("div", "week-locked-note",
          "Итог выдаётся один раз в неделю и не перетрактовывается."));
        body.appendChild(el("div", "week-section-label", "Эта неделя"));
        body.appendChild(weekHeadBlock(w.current_label, w.current_count, w.min_days));
        body.appendChild(el("div", "week-locked-note",
          "Собрано " + w.current_count + " из 5 карт. Итог откроется в понедельник."));
        return;
      }

      // 2) Прошлая неделя доступна (Пн–Ср) и карт хватает.
      if (w.claimable_week && w.threshold_met_previous) {
        body.appendChild(weekHeadBlock(w.claimable_label, w.previous_count, w.min_days));
        body.appendChild(el("div", "week-deadline",
          "Доступно " + (w.grace_deadline || "до среды 23:59") + "."));

        if (w.unlocked) {
          // Бесплатные попытки / Premium / уже куплено.
          var hint = w.is_premium
            ? "Входит в Premium."
            : (w.free_claims_left > 0
                ? "Бесплатных итогов осталось: " + w.free_claims_left + "."
                : "Доступ уже открыт.");
          body.appendChild(el("div", "week-locked-note", hint));
          var getBtn = el("button", "btn-premium week-cta");
          getBtn.innerHTML = '<span class="bp-ico">🌙</span>' +
            '<span class="bp-label">Получить итог</span><span class="bp-price">бесплатно</span>';
          getBtn.onclick = function () { claimWeek(); };
          body.appendChild(getBtn);
        } else {
          body.appendChild(weekPurchaseButton(w, loadWeek));
        }

        body.appendChild(el("div", "week-section-label", "Эта неделя"));
        body.appendChild(weekHeadBlock(w.current_label, w.current_count, w.min_days));
        return;
      }

      // 3) Окно закрыто / нет 5 карт: текущая неделя + спокойная строка.
      body.appendChild(weekHeadBlock(w.current_label, w.current_count, w.min_days));
      body.appendChild(el("div", "week-locked-note",
        "Собрано " + w.current_count + " из " + w.min_days +
        " карт. Итог откроется в понедельник."));
      if (w.grace_open && w.previous_count > 0 && !w.threshold_met_previous) {
        // Пн–Ср, но на прошлой неделе не хватило — без чувства вины.
        body.appendChild(el("div", "week-info-line",
          "На прошлой неделе (" + w.previous_label + ") было " +
          w.previous_count + "/7 карт — для итога нужно минимум " + w.min_days + "."));
      }
      var wi = w.info || {};
      if (wi.model) {
        body.appendChild(el("div", "week-locked-note",
          "Модель: " + wi.model + " · первый " + (wi.free_limit || 2) +
          " итога — бесплатно, дальше входит в Premium или " +
          (wi.price_stars || 10) + " ⭐ / " + (wi.price_coins || 50) + " 🌾."));
      }
    }).catch(handleError);
  }

  function claimWeek() {
    overlay(true, "Собираю итог недели…");
    apiFetch("/api/week/claim", { method: "POST" }).then(function (res) {
      overlay(false); haptic("success"); loadWeek(); loadWeekBanner();
    }).catch(function (err) {
      overlay(false);
      if (err.status === 409) { toast("Итог уже получен или окно закрылось."); loadWeek(); }
      else if (err.status === 400) toast("За эту неделю не хватает карт для итога.");
      else if (err.status === 402) { toast("Бесплатные итоги закончились."); loadWeek(); }
      else handleError(err);
    });
  }

  // ---- Часовой пояс ----
  // Сервер сам по себе не знает часовой пояс: Telegram его не передаёт.
  // Пока его не было, все времена считались как UTC — отсюда и вопрос в 3 ночи.
  function syncTimezone(me) {
    var tz = -(new Date().getTimezoneOffset());
    if (!me || me.tz_offset === tz) return;
    apiFetch("/api/settings", { method: "POST", body: { tz_offset: tz } })
      .then(function (res) { if (state.me) Object.assign(state.me, res); })
      .catch(function () { /* не критично: попробуем при следующем запуске */ });
  }

  function tzLabel() {
    var m = -(new Date().getTimezoneOffset());
    var sign = m < 0 ? "−" : "+";
    var a = Math.abs(m);
    return "UTC" + sign + pad2(Math.floor(a / 60)) + ":" + pad2(a % 60);
  }

  // ---- Крутилки времени (как будильник на Android) ----
  // Нативный <input type="time"> в Telegram WebView выглядит по-разному на iOS
  // и Android и часто открывает системную клавиатуру. Здесь — две колонки
  // со scroll-snap: никакого JS-инерции, всё катится средствами браузера.
  var TPICK_ITEM_H = 36;   // должно совпадать с --tpick-item в styles.css
  var TPICK_MIN_STEP = 5;

  function pad2(n) { return ("0" + n).slice(-2); }

  function tpickCol(root, values) {
    var col = el("div", "tpick-col");
    values.forEach(function (v) {
      var it = el("div", "tpick-item", pad2(v));
      it.setAttribute("data-v", String(v));
      col.appendChild(it);
    });
    var last = -1;
    var t = null;
    col.addEventListener("scroll", function () {
      var idx = Math.round(col.scrollTop / TPICK_ITEM_H);
      if (idx !== last) { last = idx; haptic("light"); }
      if (t) clearTimeout(t);
      // После остановки подсвечиваем выбранный элемент.
      t = setTimeout(function () { tpickMark(col); }, 90);
    });
    return col;
  }

  function tpickMark(col) {
    var idx = Math.round(col.scrollTop / TPICK_ITEM_H);
    for (var i = 0; i < col.children.length; i++) {
      col.children[i].classList.toggle("sel", i === idx);
    }
  }

  function tpickInit(root, value) {
    if (!root) return;
    root.innerHTML = "";
    var hours = [], mins = [], i;
    for (i = 0; i < 24; i++) hours.push(i);
    for (i = 0; i < 60; i += TPICK_MIN_STEP) mins.push(i);
    var hc = tpickCol(root, hours);
    var mc = tpickCol(root, mins);
    root.appendChild(hc);
    root.appendChild(el("div", "tpick-sep", ":"));
    root.appendChild(mc);
    root.appendChild(el("div", "tpick-hl"));
    root._cols = [hc, mc];
    tpickSet(root, value);
  }

  function tpickSet(root, value) {
    if (!root || !root._cols) return;
    var parts = String(value || "").split(":");
    var h = parseInt(parts[0], 10); if (isNaN(h)) h = 9;
    var m = parseInt(parts[1], 10); if (isNaN(m)) m = 0;
    // Минуты крутятся шагом 5 — дефолтные 20:07 надо прижать к ближайшему.
    var mIdx = Math.min(Math.round(m / TPICK_MIN_STEP), Math.floor(59 / TPICK_MIN_STEP));
    var apply = function () {
      root._cols[0].scrollTop = Math.min(Math.max(h, 0), 23) * TPICK_ITEM_H;
      root._cols[1].scrollTop = mIdx * TPICK_ITEM_H;
      tpickMark(root._cols[0]);
      tpickMark(root._cols[1]);
    };
    apply();
    // Если экран ещё скрыт (hidden), scrollTop не применится — повторяем после отрисовки.
    setTimeout(apply, 0);
  }

  function tpickValue(root) {
    if (!root || !root._cols) return null;
    var h = Math.round(root._cols[0].scrollTop / TPICK_ITEM_H);
    var mIdx = Math.round(root._cols[1].scrollTop / TPICK_ITEM_H);
    return pad2(Math.min(Math.max(h, 0), 23)) + ":" + pad2(mIdx * TPICK_MIN_STEP);
  }

  // ========================================================
  //  LANGUAGE
  //  Сервер — единственный источник правды о языке (он же говорит на нём
  //  с LLM и в боте). Здесь только применение к разметке без перезагрузки
  //  страницы: перезагрузка в Telegram WebView стоит белого экрана.
  // ========================================================
  var LANG_FALLBACK = "ru";
  var LANG_META = {
    ru: { name: "\u0420\u0443\u0441\u0441\u043a\u0438\u0439", flag: "\uD83C\uDDF7\uD83C\uDDFA" },
    en: { name: "English", flag: "\uD83C\uDDEC\uD83C\uDDE7" },
    uk: { name: "\u0423\u043a\u0440\u0430\u0457\u043d\u0441\u044c\u043a\u0430", flag: "\uD83C\uDDFA\uD83C\uDDE6" }
  };

  // Ключ → переводы. Ключи ставятся в разметке через data-i18n.
  // Русские значения дублируют текст в HTML — это намеренно:
  // без JS интерфейс остаётся читаемым, а не пустым.
  var UI_STRINGS = {
    "ui.language":      { ru: "\u042f\u0437\u044b\u043a", en: "Language", uk: "\u041c\u043e\u0432\u0430" },
    "ui.language_hint": {
      ru: "\u041d\u0430 \u044d\u0442\u043e\u043c \u044f\u0437\u044b\u043a\u0435 \u0431\u0443\u0434\u0443\u0442 \u0438 \u043a\u043d\u043e\u043f\u043a\u0438, \u0438 \u0442\u0440\u0430\u043a\u0442\u043e\u0432\u043a\u0438.",
      en: "Both the buttons and the readings will use it.",
      uk: "\u0426\u0456\u0454\u044e \u043c\u043e\u0432\u043e\u044e \u0431\u0443\u0434\u0443\u0442\u044c \u0456 \u043a\u043d\u043e\u043f\u043a\u0438, \u0456 \u0442\u043b\u0443\u043c\u0430\u0447\u0435\u043d\u043d\u044f."
    },
    "ui.back":         { ru: "\u041d\u0430\u0437\u0430\u0434", en: "Back", uk: "\u041d\u0430\u0437\u0430\u0434" },
    "ui.manual_other": {
      ru: "\u0414\u0440\u0443\u0433\u043e\u0439 \u0440\u0430\u0441\u043a\u043b\u0430\u0434",
      en: "Another spread",
      uk: "\u0406\u043d\u0448\u0438\u0439 \u0440\u043e\u0437\u043a\u043b\u0430\u0434"
    },
    "ui.chat_back": {
      ru: "\u041a \u0440\u0430\u0441\u043a\u043b\u0430\u0434\u0443",
      en: "Back to spread",
      uk: "\u0414\u043e \u0440\u043e\u0437\u043a\u043b\u0430\u0434\u0443"
    },
    "ui.title_spread":       { ru: "\u0420\u0430\u0441\u043a\u043b\u0430\u0434", en: "Spread", uk: "\u0420\u043e\u0437\u043a\u043b\u0430\u0434" },
    "ui.title_manual":       { ru: "◈ Ручной ввод", en: "◈ Manual entry", uk: "◈ Ручне введення" },
    "ui.title_calendar":     { ru: "☾ Календарь дня", en: "☾ Day calendar", uk: "☾ Календар дня" },
    "ui.title_decks":        { ru: "Колоды", en: "Decks", uk: "Колоди" },
    "ui.title_history":      { ru: "История", en: "History", uk: "Історія" },
    "ui.title_week":         { ru: "✩ Моя неделя", en: "✩ My week", uk: "✩ Мій тиждень" },
    "ui.title_collection":   { ru: "❖ Коллекция", en: "❖ Collection", uk: "❖ Колекція" },
    "ui.title_interpreters": { ru: "✧ Трактователи", en: "✧ Interpreters", uk: "✧ Тлумачі" },
    "ui.title_quests":       { ru: "🌾 Тропа Гуся", en: "🌾 Goose Trail", uk: "🌾 Стежка Гусеня" },
    "ui.title_stats":        { ru: "◇ Статистика", en: "◇ Stats", uk: "◇ Статистика" },
    "ui.day_hero_eyebrow":   { ru: "Сегодня", en: "Today", uk: "Сьогодні" },
    "ui.day_hero_title":     { ru: "Карта дня", en: "Card of the day", uk: "Карта дня" },
    "ui.day_hero_sub":       { ru: "Одна карта — совет на весь день", en: "One card — advice for the whole day", uk: "Одна карта — порада на весь день" },
    "ui.day_hero_cta":       { ru: "Разложить", en: "Draw", uk: "Розкласти" },
    "ui.title_settings":     { ru: "\u041d\u0430\u0441\u0442\u0440\u043e\u0439\u043a\u0438", en: "Settings", uk: "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f" },
    "ui.interp_head":        { ru: "\u0422\u0440\u0430\u043a\u0442\u043e\u0432\u043a\u0430", en: "Reading", uk: "\u0422\u043b\u0443\u043c\u0430\u0447\u0435\u043d\u043d\u044f" },
    "ui.ritual_status": {
      ru: [
        "\u0422\u0430\u0441\u0443\u044e \u043a\u043e\u043b\u043e\u0434\u0443\u2026",
        "\u0421\u043c\u043e\u0442\u0440\u044e, \u043a\u0430\u043a \u043a\u0430\u0440\u0442\u044b \u043b\u0435\u0433\u043b\u0438\u2026",
        "\u0421\u043a\u043b\u0430\u0434\u044b\u0432\u0430\u044e \u043e\u0442\u0432\u0435\u0442 \u2014 \u0432 \u044d\u0442\u043e\u0442 \u0440\u0430\u0437 \u0434\u043e\u043b\u044c\u0448\u0435 \u043e\u0431\u044b\u0447\u043d\u043e\u0433\u043e\u2026"
      ],
      en: [
        "Shuffling the deck\u2026",
        "Watching how the cards fell\u2026",
        "Putting the reading together \u2014 this one takes a little longer\u2026"
      ],
      uk: [
        "\u0422\u0430\u0441\u0443\u044e \u043a\u043e\u043b\u043e\u0434\u0443\u2026",
        "\u0414\u0438\u0432\u043b\u044e\u0441\u044f, \u044f\u043a \u043b\u044f\u0433\u043b\u0438 \u043a\u0430\u0440\u0442\u0438\u2026",
        "\u0417\u0431\u0438\u0440\u0430\u044e \u0432\u0456\u0434\u043f\u043e\u0432\u0456\u0434\u044c \u2014 \u0446\u044c\u043e\u0433\u043e \u0440\u0430\u0437\u0443 \u0434\u043e\u0432\u0448\u0435 \u0437\u0432\u0438\u0447\u0430\u0439\u043d\u043e\u0433\u043e\u2026"
      ]
    },
    "ui.theme":              { ru: "\u0422\u0435\u043c\u0430 \u043e\u0444\u043e\u0440\u043c\u043b\u0435\u043d\u0438\u044f", en: "Theme", uk: "\u0422\u0435\u043c\u0430 \u043e\u0444\u043e\u0440\u043c\u043b\u0435\u043d\u043d\u044f" },
    "ui.daily_reminder": {
      ru: "\u041a\u0430\u0440\u0442\u0430 \u0434\u043d\u044f \u2014 \u043d\u0430\u043f\u043e\u043c\u0438\u043d\u0430\u043d\u0438\u0435",
      en: "Card of the day \u2014 reminder",
      uk: "\u041a\u0430\u0440\u0442\u0430 \u0434\u043d\u044f \u2014 \u043d\u0430\u0433\u0430\u0434\u0443\u0432\u0430\u043d\u043d\u044f"
    },
    "ui.evening_q": {
      ru: "\u0412\u0435\u0447\u0435\u0440\u043d\u0438\u0439 \u0432\u043e\u043f\u0440\u043e\u0441 \u2014 \u00ab\u043a\u0430\u043a \u043f\u0440\u043e\u0448\u0451\u043b \u0434\u0435\u043d\u044c?\u00bb",
      en: "Evening check-in \u2014 \u201chow was your day?\u201d",
      uk: "\u0412\u0435\u0447\u0456\u0440\u043d\u0454 \u0437\u0430\u043f\u0438\u0442\u0430\u043d\u043d\u044f \u2014 \u00ab\u044f\u043a \u043c\u0438\u043d\u0443\u0432 \u0434\u0435\u043d\u044c?\u00bb"
    },
    "ui.weekly":       { ru: "\u0418\u0442\u043e\u0433 \u043d\u0435\u0434\u0435\u043b\u0438", en: "Weekly summary", uk: "\u041f\u0456\u0434\u0441\u0443\u043c\u043e\u043a \u0442\u0438\u0436\u043d\u044f" },
    "ui.subscription": { ru: "\u041f\u043e\u0434\u043f\u0438\u0441\u043a\u0430", en: "Subscription", uk: "\u041f\u0456\u0434\u043f\u0438\u0441\u043a\u0430" },
    "ui.save":         { ru: "\u0421\u043e\u0445\u0440\u0430\u043d\u0438\u0442\u044c", en: "Save", uk: "\u0417\u0431\u0435\u0440\u0435\u0433\u0442\u0438" },
    "ui.off":          { ru: "\u0412\u044b\u043a\u043b", en: "Off", uk: "\u0412\u0438\u043c\u043a" },
    "ui.tab_home":     { ru: "\u0413\u043b\u0430\u0432\u043d\u0430\u044f", en: "Home", uk: "\u0413\u043e\u043b\u043e\u0432\u043d\u0430" },
    "ui.tab_manual":   { ru: "\u0420\u0443\u0447\u043d\u043e\u0439", en: "Manual", uk: "\u0420\u0443\u0447\u043d\u0438\u0439" },
    "ui.tab_calendar": { ru: "\u041a\u0430\u043b\u0435\u043d\u0434\u0430\u0440\u044c", en: "Calendar", uk: "\u041a\u0430\u043b\u0435\u043d\u0434\u0430\u0440" },
    "ui.tab_history":  { ru: "\u0418\u0441\u0442\u043e\u0440\u0438\u044f", en: "History", uk: "\u0406\u0441\u0442\u043e\u0440\u0456\u044f" },
    "ui.tab_settings": { ru: "\u041d\u0430\u0441\u0442\u0440\u043e\u0439\u043a\u0438", en: "Settings", uk: "\u041d\u0430\u043b\u0430\u0448\u0442\u0443\u0432\u0430\u043d\u043d\u044f" },
    "ui.lang_saved": {
      ru: "\u042f\u0437\u044b\u043a \u0438\u0437\u043c\u0435\u043d\u0451\u043d",
      en: "Language changed",
      uk: "\u041c\u043e\u0432\u0443 \u0437\u043c\u0456\u043d\u0435\u043d\u043e"
    }
  };

  function langCode() {
    var code = (state.me && state.me.language) || LANG_FALLBACK;
    return LANG_META[code] ? code : LANG_FALLBACK;
  }

  function tr(key, code) {
    var row = UI_STRINGS[key];
    if (!row) return null;
    return row[code || langCode()] || row[LANG_FALLBACK] || null;
  }

  // Списки (массивы) переводов: вернуть массив строк или null.
  function trList(key, code) {
    var row = UI_STRINGS[key];
    if (!row) return null;
    return row[code || langCode()] || row[LANG_FALLBACK];
  }

  // Применяет язык ко всей разметке сразу: атрибуты data-i18n (текст),
  // data-i18n-ph (placeholder) и data-i18n-aria (aria-label).
  function applyLang(code) {
    var use = LANG_META[code] ? code : LANG_FALLBACK;
    try { document.documentElement.setAttribute("lang", use); } catch (e) {}
    var nodes = document.querySelectorAll("[data-i18n]");
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute("data-i18n");
      var val = tr(key, use);
      if (val !== null) nodes[i].textContent = val;
    }
    var phs = document.querySelectorAll("[data-i18n-ph]");
    for (var j = 0; j < phs.length; j++) {
      var pval = tr(phs[j].getAttribute("data-i18n-ph"), use);
      if (pval !== null) phs[j].setAttribute("placeholder", pval);
    }
    var arias = document.querySelectorAll("[data-i18n-aria]");
    for (var k = 0; k < arias.length; k++) {
      var aval = tr(arias[k].getAttribute("data-i18n-aria"), use);
      if (aval !== null) arias[k].setAttribute("aria-label", aval);
    }
    var cur = $("#lang-current");
    if (cur) cur.textContent = LANG_META[use].name;
  }

  function closeLangMenu() {
    var menu = $("#lang-menu");
    var toggle = $("#lang-toggle");
    if (menu) menu.hidden = true;
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  }

  function renderLangSelect() {
    var menu = $("#lang-menu");
    var toggle = $("#lang-toggle");
    if (!menu || !toggle) return;
    var current = langCode();
    var cur = $("#lang-current");
    if (cur) cur.textContent = LANG_META[current].name;

    menu.innerHTML = "";
    var codes = (state.me && state.me.languages)
      ? state.me.languages.map(function (l) { return l.code; })
      : ["ru", "en", "uk"];
    codes.forEach(function (code) {
      if (!LANG_META[code]) return;
      var btn = el("button", "lang-opt" + (code === current ? " active" : ""));
      btn.type = "button";
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", code === current ? "true" : "false");
      btn.appendChild(el("span", "lang-flag", LANG_META[code].flag));
      btn.appendChild(el("span", "lang-name", LANG_META[code].name));
      btn.appendChild(el("span", "lang-check", "\u2713"));
      btn.addEventListener("click", function () { pickLang(code); });
      menu.appendChild(btn);
    });

    if (!toggle._wired) {
      toggle._wired = true;
      toggle.addEventListener("click", function () {
        var open = menu.hidden;
        menu.hidden = !open;
        toggle.setAttribute("aria-expanded", open ? "true" : "false");
        haptic("light");
      });
      // Клик мимо — закрыть: иначе список висит поверх других настроек.
      document.addEventListener("click", function (ev) {
        var root = $("#lang-select");
        if (!root || menu.hidden) return;
        if (!root.contains(ev.target)) closeLangMenu();
      });
    }
  }

  function pickLang(code) {
    if (!LANG_META[code]) return;
    closeLangMenu();
    if (code === langCode()) return;
    // Оптимистично применяем сразу: ждать сетевой ответ ради смены
    // подписей — заметный лаг. При ошибке откатываемся назад.
    var prev = langCode();
    if (state.me) state.me.language = code;
    applyLang(code);
    renderLangSelect();
    apiFetch("/api/settings", { method: "POST", body: { language: code } })
      .then(function (res) {
        if (state.me) Object.assign(state.me, res);
        applyLang(langCode());
        renderLangSelect();
        toast(tr("ui.lang_saved"));
        haptic("light");
      })
      .catch(function (err) {
        if (state.me) state.me.language = prev;
        applyLang(prev);
        renderLangSelect();
        handleError(err);
      });
  }

  // ---- Settings ----
  function renderSettings() {
    if (!state.me) return;
    applyTheme(state.me.theme);
    tpickInit($("#daily-picker"), state.me.daily_time || "09:00");
    tpickInit($("#fb-picker"), state.me.feedback_time || "21:00");
    var tzh = $("#tz-hint");
    if (tzh) {
      tzh.textContent = "Время по твоему часовому поясу (" + tzLabel() + ")"
        + (state.me.daily_time ? "" : " · напоминание сейчас выключено");
    }
    var fbh = $("#fb-hint");
    var win = state.me.feedback_window;
    if (fbh && win) {
      fbh.textContent = "Приходит вечером. Допустимое окно: " + win.start + "–" + win.end + ".";
    }
    $("#weekly-toggle").checked = state.me.weekly_summary !== false;
    renderLangSelect();
    applyLang(langCode());
  }

  function saveSetting(body, note) {
    apiFetch("/api/settings", { method: "POST", body: body }).then(function (res) {
      if (state.me) Object.assign(state.me, res);
      if (note) toast(note);
      haptic("light");
    }).catch(handleError);
  }

  // ========================================================
  //  MANUAL MODE (ручной ввод карт)
  //  Без ритуала переворота — карты уже известны пользователю.
  // ========================================================
  var manualState = null;      // {type, meta, cards:[{id,reversed}|null], editing}
  var cardsCatalog = null;     // {suits:[...]} — кэш /api/cards
  var cardById = {};           // id -> {id,name,emoji,suit,number}
  var pickerFilter = "all";

  function setupManual() {
    $("#manual-build").hidden = true;
    $("#manual-spreads").hidden = false;
    if (state.catalog && state.catalog.length) renderManualSpreads();
    else apiFetch("/api/spreads").then(function (res) {
      state.catalog = res.spreads || [];
      state.catalogLabels = {};
      state.catalog.forEach(function (s) { state.catalogLabels[s.key] = s.label; });
      renderManualSpreads();
    }).catch(handleError);
  }

  function manualSpreadCard(s) {
    var btn = el("button", "spread-card");
    // SVG-метафора или глиф темы — как на главной
    btn.appendChild(fillIcon(el("div", "spread-ico"), s.key, spreadGlyph(s.key, s.emoji)));
    var body = el("div", "spread-body");
    body.appendChild(el("div", "spread-name", shortName(s)));
    body.appendChild(el("div", "spread-desc", spreadSub(s) || (s.label + " · " + s.n + cardWord(s.n))));
    btn.appendChild(body);
    btn.addEventListener("click", function () { selectManualSpread(s.key); });
    return btn;
  }

  function renderManualSpreads() {
    var wrap = $("#manual-spreads");
    wrap.innerHTML = "";
    var byGroup = {};
    state.catalog.forEach(function (s) { (byGroup[s.group] = byGroup[s.group] || []).push(s); });
    GROUP_ORDER.forEach(function (g) {
      var items = byGroup[g];
      if (!items || !items.length) return;
      wrap.appendChild(buildSpreadGroup(g, items, manualSpreadCard));
    });
    // Тот же счётчик/цена в шапках групп, что и на главной: ручной режим
    // тратит те же суточные лимиты, и прятать их тут было бы враньём.
    renderLimits(state.me && state.me.limits);
  }

  function selectManualSpread(key) {
    var s = state.catalog.filter(function (x) { return x.key === key; })[0];
    if (!s) return;
    haptic("light");
    manualState = { type: key, meta: s, cards: new Array(s.n).fill(null), editing: -1 };
    $("#manual-title").textContent = s.label;
    $("#manual-q").value = "";
    $("#manual-spreads").hidden = true;
    $("#manual-build").hidden = false;
    // Цена ручного расклада — тот же единый формат, что у шторки.
    var mp = $("#manual-price");
    if (mp) mp.textContent = drawPriceLabel(key);
    renderManualSlots();
  }

  function renderManualSlots() {
    var wrap = $("#manual-slots");
    wrap.innerHTML = "";
    var positions = manualState.meta.positions || [];
    manualState.cards.forEach(function (c, i) {
      var slot = el("div", "mslot");
      slot.appendChild(el("div", "mslot-pos", positions[i] || ("Карта " + (i + 1))));
      var row = el("div", "mslot-row");
      var pick = el("button", "mslot-pick" + (c ? " filled" : ""));
      if (c) {
        var base = cardById[c.id] || {};
        pick.appendChild(el("span", "mslot-emoji", base.emoji || "🃏"));
        pick.appendChild(el("span", "mslot-name", base.name || c.id));
      } else {
        pick.textContent = "+ выбрать карту";
      }
      pick.onclick = function () { openPicker(i); };
      row.appendChild(pick);
      var orient = el("button", "mslot-orient" + (c && c.reversed ? " rev" : ""));
      orient.textContent = c ? (c.reversed ? "⇅ перевёрнутая" : "↑ прямая") : "↑ прямая";
      orient.disabled = !c;
      if (c) orient.onclick = function () { manualState.cards[i].reversed = !manualState.cards[i].reversed; haptic("light"); renderManualSlots(); };
      row.appendChild(orient);
      slot.appendChild(row);
      wrap.appendChild(slot);
    });
    var filled = manualState.cards.every(function (c) { return !!c; });
    $("#manual-submit").disabled = !filled;
  }

  function ensureCards() {
    if (cardsCatalog) return Promise.resolve(cardsCatalog);
    return apiFetch("/api/cards").then(function (res) {
      cardsCatalog = res;
      (res.suits || []).forEach(function (su) {
        (su.cards || []).forEach(function (c) { cardById[c.id] = c; });
      });
      return res;
    });
  }

  function openPicker(idx) {
    manualState.editing = idx;
    overlay(true, "Загружаю карты…");
    ensureCards().then(function () {
      overlay(false);
      pickerFilter = "all";
      $("#picker-search").value = "";
      buildPickerSuits();
      renderPicker();
      $("#picker").hidden = false;
    }).catch(function (err) { overlay(false); handleError(err); });
  }

  function closePicker() { $("#picker").hidden = true; }

  function buildPickerSuits() {
    var wrap = $("#picker-suits");
    wrap.innerHTML = "";
    var all = el("button", "psuit" + (pickerFilter === "all" ? " active" : ""), "Все");
    all.onclick = function () { pickerFilter = "all"; buildPickerSuits(); renderPicker(); };
    wrap.appendChild(all);
    (cardsCatalog.suits || []).forEach(function (su) {
      var b = el("button", "psuit" + (pickerFilter === su.suit ? " active" : ""), su.label || su.suit);
      b.onclick = function () { pickerFilter = su.suit; buildPickerSuits(); renderPicker(); };
      wrap.appendChild(b);
    });
  }

  function renderPicker() {
    var grid = $("#picker-grid");
    grid.innerHTML = "";
    var q = ($("#picker-search").value || "").toLowerCase().trim();
    var used = {};
    manualState.cards.forEach(function (c, i) { if (c && i !== manualState.editing) used[c.id] = true; });
    var shown = 0;
    (cardsCatalog.suits || []).forEach(function (su) {
      if (pickerFilter !== "all" && su.suit !== pickerFilter) return;
      (su.cards || []).forEach(function (c) {
        if (q && (c.name || "").toLowerCase().indexOf(q) < 0) return;
        shown++;
        var b = el("button", "pcard" + (used[c.id] ? " used" : ""));
        b.appendChild(el("span", "pcard-emoji", c.emoji || "🃏"));
        b.appendChild(el("span", "pcard-name", c.name || c.id));
        if (used[c.id]) { b.disabled = true; b.title = "Уже выбрана"; }
        else b.onclick = function () { pickCard(c); };
        grid.appendChild(b);
      });
    });
    if (!shown) grid.appendChild(el("div", "empty-note", "Ничего не найдено."));
  }

  function pickCard(c) {
    cardById[c.id] = c;
    if (manualState.editing < 0) return;
    manualState.cards[manualState.editing] = { id: c.id, reversed: false };
    haptic("light");
    closePicker();
    renderManualSlots();
  }

  function submitManual() {
    if (!manualState) return;
    if (!manualState.cards.every(function (c) { return !!c; })) { toast("Выбери все карты расклада."); return; }
    var cards = manualState.cards.map(function (c) { return { id: c.id, reversed: !!c.reversed }; });
    var q = ($("#manual-q").value || "").trim() || null;
    overlay(true, "Читаю расклад…");
    apiFetch("/api/spread/manual", { method: "POST", body: { type: manualState.type, question: q, cards: cards } })
      .then(function (res) {
        overlay(false);
        state.current = {
          id: res.id, type: res.type, label: res.label || labelFor(res.type),
          question: res.question, cards: res.cards || [],
          revealed: {}, done: true, interpreting: false, interpretation: res.interpretation || ""
        };
        renderTable(state.current, { done: true });
        renderLimits(res.limits);
        updateStars(res.limits);
        showScreen("table");
        haptic("success");
      })
      .catch(function (err) {
        overlay(false);
        if (err.status === 429) {
          // Ручной режим не должен молча списывать зёрна: показываем честный
          // лимит, а оплату человек подтверждает сам через шторку покупки.
          haptic("error");
          var dd = err.detail || {};
          if (dd.product) {
            toast("Лимит исчерпан. Оплатить расклад за ⭐ " + (dd.price_stars || "") + "?", "warn");
            offerPurchase(dd, function () { submitManual(); });
          } else {
            toast("Лимит на сегодня исчерпан. Сброс в 00:00 UTC.", "warn");
          }
        }
        else if (err.status === 400) {
          var d = err.detail || {};
          if (d.error === "duplicate_cards") toast("Карты не должны повторяться.", "err");
          else if (d.error === "card_count") toast("Выбери все карты расклада.");
          else toast("Проверь выбранные карты.");
        } else handleError(err);
      });
  }

  // ========================================================
  //  CALENDAR (карты дня)
  // ========================================================
  var WEEKDAYS = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

  var calState = null;   // последний ответ /api/calendar — нужен листу награды

  function loadCalendar() {
    var seq = navSeq;
    var grid = $("#cal-grid");
    grid.innerHTML = "<div class='empty-note'>Загрузка…</div>";
    apiFetch("/api/calendar?days=35").then(function (res) {
      if (seq !== navSeq) return;
      calState = res;
      grid.innerHTML = "";
      renderUpcoming(res);
      var byDay = {};
      (res.days || []).forEach(function (d) { byDay[d.day] = d; });
      WEEKDAYS.forEach(function (w) { grid.appendChild(el("div", "cal-wd", w)); });
      var today = new Date(res.today + "T00:00:00Z");
      var days = [];
      for (var i = 34; i >= 0; i--) days.push(new Date(today.getTime() - i * 86400000));
      var firstWd = (days[0].getUTCDay() + 6) % 7; // Пн=0
      for (var b = 0; b < firstWd; b++) grid.appendChild(el("div", "cal-cell blank"));
      days.forEach(function (dt) {
        var key = dt.toISOString().slice(0, 10);
        var info = byDay[key];
        var cell = el("div", "cal-cell" + (info && info.card ? " has" : "") + (info && info.locked ? " locked" : "") + (info && info.verdict ? " v-" + info.verdict : ""));
        if (key === res.today) cell.classList.add("today");
        cell.appendChild(el("div", "cal-num", String(dt.getUTCDate())));
        if (info && info.card) {
          cell.appendChild(el("div", "cal-emoji", info.card.emoji || "🃏"));
          if (info.locked) cell.appendChild(el("div", "cal-lock", "🔒"));
          cell.title = (info.card.name || "") + (info.card.reversed ? " (перевёрнутая)" : "");
          if (info.spread_id) {
            cell.classList.add("clickable");
            onActivate(cell, (function (sid) { return function () { haptic("light"); openHistItem(sid); }; })(info.spread_id));
          }
        }
        var rw = (info && info.rewards) ? info.rewards : [];
        if (rw.length) {
          var free = rw.filter(function (r) { return r.claimable; }).length;
          var badge = el("div", "cal-gift" + (free ? " free" : " done"), free ? "🎁" : "✓");
          cell.appendChild(badge);
          cell.classList.add("clickable");
          // Награда важнее перехода в расклад: лист сам даёт ссылку на расклад.
          onActivate(cell, (function (k) { return function () { haptic("light"); openRewardSheet(k); }; })(key));
        }
        grid.appendChild(cell);
      });
    }).catch(handleError);
  }

  function renderUpcoming(res) {
    var box = $("#cal-upcoming");
    if (!box) return;
    var list = (res.rewards_active && res.upcoming) ? res.upcoming.slice(0, 3) : [];
    if (!list.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    box.innerHTML = "";
    box.appendChild(el("div", "cal-up-title", "Скоро"));
    list.forEach(function (u) {
      var row = el("div", "cal-up-row");
      row.appendChild(el("span", "cal-up-emoji", u.emoji || "✨"));
      row.appendChild(el("span", "cal-up-name", u.title || ""));
      row.appendChild(el("span", "cal-up-in", "через " + u.in_days + " " + dayWord(u.in_days)));
      box.appendChild(row);
    });
  }

  function dayWord(n) {
    var n100 = Math.abs(n) % 100, n1 = n100 % 10;
    if (n100 > 10 && n100 < 20) return "дней";
    if (n1 === 1) return "день";
    if (n1 > 1 && n1 < 5) return "дня";
    return "дней";
  }

  // ---- Лист награды ----
  function calDay(day) {
    if (!calState) return null;
    var found = null;
    (calState.days || []).forEach(function (d) { if (d.day === day) found = d; });
    return found;
  }

  function openRewardSheet(day) {
    var sheet = $("#reward-sheet");
    var body = $("#reward-body");
    var info = calDay(day);
    if (!sheet || !body || !info) return;
    body.innerHTML = "";
    body.appendChild(el("div", "sheet-title", day));
    if (info.card) {
      body.appendChild(el("div", "sheet-sub",
        (info.card.emoji || "🃏") + " " + (info.card.name || "")));
    }
    (info.rewards || []).forEach(function (r) {
      var row = el("div", "rw-row" + (r.claimed ? " claimed" : ""));
      row.appendChild(el("div", "rw-emoji", r.emoji || "🎁"));
      var txt = el("div", "rw-text");
      txt.appendChild(el("div", "rw-title", r.title || ""));
      txt.appendChild(el("div", "rw-desc", r.desc || ""));
      row.appendChild(txt);
      if (r.claimed) {
        row.appendChild(el("div", "rw-state", "Получено"));
      } else if (r.claimable) {
        var btn = el("button", "btn-mini", "Забрать");
        btn.onclick = function () { claimReward(day, r.key, btn); };
        row.appendChild(btn);
      } else {
        // Окно в CLAIM_GRACE_DAYS дней — чтобы награды не копились годами.
        row.appendChild(el("div", "rw-state", "Сгорело"));
      }
      body.appendChild(row);
    });
    if (info.spread_id) {
      var open = el("button", "btn-mini ghost", "Открыть расклад");
      open.onclick = function () { closeRewardSheet(); openHistItem(info.spread_id); };
      body.appendChild(open);
    }
    sheet.hidden = false;
  }

  function closeRewardSheet() {
    var sheet = $("#reward-sheet");
    if (sheet) sheet.hidden = true;
  }

  function claimReward(day, key, btn) {
    if (btn) { btn.disabled = true; btn.textContent = "…"; }
    apiFetch("/api/calendar/reward/claim", { method: "POST", body: { day: day, key: key } })
      .then(function (res) {
        haptic("success");
        if (res.kind === "coins") toast("+" + res.amount + " 🌾");
        else toast((res.emoji || "🎁") + " " + (res.title || "Награда твоя"));
        if (res.coins) renderCoins(res.coins);
        if (state.me && res.backs) state.me.backs = res.backs;
        closeRewardSheet();
        loadCalendar();
      })
      .catch(function (err) {
        if (btn) { btn.disabled = false; btn.textContent = "Забрать"; }
        if (err.status === 400) toast("За этот день уже поздно или нет карты дня.");
        else if (err.status === 409) { toast("Награда уже забрана."); loadCalendar(); }
        else handleError(err);
      });
  }

  // ---- Зёрна (coins) ----
  function coinWord(n, forms) {
    if (!forms) return "";
    n = Math.abs(n) % 100;
    var n1 = n % 10;
    if (n > 10 && n < 20) return forms.many;
    if (n1 > 1 && n1 < 5) return forms.few;
    if (n1 === 1) return forms.one;
    return forms.many;
  }

  function renderCoins(coins) {
    state.coins = coins || null;
    var pill = $("#coins-pill");
    var qb = $("#quests-banner");
    // Валюта и задания — РАЗНЫЕ флаги. Пилюля и баннер видны при
    // COINS_ACTIVE=1, даже если Тропа Гуся закрыта: баланс и оплата
    // зёрнами должны работать всегда.
    var coinsOn = !!(coins && coins.active);
    var questsOn = !!(coins && coins.quests_active);
    if (pill) pill.hidden = !coinsOn || !coins;
    if (qb) qb.hidden = !coinsOn;
    // Куда ведёт тап: задания открыты — туда, закрыты — в справку о зёрнах.
    if (qb) qb.setAttribute("data-nav", questsOn ? "quests" : "coins-help");
    if (pill) pill.setAttribute("data-nav", questsOn ? "quests" : "coins-help");
    if (coins) {
      $("#coins-balance").textContent = String(coins.balance || 0);
      var sub = $("#quests-banner-sub");
      if (sub) {
        var bal = coins.balance || 0;
        if (bal > 0) {
          sub.textContent = "У тебя " + bal + " " + (coinWord(bal, coins.forms) || "зёрен") + " · ими можно оплатить расклад";
        } else if (questsOn) {
          sub.textContent = "Выполняй задания — получай зёрна";
        } else {
          // Честно: за утреннюю карту зёрен нет, только за фидбэк и календарь.
          sub.textContent = "Зёрна за вечерний фидбэк и календарь наград";
        }
      }
    }
  }

  // ---- Справка о зёрнах (когда «Тропа Гуся» закрыта) ----
  // Тап по 🌾 не должен вести в пустую заглушку: показываем баланс,
  // откуда берутся зёрна и прайс раскладов. Никакого курса «5 🌾 = 1 ⭐»:
  // в интерфейсе это две независимые шкалы.
  var PRICE_TITLES = {
    spread_one: "Одна карта",
    spread_three: "Три карты",
    spread_cross4: "Крест (4)",
    spread_cross5: "Крест (5)"
  };

  function fillPriceChips(container, pricesMap) {
    if (!container) return;
    container.innerHTML = "";
    var p = pricesMap || {};
    Object.keys(PRICE_TITLES).forEach(function (k) {
      if (!p[k]) return;
      var chip = el("div", "qprice");
      chip.appendChild(el("span", "qprice-name", PRICE_TITLES[k]));
      chip.appendChild(el("span", "qprice-cost", "🌾 " + p[k]));
      container.appendChild(chip);
    });
  }

  function renderCoinsHelp() {
    var coins = state.coins || (state.me && state.me.coins) || {};
    var forms = coins.forms || {};
    var bal = coins.balance || 0;
    var balEl = $("#coins-help-balance"); if (balEl) balEl.textContent = String(bal);
    var wordEl = $("#coins-help-word"); if (wordEl) wordEl.textContent = coinWord(bal, forms) || "зёрен";
    fillPriceChips($("#coins-help-prices"), coins.prices || {});
  }

  // ---- Тропа Гуся (quests) ----
  function loadQuests() {
    var seq = navSeq;
    var list = $("#quests-list");
    if (list) list.innerHTML = "<div class='empty-note'>Загружаю задания…</div>";
    apiFetch("/api/quests").then(function (res) {
      if (seq !== navSeq) return;
      renderQuests(res);
    }).catch(function (err) {
      if (list) list.innerHTML = "<div class='empty-note'>Не удалось загрузить задания.</div>";
      handleError(err);
    });
  }

  function renderQuests(res) {
    var coins = res.coins || {};
    renderCoins(coins);
    var forms = coins.forms || {};
    var bal = coins.balance || 0;
    var balEl = $("#quests-balance"); if (balEl) balEl.textContent = String(bal);
    var wordEl = $("#quests-balance-word"); if (wordEl) wordEl.textContent = coinWord(bal, forms) || "зёрен";

    var prices = $("#quests-prices");
    if (prices) {
      fillPriceChips(prices, coins.prices || {});
    }

    var list = $("#quests-list");
    if (!list) return;
    list.innerHTML = "";
    var quests = res.quests || [];
    if (!res.active || !quests.length) {
      // Экран не должен выглядеть пустым: объясняем, что идёт подготовка,
      // и не отправляем человека в тупик с надписью «заданий нет».
      var note = res.active
        ? "Заданий пока нет. Загляни позже 🌱"
        : "Тропа Гуся скоро откроется: задания и зёрна уже готовятся. Заходи позже 🌱";
      list.innerHTML = "<div class='empty-note'>" + note + "</div>";
      if (prices) prices.hidden = !res.active;
      var head = $(".quests-coins-head");
      if (head) head.hidden = !res.active;
      return;
    }
    if (prices) prices.hidden = false;
    var head2 = $(".quests-coins-head");
    if (head2) head2.hidden = false;
    var delay = res.claim_delay_sec || 15;
    quests.forEach(function (q) { list.appendChild(questCard(q, delay)); });
  }

  function questCard(q, delay) {
    var card = el("div", "quest-card");
    if (q.done) card.classList.add("done");
    if (q.kind === "temporary") card.classList.add("temp");

    var head = el("div", "quest-head");
    head.appendChild(el("span", "quest-emoji", q.emoji || "🌾"));
    var tw = el("div", "quest-title-wrap");
    tw.appendChild(el("div", "quest-title", q.title || ""));
    if (q.desc) tw.appendChild(el("div", "quest-desc", q.desc));
    head.appendChild(tw);
    head.appendChild(el("div", "quest-reward", "🌾 " + (q.reward || 0)));
    card.appendChild(head);

    var foot = el("div", "quest-foot");
    if (q.freq === "daily") foot.appendChild(el("span", "quest-tag", "Каждый день"));
    if (q.kind === "temporary") foot.appendChild(el("span", "quest-tag temp", "Временное"));
    if (foot.childNodes.length) card.appendChild(foot);

    var btn = el("button", "quest-btn");
    if (q.done) {
      btn.textContent = q.freq === "daily" ? "✓ Сегодня получено" : "✓ Получено";
      btn.disabled = true;
      card.appendChild(btn);
      return card;
    }
    if (q.needs_code) {
      // Видео с кодовым словом: факт просмотра на YouTube проверить невозможно,
      // поэтому спрашиваем слово из середины видео. Код сверяется НА СЕРВЕРЕ.
      var codeWrap = el("div", "quest-code-wrap");
      var input = el("input", "quest-code-input");
      input.type = "text";
      input.maxLength = 64;
      input.placeholder = "Кодовое слово из видео";
      var wait = q.min_wait_sec || delay;
      if (q.status === "started") {
        codeWrap.appendChild(input);
        card.appendChild(codeWrap);
        btn.textContent = "Проверить и забрать 🌾 " + (q.reward || 0);
        btn.onclick = function () { claimQuest(q, btn, input.value); };
      } else {
        btn.textContent = "Открыть видео";
        btn.onclick = function () {
          if (q.url) { try { (TG && TG.openLink) ? TG.openLink(q.url) : window.open(q.url, "_blank"); } catch (e) {} }
          codeWrap.appendChild(input);
          card.appendChild(codeWrap);
          startQuest(q, btn, wait, function () {
            btn.textContent = "Проверить и забрать 🌾 " + (q.reward || 0);
            btn.onclick = function () { claimQuest(q, btn, input.value); };
          });
        };
      }
    } else if (q.verify === "trust") {
      btn.textContent = "Забрать 🌾 " + (q.reward || 0);
      btn.onclick = function () { claimQuest(q, btn); };
    } else {
      btn.textContent = q.status === "started" ? ("Забрать 🌾 " + (q.reward || 0)) : "Открыть";
      btn.onclick = function () {
        if (btn.dataset.ready === "1" || q.status === "started") { claimQuest(q, btn); return; }
        if (q.url) { try { (TG && TG.openLink) ? TG.openLink(q.url) : window.open(q.url, "_blank"); } catch (e) {} }
        startQuest(q, btn, delay);
      };
    }
    card.appendChild(btn);
    return card;
  }

  function startQuest(q, btn, delay, onReady) {
    apiFetch("/api/quests/start", { method: "POST", body: { id: q.id } }).catch(function () {});
    var left = delay;
    btn.disabled = true;
    btn.textContent = "Подожди " + left + "с…";
    // Интервал в реестре экрана: при уходе со страницы заданий showScreen()
    // очистит его — перестанет тикать и мутировать отсоединённую от DOM кнопку.
    var timer = trackTimer(setInterval(function () {
      left -= 1;
      if (left <= 0) {
        clearInterval(timer);
        untrackTimer(timer);
        btn.disabled = false;
        btn.dataset.ready = "1";
        btn.textContent = "Забрать 🌾 " + (q.reward || 0);
        if (onReady) onReady();
      } else { btn.textContent = "Подожди " + left + "с…"; }
    }, 1000));
  }

  function claimQuest(q, btn, code) {
    var payload = { id: q.id };
    if (code) payload.code = String(code).slice(0, 64);
    btn.disabled = true;
    apiFetch("/api/quests/claim", { method: "POST", body: payload }).then(function (res) {
      haptic("success");
      if (res.reward) toast("+" + res.reward + " 🌾");
      if (res.coins) renderCoins(res.coins);
      loadQuests();
    }).catch(function (err) {
      btn.disabled = false;
      var d = err && err.detail;
      if (err && err.status === 425 && d && d.error === "too_soon") {
        toast("Ещё чуть-чуть — подожди " + (d.wait_sec || 1) + "с.");
      } else if (err && err.status === 425 && d && d.error === "not_subscribed") {
        toast("Не вижу подписки. Подпишись и нажми снова.", "err");
      } else if (err && err.status === 503 && d && d.error === "verification_unavailable") {
        toast("Не смог проверить подписку — это на нашей стороне. Попробуй позже.", "err");
      } else if (err && err.status === 503 && d && d.error === "quest_not_configured") {
        toast("Задание пока не настроено. Загляни позже.", "err");
      } else if (err && err.status === 400 && d && d.error === "wrong_code") {
        toast("Кодовое слово не совпало. Оно звучит в середине видео.", "err");
      } else if (err && err.status === 429 && d && d.error === "too_many_attempts") {
        toast("Слишком много попыток. Попробуй через час.", "err");
      } else if (err && err.status === 409) {
        toast("Уже получено."); loadQuests();
      } else { handleError(err); }
    });
  }

  // ---- Оплата зёрнами (redeem) ----
  function payWithCoins(action, onDone) {
    overlay(true, "Оплачиваю зёрнами…");
    apiFetch("/api/coins/redeem", { method: "POST", body: { action: action } }).then(function (res) {
      overlay(false);
      haptic("success");
      if (res.coins) renderCoins(res.coins);
      // Кредит уже куплен — обновляем лимиты, иначе карточка продолжит
      // показывать «0» и шторка предложит платить второй раз.
      if (res.limits) {
        if (state.me) state.me.limits = res.limits;
        renderLimits(res.limits);
        updateStars(res.limits);
      }
      toast("Оплачено 🌾 " + (res.spent || ""));
      if (onDone) onDone();
    }).catch(function (err) {
      overlay(false);
      if (err && err.status === 402) { toast("Не хватает зёрен. Загляни на Тропу Гуся 🌾", "warn"); }
      else { handleError(err); }
    });
  }

  // Автосписание зёрен при 429 УБРАНО намеренно: валюта не должна уходить
  // без явного подтверждения. Оплату человек выбирает в шторке вопроса.

  // ---- Админ: общая статистика ----
  function loadAdminStats() {
    var seq = navSeq;
    var body = $("#admin-body");
    if (body) body.innerHTML = "<div class='empty-note'>Загружаю…</div>";
    apiFetch("/api/admin/global-stats").then(function (res) {
      if (seq !== navSeq) return;
      renderAdminStats(res);
    }).catch(function (err) {
      if (body) body.innerHTML = "<div class='empty-note'>Нет доступа или ошибка.</div>";
      handleError(err);
    });
  }

  function renderAdminStats(res) {
    var body = $("#admin-body");
    if (!body) return;
    body.innerHTML = "";
    var fb = res.feedback || {};
    var wallet = res.wallet || {};

    // ── Верхние цифры ────────────────────────────────────────────────
    var top = el("div", "adm-kpis");
    function kpi(icon, label, val) {
      var c = el("div", "adm-kpi");
      c.appendChild(el("div", "adm-kpi-ico", icon));
      c.appendChild(el("div", "adm-kpi-val", String(val)));
      c.appendChild(el("div", "adm-kpi-lbl", label));
      return c;
    }
    top.appendChild(kpi("👥", "Пользователи", res.users || 0));
    top.appendChild(kpi("🃏", "Расклады", res.spreads || 0));
    top.appendChild(kpi("🌾", "Зёрна в обороте", wallet.balance || 0));
    top.appendChild(kpi("🎁", "Welcome выдан", wallet.welcome_grants || 0));
    body.appendChild(top);

    // ── Удержание: 5+ дней активности ───────────────────────────────
    var ret = res.retention || {};
    var rbox = el("div", "adm-card");
    rbox.appendChild(el("div", "adm-h", "🔥 Активные пользователи · " + (ret.window_days || 5) + " дн."));
    var rrow = el("div", "adm-wallet");
    rrow.appendChild(wstat("Активные", ret.active_users || 0));
    rrow.appendChild(wstat("Ядро 5+", ret.core_5plus || 0, "in"));
    rrow.appendChild(wstat("3–4 дня", ret.returning_3_4 || 0));
    rbox.appendChild(rrow);
    var hist = ret.histogram || [];
    if (hist.length) {
      var hmax = 1;
      hist.forEach(function (h) { if ((h.users || 0) > hmax) hmax = h.users; });
      var hlist = el("div", "adm-reasons");
      hist.forEach(function (h) {
        var row = el("div", "adm-reason");
        row.appendChild(el("span", "adm-reason-name", h.days + " дн."));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill");
        fill.style.width = Math.round(100 * (h.users || 0) / hmax) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-reason-val", String(h.users || 0)));
        hlist.appendChild(row);
      });
      rbox.appendChild(hlist);
    } else {
      rbox.appendChild(el("div", "adm-empty", "Пока нет данных об активности."));
    }
    body.appendChild(rbox);

    // ── Кошелёк ─────────────────────────────────────────────────────
    var wbox = el("div", "adm-card");
    wbox.appendChild(el("div", "adm-h", "🌾 Экономика зёрен"));
    var wrow = el("div", "adm-wallet");
    function wstat(label, val, cls) {
      var c = el("div", "adm-wstat" + (cls ? " " + cls : ""));
      c.appendChild(el("div", "adm-wstat-val", String(val)));
      c.appendChild(el("div", "adm-wstat-lbl", label));
      return c;
    }
    wrow.appendChild(wstat("Начислено", "+" + (wallet.earned || 0), "in"));
    wrow.appendChild(wstat("Потрачено", "−" + (wallet.spent || 0), "out"));
    wrow.appendChild(wstat("Балансы", wallet.balance || 0));
    wbox.appendChild(wrow);
    var reasons = wallet.by_reason || [];
    if (reasons.length) {
      wbox.appendChild(el("div", "adm-sub", "Откуда приходят зёрна"));
      var rlist = el("div", "adm-reasons");
      var maxReason = reasons[0].amount || 1;
      reasons.forEach(function (r) {
        var row = el("div", "adm-reason");
        row.appendChild(el("span", "adm-reason-name", ADMIN_REASON_NAMES[r.reason] || r.reason));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill");
        fill.style.width = Math.round(100 * r.amount / maxReason) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-reason-val", String(r.amount)));
        rlist.appendChild(row);
      });
      wbox.appendChild(rlist);
    }
    // Куда зёрна уходят: разбивка списаний по причине.
    var spending = res.coin_spending || [];
    if (spending.length) {
      wbox.appendChild(el("div", "adm-sub", "Куда уходят зёрна"));
      var slist = el("div", "adm-reasons");
      var maxSpend = spending[0].amount || 1;
      spending.forEach(function (r) {
        var row = el("div", "adm-reason");
        row.appendChild(el("span", "adm-reason-name", ADMIN_REASON_NAMES[r.reason] || r.reason));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill bad");
        fill.style.width = Math.round(100 * r.amount / maxSpend) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-reason-val", "−" + r.amount + " · " + r.ops + "×"));
        slist.appendChild(row);
      });
      wbox.appendChild(slist);
    }
    // Что чаще покупают за зёрна (по типу расклада).
    var actions = res.coin_actions || [];
    if (actions.length) {
      wbox.appendChild(el("div", "adm-sub", "Покупки за зёрна по раскладам"));
      var alist = el("div", "adm-reasons");
      var maxAct = actions[0].amount || 1;
      actions.forEach(function (r) {
        var row = el("div", "adm-reason");
        row.appendChild(el("span", "adm-reason-name", ADMIN_SPREAD_NAMES[r.ref] || r.ref));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill");
        fill.style.width = Math.round(100 * r.amount / maxAct) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-reason-val", r.amount + " · " + r.ops + "×"));
        alist.appendChild(row);
      });
      wbox.appendChild(alist);
    }
    body.appendChild(wbox);

    // ── Продажи за Telegram Stars ───────────────────────────────────
    var pay = res.payments || {};
    var payBox = el("div", "adm-card");
    payBox.appendChild(el("div", "adm-h", "⭐ Продажи за Stars"));
    var prow = el("div", "adm-wallet");
    prow.appendChild(wstat("Выручка", "★" + (pay.total_stars || 0), "in"));
    prow.appendChild(wstat("Платежей", pay.total_count || 0));
    prow.appendChild(wstat("Плательщиков", pay.payers || 0));
    payBox.appendChild(prow);
    var byProd = pay.by_product || [];
    if (byProd.length) {
      var plist = el("div", "adm-reasons");
      var maxStars = (byProd[0] && byProd[0].stars) || 1;
      byProd.forEach(function (p) {
        var row = el("div", "adm-reason");
        var label = ADMIN_PRODUCT_NAMES[p.kind] || p.kind || p.product;
        row.appendChild(el("span", "adm-reason-name", label));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill ok");
        fill.style.width = Math.round(100 * (p.stars || 0) / maxStars) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-reason-val", "★" + (p.stars || 0) + " · " + (p.count || 0) + "×"));
        plist.appendChild(row);
      });
      payBox.appendChild(plist);
    } else {
      payBox.appendChild(el("div", "adm-empty", "Платежей за Stars пока не было."));
    }
    var statuses = pay.by_status || {};
    var q = (statuses.quarantined || 0) + (statuses.anomaly || 0);
    if (q) {
      payBox.appendChild(el("div", "adm-empty", "⚠ На ручном разборе: " + q + " (quarantined/anomaly)"));
    }
    if (pay.test_count) {
      payBox.appendChild(el("div", "adm-empty",
        "🧪 Тестовых оплат: " + pay.test_count + " (★" + (pay.test_stars || 0) + ") — не входят в выручку"));
    }
    body.appendChild(payBox);


    // ── Совпадения карты дня ────────────────────────────────────────
    var fbBox = el("div", "adm-card");
    fbBox.appendChild(el("div", "adm-h", "🎴 Карта дня — совпадения"));
    if (!fb.total) {
      fbBox.appendChild(el("div", "adm-empty", "Пока нет ответов."));
    } else {
      var bars = el("div", "adm-bars");
      [["Совпало", fb.pct_match || 0, "ok"], ["Частично", fb.pct_partial || 0, "mid"], ["Не похоже", fb.pct_miss || 0, "bad"]].forEach(function (r) {
        var row = el("div", "adm-bar-row");
        row.appendChild(el("span", "adm-bar-lbl", r[0]));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill " + r[2]);
        fill.style.width = r[1] + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-bar-pct", r[1] + "%"));
        bars.appendChild(row);
      });
      fbBox.appendChild(bars);
    }
    body.appendChild(fbBox);

    // ── Топ карт ────────────────────────────────────────────────────
    var cards = (res.cards && res.cards.top) || [];
    if (cards.length) {
      var cbox = el("div", "adm-card");
      cbox.appendChild(el("div", "adm-h", "✨ Частые карты дня"));
      var maxCard = (cards[0] && cards[0].count) || 1;
      cards.forEach(function (c) {
        var row = el("div", "adm-card-row");
        row.appendChild(el("span", "adm-card-name", (c.emoji || "🃏") + " " + (c.name || c.id || "")));
        var track = el("div", "adm-track");
        var fill = el("div", "adm-fill");
        fill.style.width = Math.round(100 * (c.count || 0) / maxCard) + "%";
        track.appendChild(fill);
        row.appendChild(track);
        row.appendChild(el("span", "adm-card-cnt", "×" + (c.count || 0)));
        cbox.appendChild(row);
      });
      body.appendChild(cbox);
    }
  }

  var ADMIN_REASON_NAMES = {
    welcome: "Welcome-пакет",
    calendar_reward: "Календарь",
    calendar: "Календарь",
    feedback: "Вечерний фидбэк",
    milestone: "Вехи",
    quest: "Задания",
    admin: "Ручной подарок",
    reward: "Ручной подарок",
    refund: "Возврат",
    redeem: "Покупка расклада",
    deep: "Глубокий разбор",
    chat: "Диалог",
    weekly: "Итог недели",
    deck: "Колода",
    interpreter: "Трактователь",
    spend: "Списание",
  };

  var ADMIN_SPREAD_NAMES = {
    spread_one: "Одна карта",
    spread_three: "Три карты",
    spread_cross4: "Крест 4",
    spread_cross5: "Крест 5",
    spread_single: "Карта дня",
  };

  var ADMIN_PRODUCT_NAMES = {
    premium_sub: "Подписка Premium",
    extra: "Доп. расклад",
    deep: "Глубокий разбор",
    chat: "Диалог",
    deck: "Колода",
    interpreter: "Трактователь",
    weekly: "Итог недели",
  };

  // ---- Utils ----
  function fmtDate(s) {
    if (!s) return "";
    var d = new Date(s.indexOf("T") >= 0 ? s : s.replace(" ", "T") + "Z");
    if (isNaN(d)) return s;
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  }

  function handleError(err) {
    // Уход с экрана обрывает летящие fetch — это штатная отмена, а не сбой.
    if (err && err.name === "AbortError") return;
    console.error(err);
    // Потеря сети (fetch кидает TypeError) — не то же, что ответ сервера 500:
    // повтор имеет смысл только в первом случае, и человеку важно понять разницу.
    var offline = (err && err.name === "TypeError") ||
                  (typeof navigator !== "undefined" && navigator.onLine === false);
    if (offline) toast("Нет соединения. Проверь сеть и попробуй снова.", "err");
    else if (err && err.status === 401) toast("Не удалось подтвердить вход. Открой мини-приложение через Telegram.", "err");
    else toast("Что-то пошло не так. Попробуй ещё раз.", "err");
  }

  // ---- Bind ----
  function bind() {
    $all("[data-nav]").forEach(function (b) {
      var go = function () { navigate(b.getAttribute("data-nav")); };
      // #admin-badge — <span>, ему нужны роль и клавиатура; остальные уже кнопки.
      if (b.tagName === "BUTTON") b.addEventListener("click", go);
      else onActivate(b, go);
    });
    $all(".theme-opt").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = b.getAttribute("data-theme-opt");
        haptic("selection");
        applyTheme(t);
        if (state.me) state.me.theme = t;
        saveSetting({ theme: t }, "Тема обновлена.");
      });
    });
    // Hero «Карта дня» — главный вход к ежедневному раскладу.
    var dayHero = $("#day-hero");
    if (dayHero) dayHero.addEventListener("click", function () {
      haptic("medium");
      openQuestionSheet("single");
    });
    // Premium: тап по шапке разворачивает/сворачивает; прокрутка вверх
    // закрывает открытую карточку (см. watchPremiumScroll).
    var pToggle = $("#premium-toggle");
    if (pToggle) pToggle.addEventListener("click", togglePremium);
    watchPremiumScroll();
    // Лист-шторка вопроса перед раскладом
    var qsGo = $("#q-sheet-go");
    if (qsGo) qsGo.addEventListener("click", confirmQuestionSheet);
    var qsStars = $("#q-sheet-stars");
    if (qsStars) qsStars.addEventListener("click", confirmQuestionSheetStars);
    var qsClose = $("#q-sheet-close");
    if (qsClose) qsClose.addEventListener("click", closeQuestionSheet);
    var qsBg = $("#q-sheet");
    if (qsBg) qsBg.addEventListener("click", function (e) { if (e.target === qsBg) closeQuestionSheet(); });
    var dsClose = $("#deep-sheet-close");
    if (dsClose) dsClose.addEventListener("click", closeDeepSheet);
    var dsBg = $("#deep-sheet");
    if (dsBg) dsBg.addEventListener("click", function (e) { if (e.target === dsBg) closeDeepSheet(); });
    var qsInput = $("#q-sheet-input");
    if (qsInput) qsInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) confirmQuestionSheet();
    });

    $("#chat-back").addEventListener("click", function () { showScreen("table"); });
    $("#chat-form").addEventListener("submit", sendChat);
    var deepBtn = $("#deep-btn");
    if (deepBtn) deepBtn.addEventListener("click", loadDeep);
    var scBtn = $("#spread-chat-btn");
    if (scBtn) scBtn.addEventListener("click", openSpreadChat);
    initStardust();

    // Ручной режим + модалка выбора карт
    var mReset = $("#manual-reset");
    if (mReset) mReset.addEventListener("click", function () { setupManual(); });
    var mSubmit = $("#manual-submit");
    if (mSubmit) mSubmit.addEventListener("click", submitManual);
    var mq = $("#manual-q");
    if (mq) mq.addEventListener("input", function () {
      mq.style.height = "auto"; mq.style.height = Math.min(mq.scrollHeight, 120) + "px";
    });
    var pClose = $("#picker-close");
    if (pClose) pClose.addEventListener("click", closePicker);
    var cvClose = $("#cardview-close");
    if (cvClose) cvClose.addEventListener("click", closeCardView);
    var cvBg = $("#cardview");
    if (cvBg) cvBg.addEventListener("click", function (e) { if (e.target === cvBg) closeCardView(); });
    var pSearch = $("#picker-search");
    if (pSearch) pSearch.addEventListener("input", function () { renderPicker(); });
    var pickerBg = $("#picker");
    if (pickerBg) pickerBg.addEventListener("click", function (e) { if (e.target === pickerBg) closePicker(); });
    $("#daily-save").addEventListener("click", function () {
      var v = tpickValue($("#daily-picker"));
      if (!v) { toast("Укажи время."); return; }
      saveSetting({ daily_time: v }, "Напоминание в " + v + ".");
    });
    $("#daily-off").addEventListener("click", function () {
      saveSetting({ daily_time: null }, "Напоминание выключено.");
    });
    var fbSave = $("#fb-save");
    if (fbSave) fbSave.addEventListener("click", function () {
      var v = tpickValue($("#fb-picker"));
      if (!v) return;
      saveSetting({ feedback_time: v }, "Вечерний вопрос в " + v + ".");
    });
    var rClose = $("#reward-close");
    if (rClose) rClose.addEventListener("click", closeRewardSheet);
    var rBg = $("#reward-sheet");
    if (rBg) rBg.addEventListener("click", function (e) { if (e.target === rBg) closeRewardSheet(); });
    $("#weekly-toggle").addEventListener("change", function (e) {
      saveSetting({ weekly_summary: e.target.checked }, null);
    });
  }

  // ---- Boot ----
  function boot() {
    if (TG) { try { TG.ready(); TG.expand(); } catch (e) {} }
    // Открыто вне Telegram (просто браузер, без initData): любой запрос к API
    // получит 401, а home останется пустым скелетом с вечным «Загружаю…».
    // Показываем честный экран-заглушку вместо молчаливого провала.
    //
    // Исключение — localhost: там подставляем пустой TG-стаб, чтобы верстку
    // можно было смотреть обычным браузером против локального API в DEV_MODE.
    // Это безопасно за пределами машины разработчика: боевой API подпись
    // всё равно не примет и ответит 401.
    if (!TG || !TG.initData) {
      var host = (window.location && window.location.hostname) || "";
      if (host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "") {
        var stub = {
          initData: "dev-preview=1",
          ready: function () {},
          expand: function () {},
          HapticFeedback: {
            impactOccurred: function (k) { try { console.log("[haptic] impact:", k); } catch (e) {} },
            notificationOccurred: function (k) { try { console.log("[haptic] notification:", k); } catch (e) {} },
            selectionChanged: function () { try { console.log("[haptic] selection"); } catch (e) {} }
          }
        };
        window.Telegram = window.Telegram || {};
        window.Telegram.WebApp = stub;
        TG = stub;
      } else {
        bind();
        showScreen("noauth");
        return;
      }
    }
    if (!API) { toast("API не настроен (js/config.js).", "err"); }
    bind();
    showScreen("home");
    loadMe();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
