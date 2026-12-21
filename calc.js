/* «Смены» — общий расчёт для календаря и бота.
   Календарь (index.html) и бот (worker.js) считают деньги и баллы ОДНОЙ этой функцией,
   поэтому цифры в приложении и в боте всегда совпадают.
   Любое изменение здесь сначала проверяется тестами (calc_test.js) — без них ничего не выкладывается.

   Данные D = { months, points, totals, settings } — как их хранит календарь:
     months["2026-10"] = { 17: "w", 18: "o", ... }   w смена · x доп. смена · o выходной · s больничный · a прогул · l опоздание (>15 мин, не идёт в премию)
     points["2026-10"] = { 17: 26, ... }             баллы за смену
     totals["2026-10"] = { pts, upTo, dp }           общее количество баллов из системы «по число включительно»
     sen["2026-12"] = { 15: "w", ... }               смены старшего механика — отдельный календарь, отдельная должность
   now = { y, m, d, hm } — сегодняшний день (месяц с нуля) и минуты от полуночи; без него смена не считается идущей. */
(function (G) {
  "use strict";
  const VERSION = 1;
  const key = (y, m) => y + "-" + String(m + 1).padStart(2, "0");
  const ord = (y, m, d) => Date.UTC(y, m, d);
  const DEF = { rate: 5800, pct: 27, minPts: 18, maxPts: 24 };
  const TYPES0 = { x: { pay: null, bonus: true }, s: { pay: 0, bonus: false }, a: { pay: 0, bonus: false }, l: { pay: null, bonus: false } };
  const KNOWN = { w: 1, x: 1, o: 1, s: 1, a: 1, l: 1 };
  // Старые записи хранили true вместо типа — это обычная смена
  const tp = v => v === true ? "w" : KNOWN[v] ? v : null;

  // Правило про опоздания действует с 14.11.2026: раньше этой даты отметка «опоздание» не ставится,
  // а если всё же стоит (старая копия, импорт) — считается обычной сменой.
  const LATE_FROM = "2026-11-14";
  const lateOk = (y, m, d) => key(y, m) + "-" + String(d).padStart(2, "0") >= LATE_FROM;
  const tpOn = (v, y, m, d) => { const t = tp(v); return t === "l" && !lateOk(y, m, +d) ? "w" : t; };
  function opts(settings) {
    const s = Object.assign({}, DEF, settings || {});
    s.rate = +s.rate; s.pct = +s.pct; s.minPts = +s.minPts; s.maxPts = +s.maxPts;
    s.types = Object.assign({}, TYPES0, s.types || {});
    // Старший механик — отдельная должность со своим календарём (D.sen): своя оплата за смену и премия от смен (без баллов).
    // Смены механика и старшего не смешиваются, деньги за месяц складываются (владелец, дек 2026). Дата from на расчёт не влияет.
    // Условия выдаёт бот после входа через Telegram — в коде их нет (NDA); без них должность не действует.
    const sn = s.sen, num = v => v != null && v !== "" && isFinite(+v);
    s.sen = sn && typeof sn === "object" && /^\d{4}-\d{2}-\d{2}$/.test(sn.from || "") && num(sn.rate) && num(sn.pct)
      ? { from: sn.from, rate: +sn.rate, pct: +sn.pct } : null;
    s.senSt = s.sen ? Object.assign({}, s, { rate: s.sen.rate }) : null;
    return s;
  }
  const dstr = (y, m, d) => key(y, m) + "-" + String(d).padStart(2, "0");
  // Календарь механика — всегда смены механика; смены старшего — в своём календаре D.sen
  const senOn = () => false;
  const payOn = (st, t) => pay(st, t);
  const pay = (st, t) => t === "w" ? st.rate : t === "o" ? 0 :
    (st.types[t] && st.types[t].pay != null && st.types[t].pay !== "" ? +st.types[t].pay : st.rate);
  const inBonus = (st, t) => t === "w" ? true : t === "o" ? false : !!(st.types[t] && st.types[t].bonus);
  const isShift = t => t === "w" || t === "x";
  // Премия ступенями. Норма — minPts (18) баллов за смену. Перевыполнение нормы на 11,11% / 22,22% / 33,33%
  // (средний 20 / 22 / 24) даёт 14% / 20% / 27% к окладу; ниже первой ступени — 0.
  // Ступени делят отрезок «норма → полная премия» на три равные части; проценты — доли максимальной премии.
  const STEP_SHARE = [14 / 27, 20 / 27, 1];
  function steps(st) {
    const lo = st.minPts, hi = st.maxPts;
    if (!(hi > lo)) return [{ p: hi, pct: st.pct }];
    return STEP_SHARE.map((k, i) => ({ p: Math.round((lo + (hi - lo) * (i + 1) / 3) * 100) / 100, pct: Math.round(st.pct * k * 100) / 100 }));
  }
  function pctFor(st, p) {
    if (p == null) return st.pct;
    let r = 0;
    for (const s of steps(st)) if (p >= s.p - 1e-9) r = s.pct;
    return r;
  }
  const level = (st, p) => p >= st.maxPts ? "full" : p >= st.minPts ? "mid" : "low";

  // Оплата — за календарный месяц m. Премия — за смены с 21 числа прошлого месяца по 20 число месяца m включительно.
  function calc(D, y, m, now) {
    const st = opts(D.settings), months = D.months || {}, pts = D.points || {}, totals = D.totals || {};
    const cur = months[key(y, m)] || {};
    const py = m === 0 ? y - 1 : y, pm = m === 0 ? 11 : m - 1, prev = months[key(py, pm)] || {};
    const cnt = { w: 0, x: 0, s: 0, a: 0, o: 0, l: 0 };
    let base = 0;
    for (const d in cur) { const t = tpOn(cur[d], y, m, d); if (!t) continue; cnt[t]++; base += payOn(st, t, y, m, d); }
    let bonusBase = 0, bonusDays = 0, scored = 0, ptsSum = 0, senBase = 0, senDays = 0, senPay = 0, senCnt = 0;
    // Смены старшего механика: оплата за месяц и премия — процент от оплаты смен периода, баллы не нужны
    const SM = st.sen ? D.sen || {} : {}, sCur = SM[key(y, m)] || {}, sPrev = SM[key(py, pm)] || {};
    for (const d in sCur) { const t = tpOn(sCur[d], y, m, d); if (!t) continue; senPay += pay(st.senSt, t); if (t !== "o") senCnt++; }
    const addSen = (days, from, to, mo, yy) => { for (const d in days) { const t = tpOn(days[d], yy, mo, d); if (!t || +d < from || +d > to || !inBonus(st, t)) continue; senBase += pay(st.senSt, t); senDays++; } };
    addSen(sPrev, 21, 31, pm, py); addSen(sCur, 1, 20, m, y);
    const lv = { full: 0, mid: 0, low: 0 }, list = [], dates = [];
    const add = (days, P, from, to, mo, yy) => {
      for (const d in days) {
        const t = tpOn(days[d], yy, mo, d);
        if (!t || +d < from || +d > to || !inBonus(st, t)) continue;
        const o = ord(yy, mo, +d);
        bonusBase += pay(st, t); bonusDays++; dates.push(o);
        const p = P && P[d] != null ? +P[d] : null;
        if (p != null) { scored++; ptsSum += p; lv[level(st, p)]++; list.push({ o, yy, mo, d: +d, p }); }
      }
    };
    add(prev, pts[key(py, pm)], 21, 31, pm, py);
    add(cur, pts[key(y, m)], 1, 20, m, y);

    // Сегодняшняя смена, пока идёт (до конца смены), не считается отработанной:
    // её баллы — частичные. Они видны в сумме, но не портят средний и цель на день.
    const tOrd = now ? ord(now.y, now.m, now.d) : -1;
    const [eh, em] = String((st.shift || {}).to || "21:30").split(":").map(Number);
    const live = !!now && dates.includes(tOrd) && now.hm < (isFinite(eh) ? eh : 21) * 60 + (isFinite(em) ? em : 30);
    const todayIt = list.find(it => it.o === tOrd);
    let pSum = ptsSum, pDone = scored, part = 0, counted = !!todayIt;
    // Общее количество из системы «по число включительно» + дневные баллы смен после этого числа
    const T0 = totals[key(y, m)], manual = !!(T0 && T0.pts != null && T0.upTo);
    if (manual) {
      const [ly, lm, ld] = String(T0.upTo).split("-").map(Number), lim = ord(ly, lm - 1, ld);
      let aSum = 0, aCnt = 0;
      for (const it of list) if (it.o > lim) { aSum += it.p; aCnt++; }
      // Баллы дня «по число», изменённые после сохранения общего (ремонт добавили или убрали), меняют итог
      let dl = 0;
      // Общее меньше баллов самого дня «по число» — значит, в него не вошли ремонты этого дня: считаем их сверху
      const dp0 = T0.dp != null && +T0.pts < +T0.dp ? 0 : +T0.dp || 0;
      if (T0.dp != null) { const li = list.find(it => it.o === lim); dl = (li ? li.p : 0) - dp0; }
      pSum = +T0.pts + aSum + dl;
      pDone = dates.filter(o => o <= lim).length + aCnt;
      counted = tOrd <= lim || !!todayIt;
      if (live && todayIt && (tOrd > lim || (T0.dp != null && tOrd === lim))) part = todayIt.p;
    } else if (live && todayIt) part = todayIt.p;
    if (live && counted) pDone--;

    const avgP = pDone ? (pSum - part) / pDone : null;
    const senPct = st.sen ? st.sen.pct : 0, senBonus = senBase * senPct / 100;
    // Баллов за период ещё нет — премия считается полной (прогноз «всё по норме»); так решил владелец, дек 2026
    const bonusPct = pctFor(st, avgP);
    const bonus = bonusBase * bonusPct / 100 + senBonus, bonusMax = bonusBase * st.pct / 100 + senBonus;
    const goal = bonusDays * st.maxPts, left = bonusDays - pDone, need = goal - pSum;
    const perDay = need <= 0 ? 0 : left > 0 ? Math.ceil(need / left * 10 - 1e-9) / 10 : null;
    // Следующая ступень: сколько баллов за период нужно набрать (при всех сменах периода) и сколько она добавит
    const STs = steps(st), done = pSum - part;
    const nx = avgP == null ? null : STs.find(s => s.pct > bonusPct);
    const nextStep = nx ? { p: nx.p, pct: nx.pct, need: Math.max(0, Math.ceil(nx.p * bonusDays - done - 1e-9)), gain: bonusBase * (nx.pct - bonusPct) / 100 } : null;
    // Цена балла: средняя прибавка премии на один балл до следующей ступени
    const price = nextStep && nextStep.need > 0 ? nextStep.gain / nextStep.need : 0;
    // Запас: на сколько баллов можно недобрать и сохранить полную премию
    const surplus = pDone ? done - pDone * st.maxPts : 0;
    // Прогноз, если остальные смены будут ровно по норме
    const projAvg = bonusDays ? (pSum - part + left * st.maxPts) / bonusDays : null;
    const projBonus = bonusBase * pctFor(st, projAvg) / 100 + senBonus;
    return {
      cnt, base: base + senPay, mechBase: base, bonus, bonusMax, bonusBase, bonusPct, total: base + senPay + bonus,
      bonusDays, scored, ptsSum, avg: scored ? ptsSum / scored : null, lv, list, dates, pm,
      pSum, pDone, avgP, avgSrc: manual ? "manual" : (scored ? "daily" : "none"), live, part,
      goal, left, need, perDay, price, surplus, projBonus, nextStep, steps: STs,
      senBase, senDays, senBonus, senPct, senPay, senCnt,
    };
  }
  // Какой премиальный период у дня: с 21 числа — уже следующий месяц
  const periodOf = (y, m, d) => d >= 21 ? { y: m === 11 ? y + 1 : y, m: (m + 1) % 12 } : { y, m };
  // Цель на смену: фактически нужное, округлённое вверх, но не ниже дневного минимума
  const goalDay = (st, v) => Math.max(Math.ceil(v - 1e-9), st.minPts);

  // ---------- Выплаты ----------
  const PAYDEF = { adv: 20, sal: 5, mode: "fixed", fix: 43300, ndfl: false };
  // Старые настройки без отметки pv:2 сбрасываются на действующие правила
  function payCfg(settings) { let p = (settings && settings.payout) || {}; if (!p.pv) p = { ndfl: !!p.ndfl }; return Object.assign({}, PAYDEF, p); }
  const netv = (settings, v) => payCfg(settings).ndfl ? v * 0.87 : v;
  // Аванс за месяц: фиксированная сумма (если в месяце есть отметки) или оплата смен с 1 по 15 число
  function advance(D, y, m) {
    const P = payCfg(D.settings), st = opts(D.settings), days = (D.months || {})[key(y, m)] || {}, sdays = st.sen ? ((D.sen || {})[key(y, m)] || {}) : {};
    if (P.mode === "fixed") return Object.keys(days).length || Object.keys(sdays).length ? Math.max(0, +P.fix || 0) : 0;
    let s = 0;
    for (const d in days) { const t = tp(days[d]); if (t && +d <= 15) s += pay(st, t); }
    for (const d in sdays) { const t = tp(sdays[d]); if (t && +d <= 15) s += pay(st.senSt, t); }
    return netv(D.settings, s);
  }
  // Зарплата за месяц: всё за месяц (смены и премия) минус аванс; приходит в следующем месяце
  const salary = (D, y, m, now) => Math.max(0, netv(D.settings, calc(D, y, m, now).total) - advance(D, y, m));
  // Выплата в выходной или праздник переносится на ближайший рабочий день раньше (ст. 136 ТК РФ)
  const HOLI = ["01-01", "01-02", "01-03", "01-04", "01-05", "01-06", "01-07", "01-08", "02-23", "03-08", "05-01", "05-09", "06-12", "11-04"];
  // Выходные по переносу в конкретный год (производственный календарь); 31.12.2026 — выходной (подтвердил владелец)
  const HOLI_Y = { 2026: ["12-31"] };
  function payDay(y, m, d) {
    let o = ord(y, m, d);
    for (let i = 0; i < 14; i++) {
      const x = new Date(o), g = x.getUTCDay(), md = String(x.getUTCMonth() + 1).padStart(2, "0") + "-" + String(x.getUTCDate()).padStart(2, "0");
      if (g !== 0 && g !== 6 && !HOLI.includes(md) && !(HOLI_Y[x.getUTCFullYear()] || []).includes(md)) break;
      o -= 864e5;
    }
    const x = new Date(o);
    return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() };
  }
  const dim = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  // Даты выплат за месяц m: аванс в этом месяце, зарплата — в следующем
  function payDates(settings, y, m) {
    const P = payCfg(settings), ny = m === 11 ? y + 1 : y, nm = (m + 1) % 12;
    return {
      adv: payDay(y, m, Math.min(Math.max(1, +P.adv || 20), dim(y, m))),
      sal: payDay(ny, nm, Math.min(Math.max(1, +P.sal || 5), dim(ny, nm))),
    };
  }

  // ---------- Парт-тайм: ремонт байков за деньги ----------
  // Каждый ремонт хранится как [тип, сумма] — сумма запоминается в момент записи,
  // поэтому смена цен не меняет уже заработанное.
  // Ставки по датам: с какого дня (включительно) какие цены. Новые — первыми.
  const PT_RATES = [
    { from: "2026-11-12", p: { n: 90, l: 200, m: 400, h: 800, s: 1250 } },
    { from: "", p: { n: 100, l: 230, m: 450, h: 900, s: 1400 } },
  ];
  const PT_PRICES = PT_RATES[0].p;
  const PT_NAMES = { n: "без типа", l: "лёгкий", m: "средний", h: "тяжёлый", s: "сверхтяжёлый" };
  const ptRate = id => (id ? PT_RATES.find(r => id >= r.from) : PT_RATES[0]).p;
  // Цены на день id ("2026-11-12"; без даты — текущие). Свои цены из настроек важнее ставок.
  const ptPrices = (settings, id) => {
    const out = Object.assign({}, ptRate(id)), p = (settings && settings.pt && settings.pt.prices) || {};
    for (const c in out) if (p[c] != null && isFinite(+p[c]) && +p[c] >= 0) out[c] = +p[c];
    return out;
  };
  // Переход на новые ставки. Свои цены, совпадающие со старой ставкой, убираются из настроек,
  // а ремонты с даты новой ставки, записанные по старой цене, получают новую. Повторный вызов ничего не меняет.
  // Возвращает { prices, days } — prices: новые свои цены или null, если менять нечего; days: { id: новый список }.
  function ptFix(days, settings) {
    const own = (settings && settings.pt && settings.pt.prices) || {}, keep = {};
    let pricesChanged = false;
    for (const c in own) {
      if (PT_RATES.slice(1).some(r => +own[c] === r.p[c] && +own[c] !== PT_PRICES[c])) pricesChanged = true;
      else keep[c] = own[c];
    }
    const out = {};
    for (let i = 0; i < PT_RATES.length - 1; i++) {
      const cur = PT_RATES[i], prev = PT_RATES[i + 1], next = PT_RATES[i - 1];
      for (const id in days || {}) {
        if (id < cur.from || (next && id >= next.from)) continue;
        const L = (days[id] || {}).pt; if (!L || !L.length) continue;
        let changed = false;
        const N = L.map(it => {
          if (keep[it[0]] == null && +it[1] === prev.p[it[0]] && prev.p[it[0]] !== cur.p[it[0]]) { changed = true; return [it[0], cur.p[it[0]]]; }
          return it;
        });
        if (changed) out[id] = N;
      }
    }
    return { prices: pricesChanged ? keep : null, days: out };
  }
  // Один день: сумма, сколько байков и сколько каких типов
  function ptDay(list) {
    let sum = 0; const by = {};
    for (const it of list || []) { sum += +it[1] || 0; by[it[0]] = (by[it[0]] || 0) + 1; }
    return { sum, bikes: (list || []).length, by };
  }
  // Месяц: days = { "2026-10-21": { pt: [["l", 230], …] }, … }
  function ptMonth(days, y, m) {
    const pre = key(y, m) + "-", by = {}, perDay = {};
    let sum = 0, bikes = 0, n = 0, best = null;
    for (const id in days || {}) {
      if (id.indexOf(pre) !== 0) continue;
      const L = (days[id] || {}).pt; if (!L || !L.length) continue;
      const r = ptDay(L), d = +id.slice(8);
      perDay[d] = r.sum; sum += r.sum; bikes += r.bikes; n++;
      for (const c in r.by) by[c] = (by[c] || 0) + r.by[c];
      if (!best || r.sum > best.sum) best = { d, sum: r.sum, bikes: r.bikes };
    }
    return { sum, bikes, days: n, best, by, perDay, avg: n ? sum / n : 0 };
  }

  // ---------- Парт-тайм: выплата раз в неделю, по четвергам ----------
  // Отчётная неделя — четверг…среда. В среду неделя закрывается, деньги за неё приходят на следующий день,
  // в четверг. Например, неделя 22–28 октября → выплата в четверг 29 октября.
  const PT_PAY_WD = 4;                               // 4 = четверг (0 — воскресенье)
  const ymd = t => ({ y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() });
  const utc = (y, m, d) => new Date(Date.UTC(y, m, d));
  const idOf = t => t.toISOString().slice(0, 10);   // "2026-10-26"
  // Неделя (пн–вс), в которую попадает день: начало, конец, день выплаты и сумма
  function ptWeek(days, y, m, d) {
    const t = utc(y, m, d), back = (t.getUTCDay() - PT_PAY_WD + 7) % 7;   // сколько дней назад был четверг
    const mon = utc(y, m, d - back), sun = utc(y, m, d - back + 6), pay = utc(y, m, d - back + 7); // чт…ср, выплата — следующий чт
    let sum = 0, bikes = 0, n = 0;
    for (let i = 0; i < 7; i++) {
      const L = ((days || {})[idOf(utc(y, m, d - back + i))] || {}).pt;
      if (L && L.length) { const r = ptDay(L); sum += r.sum; bikes += r.bikes; n++; }
    }
    return { from: ymd(mon), to: ymd(sun), pay: ymd(pay), sum, bikes, days: n };
  }
  // Ближайшая выплата, если сегодня y-m-d: в четверг — сегодняшняя, иначе — следующий четверг.
  // Она за неделю чт–ср, которая закончилась накануне этого четверга.
  function ptNextPay(days, y, m, d) {
    const t = utc(y, m, d), ahead = (PT_PAY_WD - t.getUTCDay() + 7) % 7;
    const thu = utc(y, m, d + ahead), w = ymd(utc(thu.getUTCFullYear(), thu.getUTCMonth(), thu.getUTCDate() - 7));
    return ptWeek(days, w.y, w.m, w.d);
  }
  // Все недели, которые задевают месяц (для списка «по неделям»)
  function ptWeeks(days, y, m) {
    const out = [], last = dim(y, m);
    for (let d = 1; d <= last; d += 7) out.push(ptWeek(days, y, m, d));
    const w = ptWeek(days, y, m, last); if (!out.length || out[out.length - 1].from.d !== w.from.d || out[out.length - 1].from.m !== w.from.m) out.push(w);
    return out;
  }

  G.SmenyCalc = { senOn, payOn, steps, LATE_FROM, lateOk, PT_PRICES, PT_RATES, PT_NAMES, ptRate, ptPrices, ptFix, ptDay, ptMonth, ptWeek, ptNextPay, ptWeeks, VERSION, key, ord, opts, tp, tpOn, pay, inBonus, isShift, pctFor, level, calc, periodOf, goalDay,
    PAYDEF, payCfg, netv, advance, salary, HOLI, HOLI_Y, payDay, payDates, dim };
})(typeof globalThis !== "undefined" ? globalThis : this);
