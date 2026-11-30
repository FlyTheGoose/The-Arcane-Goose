# Таро MiniApp (front-end)

Публичная статика Telegram-WebApp: только HTML/CSS/JS, без кода бота.
Исходники и backend живут в приватном репозитории `The-Arcane-Goose-Code`;
сюда выкладывается собранный фронт.

## Где что

Pages настроен на ветку `main`, папку **`/docs`**:

```
docs/
├─ index.html        # разметка всех экранов
├─ css/styles.css    # две темы: noir (по умолчанию) и violet
└─ js/
   ├─ config.js      # АДРЕС API — единственное, что меняется между средами
   ├─ app.js         # вся логика
   └─ ritual.js      # анимация расклада
```

Страница: <https://flythegoose.github.io/The-Arcane-Goose/>.
`docs/` — единственная живая копия. Файлы в корне репозитория больше не используются
и удалены, чтобы никто случайно не правил устаревшую копию.

## API

`docs/js/config.js` → `API_BASE: "https://api.arcanegoose.space"` (без слеша в конце).
Сервер должен пускать этот origin в CORS: `WEBAPP_ORIGIN=https://flythegoose.github.io`.

## Обновление

Фронт собирается из приватного репозитория (`webapp/`) и копируется в `docs/`.
Руками в `docs/` править можно, но следующая выкладка это перезапишет.

## Авторизация

Приложение отправляет `Telegram.WebApp.initData` в заголовке `Authorization: tma <initData>`.
Сервер проверяет подпись (HMAC-SHA256 по `BOT_TOKEN`). Секретов во front-end нет.

## Локальная разработка

Запусти API с `API_DEV_MODE=1` и открой страницу через статический сервер:

```bash
cd docs && python -m http.server 5173
```

На localhost адрес API можно перебить без правки файла: `?api=http://localhost:8080`.
На боевом хосте override намеренно игнорируется — иначе ссылка вида `?api=чужой-сервер`
увезла бы initData постороннему человеку.
