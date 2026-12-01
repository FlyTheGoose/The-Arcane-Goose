/*
 * MiniApp configuration.
 *
 * API_BASE — origin развёрнутого API (VPS за Caddy), без слеша на конце.
 *
 * Это боевой адрес: MiniApp с GitHub Pages ходит только сюда. CORS на
 * сервере пускает ровно origin страницы (WEBAPP_ORIGIN), а не «*».
 *
 * Локальная разработка: на localhost адрес можно перебить без правки
 * файла — ?api=https://... или localStorage.tarot_api_base (см. app.js).
 * На боевом хосте override СОЗНАТЕЛЬНО игнорируется: иначе ссылка
 * вида ?api=чужой-сервер увозила бы initData постороннему человеку.
 *
 * Dev-режим живёт на СЕРВЕРЕ (API_DEV_MODE=1). Клиенту отдельный флаг не
 * нужен: без Telegram WebApp он просто не шлёт заголовок авторизации.
 * Прежний флаг DEV нигде не читался и обещал несуществующее поведение — убран.
 */
window.TAROT_CONFIG = {
  API_BASE: "https://api.arcanegoose.space",
};
