/* ============================================================
   Списание: разбор сообщений из WhatsApp-группы и бланк Excel.

   Повара пишут в группу как привыкли, например:
     Завтрак
     Яйцо 20шт
     Перец болг 400г
   или «Хлеб на топинг / Фокачи 3800 / Чиабатта 4600», или просто фото с весами.
   Су-шеф в конце смены копирует сообщения и вставляет их в раздел «Списание».
   Каждая строка превращается в запись: акт, продукт, количество, единица, автор.
   Бланк заполняется точно по шаблону кухни (templates/spisanie.xlsx):
   акт фритюрного масла и колонки «Причина», «Комментарии» не трогаются.
   ============================================================ */
const Writeoff = (() => {
  'use strict';

  // Акты бланка
  const KINDS = [
    { id: 'staff', name: 'Питание персонала (стафф)', short: 'Стафф' },
    { id: 'spoil', name: 'Порча товаров и полуфабрикатов', short: 'Порча' },
    { id: 'transfer', name: 'Перемещение на бар', short: 'На бар' },
    { id: 'topping', name: 'Топинги для зала', short: 'Топинги' },
    { id: 'study', name: 'Проработка', short: 'Проработка' },
    { id: 'marketing', name: 'Маркетинг, фотосъёмка', short: 'Маркетинг' },
  ];
  const UNITS = ['кг', 'шт', 'л', 'порц'];

  // Ключевые слова: какой акт. Порядок важен — от узкого к общему.
  const RULES = [
    ['topping', /топинг|для\s+зала/i],
    ['transfer', /перемещ|на\s+бар|в\s+бар|\bбару?\b/i],
    ['study', /проработ/i],
    ['marketing', /маркетинг|фото\s*с[ъь]?[её]мк|съ[её]мк/i],
    ['staff', /стафф?|staff|персонал|сотрудник|завтрак|обед|ужин|питани/i],
    ['spoil', /срок|просроч|истё?е?к|порч|испорт|брак|пересол|сгорел|упал|прокис|плесен|скис|заветр|гнил/i],
  ];
  const KIND_WORDS = /(^|[\s,.:;—–-])(стафф?|staff|персонал[а-я]*|питани[ея](\s+сотрудник[а-я]*)?|сотрудник[а-я]*|завтрак[а-я]*|обед[а-я]*|ужин[а-я]*|порч[а-я]*|испорт[а-я]*|брак|срок[а-я]*(\s+годности)?|просроч[а-я]*|истек[а-я]*|перемещени[ея]|на\s+бар|в\s+бар|бару?|топинг[а-я]*|для\s+зала|проработк[а-я]*|маркетинг|фото\s*с[ъь]?[её]мк[а-я]*|съ[её]мк[а-я]*|списани[ея]|спиши(те)?|списать|за\s+вчера|за\s+сегодня)(?=$|[\s,.:;—–-])/gi;
  const MEDIA = /медиафайл|изображени[ея]\s+отсутств|image omitted|photo omitted|video omitted|видео\s+отсутств|<attached:|прикреплен|‎?фото$|^фото\b/i;
  const NOISE = /^(сообщение удалено|данное сообщение удалено|this message was deleted|null|ок|окей|хорошо|спасибо|принято|\+|👍)$/i;

  function detect(text) {
    for (const [kind, re] of RULES) if (re.test(text)) return kind;
    return null;
  }

  // Количество и единица → {qty в единицах бланка, unit, raw, guessed}
  const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
  const UNIT = String.raw`(кг|kg|килограмм[а-я]*|кило|гр?\.?|грамм[а-я]*|g|мл|ml|л\.?|литр[а-я]*|l|шт\.?|штук[а-я]*|pcs|порц[а-я]*\.?|п\.)`;
  const QTY_RE = new RegExp(NUM + String.raw`\s*` + UNIT + String.raw`(?=$|[\s,.;:)/]|[^a-zа-яё])`, 'i');
  const NUM_RE = new RegExp(NUM);
  const PIECES = /яйц|булоч|лепёшк|лепешк|бургер|котлет|равиол|пицц|упаковк|пачк|банк|бутыл|порци|ножк/i;
  function qtyOf(s) {
    const m = s.match(QTY_RE);
    let n, u, raw, guessed = false;
    if (m) { raw = m[0]; n = parseFloat(m[1].replace(',', '.')); u = m[2].toLowerCase().replace(/\.$/, ''); }
    else {
      const k = s.match(NUM_RE);
      if (!k) return null;
      raw = k[0]; n = parseFloat(k[1].replace(',', '.')); guessed = true;
      // единица не указана: штучный продукт — шт, большие числа — граммы («Фокачи 3800»), иначе кг
      u = PIECES.test(s) && n < 100 ? 'шт' : n >= 20 ? 'г' : 'кг';
    }
    let unit = 'кг', qty = n;
    if (/^(кг|kg|килограмм|кило)/.test(u)) unit = 'кг';
    else if (/^(г|гр|грамм|g)/.test(u)) { unit = 'кг'; qty = n / 1000; }
    else if (/^(мл|ml)/.test(u)) { unit = 'л'; qty = n / 1000; }
    else if (/^(л|литр|l)/.test(u)) unit = 'л';
    else if (/^(шт|штук|pcs)/.test(u)) unit = 'шт';
    else if (/^(порц|п)/.test(u)) unit = 'порц';
    return { qty: Math.round(qty * 1000) / 1000, unit, raw, guessed };
  }

  const clean = (s) => s.replace(/@[^\s,]+(\s[А-ЯЁA-Z][а-яёa-z]+)?/g, ' ').replace(KIND_WORDS, ' ')
    .replace(/[\s:;,.\-—–]+$/g, '').replace(/^[\s:;,.\-—–•*+\d.)]+(?=[a-zа-яё])/i, '')
    .replace(/[\s:;,—–-]+/g, ' ').trim();
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

  // Строки одного сообщения → записи
  function parseMessage(msg, ctx) {
    const out = [];
    const msgKind = detect(msg.text);
    let cur = msgKind || ctx.kind || null;
    const key = `${msg.by}|${msg.at}`;
    // фото с весами без текста — пустая строка, чтобы вписать продукт и вес вручную
    if (MEDIA.test(msg.text.trim())) {
      out.push({ kind: cur || 'spoil', name: '', qty: null, unit: 'кг', by: msg.by, at: msg.at, msg: key, src: 'Фото без текста', photo: true, check: true });
      return out;
    }
    for (let line of msg.text.split(/\n/)) {
      line = line.trim();
      if (!line || NOISE.test(line)) continue;
      const d = detect(line);
      // строка без цифр с пометкой («Завтрак», «Хлеб на топинг», «списание за вчера») — это заголовок
      if (!/\d/.test(line) && (d || /списан/i.test(line) || /^@/.test(line))) { if (d) cur = d; continue; }
      if (d) cur = d;
      // несколько продуктов в строке: «курица 300 г, рис 0,2 кг» / «курица 300г; рис 200г»
      const parts = line.split(/;|\s\+\s|,\s+(?=[^\d\s])|(?<=\d\s?(?:кг|г|гр|л|мл|шт|порц)\.?)\s*,?\s+(?=[a-zа-яё]{3,})/i);
      for (const p of parts) {
        const q = qtyOf(p);
        const name = cap(clean(q ? p.replace(q.raw, ' ') : p));
        if (!name || name.length < 2) continue;
        if (MEDIA.test(name) || NOISE.test(name)) continue;
        out.push({
          kind: cur || 'unknown', name,
          qty: q ? q.qty : null,
          unit: q ? q.unit : (PIECES.test(p) ? 'шт' : 'кг'),
          by: msg.by || '', at: msg.at || 0, msg: key, src: p.trim(),
          guess: !!(q && q.guessed), // единица не была указана — угадана
          check: !cur || !q || q.guessed,
        });
      }
    }
    if (cur) ctx.kind = cur;
    return out;
  }

  // Текст из WhatsApp (скопированные сообщения или выгрузка чата) → сообщения
  const HEAD_IOS = /^\[(\d{1,2})[./](\d{1,2})[./](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)?\]\s*([^:]{1,60}):\s?(.*)$/i;
  const HEAD_AND = /^(\d{1,2})[./](\d{1,2})[./](\d{2,4}),?\s+(\d{1,2}):(\d{2})\s*([AP]M)?\s*[-–—]\s*([^:]{1,60}):\s?(.*)$/i;
  function splitMessages(text) {
    const lines = String(text || '').replace(/[‎‏‪-‮⁦-⁩﻿]/g, '').replace(/\r/g, '').split('\n');
    const msgs = [];
    for (const line of lines) {
      const m = line.match(HEAD_IOS) || line.match(HEAD_AND);
      if (m) {
        let [, d, mo, y, h, mi, ap, by, rest] = m;
        y = y.length === 2 ? '20' + y : y; h = +h;
        if (ap && /pm/i.test(ap) && h < 12) h += 12;
        if (ap && /am/i.test(ap) && h === 12) h = 0;
        const at = new Date(+y, +mo - 1, +d, h, +mi).getTime();
        by = by.replace(/^[~\s]+/, '').replace(/\s*\+?\d[\d\s()-]{7,}$/, '').trim();
        msgs.push({ by, at, text: rest });
      } else if (msgs.length) msgs[msgs.length - 1].text += '\n' + line;
      else msgs.push({ by: '', at: 0, text: line });
    }
    return msgs.filter((m) => m.text.trim());
  }

  function parse(text) {
    const byAuthor = {};
    const out = [];
    for (const m of splitMessages(text)) {
      const c = byAuthor[m.by] || (byAuthor[m.by] = {});
      // новое сообщение того же автора больше чем через 10 минут — начинаем заново
      if (c.at && m.at && m.at - c.at > 10 * 60000) c.kind = null;
      c.at = m.at;
      out.push(...parseMessage(m, c));
    }
    return out;
  }

  /* ---------- Скриншоты чата: текст после распознавания (OCR) → записи ----------
     Распознавание путает похожие буквы: «400r» вместо «400г», «1n» вместо «1л»,
     «2Ошт» вместо «20шт»; время сообщения приклеивается к последней строке.
     Шапка чата, строка ввода и «мусор» от фотографий отбрасываются;
     сообщение, в котором есть только фото, становится пустой строкой для веса. */
  const NB = '(?![a-zа-яё])'; // граница слова и для русских букв (\b в JS — только для латиницы)
  const R = (src) => new RegExp(src.replace(/\\b/g, NB), 'gi');
  function fixOcr(line) {
    return line
      .replace(R(String.raw`(\d)\s*[kк][rг]\b`), '$1кг').replace(R(String.raw`(\d)\s*kg\b`), '$1кг')
      .replace(R(String.raw`(\d)\s*[rг][pр]\b`), '$1гр').replace(R(String.raw`(\d)\s*r\b`), '$1г')
      .replace(R(String.raw`(\d)\s*[мm][nл]\b`), '$1мл').replace(R(String.raw`(\d)\s*n\b`), '$1л')
      .replace(R(String.raw`(\d)\s*[шw][tт]\b`), '$1шт')
      .replace(/(\d)[ОOоo](?=\d|\s*(шт|кг|гр?|мл|л)(?![a-zа-яё])|\s*$)/gi, '$10').replace(/(\d)[ОOоo](?=\d)/gi, '$10')
      .replace(/(^|\s)[ОOоo]([.,]\d)/g, '$10$2')
      .replace(/(\d)[lI|](?=\d)/g, '$11')
      .replace(/(^|\s)Ha(?=\s)/g, '$1на');
  }
  // Строка-мусор (обрывки распознанной фотографии): нет ни русского слова от 4 букв, ни количества с единицей
  const isGarbage = (l) => {
    const t = l.replace(/\s+/g, '');
    if (!t) return true;
    const good = (t.match(/[a-zа-яё0-9.,%]/gi) || []).length;
    if (good / t.length < 0.75) return true;
    const ru = l.split(/\s+/).some((w) => /^[а-яё]{4,}$/i.test(w.replace(/[.,:;!?()«»"]/g, '')));
    const qty = /\d+([.,]\d+)?\s*(кг|гр?|мл|л|шт|порц)(?![a-zа-яё])/i.test(l);
    return !ru && !qty;
  };
  function parseOcr(text, baseDate) {
    const base = baseDate ? new Date(baseDate + 'T00:00:00') : new Date(); base.setHours(0, 0, 0, 0);
    let day = base.getTime();
    const out = [], ctxBy = {};
    let msg = null, seenSender = false;
    const flush = (time) => {
      if (!msg) return;
      if (time) { const [h, mi] = time.split(':').map(Number); msg.at = day + (h * 60 + mi) * 60000; }
      const c = ctxBy[msg.by] || (ctxBy[msg.by] = {});
      if (c.at && msg.at && msg.at - c.at > 10 * 60000) c.kind = null;
      if (msg.at) c.at = msg.at;
      const items = msg.lines.length ? parseMessage({ by: msg.by, at: msg.at, text: msg.lines.join('\n') }, c) : [];
      if (items.length) out.push(...items);
      // обрезанное сверху фото (снимок экрана начался посреди сообщения) — оно уже было на прошлом скриншоте
      else if (msg.junk >= 2 && (msg.by || seenSender)) out.push({ kind: c.kind || 'spoil', name: '', qty: null, unit: 'кг', by: msg.by, at: msg.at, msg: `${msg.by}|${msg.at}`, src: 'Фото без текста', photo: true, check: true });
      msg = null;
    };
    const start = (by) => { if (by) seenSender = true; msg = { by: by || (msg && msg.by) || '', at: 0, lines: [], junk: 0 }; };
    const lines = String(text || '').split('\n').map((l) => l.trim());
    lines.forEach((raw, idx) => {
      if (!raw) return;
      // шапка экрана: часы, название чата, участники
      if (idx < 4 && (/^\d{1,2}:\d{2}\b/.test(raw) || /списан|~\w+,|\.\.\.|…/i.test(raw) || /^[‹<]/.test(raw))) return;
      if (/^(сегодня|вчера|buepa|bчepa|ceгoдня)$/i.test(raw.replace(/[^a-zа-яё]/gi, ''))) {
        flush(); const d = new Date(base); if (/вчера|buepa|bчepa/i.test(raw)) d.setDate(d.getDate() - 1); day = d.getTime(); return;
      }
      // автор: «~ Имя +7 777 …» или «Имя Фамилия» (оба слова с большой буквы)
      const phone = raw.match(/^[~\-–—\s]*([^+]{2,40}?)\s*[@😍]*\s*\+7[\s\d()-]{9,}/);
      const two = !/\d/.test(raw) && /^[~\-–—]?\s*[A-ZА-ЯЁ][a-zа-яё]+(\s[A-ZА-ЯЁ][a-zа-яё]+)?$/.test(raw) && !detect(raw) && raw.split(/\s+/).length <= 3 && /^[~\-–—]|\s/.test(raw);
      if (phone || (/^[~\-–—]\s*\S/.test(raw) && !/\d/.test(raw)) || two) {
        flush(); start((phone ? phone[1] : raw).replace(/^[~\-–—\s]+/, '').replace(/[@😍]+$/, '').trim()); return;
      }
      if (/^вы$/i.test(raw)) return; // цитата своего сообщения в ответе
      let line = fixOcr(raw);
      const t = line.match(/\s*(\d{1,2}:\d{2})\s*[✓✔vV/]*\s*$/);
      if (t) line = line.slice(0, t.index).trim();
      if (!msg) start('');
      if (line) {
        line = line.replace(/^[^a-zа-яё0-9@]{1,3}\s+(?=[a-zа-яё0-9])/i, '').replace(/^[a-zа-яё]\s+(?=[А-ЯЁA-Z])/, ''); // «р Чиабатта» — мусор в начале строки
        if (isGarbage(line)) msg.junk++;
        else msg.lines.push(line);
      }
      if (t) flush(t[1]);
    });
    flush();
    return out;
  }

  /* ---------- Распознавание скриншотов прямо на телефоне (Tesseract, без платных сервисов) ---------- */
  const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  let tessP = null, workerP = null;
  const loadTess = () => tessP || (tessP = new Promise((ok, fail) => {
    if (window.Tesseract) return ok(window.Tesseract);
    const s = document.createElement('script'); s.src = TESS;
    s.onload = () => ok(window.Tesseract); s.onerror = () => { tessP = null; fail(new Error('Нет связи: не загрузилось распознавание')); };
    document.head.appendChild(s);
  }));
  // onProgress(доля 0..1, подпись)
  async function ocrImages(files, onProgress = () => {}) {
    const T = await loadTess();
    let label = 'Готовим распознавание…', idx = 0;
    if (!workerP) workerP = T.createWorker('rus+eng', 1, { logger: (m) => { if (m && typeof m.progress === 'number') onProgress(m.status === 'recognizing text' ? (idx + m.progress) / files.length : 0, m.status === 'recognizing text' ? label : 'Загружаем распознавание (один раз)…'); } });
    const worker = await workerP;
    const texts = [];
    for (idx = 0; idx < files.length; idx++) {
      label = files.length > 1 ? `Читаем скриншот ${idx + 1} из ${files.length}…` : 'Читаем скриншот…';
      onProgress(idx / files.length, label);
      const { data } = await worker.recognize(files[idx]);
      texts.push(data.text || '');
    }
    onProgress(1, 'Готово');
    return texts;
  }

  /* ---------- ИИ-распознавание фото и скриншотов (Claude, Anthropic API) ----------
     Читает вес на табло весов, понимает, что лежит на весах, и разбирает скриншоты чата
     (текст сообщений и фото с весами внутри них). Ключ API хранится только на этом телефоне
     (localStorage), в код сайта и в общую базу не попадает. Запрос идёт прямо с телефона в api.anthropic.com. */
  const AI_SDK = 'https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.11.0/+esm';
  const AI_MODEL = 'claude-opus-5-5';
  const AI_KEY = 'bc_ai_key_v1';
  const aiKey = () => { try { return localStorage.getItem(AI_KEY) || ''; } catch { return ''; } };
  const setAiKey = (k) => { try { if (k) localStorage.setItem(AI_KEY, k.trim()); else localStorage.removeItem(AI_KEY); } catch { /* приватный режим */ } };
  let sdkP = null;
  const loadSdk = () => sdkP || (sdkP = import(AI_SDK).then((m) => m.default || m.Anthropic).catch((e) => { sdkP = null; throw new Error('Нет связи: не загрузился модуль ИИ'); }));

  // Фото уменьшаем до 1568 px по длинной стороне (больше ИИ всё равно не использует) — дешевле и быстрее
  async function imageToBase64(file, maxSide = 1568) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('Не удалось открыть фото')); i.src = url; });
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.88).split(',')[1];
    } finally { URL.revokeObjectURL(url); }
  }

  const AI_SYSTEM = `Ты помогаешь су-шефу ресторана заполнять бланк списания продуктов с кухни.
На вход приходит одно изображение: либо скриншот WhatsApp-группы, куда повара пишут списание, либо фото продукта на кухонных весах.

Что вернуть: список строк списания. Для каждой строки:
- act — акт бланка:
  staff — питание персонала (пометки «стафф», «завтрак», «обед», «ужин», «персонал»);
  spoil — порча товаров и полуфабрикатов (испорченные продукты; фото продукта на весах без другой пометки — это порча);
  transfer — перемещение на бар («на бар», «перемещение»);
  topping — топинги для зала с кухни («топинг», «для зала», например хлеб на топинг);
  study — проработка; marketing — маркетинг, фотосъёмка;
  unknown — если по изображению акт определить нельзя.
  Пометка над списком в сообщении относится ко всем строкам этого сообщения.
- name — продукт по-русски, коротко и как на кухне: «Банан», «Брокколи Пф», «Окорочка». Если продукт написан в сообщении — возьми как написано, исправив только явные опечатки. Если только фото — назови, что видно на весах.
- qty и unit — количество в единицах бланка: unit одно из «кг», «шт», «л», «порц». Граммы переводи в кг (400г → 0.4 кг, «Фокачи 3800» без единицы — это граммы, 3.8 кг), мл — в л.
  Вес с табло весов читай точно, цифра в цифру, вместе с точкой (табло 0.452 kg → 0.452 кг). Учитывай тару только если на табло явно нетто.
- author и time — имя автора и время сообщения, как на скриншоте (пустая строка, если не видно).
- from_photo — true, если вес взят с фото весов.
- sure — false, если что-то прочитано неуверенно (размыто, обрезано, единица угадана).

Чего не делать: не включай служебные элементы WhatsApp (шапку, время в статус-строке, поле ввода, «Вы», упоминания @), не придумывай строки, которых нет. Фото, обрезанное краем скриншота так, что табло не видно, пропусти. Одно сообщение с двумя фото весов — две строки. Если списаний на изображении нет, верни пустой список.`;

  const AI_SCHEMA = {
    type: 'object',
    properties: {
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            act: { type: 'string', enum: ['staff', 'spoil', 'transfer', 'topping', 'study', 'marketing', 'unknown'] },
            name: { type: 'string' },
            qty: { type: 'number' },
            unit: { type: 'string', enum: ['кг', 'шт', 'л', 'порц'] },
            author: { type: 'string' },
            time: { type: 'string' },
            from_photo: { type: 'boolean' },
            sure: { type: 'boolean' },
          },
          required: ['act', 'name', 'qty', 'unit', 'author', 'time', 'from_photo', 'sure'],
          additionalProperties: false,
        },
      },
    },
    required: ['items'],
    additionalProperties: false,
  };

  // Понятное сообщение об ошибке API
  function aiError(Anthropic, e) {
    if (Anthropic && e instanceof Anthropic.AuthenticationError) return 'ИИ: ключ не подошёл. Проверьте ключ в настройках ИИ';
    if (Anthropic && e instanceof Anthropic.PermissionDeniedError) return 'ИИ: у ключа нет доступа к модели';
    if (Anthropic && e instanceof Anthropic.RateLimitError) return 'ИИ: слишком много запросов, попробуйте через минуту';
    if (Anthropic && e instanceof Anthropic.BadRequestError && /credit|balance|billing/i.test(e.message || '')) return 'ИИ: на счёте Anthropic закончились деньги';
    if (Anthropic && e instanceof Anthropic.APIConnectionError) return 'ИИ: нет связи с сервером';
    if (Anthropic && e instanceof Anthropic.APIError) return `ИИ: ошибка ${e.status || ''}. Попробуйте ещё раз`;
    return e && e.message ? e.message : 'ИИ: не удалось распознать';
  }

  // files → записи списания (тот же формат, что у разбора текста)
  async function aiRecognize(files, baseDate, onProgress = () => {}) {
    const key = aiKey();
    if (!key) throw new Error('ИИ не подключён');
    onProgress(0, 'Подключаем ИИ…');
    const Anthropic = await loadSdk();
    const client = new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
    const base = new Date((baseDate || new Date().toISOString().slice(0, 10)) + 'T00:00:00').getTime();
    const out = [];
    let done = 0;
    const one = async (file, idx) => {
      const data = await imageToBase64(file);
      let res;
      try {
        res = await client.beta.messages.create({
          model: AI_MODEL,
          max_tokens: 16000,
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default', // если модель откажется, запрос повторит запасная модель
          output_config: { effort: 'low', format: { type: 'json_schema', schema: AI_SCHEMA } },
          system: AI_SYSTEM,
          messages: [{ role: 'user', content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
            { type: 'text', text: 'Распознай списание на этом изображении.' },
          ] }],
        });
      } catch (e) { throw new Error(aiError(Anthropic, e)); }
      if (res.stop_reason === 'refusal') throw new Error('ИИ отказался обрабатывать это изображение');
      const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      let parsed;
      try { parsed = JSON.parse(text); } catch { throw new Error('ИИ вернул непонятный ответ, попробуйте ещё раз'); }
      for (const it of parsed.items || []) {
        const m = String(it.time || '').match(/(\d{1,2}):(\d{2})/);
        const at = m ? base + (+m[1] * 60 + +m[2]) * 60000 : 0;
        const name = cap(String(it.name || '').trim());
        out.push({
          kind: KINDS.some((k) => k.id === it.act) ? it.act : 'unknown',
          name, qty: Number.isFinite(it.qty) && it.qty > 0 ? Math.round(it.qty * 1000) / 1000 : null,
          unit: UNITS.includes(it.unit) ? it.unit : 'кг',
          by: String(it.author || '').replace(/^[~\s]+/, '').trim(), at, msg: `ai|${idx}|${it.author}|${it.time}`,
          src: it.from_photo ? 'фото с весами (ИИ)' : 'скриншот (ИИ)',
          ai: true, photo: !!it.from_photo, guess: !it.sure,
          check: !it.sure || it.act === 'unknown' || !name,
        });
      }
      done++;
      onProgress(done / files.length, files.length > 1 ? `ИИ читает: ${done} из ${files.length}…` : 'ИИ читает…');
    };
    onProgress(0.02, files.length > 1 ? `ИИ читает: 0 из ${files.length}…` : 'ИИ читает…');
    // по 3 изображения одновременно
    for (let i = 0; i < files.length; i += 3) await Promise.all(files.slice(i, i + 3).map((f, j) => one(f, i + j)));
    return out;
  }

  /* ---------- Бланк Excel: заполняем шаблон кухни ---------- */
  const EXCELJS = 'https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js';
  const TEMPLATE = 'templates/spisanie.xlsx';
  let libP = null;
  const loadLib = () => libP || (libP = new Promise((ok, fail) => {
    if (window.ExcelJS) return ok(window.ExcelJS);
    const s = document.createElement('script'); s.src = EXCELJS;
    s.onload = () => ok(window.ExcelJS); s.onerror = () => { libP = null; fail(new Error('Нет связи: не загрузился модуль Excel')); };
    document.head.appendChild(s);
  }));

  const U = { кг: 'Кг', шт: 'Шт', л: 'Л', порц: 'Порц' };
  // Одинаковые продукты одного акта складываются в одну строку
  function merge(items) {
    const map = new Map();
    for (const it of items) {
      const k = [String(it.name).trim().toLowerCase().replace(/ё/g, 'е'), it.unit].join('|');
      const cur = map.get(k);
      if (cur) cur.qty = Math.round(((cur.qty || 0) + (it.qty || 0)) * 1000) / 1000;
      else map.set(k, { name: String(it.name).trim(), unit: it.unit, qty: it.qty || 0 });
    }
    return [...map.values()];
  }

  // Где в шаблоне строки каждого акта (номера строк Excel) и в каких колонках что
  const LAYOUT = {
    transfer: { sheet: 'Порча и Перемещение', first: 6, rows: 5, name: 'B', unit: 'C', qty: 'D' },
    topping: { sheet: 'Порча и Перемещение', first: 17, rows: 9, name: 'B', unit: 'D', qty: 'C' },
    spoil: { sheet: 'Порча и Перемещение', first: 28, rows: 25, name: 'B', unit: 'C', qty: 'D' },
    staff: { sheet: 'Питание персонала', first: 6, rows: 29, name: 'B', unit: 'C', qty: 'D' },
    // в бланке кухни лист «Акт списания Проработка» озаглавлен «маркетинг фотосъемка», и наоборот —
    // заполняем по заголовку акта на листе, сами листы не переименовываем
    marketing: { sheet: 'Акт списания Проработка', first: 6, rows: 29, name: 'B', unit: 'C', qty: 'D' },
    study: { sheet: 'Акт списания Маркетинг', first: 6, rows: 29, name: 'B', unit: 'C', qty: 'D' },
  };
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  async function buildXlsx(dateStr, items) {
    const ExcelJS = await loadLib();
    const res = await fetch(TEMPLATE);
    if (!res.ok) throw new Error('Не нашли шаблон бланка');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const [y, m, d] = dateStr.split('-').map(Number);
    // дата текстом «04.12.2026»: числовой формат даты просмотрщик iPhone показывает иначе («338.12.2026»)
    const dateText = `${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}`;
    for (const [sheet, cell] of [['Порча и Перемещение', 'B1'], ['Питание персонала', 'A1']]) {
      const c = wb.getWorksheet(sheet).getCell(cell);
      c.value = dateText; c.numFmt = '@';
      // как дата-число в бланке: на первом листе справа, на листе стаффа — по центру (ячейка объединена)
      c.alignment = { ...(c.alignment || {}), horizontal: sheet === 'Питание персонала' ? 'center' : 'right' };
    }
    const dateWords = ` «${String(d).padStart(2, '0')}» _______  ${MONTHS[m - 1]}             ${y}г`;
    wb.getWorksheet('Акт списания Проработка').getCell('A1').value = dateWords;
    wb.getWorksheet('Акт списания Маркетинг').getCell('A1').value = dateWords;

    // снизу вверх: если строк не хватит и придётся добавить, верхние акты не сдвинутся
    for (const kind of ['spoil', 'topping', 'transfer', 'staff', 'marketing', 'study']) {
      const L = LAYOUT[kind];
      const ws = wb.getWorksheet(L.sheet);
      const list = merge(items.filter((i) => i.kind === kind));
      const extra = list.length - L.rows;
      if (extra > 0) ws.duplicateRow(L.first + L.rows - 1, extra, true); // копия последней строки с её оформлением
      list.forEach((it, i) => {
        const r = L.first + i;
        ws.getCell(`A${r}`).value = i + 1;
        ws.getCell(`${L.name}${r}`).value = it.name;
        ws.getCell(`${L.unit}${r}`).value = U[it.unit] || it.unit;
        const c = ws.getCell(`${L.qty}${r}`);
        c.value = it.qty; c.numFmt = '0.###';
      });
    }
    const buf = await wb.xlsx.writeBuffer();
    return new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  return { KINDS, UNITS, parse, parseOcr, fixOcr, ocrImages, aiRecognize, aiKey, setAiKey, AI_SYSTEM, AI_SCHEMA, splitMessages, qtyOf, detect, merge, buildXlsx, loadLib, LAYOUT };
})();
if (typeof module !== 'undefined') module.exports = Writeoff;
