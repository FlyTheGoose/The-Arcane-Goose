/* ============================================================
   Кабинет канала (MiniApp, только администратор).

   Отдельный модуль, чтобы не раздувать app.js. Работает поверх его
   публичного моста window.TAROT_APP (apiFetch, el, toast).
   Источник истины — сервер; здесь только экран и вызовы /api/admin/channel/*.

   Никаких секретов: авторизация идёт штатным initData через apiFetch,
   сервер сам решает, админ ли это (скрытие экрана — не защита).
   ============================================================ */
(function () {
  "use strict";

  //  app.js публикует мост в boot(), то есть ПОСЛЕ разбора этого файла.
  //  Поэтому берём его лениво, в момент вызова, а не на старте.
  var _bridge = null;
  function B() {
    if (!_bridge) _bridge = window.TAROT_APP;
    return _bridge;
  }
  function el(tag, cls, text) { return B().el(tag, cls, text); }
  function api(path, opts) {
    opts = opts || {};
    return B().apiFetch(path, {
      method: opts.method || "GET", body: opts.body, keep: true
    });
  }
  function toast(text, kind) { if (B().toast) B().toast(text, kind); }
  function fail(e) {
    toast("Ошибка: " + (e && e.status ? e.status : "сеть"), "err");
    if (B().handleError) B().handleError(e);
  }

  var state = {
    week: null,          // ключ недели (понедельник)
    data: null,
    post: null,
    pollTimer: null
  };

  var STATUS = {
    generating: { t: "Генерация…", cls: "st-gen" },
    updating:   { t: "Обновление…", cls: "st-gen" },
    scheduled:  { t: "Запланирован", cls: "st-ok" },
    paused:     { t: "На паузе", cls: "st-warn" },
    needs_reschedule: { t: "Нужен новый слот", cls: "st-warn" },
    published:  { t: "Опубликован", cls: "st-done" },
    failed:     { t: "Ошибка", cls: "st-err" },
    cancelled:  { t: "Отменён", cls: "st-muted" },
    draft:      { t: "Черновик", cls: "st-muted" },
    approved:   { t: "Утверждён", cls: "st-ok" },
    rejected:   { t: "Отклонён", cls: "st-muted" }
  };

  function body() { return document.getElementById("channel-body"); }
  function msg(text, cls) {
    var b = body();
    if (b) b.innerHTML = "<div class='empty-note " + (cls || "") + "'>" + text + "</div>";
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }

  function fmtLocal(iso) {
    if (!iso) return "—";
    var off = (state.data && state.data.tz_offset_min) || 180;
    var d = new Date(String(iso).replace(" ", "T") + "Z");
    if (isNaN(d.getTime())) return String(iso);
    d = new Date(d.getTime() + off * 60000);
    return pad(d.getUTCDate()) + "." + pad(d.getUTCMonth() + 1) + " " +
      pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  }

  function action(label, fn) {
    var btn = el("button", "btn-mini", label);
    btn.onclick = fn;
    return btn;
  }
  function confirmDo(text, fn) { if (window.confirm(text)) fn(); }

  // ────────────────────────── экран недели ──────────────────────────
  function load() {
    msg("Загружаю…");
    var q = state.week ? ("?week_key=" + encodeURIComponent(state.week)) : "";
    api("/api/admin/channel/week" + q).then(function (res) {
      if (res && res.week_key) state.week = res.week_key;
      state.data = res;
      renderWeek(res);
    }).catch(function (e) {
      msg("Нет доступа или ошибка загрузки.", "st-err");
      fail(e);
    });
  }

  function shiftWeek(delta) {
    if (!state.week) return;
    var d = new Date(state.week + "T00:00:00Z");
    d = new Date(d.getTime() + delta * 7 * 86400000);
    state.week = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
    load();
  }

  function renderWeek(res) {
    var b = body();
    if (!b) return;
    b.innerHTML = "";

    var head = el("div", "ch-week");
    var prev = el("button", "ch-weeknav", "‹");
    prev.onclick = function () { shiftWeek(-1); };
    var title = el("div", "ch-week-title",
      res.batch ? ("Неделя " + res.week_key) : ("Неделя " + res.week_key + " · пусто"));
    var next = el("button", "ch-weeknav", "›");
    next.onclick = function () { shiftWeek(1); };
    head.appendChild(prev); head.appendChild(title); head.appendChild(next);
    b.appendChild(head);

    var ap = res.autopublish || {};
    var apRow = el("div", "ch-ap");
    apRow.appendChild(el("span", "ch-chip " + (ap.enabled ? "st-ok" : "st-muted"),
      ap.enabled ? "Автопубликация вкл" : "Автопубликация выкл"));
    if (!ap.env_flag) {
      apRow.appendChild(el("span", "ch-hint",
        "Глобальный флаг сервера выключен — включается только в .env"));
    } else {
      apRow.appendChild(action(ap.setting ? "Выключить" : "Включить",
        function () { setAutopublish(!ap.setting); }));
    }
    b.appendChild(apRow);

    //  Read-only диагностика: кто физически публикует, куда и есть ли права.
    //  Убирает вечный вопрос «почему пост не ушёл»: видно и бота, и канал.
    if (ap.publisher || ap.target_title || ap.diag_error) {
      var diag = el("div", "ch-diag");
      diag.appendChild(el("div", "ch-hint",
        "Публикация: " + (ap.publisher || "—") + " → " +
        (ap.target_title || ap.target || "канал не задан")));
      if (ap.link_bot) {
        diag.appendChild(el("div", "ch-hint", "Ссылка в постах: @" + ap.link_bot));
      }
      if (ap.diag_error) {
        diag.appendChild(el("div", "ch-hint st-err", ap.diag_error));
      } else if (ap.target && !ap.can_post && ap.publisher) {
        diag.appendChild(el("div", "ch-hint st-warn",
          "У бота нет права писать в канал — добавьте его админом"));
      }
      b.appendChild(diag);
    }

    var actions = el("div", "ch-actions");
    actions.appendChild(action("Сгенерировать неделю", function () {
      createWeek(res.target_count || 5);
    }));
    actions.appendChild(action("＋ Пост", addPost));
    b.appendChild(actions);

    if (!res.posts || !res.posts.length) {
      b.appendChild(el("div", "empty-note",
        "Постов пока нет. Нажмите «Сгенерировать неделю» — текст и картинки появятся здесь."));
      return;
    }

    var list = el("div", "ch-list");
    res.posts.forEach(function (p) { list.appendChild(postCard(p)); });
    b.appendChild(list);
  }

  function postCard(p) {
    var st = STATUS[p.status] || { t: p.status, cls: "st-muted" };
    var card = el("div", "ch-card");

    var thumb = el("div", "ch-thumb");
    if (p.image && p.has_image) {
      var img = el("img", "ch-thumb-img");
      img.alt = "";
      thumb.appendChild(img);
      B().imageBlob(p.image, img);
    } else {
      thumb.appendChild(el("div", "ch-thumb-ph", "🌾"));
    }
    card.appendChild(thumb);

    var info = el("div", "ch-info");
    var top = el("div", "ch-card-top");
    top.appendChild(el("span", "ch-chip " + st.cls, st.t));
    top.appendChild(el("span", "ch-when", fmtLocal(p.scheduled_at)));
    info.appendChild(top);
    info.appendChild(el("div", "ch-title", p.title || "Без заголовка"));
    var excerpt = (p.body || "").replace(/\s+/g, " ").slice(0, 110);
    info.appendChild(el("div", "ch-excerpt",
      excerpt + (p.body && p.body.length > 110 ? "…" : "")));
    if (p.publish_review) {
      info.appendChild(el("div", "ch-hint st-err",
        "Нужна сверка: исход отправки неизвестен"));
    } else if (p.last_error) {
      info.appendChild(el("div", "ch-hint st-err", String(p.last_error).slice(0, 120)));
    }
    card.appendChild(info);
    card.onclick = function () { openPost(p.id); };
    return card;
  }

  // ────────────────────────── карточка поста ──────────────────────────
  function openPost(postId) {
    msg("Загружаю пост…");
    api("/api/admin/channel/post/" + postId).then(function (post) {
      state.post = post;
      renderPost(post);
      pollWhileBusy(post);
    }).catch(function (e) {
      msg("Пост не найден.", "st-err");
      fail(e);
    });
  }

  function renderPost(post) {
    var b = body();
    if (!b) return;
    b.innerHTML = "";

    var back = el("button", "back-link", "‹ К неделе");
    back.onclick = function () { stopPoll(); load(); };
    b.appendChild(back);

    var st = STATUS[post.status] || { t: post.status, cls: "st-muted" };
    var top = el("div", "ch-card-top");
    top.appendChild(el("span", "ch-chip " + st.cls, st.t));
    top.appendChild(el("span", "ch-when", fmtLocal(post.scheduled_at)));
    b.appendChild(top);

    var prev = el("div", "ch-preview");
    if (post.has_image) {
      var img = el("img", "ch-preview-img");
      prev.appendChild(img);
      B().imageBlob(post.image, img);
    }
    var caption = el("div", "ch-preview-text");
    if (post.title) caption.appendChild(el("div", "ch-preview-title", post.title));
    caption.appendChild(el("div", "ch-preview-body", post.body || ""));
    prev.appendChild(caption);
    if (post.caption_too_long) {
      prev.appendChild(el("div", "ch-hint st-warn",
        "Текст длиннее подписи (1024) — уйдёт картинкой и отдельным сообщением."));
    }
    b.appendChild(prev);

    var ta = el("textarea", "ch-textarea");
    ta.value = post.body || "";
    ta.rows = 8;
    b.appendChild(ta);
    var saveRow = el("div", "ch-actions");
    saveRow.appendChild(action("Сохранить текст", function () { saveText(post.id, ta.value); }));
    b.appendChild(saveRow);

    var inst = el("input", "ch-input");
    inst.placeholder = "Инструкция (необязательно): короче, без советов…";
    b.appendChild(inst);

    var regen = el("div", "ch-actions");
    regen.appendChild(action("↻ Текст", function () { regenPost(post.id, "text", inst.value); }));
    regen.appendChild(action("🖼 Картинка", function () { regenPost(post.id, "image", inst.value); }));
    regen.appendChild(action("↻ Всё", function () { regenPost(post.id, "full", inst.value); }));
    if (post.has_image) {
      regen.appendChild(action("Убрать фото", function () {
        confirmDo("Убрать картинку у поста?", function () { removeImage(post.id); });
      }));
    }
    b.appendChild(regen);

    var when = el("input", "ch-input");
    when.type = "datetime-local";
    when.value = toLocalInput(post.scheduled_at);
    b.appendChild(when);
    var sched = el("div", "ch-actions");
    sched.appendChild(action("Перенести", function () { movePost(post.id, when.value); }));
    b.appendChild(sched);

    var manage = el("div", "ch-actions");
    if (post.status !== "paused") {
      manage.appendChild(action("Пауза", function () { postAction(post.id, "pause"); }));
    } else {
      manage.appendChild(action("Возобновить", function () { postAction(post.id, "resume"); }));
    }
    manage.appendChild(action("Опубликовать сейчас", function () {
      confirmDo("Опубликовать пост в канал прямо сейчас?", function () {
        postAction(post.id, "publish");
      });
    }));
    manage.appendChild(action("Отменить", function () {
      confirmDo("Отменить пост? Он не выйдет в канал.", function () {
        postAction(post.id, "cancel");
      });
    }));
    b.appendChild(manage);

    if (post.active_job_id) {
      b.appendChild(el("div", "ch-hint st-gen", "Идёт генерация… экран обновится сам."));
    }
    (post.jobs || []).forEach(function (j) {
      if (j.status === "failed") {
        var row = el("div", "ch-job");
        row.appendChild(el("span", "ch-hint st-err", j.kind + ": " + (j.error || "ошибка")));
        row.appendChild(action("Повторить", function () { retryJob(post.id, j.id); }));
        b.appendChild(row);
      }
    });

    if (post.versions && post.versions.length) {
      b.appendChild(el("div", "ch-sub", "Версии"));
      var vs = el("div", "ch-versions");
      post.versions.forEach(function (v) {
        var vrow = el("div", "ch-version" + (v.current ? " current" : ""));
        vrow.appendChild(el("span", "ch-vno", "#" + v.version_no));
        vrow.appendChild(el("span", "ch-vsrc", v.source));
        vrow.appendChild(el("span", "ch-vwhen", fmtLocal(v.created_at)));
        if (!v.current) {
          vrow.appendChild(action("Вернуть", function (e) {
            if (e && e.stopPropagation) e.stopPropagation();
            confirmDo("Вернуть версию #" + v.version_no + "?", function () {
              api("/api/admin/channel/post/" + post.id + "/restore/" + v.id,
                { method: "POST" }).then(function (r) {
                state.post = r.post; renderPost(r.post);
                toast("Версия восстановлена");
              }).catch(fail);
            });
          }));
        }
        vs.appendChild(vrow);
      });
      b.appendChild(vs);
    }
  }

  function toLocalInput(iso) {
    if (!iso) return "";
    var off = (state.data && state.data.tz_offset_min) || 180;
    var d = new Date(String(iso).replace(" ", "T") + "Z");
    if (isNaN(d.getTime())) return "";
    d = new Date(d.getTime() + off * 60000);
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) +
      "T" + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  }

  // ────────────────────────── действия ──────────────────────────
  function createWeek(count) {
    msg("Ставлю генерацию недели…");
    api("/api/admin/channel/week", {
      method: "POST", body: { week_key: state.week, count: count, missing_only: true }
    }).then(function (res) {
      state.data = res;
      renderWeek(res);
      toast("Генерация запущена");
    }).catch(fail);
  }

  function addPost() {
    api("/api/admin/channel/post?week_key=" + encodeURIComponent(state.week || ""),
      { method: "POST" }).then(function () {
      toast("Пост добавлен");
      load();
    }).catch(fail);
  }

  function setAutopublish(enabled) {
    api("/api/admin/channel/autopublish", { method: "POST", body: { enabled: enabled } })
      .then(function () { load(); }).catch(fail);
  }

  function saveText(postId, text) {
    if (!text || !text.trim()) { toast("Пустой текст не сохранён", "warn"); return; }
    api("/api/admin/channel/post/" + postId + "/text",
      { method: "POST", body: { body: text } }).then(function (r) {
      state.post = r.post; renderPost(r.post);
      toast("Сохранено");
    }).catch(fail);
  }

  function regenPost(postId, kind, instruction) {
    api("/api/admin/channel/post/" + postId + "/regen/" + kind,
      { method: "POST", body: { instruction: instruction || "" } }).then(function (r) {
      state.post = r.post; renderPost(r.post);
      toast("Генерация идёт");
      pollWhileBusy(r.post);
    }).catch(fail);
  }

  function removeImage(postId) {
    api("/api/admin/channel/post/" + postId + "/image/remove", { method: "POST" })
      .then(function (r) { state.post = r.post; renderPost(r.post); toast("Картинка убрана"); })
      .catch(fail);
  }

  function movePost(postId, value) {
    if (!value) { toast("Выберите время", "warn"); return; }
    // datetime-local — локальное время канала; переводим обратно в UTC.
    var off = (state.data && state.data.tz_offset_min) || 180;
    var d = new Date(value + ":00Z");
    if (!isNaN(d.getTime())) {
      d = new Date(d.getTime() - off * 60000);
      value = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) +
        " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
    }
    api("/api/admin/channel/post/" + postId + "/schedule",
      { method: "POST", body: { scheduled_at: value } }).then(function (r) {
      state.post = r.post; renderPost(r.post);
      toast("Слот обновлён");
    }).catch(fail);
  }

  function postAction(postId, what) {
    api("/api/admin/channel/post/" + postId + "/" + what, { method: "POST" })
      .then(function (r) {
        state.post = r.post; renderPost(r.post);
        toast(what === "publish" ? "Поставлено в очередь на отправку" : "Готово");
      }).catch(fail);
  }

  function retryJob(postId, jobId) {
    api("/api/admin/channel/post/" + postId + "/retry/" + jobId, { method: "POST" })
      .then(function (r) { state.post = r.post; renderPost(r.post); toast("Повтор запущен"); })
      .catch(fail);
  }

  // Пока идёт генерация — опрашиваем карточку, не блокируя остальной экран.
  function pollWhileBusy(post) {
    stopPoll();
    if (!post || !post.active_job_id) return;
    var tries = 0;
    state.pollTimer = setInterval(function () {
      tries += 1;
      if (tries > 60) { stopPoll(); return; }
      api("/api/admin/channel/post/" + post.id).then(function (fresh) {
        if (!fresh.active_job_id) {
          stopPoll();
          state.post = fresh;
          renderPost(fresh);
          toast("Готово");
        }
      }).catch(function () { stopPoll(); });
    }, 4000);
    if (B().trackTimer) B().trackTimer(state.pollTimer);
  }

  function stopPoll() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
  }

  // ────────────────────────── публичный мост ──────────────────────────
  window.TAROT_CHANNEL = {
    load: function () { state.post = null; stopPoll(); load(); },
    stop: stopPoll
  };
})();
