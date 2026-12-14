/* i18n.js — единый словарь и рантайм перевода для MiniApp.
 *
 * Зачем отдельный файл, а не строки внутри app.js:
 *   • app.js рендерит интерфейс из JS: подписи каталога, шторок, тостов,
 *     календаря, «Тропы Гуся» и т.д. Одного data-i18n в HTML НЕ хватает —
 *     он переводит только статичную разметку;
 *   • словарь должен быть один: и для статики (data-i18n), и для динамики;
 *   • фоллбэк на русский обязателен: недопереведённая строка не должна
 *     оставлять пустоту.
 *
 * Публичный API (window.TAROT_I18N):
 *   t(key, lang, vars?)   — строка по ключу с подстановкой {var};
 *   list(key, lang)       — массив (для многошаговых статусов);
 *   has(key)              — есть ли ключ;
 *   plural(lang, n, forms)- выбор формы для счётных слов;
 *   locale(lang)          — BCP-47 для toLocaleDateString/TimeString.
 */
(function () {
  "use strict";

  var FALLBACK = "ru";
  var LANGS = ["ru", "en", "uk"];

  // key → { ru, en, uk }. Русский дублирует текст интерфейса намеренно:
  // без JS приложение остаётся читаемым, а не пустым.
  var S = {
    // ── Общее ──
    "loading": { ru: "Загрузка…", en: "Loading…", uk: "Завантаження…" },
    "error.generic": {
      ru: "Что-то пошло не так. Попробуй ещё раз.",
      en: "Something went wrong. Try again.",
      uk: "Щось пішло не так. Спробуй ще раз."
    },
    "error.offline": {
      ru: "Нет соединения. Проверь сеть и попробуй снова.",
      en: "No connection. Check your network and try again.",
      uk: "Немає з'єднання. Перевір мережу й спробуй знову."
    },
    "error.auth": {
      ru: "Не удалось подтвердить вход. Открой мини-приложение через Telegram.",
      en: "Couldn't confirm your sign-in. Open the mini-app through Telegram.",
      uk: "Не вдалося підтвердити вхід. Відкрий міні-додаток через Telegram."
    },
    "api.unconfigured": {
      ru: "API не настроен (js/config.js).",
      en: "API is not configured (js/config.js).",
      uk: "API не налаштовано (js/config.js)."
    },

    // ── Загрузки/пустые ──
    "load.spreads_fail": {
      ru: "Не удалось загрузить расклады.",
      en: "Couldn't load the spreads.",
      uk: "Не вдалося завантажити розклади."
    },
    "load.readers": {
      ru: "Загружаю трактователей…",
      en: "Loading interpreters…",
      uk: "Завантажую тлумачів…"
    },
    "load.readers_fail": {
      ru: "Не удалось загрузить трактователей.",
      en: "Couldn't load the interpreters.",
      uk: "Не вдалося завантажити тлумачів."
    },
    "load.quests": {
      ru: "Загружаю задания…",
      en: "Loading quests…",
      uk: "Завантажую завдання…"
    },
    "load.quests_fail": {
      ru: "Не удалось загрузить задания.",
      en: "Couldn't load the quests.",
      uk: "Не вдалося завантажити завдання."
    },
    "load.cards": {
      ru: "Загружаю карты:",
      en: "Loading cards:",
      uk: "Завантажую карти:"
    },
    "load.coins_help": {
      ru: "Загружаю зёрна:",
      en: "Loading grains:",
      uk: "Завантажую зернятка:"
    },
    "load.decks": {
      ru: "Загружаю:",
      en: "Loading:",
      uk: "Завантажую:"
    },
    "load.history": {
      ru: "Загружаю:",
      en: "Loading:",
      uk: "Завантажую:"
    },
    "load.collection": {
      ru: "Загрузка…",
      en: "Loading…",
      uk: "Завантаження…"
    },
    "empty.spreads": {
      ru: "Пока нет раскладов.<br>Загляни чуть позже.",
      en: "No spreads yet.<br>Check back a little later.",
      uk: "Поки немає розкладів.<br>Зазирни трохи згодом."
    },
    "collection.empty": {
      ru: "Загрузка…",
      en: "Loading…",
      uk: "Завантаження…"
    },

    // ── Трактователи ──
    "reader.fallback_name": { ru: "Таролог", en: "Reader", uk: "Таролог" },
    "reader.state_base": { ru: "базовый", en: "basic", uk: "базовий" },
    "reader.state_owned": { ru: "в коллекции", en: "owned", uk: "у колекції" },
    "reader.action_selected": { ru: "✓ Выбран", en: "✓ Selected", uk: "✓ Обрано" },
    "reader.action_select": { ru: "Выбрать", en: "Select", uk: "Обрати" },
    "reader.action_premium": {
      ru: "Включить в Premium",
      en: "Include in Premium",
      uk: "Долучити до Premium"
    },
    "reader.action_buy": { ru: "Купить · {stars} {n}", en: "Buy · {stars} {n}", uk: "Купити · {stars} {n}" },
    "reader.badge_base": { ru: "Базовый", en: "Basic", uk: "Базовий" },
    "reader.badge_owned": { ru: "Куплен", en: "Owned", uk: "Придбаний" },
    "reader.premium_hint": {
      ru: "Premium активен — выбери здесь одного платного трактователя, он будет работать, пока жива подписка. Остальные покупаются навсегда.",
      en: "Premium is active — pick one paid interpreter here; it works while the subscription lasts. The others are bought permanently.",
      uk: "Premium активний — обери тут одного платного тлумача, він працюватиме, поки жива підписка. Решту купують назавжди."
    },
    "reader.toast_selected": {
      ru: "Трактователь выбран",
      en: "Interpreter selected",
      uk: "Тлумача обрано"
    },
    "reader.overlay": { ru: "Минутку…", en: "One moment…", uk: "Хвилинку…" },

    // ── Оплата ──
    "pay.preparing": { ru: "Готовлю оплату…", en: "Preparing payment…", uk: "Готую оплату…" },
    "pay.invoice_fail": {
      ru: "Не удалось создать счёт. Попробуй позже.",
      en: "Couldn't create the invoice. Try later.",
      uk: "Не вдалося створити рахунок. Спробуй пізніше."
    },
    "pay.paid": { ru: "Оплата прошла", en: "Payment complete", uk: "Оплату пройдено" },
    "pay.crediting": { ru: "Зачисляю…", en: "Crediting…", uk: "Зараховую…" },
    "pay.pending": {
      ru: "Оплата прошла. Расклад появится через несколько секунд — обнови экран.",
      en: "Payment complete. The spread will appear in a few seconds — refresh the screen.",
      uk: "Оплату пройдено. Розклад з'явиться за кілька секунд — онови екран."
    },
    "pay.failed": { ru: "Оплата не удалась.", en: "Payment failed.", uk: "Оплата не вдалася." },
    "pay.cancelled": { ru: "Оплата отменена.", en: "Payment cancelled.", uk: "Оплату скасовано." },

    // ── Premium ──
    "premium.limits_line": {
      ru: "все расклады, до {ddl} разборов и до {cdl} диалогов в день (до {cturns} ходов в каждом)",
      en: "all spreads, up to {ddl} deep readings and {cdl} chats a day (up to {cturns} turns each)",
      uk: "усі розклади, до {ddl} розборів і до {cdl} діалогів на день (до {cturns} ходів у кожному)"
    },
    "premium.sub_active": {
      ru: "Подписка активна: {line}, итог недели — без ограничений.",
      en: "Subscription active: {line}, weekly summary — unlimited.",
      uk: "Підписка активна: {line}, підсумок тижня — без обмежень."
    },
    "premium.sub_free": {
      ru: "Premium: {line}.",
      en: "Premium: {line}.",
      uk: "Premium: {line}."
    },
    "premium.subline_active": {
      ru: "Активна · расклады, разборы и диалоги",
      en: "Active · spreads, readings and chats",
      uk: "Активна · розклади, розбори й діалоги"
    },
    "premium.subline_free": {
      ru: "Расклады, разборы и диалоги с лимитом",
      en: "Spreads, readings and chats with a limit",
      uk: "Розклади, розбори й діалоги з лімітом"
    },
    "premium.until": { ru: "Активна до {date}", en: "Active until {date}", uk: "Активна до {date}" },
    "premium.foot": {
      ru: "Оформляется здесь, оплата — звёздами Telegram, автопродление раз в {days} дней. Отменить можно в любой момент. В подписку входит один платный трактователь на выбор — выбери его в «Трактователях».",
      en: "Set up here, paid with Telegram Stars, renews every {days} days. Cancel anytime. One paid interpreter of your choice is included — pick it under “Interpreters”.",
      uk: "Оформлюється тут, оплата — зірками Telegram, автопродовження раз на {days} днів. Скасувати можна будь-коли. У підписку входить один платний тлумач на вибір — обери його в «Тлумачах»."
    },
    "premium.cta_active": { ru: "✓ Premium активен", en: "✓ Premium active", uk: "✓ Premium активний" },
    "premium.cta_buy": {
      ru: "Оформить · {stars} {price} / {days} дн.",
      en: "Subscribe · {stars} {price} / {days} d",
      uk: "Оформити · {stars} {price} / {days} дн."
    },

    // ── Цены/лимиты ──
    "price.free": { ru: "бесплатно", en: "free", uk: "безкоштовно" },
    "price.coins": { ru: "за {n} {grains}", en: "for {n} {grains}", uk: "за {n} {grains}" },
    "price.stars": { ru: "за {n} {stars}", en: "for {n} {stars}", uk: "за {n} {stars}" },
    "limits.unlimited": { ru: "∞ раскладов", en: "∞ spreads", uk: "∞ розкладів" },
    "limits.count": { ru: "{n} раскл.", en: "{n} spreads", uk: "{n} розкл." },
    "decks.in_collection": {
      ru: "В коллекции {n} {word}",
      en: "{n} {word} in the collection",
      uk: "У колекції {n} {word}"
    },
    "group.from": { ru: "от", en: "from", uk: "від" },

    // ── Неоткрытые расклады ──
    "pending.compact": { ru: "Неоткрытый расклад", en: "Unopened spread", uk: "Незакритий розклад" },
    "pending.group": { ru: "Ждут открытия", en: "Waiting to open", uk: "Чекають відкриття" },
    "pending.open": { ru: "Открыть", en: "Open", uk: "Відкрити" },
    "pending.cards_hint": { ru: "Открыть карты", en: "Open the cards", uk: "Відкрити карти" },
    "pending.note": {
      ru: "Карты уже выпали — открой их, чтобы получить трактовку.",
      en: "The cards are already drawn — open them to get the reading.",
      uk: "Карти вже випали — відкрий їх, щоб отримати тлумачення."
    },
    "pending.overlay": { ru: "Открываю расклад…", en: "Opening the spread…", uk: "Відкриваю розклад…" },
    "pending.opening": { ru: "Открываю расклад:", en: "Opening the spread:", uk: "Відкриваю розклад:" },
    "pending.title_fallback": { ru: "Расклад", en: "Spread", uk: "Розклад" },

    // ── Время ──
    "time.just_now": { ru: "только что", en: "just now", uk: "щойно" },
    "time.hours_ago": { ru: "{n} ч назад", en: "{n} h ago", uk: "{n} год тому" },

    // ── Звание ──
    "rank.degree": { ru: "Степень {roman}", en: "Degree {roman}", uk: "Ступінь {roman}" },
    "rank.max": { ru: "{n} карт · вершина пути", en: "{n} cards · the summit", uk: "{n} карт · вершина шляху" },
    "rank.progress": {
      ru: "{n} карт · ещё {next} до степени {roman}",
      en: "{n} cards · {next} more to degree {roman}",
      uk: "{n} карт · ще {next} до ступеня {roman}"
    },

    // ── Названия раскладов (витрина) ──
    "group.daily": { ru: "На день", en: "For the day", uk: "На день" },
    "group.triple": { ru: "Три карты", en: "Three cards", uk: "Три карти" },
    "group.cross": { ru: "Кресты", en: "Crosses", uk: "Хрести" },
    "group.celtic": { ru: "Кельтский крест", en: "Celtic Cross", uk: "Кельтський хрест" },
    "home.hero_sub": {
      ru: "Выбери расклад — и задай вопрос, если хочешь",
      en: "Pick a spread — and ask a question if you like",
      uk: "Обери розклад — і постав запитання, якщо хочеш"
    },
    "home.loading_spreads": {
      ru: "Загружаю расклады…",
      en: "Loading spreads…",
      uk: "Завантажую розклади…"
    },
    "home.week_title": { ru: "Моя неделя", en: "My week", uk: "Мій тиждень" },
    "home.week_desc": { ru: "Дней: 0/5", en: "Days: 0/5", uk: "Днів: 0/5" },
    "home.deck_label": { ru: "Колода", en: "Deck", uk: "Колода" },
    "home.deck_sub": {
      ru: "В коллекции 2 колоды",
      en: "2 decks in the collection",
      uk: "У колекції 2 колоди"
    },
    "home.readers_label": { ru: "Трактователь", en: "Interpreter", uk: "Тлумач" },
    "home.quests_title": { ru: "Тропа Гуся", en: "Goose Trail", uk: "Стежка Гуся" },
    "home.quests_sub": {
      ru: "Зёрна за календарь и вечерний фидбэк",
      en: "Grains for the calendar and evening feedback",
      uk: "Зернятка за календар і вечірній фідбек"
    },
    "home.seo_title": { ru: "Таро — расклады", en: "Tarot — spreads", uk: "Таро — розклади" },
    "seo.title": { ru: "Таро · Мистика", en: "Tarot · Mystic", uk: "Таро · Містика" },
    "manual.sub": {
      ru: "Выбери расклад, затем укажи карты, которые выпали у тебя вживую.",
      en: "Pick a spread, then enter the cards that came up for you in real life.",
      uk: "Обери розклад, потім вкажи карти, які випали в тебе насправді."
    },
    "calendar.sub": {
      ru: "Карты дня за последние недели. Замок — зафиксированная, остальные — авто или крайний расклад дня.",
      en: "Cards of the day over recent weeks. A lock — locked, the rest are automatic or the day's latest spread.",
      uk: "Карти дня за останні тижні. Замок — зафіксована, решта — авто або крайній розклад дня."
    },
    "calendar.legend": {
      ru: "Нажми на день с картой, чтобы открыть тот расклад. Подарок — награда за день. Без карты дня день закрывает последний расклад.",
      en: "Tap a day with a card to open that spread. A gift — a reward for the day. Without a card of the day, the latest spread closes the day.",
      uk: "Торкни день із картою, щоб відкрити той розклад. Подарунок — нагорода за день. Без карти дня день закриває останній розклад."
    },
    "decks.sub": {
      ru: "Выбери стиль карт. Новые колоды будут появляться здесь.",
      en: "Pick a card style. New decks will appear here.",
      uk: "Обери стиль карт. Нові колоди з'являтимуться тут."
    },
    "decks.backs_title": { ru: "Рубашка карт", en: "Card back", uk: "Сорочка карт" },
    "decks.backs_sub": {
      ru: "Оборот карт в раскладах. Лунный ключ открывается на 20-й день календарика.",
      en: "The card back in spreads. The Moon Key unlocks on day 20 of the calendar.",
      uk: "Зворот карт у розкладах. Місячний ключ відкривається на 20-й день календаря."
    },
    "collection.sub": {
      ru: "Открыто {n} — карты, которые тебе выпадали.",
      en: "Opened {n} — the cards that came up for you.",
      uk: "Відкрито {n} — карти, які тобі випадали."
    },
    "collection.opened_prefix": { ru: "Открыто", en: "Opened", uk: "Відкрито" },
    "collection.opened_suffix": {
      ru: "— карты, которые тебе выпадали.",
      en: "— the cards that came up for you.",
      uk: "— карти, які тобі випадали."
    },
    "readers.sub": {
      ru: "Каждый — свой характер и стиль трактовки. Нажми на карточку — прочтёшь описание.",
      en: "Each has its own character and reading style. Tap a card to read the description.",
      uk: "Кожен — свій характер і стиль тлумачення. Торкни картку — прочитаєш опис."
    },
    "quests.sub": {
      ru: "Зёрна — внутренняя валюта: их нельзя купить, только заработать на заданиях, вечернем фидбэке и в календаре наград. Тратятся они на расклады — цены смотрите на главной.",
      en: "Grains are the in-game currency: you can't buy them, only earn them from quests, evening feedback and calendar rewards. You spend them on spreads — see prices on the home screen.",
      uk: "Зернятка — внутрішня валюта: їх не можна купити, лише заробити на завданнях, вечірньому фідбеку й у календарі нагород. Витрачаються вони на розклади — ціни дивіться на головній."
    },
    "coins.help_title": { ru: "Зёрна", en: "Grains", uk: "Зернятка" },
    "spread.one.name": { ru: "Одна карта", en: "Single Card", uk: "Одна карта" },
    "spread.one.sub": {
      ru: "Один прямой вопрос · {n}{word}",
      en: "One direct question · {n} {word}",
      uk: "Одне пряме запитання · {n} {word}"
    },
    "spread.three.name": { ru: "Линия времени", en: "Timeline", uk: "Лінія часу" },
    "spread.three.sub": {
      ru: "Прошлое, настоящее и грядущее",
      en: "Past, present and what's coming",
      uk: "Минуле, теперішнє й прийдешнє"
    },
    "spread.three_sit.name": { ru: "Ситуация и совет", en: "Situation and advice", uk: "Ситуація й порада" },
    "spread.three_sit.sub": {
      ru: "Что происходит и как поступить",
      en: "What's happening and how to act",
      uk: "Що відбувається і як діяти"
    },
    "spread.three_mind.name": { ru: "Разум и чувства", en: "Mind and feelings", uk: "Розум і почуття" },
    "spread.three_mind.sub": {
      ru: "Мысли, чувства и поступки",
      en: "Thoughts, feelings and actions",
      uk: "Думки, почуття й вчинки"
    },
    "spread.three_cause.name": { ru: "Причина и следствие", en: "Cause and effect", uk: "Причина й наслідок" },
    "spread.three_cause.sub": {
      ru: "Откуда это и к чему ведёт",
      en: "Where it came from and where it leads",
      uk: "Звідки це і до чого веде"
    },
    "spread.cross4.name": { ru: "Крест · 4", en: "Cross · 4", uk: "Хрест · 4" },
    "spread.cross4.sub": {
      ru: "Что помогает, что мешает, итог",
      en: "What helps, what hinders, the outcome",
      uk: "Що допомагає, що заважає, підсумок"
    },
    "spread.cross5.name": { ru: "Крест · 5", en: "Cross · 5", uk: "Хрест · 5" },
    "spread.cross5.sub": {
      ru: "Ситуация во времени и факторы",
      en: "The situation in time and its factors",
      uk: "Ситуація в часі та чинники"
    },
    "spread.celtic.name": { ru: "Кельтский крест", en: "Celtic Cross", uk: "Кельтський хрест" },
    "spread.celtic.sub": {
      ru: "Глубокий разбор пути · {n}{word}",
      en: "A deep reading of the path · {n} {word}",
      uk: "Глибокий розбір шляху · {n} {word}"
    },
    "spread.single.short": { ru: "Карта дня", en: "Card of the Day", uk: "Карта дня" },
    "spread.one.short": { ru: "Одна карта", en: "Single Card", uk: "Одна карта" },
    "spread.triple.short": { ru: "Три карты", en: "Three cards", uk: "Три карти" },
    "spread.cross4.short": { ru: "Крест · 4", en: "Cross · 4", uk: "Хрест · 4" },
    "spread.cross5.short": { ru: "Крест · 5", en: "Cross · 5", uk: "Хрест · 5" },
    "spread.celtic.short": { ru: "Кельтский крест", en: "Celtic Cross", uk: "Кельтський хрест" },
    "spread.rank_locked": {
      ru: "Откроется с ранга «{title}»",
      en: "Unlocks at rank “{title}”",
      uk: "Відкриється з рангу «{title}»"
    },
    "spread.rank_locked_toast": {
      ru: "Кельтский крест откроется с ранга «{title}»",
      en: "The Celtic Cross unlocks at rank “{title}”",
      uk: "Кельтський хрест відкриється з рангу «{title}»"
    },

    // ── Вопрос-шторка ──
    "noauth.title": {
      ru: "Это мини-приложение открывается внутри Telegram.",
      en: "This mini-app opens inside Telegram.",
      uk: "Цей міні-додаток відкривається всередині Telegram."
    },
    "noauth.sub": {
      ru: "Запусти бота и нажми «Открыть приложение».",
      en: "Start the bot and tap “Open the app”.",
      uk: "Запусти бота й торкни «Відкрити додаток»."
    },
    "qsheet.fallback": { ru: "Расклад", en: "Spread", uk: "Розклад" },
    "qsheet.hint": {
      ru: "Задай вопрос (по желанию) — трактовка его учтёт. Или просто разложи.",
      en: "Ask a question (optional) — the reading will take it into account. Or just draw.",
      uk: "Постав запитання (за бажанням) — тлумачення його врахує. Або просто розклади."
    },
    "qsheet.placeholder": {
      ru: "О чём спросить карты?",
      en: "What to ask the cards?",
      uk: "Про що запитати карти?"
    },
    "qsheet.draw": { ru: "Разложить", en: "Draw", uk: "Розкласти" },
    "table.hint": {
      ru: "Нажми на каждую карту, чтобы открыть её",
      en: "Tap each card to reveal it",
      uk: "Торкни кожну карту, щоб відкрити її"
    },
    "table.chat_hint": {
      ru: "Нажми на карту, чтобы поговорить с ней",
      en: "Tap a card to talk to it",
      uk: "Торкни карту, щоб поговорити з нею"
    },
    "deep.cta": { ru: "Расширенная трактовка", en: "Extended reading", uk: "Розширене тлумачення" },
    "chat.discuss_spread": {
      ru: "Обсудить расклад",
      en: "Discuss the spread",
      uk: "Обговорити розклад"
    },
    "chat.card_default": { ru: "Карта", en: "Card", uk: "Карта" },
    "picker.title": { ru: "Выбери карты", en: "Choose cards", uk: "Обери карти" },
    "picker.search": { ru: "Найти карту:", en: "Find a card:", uk: "Знайти карту:" },
    "premium.title": { ru: "Аркан Premium", en: "Arcane Premium", uk: "Аркан Premium" },
    "common.close": { ru: "Закрыть", en: "Close", uk: "Закрити" },
    "qsheet.free": { ru: "бесплатно", en: "free", uk: "безкоштовно" },
    "qsheet.done_today": { ru: "на сегодня всё", en: "done for today", uk: "на сьогодні все" },
    "qsheet.limit_note": {
      ru: "Лимит на сегодня исчерпан. Возвращайся завтра.",
      en: "Today's limit is used up. Come back tomorrow.",
      uk: "Ліміт на сьогодні вичерпано. Повертайся завтра."
    },
    "qsheet.or_stars": { ru: "или оплатить {n} {stars}", en: "or pay {n} {stars}", uk: "або сплатити {n} {stars}" },
    "qsheet.missing": { ru: "не хватает {n} {grains}", en: "{n} {grains} short", uk: "бракує {n} {grains}" },
    "toast.limit_pick_pay": {
      ru: "Лимит исчерпан — выбери оплату выше.",
      en: "Limit reached — choose a payment option above.",
      uk: "Ліміт вичерпано — обери оплату вище."
    },
    "toast.limit_reset": {
      ru: "Лимит на сегодня исчерпан. Сброс в 00:00 UTC.",
      en: "Today's limit is used up. Resets at 00:00 UTC.",
      uk: "Ліміт на сьогодні вичерпано. Скидання о 00:00 UTC."
    },
    "toast.spread_unavailable": {
      ru: "Этот расклад сейчас недоступен.",
      en: "This spread is currently unavailable.",
      uk: "Цей розклад зараз недоступний."
    },
    "overlay.shuffle": { ru: "Тасую колоду…", en: "Shuffling the deck…", uk: "Тасую колоду…" },

    // ── Стол ──
    "orient.upright": { ru: "↑ прямая", en: "↑ upright", uk: "↑ пряма" },
    "orient.reversed": { ru: "⇅ перевёрнутая", en: "⇅ reversed", uk: "⇅ перевернута" },
    "interp.error": {
      ru: "Не удалось получить трактовку. Попробуй ещё раз.",
      en: "Couldn't get the reading. Try again.",
      uk: "Не вдалося отримати тлумачення. Спробуй ще раз."
    },
    "interp.retry": { ru: "Повторить", en: "Retry", uk: "Повторити" },
    "interp.timeout": {
      ru: "Разбор ещё считается — загляни в раздел через пару минут.",
      en: "The reading is still being prepared — check back in a couple of minutes.",
      uk: "Розбір ще рахується — зазирни в розділ за кілька хвилин."
    },

    // ── Глубокий разбор ──
    "deep.reading": { ru: "Читаю глубже…", en: "Reading deeper…", uk: "Читаю глибше…" },
    "deep.sheet_title": { ru: "Глубокий разбор", en: "Deep reading", uk: "Глибокий розбір" },
    "deep.sheet_sub_limit": {
      ru: "Дневной лимит разборов по подписке исчерпан — этот можно открыть отдельно.",
      en: "Your daily subscription limit for deep readings is used up — this one can be opened separately.",
      uk: "Денний ліміт розборів за підпискою вичерпано — цей можна відкрити окремо."
    },
    "deep.sheet_sub": {
      ru: "Расширенный анализ: связи карт, слепые зоны и проверяемые шаги.",
      en: "An extended analysis: card links, blind spots and checkable steps.",
      uk: "Розширений аналіз: зв'язки карт, сліпі зони й перевірювані кроки."
    },
    "deep.main_label": { ru: "Глубокий разбор", en: "Deep reading", uk: "Глибокий розбір" },
    "deep.overlay": { ru: "Открываю разбор:", en: "Opening the reading:", uk: "Відкриваю розбір:" },
    "toast.coin_fail": { ru: "Не хватает зёрен", en: "Not enough grains", uk: "Бракує зерняток" },
    "toast.deep_stars": {
      ru: "Глубокий разбор за {stars} {n}",
      en: "Deep reading for {stars} {n}",
      uk: "Глибокий розбір за {stars} {n}"
    },

    // ── Диалог ──
    "chat.overlay": { ru: "Открываю диалог:", en: "Opening the chat:", uk: "Відкриваю діалог:" },
    "chat.title_chat": { ru: "Диалог", en: "Chat", uk: "Діалог" },
    "chat.card_name": { ru: "Карта", en: "Card", uk: "Карта" },
    "chat.whole_spread": { ru: "Весь расклад", en: "The whole spread", uk: "Увесь розклад" },
    "chat.spread_fallback": { ru: "Расклад", en: "Spread", uk: "Розклад" },
    "chat.placeholder_whole": { ru: "Спроси о раскладе…", en: "Ask about the spread…", uk: "Запитай про розклад…" },
    "chat.placeholder_card": { ru: "Спроси карту…", en: "Ask the card…", uk: "Запитай карту…" },
    "chat.greeting_whole": {
      ru: "Я внимательно прочитал твой расклад. Давай поговорим о том, что в нём есть.",
      en: "I've read your spread carefully. Let's talk about what's in it.",
      uk: "Я уважно прочитав твій розклад. Поговорімо про те, що в ньому є."
    },
    "chat.greeting_card": {
      ru: "Я — {name}. Спроси меня о том, что тебя волнует.",
      en: "I am {name}. Ask me what's on your mind.",
      uk: "Я — {name}. Запитай мене про те, що тебе хвилює."
    },
    "chat.title_from_server": { ru: "Разговор", en: "Chat", uk: "Розмова" },
    "chat.price_line_card": {
      ru: "{turns} вопросов · этот диалог",
      en: "{turns} questions · this chat",
      uk: "{turns} запитань · цей діалог"
    },
    "chat.price_line_spread": {
      ru: "{turns} вопросов · этот расклад",
      en: "{turns} questions · this spread",
      uk: "{turns} запитань · цей розклад"
    },
    "chat.cta": { ru: "Обсудить", en: "Discuss", uk: "Обговорити" },
    "chat.or_stars": { ru: "или оплатить {n} {stars}", en: "or pay {n} {stars}", uk: "або сплатити {n} {stars}" },
    "chat.missing": { ru: "не хватает {n} {grains}", en: "{n} {grains} short", uk: "бракує {n} {grains}" },
    "chat.turns_admin": { ru: "Ходы не ограничены", en: "Turns are unlimited", uk: "Ходи не обмежені" },
    "chat.turns_left": {
      ru: "Осталось вопросов: {left} из {max}",
      en: "Questions left: {left} of {max}",
      uk: "Залишилось запитань: {left} з {max}"
    },
    "chat.limit_note": {
      ru: "Лимит вопросов по этому раскладу исчерпан. Открой следующий расклад.",
      en: "The question limit for this spread is used up. Open the next spread.",
      uk: "Ліміт запитань за цим розкладом вичерпано. Відкрий наступний розклад."
    },
    "chat.turns_spent": { ru: "Лимит вопросов", en: "Question limit", uk: "Ліміт запитань" },
    "chat.limit_warn": {
      ru: "Достигнут лимит вопросов по этому раскладу.",
      en: "You've reached the question limit for this spread.",
      uk: "Досягнуто ліміт запитань за цим розкладом."
    },

    // ── Колоды ──
    "decks.soon": { ru: "Скоро", en: "Soon", uk: "Скоро" },
    "decks.selected": { ru: "✓ Выбрана", en: "✓ Selected", uk: "✓ Обрана" },
    "decks.buy": { ru: "Купить", en: "Buy", uk: "Купити" },
    "toast.deck_select": { ru: "Выбери колоду:", en: "Choose a deck:", uk: "Обери колоду:" },
    "toast.deck_selected": { ru: "Колода выбрана.", en: "Deck selected.", uk: "Колоду обрано." },
    "toast.deck_locked": { ru: "На эту колоду нужна покупка.", en: "This deck needs to be purchased.", uk: "Цю колоду потрібно придбати." },
    "toast.back_locked": { ru: "Эта рубашка ещё закрыта.", en: "This card back is still locked.", uk: "Ця сорочка ще закрита." },
    "decks.back_status": {
      ru: "Ещё {n} {word} календарика",
      en: "{n} {word} of the calendar to go",
      uk: "Ще {n} {word} календаря"
    },

    // ── История/коллекция ──
    "history.pending": { ru: "Не открыт", en: "Not opened", uk: "Не відкрито" },
    "history.empty": {
      ru: "Пока нет раскладов.<br>Загляни чуть позже.",
      en: "No spreads yet.<br>Check back a little later.",
      uk: "Поки немає розкладів.<br>Зазирни трохи згодом."
    },
    "collection.seen_meta": { ru: "выпадала ×{n}", en: "drawn ×{n}", uk: "випадала ×{n}" },
    "collection.meta_number": { ru: "№ {n}", en: "№ {n}", uk: "№ {n}" },
    "calendar.reversed_suffix": { ru: " (перевёрнутая)", en: " (reversed)", uk: " (перевернута)" },

    // ── Неделя ──
    "week.ready": {
      ru: "Итог недели готов · {label}",
      en: "Weekly summary ready · {label}",
      uk: "Підсумок тижня готовий · {label}"
    },
    "week.waiting": {
      ru: "{label} · {n}/7 · итог ждёт",
      en: "{label} · {n}/7 · summary waiting",
      uk: "{label} · {n}/7 · підсумок чекає"
    },
    "week.days": { ru: "Дней с картой: {n}/{goal}", en: "Days with a card: {n}/{goal}", uk: "Днів із картою: {n}/{goal}" },
    "week.get_free": { ru: "Получить итог", en: "Get the summary", uk: "Отримати підсумок" },
    "week.get_coins": {
      ru: "за {coins} {grains} · баланс {bal} {grainsBal}",
      en: "for {coins} {grains} · balance {bal} {grainsBal}",
      uk: "за {coins} {grains} · баланс {bal} {grainsBal}"
    },
    "week.get_stars": { ru: "за {n} {stars}", en: "for {n} {stars}", uk: "за {n} {stars}" },
    "week.or_stars": { ru: "или оплатить {n} {stars}", en: "or pay {n} {stars}", uk: "або сплатити {n} {stars}" },
    "week.missing": {
      ru: "не хватает {n} {grains} — можно оплатить звёздами",
      en: "{n} {grains} short — you can pay with Stars",
      uk: "бракує {n} {grains} — можна сплатити зірками"
    },
    "week.bought_once": {
      ru: "Итог выдаётся один раз в неделю и не перетрактовывается.",
      en: "The summary is issued once a week and is not re-interpreted.",
      uk: "Підсумок видають раз на тиждень і не перетлумачують."
    },
    "week.current_week": { ru: "Эта неделя", en: "This week", uk: "Цей тиждень" },
    "week.deadline": { ru: "Доступно {deadline}.", en: "Available {deadline}.", uk: "Доступно {deadline}." },
    "week.in_premium": { ru: "Входит в Premium.", en: "Included in Premium.", uk: "Входить у Premium." },
    "week.free_left": {
      ru: "Бесплатных итогов осталось: {n}.",
      en: "Free summaries left: {n}.",
      uk: "Безкоштовних підсумків залишилось: {n}."
    },
    "week.open": { ru: "Доступ уже открыт.", en: "Access is already open.", uk: "Доступ уже відкрито." },
    "week.already_received": { ru: "Итог недели уже получен.", en: "The weekly summary was already received.", uk: "Підсумок тижня вже отримано." },
    "week.overlay_claim": { ru: "Получаю итог недели:", en: "Claiming the weekly summary:", uk: "Отримую підсумок тижня:" },
    "week.overlay_open": { ru: "Открываю итог недели…", en: "Opening the weekly summary…", uk: "Відкриваю підсумок тижня…" },
    "week.coin_fail": { ru: "Не хватает зёрен: нужно {n} {grains}.", en: "Not enough grains: you need {n} {grains}.", uk: "Бракує зерняток: потрібно {n} {grains}." },
    "week.window_closed": { ru: "Окно итога уже закрыто — смотри текущую неделю.", en: "The summary window is closed — see the current week.", uk: "Вікно підсумку вже закрито — дивись поточний тиждень." },
    "week.already_claimed": { ru: "Итог уже получен за эту неделю.", en: "The summary for this week is already claimed.", uk: "Підсумок за цей тиждень уже отримано." },
    "week.too_few": { ru: "За эту неделю не хватает дней для итога.", en: "There aren't enough days this week for a summary.", uk: "За цей тиждень бракує днів для підсумку." },
    "week.not_enough_stars": { ru: "Не хватает звёзд для покупки.", en: "Not enough Stars to buy.", uk: "Бракує зірок для купівлі." },
    "week.login_again": { ru: "Попробуй войти снова.", en: "Try signing in again.", uk: "Спробуй увійти знову." },
    "week.try_later": { ru: "Попробуй позже.", en: "Try later.", uk: "Спробуй пізніше." },
    "week.session_error": { ru: "Сбой сессии. Войди снова.", en: "Session error. Sign in again.", uk: "Збій сесії. Увійди знову." },
    "week.previous_short": {
      ru: "На прошлой неделе ({label}) было {n}/7 карт — для итога нужно минимум {min}.",
      en: "Last week ({label}) had {n}/7 cards — a summary needs at least {min}.",
      uk: "Минулого тижня ({label}) було {n}/7 карт — для підсумку потрібно щонайменше {min}."
    },
    "week.progress_value": {
      ru: "{n} из {goal}",
      en: "{n} of {goal}",
      uk: "{n} з {goal}"
    },
    "week.progress_min": { ru: "минимум {n}", en: "min {n}", uk: "мінімум {n}" },
    "week.progress_goal": { ru: "цель {n}", en: "goal {n}", uk: "ціль {n}" },
    "week.progress_done": {
      ru: "Порог набран — итог откроется в понедельник",
      en: "Threshold reached — the summary opens on Monday",
      uk: "Поріг зібрано — підсумок відкриється в понеділок"
    },
    "week.hint": {
      ru: "Для итога недели нужно минимум {min} карт, лучше {goal}. Не затягивай с открытием — итог недели долго не ждёт.",
      en: "A weekly summary needs at least {min} cards — {goal} is better. Don't put off opening it: the weekly summary won't wait long.",
      uk: "Для підсумку тижня потрібно щонайменше {min} карт, краще {goal}. Не зволікай із відкриттям — підсумок тижня довго не чекає."
    },

    // ── Ручной режим ──
    "manual.slot": { ru: "Карта {n}", en: "Card {n}", uk: "Карта {n}" },
    "manual.pick": { ru: "+ Выбрать карту", en: "+ Choose a card", uk: "+ Обрати карту" },
    "manual.orient.upright": { ru: "↑ прямая", en: "↑ upright", uk: "↑ пряма" },
    "manual.orient.reversed": { ru: "⇅ перевёрнутая", en: "⇅ reversed", uk: "⇅ перевернута" },
    "manual.overlay_cards": { ru: "Загружаю карты:", en: "Loading cards:", uk: "Завантажую карти:" },
    "manual.all": { ru: "Все", en: "All", uk: "Усі" },
    "manual.used": { ru: "Уже выбрана", en: "Already chosen", uk: "Уже обрано" },
    "manual.not_found": { ru: "Ничего не найдено.", en: "Nothing found.", uk: "Нічого не знайдено." },
    "manual.choose_all": { ru: "Выбери все карты расклада.", en: "Choose all the cards of the spread.", uk: "Обери всі карти розкладу." },
    "manual.overlay_prepare": { ru: "Готовлю расклад:", en: "Preparing the spread:", uk: "Готую розклад…" },
    "manual.overlay_reveal": { ru: "Раскладываю карты:", en: "Laying out the cards:", uk: "Розкладаю карти:" },
    "manual.limit_stars": {
      ru: "Лимит исчерпан. Докупить расклад за {stars} {n}?",
      en: "Limit reached. Buy an extra spread for {stars} {n}?",
      uk: "Ліміт вичерпано. Докупити розклад за {stars} {n}?"
    },
    "manual.limit_day": {
      ru: "Лимит на сегодня исчерпан. Сброс в 00:00 UTC.",
      en: "Today's limit is used up. Resets at 00:00 UTC.",
      uk: "Ліміт на сьогодні вичерпано. Скидання о 00:00 UTC."
    },
    "manual.dup_cards": { ru: "Карты не должны повторяться.", en: "Cards must not repeat.", uk: "Карти не повинні повторюватися." },
    "manual.wrong_count": { ru: "Выбери все карты расклада.", en: "Choose all the cards of the spread.", uk: "Обери всі карти розкладу." },
    "manual.fail": { ru: "Проверь введённые карты.", en: "Check the cards you entered.", uk: "Перевір введені карти." },
    "manual.overlay_reading": { ru: "Читаю карты:", en: "Reading the cards:", uk: "Читаю карти:" },

    // ── Календарь ──
    "calendar.soon": { ru: "Скоро", en: "Soon", uk: "Скоро" },
    "calendar.in_days": { ru: "через {n} {word}", en: "in {n} {word}", uk: "через {n} {word}" },
    "calendar.received": { ru: "Получено", en: "Received", uk: "Отримано" },
    "calendar.claim": { ru: "Забрать", en: "Claim", uk: "Забрати" },
    "calendar.burned": { ru: "Сгорело", en: "Expired", uk: "Згоріло" },
    "calendar.open_spread": { ru: "Открыть расклад", en: "Open the spread", uk: "Відкрити розклад" },
    "calendar.reward_fallback": { ru: "Награда твоя", en: "Reward claimed", uk: "Нагорода твоя" },
    "calendar.late": { ru: "За этот день уже поздно или нет карты дня.", en: "It's too late for this day, or there's no card of the day.", uk: "За цей день уже пізно або немає карти дня." },
    "calendar.already_claimed": { ru: "Награда уже забрана.", en: "The reward is already claimed.", uk: "Нагороду вже забрано." },

    // ── Зёрна/задания ──
    "coins.possessive": {
      ru: "У тебя {n} {word} · ими можно оплатить расклад",
      en: "You have {n} {word} · they can pay for a spread",
      uk: "У тебе {n} {word} · ними можна оплатити розклад"
    },
    "coins.earn_tasks": { ru: "Выполняй задания — получай зёрна", en: "Complete quests — earn grains", uk: "Виконуй завдання — отримуй зернятка" },
    "coins.earn_info": { ru: "Зёрна за вечерний фидбэк и календарь наград", en: "Grains for evening feedback and the reward calendar", uk: "Зернятка за вечірній фідбек і календар нагород" },
    "coins.head_label": { ru: "зёрен", en: "grains", uk: "зерняток" },
    "coins.star_one":  { ru: "звезда",     en: "star",  uk: "зірка" },
    "coins.star_few":  { ru: "звезды",     en: "stars", uk: "зірки" },
    "coins.star_many": { ru: "звёзд",      en: "stars", uk: "зірок" },
    "chat.send":        { ru: "Отправить", en: "Send", uk: "Надіслати" },
"calendar.locked": { ru: "Зафиксированная", en: "Locked", uk: "Зафіксована" },
    "calendar.gift":   { ru: "Награда за день", en: "Reward for the day", uk: "Нагорода за день" },
    "coins.sub_quests": {
      ru: "Выполняй задания — получай зёрна",
      en: "Complete quests — earn grains",
      uk: "Виконуй завдання — отримуй зернятка"
    },
    "coins.sub_obtain": {
      ru: "Зёрна за вечерний фидбэк и календарь наград",
      en: "Grains for evening feedback and the reward calendar",
      uk: "Зернятка за вечірній фідбек і календар нагород"
    },
    "coins.received": { ru: "Начислено {n} {grains}", en: "Credited {n} {grains}", uk: "Нараховано {n} {grains}" },
    "coins.overlay": { ru: "Активирую зерно:", en: "Redeeming grains:", uk: "Активую зернятко:" },
    "coins.entry_label": { ru: "· эта награда ·", en: "· this reward ·", uk: "· ця нагорода ·" },
    "coins.balance_line": {
      ru: "{n} {word} · оплатить расклад",
      en: "{n} {word} · pay for a spread",
      uk: "{n} {word} · оплатити розклад"
    },
    "coins.earn_only": { ru: "Выполняй задания — получай зёрна", en: "Complete quests — earn grains", uk: "Виконуй завдання — отримуй зернятка" },
    "coins.minus": { ru: "− {n}", en: "− {n}", uk: "− {n}" },
    "coins.paid": { ru: "Оплачено {n} {grains}", en: "Paid {n} {grains}", uk: "Сплачено {n} {grains}" },
    "coins.pay_fail": {
      ru: "Не хватает зёрен. Загляни на Тропу Гуся",
      en: "Not enough grains. Visit the Goose Trail",
      uk: "Бракує зерняток. Зазирни на Стежку Гусеняти"
    },
    "coins.help_sub": {
      ru: "Зёрна — внутренняя валюта. Их нельзя купить, только заработать: вечерний фидбэк, календарь наград, вехи за дни с картой.",
      en: "Grains are the in-app currency. You can't buy them — only earn them: evening feedback, the reward calendar, milestones for days with a card.",
      uk: "Зернятка — внутрішня валюта. Їх не можна купити, лише заробити: вечірній фідбек, календар нагород, віхи за дні з картою."
    },
    "coins.help_soon": { ru: "Задания «Тропы Гуся» скоро откроются", en: "“Goose Trail” quests are coming soon", uk: "Завдання «Стежки Гуся» скоро відкриються" },
    "coins.help_cta": { ru: "К раскладам", en: "To the spreads", uk: "До розкладів" },
    "coins.price_title.one": { ru: "Одна карта", en: "Single Card", uk: "Одна карта" },
    "coins.price_title.three": { ru: "Три карты", en: "Three cards", uk: "Три карти" },
    "coins.price_title.cross4": { ru: "Крест (4)", en: "Cross (4)", uk: "Хрест (4)" },
    "coins.price_title.cross5": { ru: "Крест (5)", en: "Cross (5)", uk: "Хрест (5)" },
    "coins.price_title.single": { ru: "Карта дня", en: "Card of the Day", uk: "Карта дня" },
    "coins.quests_soon": { ru: "Задания «Тропы Гуся» скоро откроются", en: "“Goose Trail” quests are coming soon", uk: "Завдання «Стежки Гуся» скоро відкриються" },
    "quests.balance_line": {
      ru: "У тебя {n} {word} · ими можно оплатить расклад",
      en: "You have {n} {word} · they can pay for a spread",
      uk: "У тебе {n} {word} · ними можна оплатити розклад"
    },
    "quests.sub": {
      ru: "Зёрна — внутренняя валюта: их нельзя купить, только заработать на заданиях, вечернем фидбэке и в календаре наград. Тратятся они на расклады — цены смотрите на главной.",
      en: "Grains are the in-game currency: you can't buy them, only earn them from quests, evening feedback and calendar rewards. You spend them on spreads — see prices on the home screen.",
      uk: "Зернятка — внутрішня валюта: їх не можна купити, лише заробити на завданнях, вечірньому фідбеку й у календарі нагород. Витрачаються вони на розклади — ціни дивіться на головній."
    },
    "quests.soon": { ru: "Задания «Тропы Гуся» скоро откроются", en: "“Goose Trail” quests are coming soon", uk: "Завдання «Стежки Гуся» скоро відкриються" },
    "quests.tag_daily": { ru: "Каждое утро", en: "Every morning", uk: "Щоранку" },
    "quests.tag_temp": { ru: "Временное", en: "Temporary", uk: "Тимчасове" },
    "quests.claim_daily": { ru: "✓ Забрать награду", en: "✓ Claim reward", uk: "✓ Забрати нагороду" },
    "quests.claim": { ru: "✓ Забрать", en: "✓ Claim", uk: "✓ Забрати" },
    "quests.placeholder_video": { ru: "Кодовое слово из видео", en: "Code word from the video", uk: "Кодове слово з відео" },
    "quests.verify": { ru: "Проверить и забрать {n} {grains}", en: "Verify and claim {n} {grains}", uk: "Перевірити й забрати {n} {grains}" },
    "quests.claim_grain": { ru: "Забрать зёрнышко", en: "Claim a grain", uk: "Забрати зернятко" },
    "quests.claim_coins": { ru: "Забрать {n} {grains}", en: "Claim {n} {grains}", uk: "Забрати {n} {grains}" },
    "quests.done": { ru: "Получено", en: "Received", uk: "Отримано" },
    "quests.done_today": { ru: "Сегодня получено", en: "Received today", uk: "Отримано сьогодні" },
    "quests.open": { ru: "Открыть", en: "Open", uk: "Відкрити" },
    "quests.open_video": { ru: "Открыть видео", en: "Open the video", uk: "Відкрити відео" },
    "quests.none": { ru: "Заданий пока нет. Загляни позже", en: "No quests yet. Check back later", uk: "Завдань поки немає. Зазирни пізніше" },
    "quests.too_early_n": { ru: "Ещё чуть-чуть — подожди {n}с.", en: "Almost — wait {n}s.", uk: "Ще трохи — зачекай {n}с." },
    "quests.already_claimed": { ru: "Уже получено.", en: "Already received.", uk: "Уже отримано." },
    "quests.wait": { ru: "Подожди {n}с:", en: "Wait {n}s:", uk: "Зачекай {n}с:" },
    "quests.wrong_code": { ru: "Код не подошёл — проверь серединку видео.", en: "Wrong code — check the middle of the video.", uk: "Код не підійшов — перевір серединку відео." },
    "quests.too_early": { ru: "Рано ещё забирать. Вернись в нужный момент.", en: "It's too early to claim. Come back at the right time.", uk: "Ще рано забирати. Повернись у потрібний момент." },
    "quests.need_sub": { ru: "Подписка не найдена — подпишись и попробуй снова.", en: "Subscription not found — subscribe and try again.", uk: "Підписку не знайдено — підпишись і спробуй знову." },
    "quests.slow": { ru: "Проверка занимает время. Попробуй ещё раз.", en: "The check is taking a while. Try again.", uk: "Перевірка триває. Спробуй ще раз." },
    "quests.already_started": { ru: "Задание уже активно.", en: "The quest is already active.", uk: "Завдання вже активне." },
    "quests.unavailable": { ru: "Задание сейчас недоступно.", en: "The quest is currently unavailable.", uk: "Завдання зараз недоступне." },
    "quests.check_fail": { ru: "Не удалось проверить подписку.", en: "Couldn't verify the subscription.", uk: "Не вдалося перевірити підписку." },
    "quests.claimed": { ru: "Забрано {n} {grains}", en: "Claimed {n} {grains}", uk: "Забрано {n} {grains}" },
    "quests.claim_ok": { ru: "Задание выполнено.", en: "Quest completed.", uk: "Завдання виконано." },
    "quests.claim_err": { ru: "Не удалось забрать награду. Попробуй ещё раз.", en: "Couldn't claim the reward. Try again.", uk: "Не вдалося забрати нагороду. Спробуй ще раз." },
    "quests.overlay_coins": { ru: "Списываю зёрна:", en: "Spending grains:", uk: "Списую зернятка:" },
    "quests.wrong_code_server": {
      ru: "Кодовое слово не подошло. Пересмотри середину видео.",
      en: "The code word didn't match. Re-watch the middle of the video.",
      uk: "Кодове слово не підійшло. Передивись середину відео."
    },
    "quests.sub_code": {
      ru: "Подписка проверяется автоматически — просто зайди в канал/чат и вернись.",
      en: "The subscription is checked automatically — just visit the channel/chat and come back.",
      uk: "Підписку перевіряють автоматично — просто зайди в канал/чат і повернись."
    },

    // ── Настройки ──
    "theme.noir": { ru: "Нуар (золото)", en: "Noir (gold)", uk: "Нуар (золото)" },
    "theme.violet": { ru: "Фиолет (мистика)", en: "Violet (mystic)", uk: "Фіолет (містика)" },
    "settings.tz_hint": {
      ru: "Время по твоему часовому поясу ({tz})",
      en: "Time in your timezone ({tz})",
      uk: "Час за твоїм часовим поясом ({tz})"
    },
    "settings.tz_off": { ru: " · напоминание сейчас выключено", en: " · reminders are currently off", uk: " · нагадування зараз вимкнено" },
    "settings.fb_hint": {
      ru: "Приходит вечером. Допустимое окно: {start}–{end}.",
      en: "Arrives in the evening. Allowed window: {start}–{end}.",
      uk: "Надходить увечері. Дозволене вікно: {start}–{end}."
    },
    "settings.theme_applied": { ru: "Тема применена.", en: "Theme applied.", uk: "Тему застосовано." },
    "settings.time_required": { ru: "Укажи время.", en: "Set a time.", uk: "Вкажи час." },
    "settings.daily_saved": { ru: "Напоминание в {time}.", en: "Reminder at {time}.", uk: "Нагадування о {time}." },
    "settings.daily_off": { ru: "Напоминание выключено.", en: "Reminder turned off.", uk: "Нагадування вимкнено." },
    "settings.feedback_saved": { ru: "Вечерний вопрос в {time}.", en: "Evening check-in at {time}.", uk: "Вечірнє запитання о {time}." },

    // ── Прочее ──
    "misc.result_question": { ru: "Расклад", en: "Spread", uk: "Розклад" },
    "misc.you": { ru: "Ты", en: "You", uk: "Ти" }
  };

  // Формы числа дней: 1 день / 2-4 дня / 5+ дней.
  var DAY_FORMS = {
    ru: { one: "день", few: "дня", many: "дней" },
    en: { one: "day", few: "days", many: "days" },
    uk: { one: "день", few: "дні", many: "днів" }
  };
  var CARD_FORMS = {
    ru: { one: "карта", few: "карты", many: "карт" },
    en: { one: "card", few: "cards", many: "cards" },
    uk: { one: "карта", few: "карти", many: "карт" }
  };
  var DECK_FORMS = {
    ru: { one: "колода", few: "колоды", many: "колод" },
    en: { one: "deck", few: "decks", many: "decks" },
    uk: { one: "колода", few: "колоди", many: "колод" }
  };

  function normalize(lang) {
    var code = String(lang || "").toLowerCase().replace("_", "-").split("-")[0];
    if (code === "ua") code = "uk";
    return LANGS.indexOf(code) >= 0 ? code : FALLBACK;
  }

  function pluralIndex(n, lang) {
    n = Math.abs(Number(n) || 0);
    if (lang === "en") return n === 1 ? "one" : "many";
    // ru/uk: 11–14 и 0 → many; 1 → one; 2–4 → few.
    var n100 = n % 100, n10 = n % 10;
    if (n100 > 10 && n100 < 20) return "many";
    if (n10 === 1) return "one";
    if (n10 >= 2 && n10 <= 4) return "few";
    return "many";
  }

  function word(forms, n, lang) {
    return (forms[normalize(lang)] || forms[FALLBACK])[pluralIndex(n, lang)];
  }

  function t(key, lang, vars) {
    var row = S[key];
    if (!row) return "";
    var code = normalize(lang);
    var text = row[code];
    if (text == null) text = row[FALLBACK];
    if (text == null) return "";
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        text = text.split("{" + k + "}").join(String(vars[k]));
      });
    }
    return text;
  }

  function list(key, lang) {
    var row = S[key];
    if (!row) return null;
    var code = normalize(lang);
    return row[code] || row[FALLBACK] || null;
  }

  function has(key) { return Object.prototype.hasOwnProperty.call(S, key); }

  // Короткие дни недели для календарной сетки.
  var WEEKDAYS = {
    ru: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"],
    en: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
    uk: ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Нд"]
  };
  function weekdays(lang) {
    return (WEEKDAYS[normalize(lang)] || WEEKDAYS[FALLBACK]).slice();
  }

  var LOCALES = { ru: "ru-RU", en: "en-US", uk: "uk-UA" };

  window.TAROT_I18N = {
    FALLBACK: FALLBACK,
    LANGS: LANGS,
    normalize: normalize,
    t: t,
    list: list,
    has: has,
    pluralIndex: pluralIndex,
    weekdays: weekdays,
    dayWord: function (n, lang) { return word(DAY_FORMS, n, lang); },
    cardWord: function (n, lang) { return word(CARD_FORMS, n, lang); },
    deckWord: function (n, lang) { return word(DECK_FORMS, n, lang); },
    locale: function (lang) { return LOCALES[normalize(lang)] || LOCALES[FALLBACK]; }
  };
})();
