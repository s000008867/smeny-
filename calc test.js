// Проверки общего расчёта «Смен». Запуск: node --test calc_test.js
// Выкладка (GitHub Actions) идёт только если все проверки прошли.
const test = require("node:test");
const assert = require("node:assert/strict");
require("./calc.js");
const S = globalThis.SmenyCalc;

const ST = { rate: 5800, pct: 27, minPts: 18, maxPts: 24, shift: { from: "09:30", to: "21:30" } };
const k = (y, m) => S.key(y, m);
// Октябрь 2026: период премии 21 сен – 20 окт. Смены 22, 24, 26, 28, 30 сен и 2, 4 … 20 окт.
function oct(points = {}, extra = {}) {
  const sep = {}, octM = {};
  for (let d = 22; d <= 30; d += 2) sep[d] = "w";
  for (let d = 2; d <= 30; d += 2) octM[d] = "w";
  return Object.assign({ months: { [k(2026, 8)]: sep, [k(2026, 9)]: octM }, points: { [k(2026, 8)]: points.sep || {}, [k(2026, 9)]: points.oct || {} }, totals: {}, settings: ST }, extra);
}
const AFTER = { y: 2026, m: 10, d: 1, hm: 600 }; // 1 ноября — период закрыт, смен «сегодня» нет
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, (msg || "") + " ожидалось " + b + ", получилось " + a);

test("оплата смен за месяц; без баллов премия не начисляется, только прогноз", () => {
  const c = S.calc(oct(), 2026, 9, AFTER);
  assert.equal(c.cnt.w, 15);
  assert.equal(c.base, 15 * 5800);
  assert.equal(c.bonusDays, 15);                    // 5 в сентябре + 10 в октябре по 20-е
  assert.equal(c.bonusPct, 0);                      // баллов нет — премию не угадываем (просьба владельца, дек 2026)
  assert.equal(c.bonus, 0);
  near(c.total, c.base);
  near(c.projBonus, 15 * 5800 * 0.27);              // прогноз «если всё по норме» остаётся
  near(c.bonusMax, 15 * 5800 * 0.27);
});

test("процент премии ступенями: 20 → 14%, 22 → 20%, 24 → 27%, ниже 20 — 0", () => {
  const st = S.opts(ST);
  assert.deepEqual(S.steps(st), [{ p: 20, pct: 14 }, { p: 22, pct: 20 }, { p: 24, pct: 27 }]);
  assert.equal(S.pctFor(st, 17.9), 0);
  assert.equal(S.pctFor(st, 19.99), 0);
  assert.equal(S.pctFor(st, 20), 14);
  assert.equal(S.pctFor(st, 21.9), 14);
  assert.equal(S.pctFor(st, 22), 20);
  assert.equal(S.pctFor(st, 23.5), 20);
  assert.equal(S.pctFor(st, 24), 27);
  assert.equal(S.pctFor(st, 40), 27);
  // пример из правил: 15 смен, норма 270; 300 баллов (+11,11%) → 14%, 330 → 20%, 360 → 27%
  assert.equal(S.pctFor(st, 300 / 15), 14);
  assert.equal(S.pctFor(st, 330 / 15), 20);
  assert.equal(S.pctFor(st, 360 / 15), 27);
});

test("следующая ступень: сколько баллов не хватает и сколько она добавит", () => {
  // все 15 смен периода отработаны, по 21 баллу → 315, ступень 14%; до 22 (330) не хватает 15
  const P = { sep: {}, oct: {} };
  for (let d = 22; d <= 30; d += 2) P.sep[d] = 21;
  for (let d = 2; d <= 20; d += 2) P.oct[d] = 21;
  const c = S.calc(oct(P), 2026, 9, AFTER);
  assert.equal(c.bonusPct, 14);
  assert.equal(c.nextStep.pct, 20);
  assert.equal(c.nextStep.need, 15);
  near(c.nextStep.gain, 15 * 5800 * 0.06);
});

test("опоздание: смена оплачивается, но не идёт в премию и её баллы не считаются", () => {
  // тот же октябрьский график месяцем позже (период 21 окт – 20 ноя): опоздание 16 ноября
  const D0 = oct({ oct: { 2: 10, 4: 24 } }), sh = o => ({ [k(2026, 9)]: o[k(2026, 8)], [k(2026, 10)]: o[k(2026, 9)] });
  const D = { months: sh(D0.months), points: sh(D0.points), totals: {}, settings: ST };
  D.months[k(2026, 10)][16] = "l"; D.points[k(2026, 10)] = { 16: 10, 4: 24 }; D.months[k(2026, 10)][2] = "w";
  const c = S.calc(D, 2026, 10, { y: 2026, m: 11, d: 1, hm: 600 });
  assert.equal(c.cnt.l, 1);
  assert.equal(c.base, 15 * 5800);                  // оклад за смену с опозданием платится
  assert.equal(c.bonusDays, 14);                    // а в премию она не входит
  assert.equal(c.pSum, 24);                         // 10 баллов дня с опозданием не учтены
});

test("средний по дневным баллам", () => {
  const P = { sep: { 22: 24, 24: 24, 26: 24, 28: 24, 30: 24 }, oct: { 2: 21, 4: 21, 6: 21, 8: 21, 10: 21, 12: 21, 14: 21, 16: 21, 18: 21, 20: 21 } };
  const c = S.calc(oct(P), 2026, 9, AFTER);
  assert.equal(c.pSum, 5 * 24 + 10 * 21);
  assert.equal(c.pDone, 15);
  near(c.avgP, 22);
  near(c.bonus, 15 * 5800 * S.pctFor(S.opts(ST), 22) / 100);
});

test("общее количество из системы + смены после даты", () => {
  // 358 баллов по 14 октября включительно (12 смен), потом 16 и 18 по 26 баллов
  const D = oct({ oct: { 14: 30, 16: 26, 18: 26 } }, { totals: { [k(2026, 9)]: { pts: 358, upTo: "2026-10-14", dp: 30 } } });
  const c = S.calc(D, 2026, 9, AFTER);
  assert.equal(c.avgSrc, "manual");
  assert.equal(c.pSum, 358 + 26 + 26);
  assert.equal(c.pDone, 12 + 2);
});

test("ремонт добавили или убрали в день «по число» — итог меняется (баг 358/373)", () => {
  const T = { pts: 358, upTo: "2026-10-14", dp: 30 };
  const base = S.calc(oct({ oct: { 14: 30 } }, { totals: { [k(2026, 9)]: T } }), 2026, 9, AFTER).pSum;
  const plus = S.calc(oct({ oct: { 14: 34 } }, { totals: { [k(2026, 9)]: T } }), 2026, 9, AFTER).pSum;
  const minus = S.calc(oct({ oct: { 14: 24 } }, { totals: { [k(2026, 9)]: T } }), 2026, 9, AFTER).pSum;
  assert.equal(base, 358);
  assert.equal(plus, 362);   // +4 балла ремонтом
  assert.equal(minus, 352);  // ремонт на 6 баллов убрали
  // Все ремонты дня убрали — общее уменьшается на баллы этого дня
  assert.equal(S.calc(oct({}, { totals: { [k(2026, 9)]: T } }), 2026, 9, AFTER).pSum, 328);
});

test("идущая смена: её баллы видны в сумме, но не портят средний", () => {
  const P = { sep: { 22: 24, 24: 24, 26: 24, 28: 24, 30: 24 }, oct: { 2: 24, 4: 24, 6: 24, 8: 24, 10: 24, 12: 24, 14: 24, 16: 5 } };
  const during = S.calc(oct(P), 2026, 9, { y: 2026, m: 9, d: 16, hm: 13 * 60 });
  assert.equal(during.live, true);
  assert.equal(during.part, 5);
  assert.equal(during.pDone, 12);        // сегодняшняя ещё не отработана
  near(during.avgP, 24);                 // 5 частичных баллов средний не роняют
  const after = S.calc(oct(P), 2026, 9, { y: 2026, m: 9, d: 16, hm: 22 * 60 });
  assert.equal(after.live, false);
  assert.equal(after.pDone, 13);
  assert.ok(after.avgP < 24);
});

test("новый ремонт во время смены не поднимает норму на день (баг 358→362)", () => {
  const now = { y: 2026, m: 9, d: 16, hm: 14 * 60 };
  const P = n => ({ sep: { 22: 20, 24: 20, 26: 20, 28: 20, 30: 20 }, oct: { 2: 20, 4: 20, 6: 20, 8: 20, 10: 20, 12: 20, 14: 20, 16: n } });
  let prev = Infinity;
  for (const n of [0, 2, 6, 12, 20]) {
    const c = S.calc(oct(P(n)), 2026, 9, now);
    assert.ok(c.perDay <= prev, "норма выросла при " + n + " баллах: " + c.perDay);
    prev = c.perDay;
  }
});

test("смена с 21 числа идёт в премию следующего месяца, декабрь → январь", () => {
  assert.deepEqual(S.periodOf(2026, 9, 21), { y: 2026, m: 10 });
  assert.deepEqual(S.periodOf(2026, 9, 20), { y: 2026, m: 9 });
  assert.deepEqual(S.periodOf(2026, 11, 25), { y: 2027, m: 0 });
});

test("цель на смену — вверх до целого и не ниже минимума", () => {
  const st = S.opts(ST);
  assert.equal(S.goalDay(st, 24.1), 25);
  assert.equal(S.goalDay(st, 10), 18);
});

test("аванс фиксированный 43 300 ₽ при любом числе смен", () => {
  const D = oct();
  assert.equal(S.advance(D, 2026, 9), 43300);
  assert.equal(S.advance({ ...D, months: { [k(2026, 9)]: { 3: "w" } } }, 2026, 9), 43300);
  assert.equal(S.advance(D, 2026, 11), 0); // в месяце нет отметок — аванса нет
  const c = S.calc(D, 2026, 9, AFTER);
  near(S.salary(D, 2026, 9, AFTER), c.total - 43300);
});

test("старые настройки выплат без отметки сбрасываются на 20/5 и 43 300", () => {
  const P = S.payCfg({ payout: { adv: 25, mode: "half" } });
  assert.equal(P.adv, 20); assert.equal(P.sal, 5); assert.equal(P.mode, "fixed"); assert.equal(P.fix, 43300);
  assert.equal(S.payCfg({ payout: { adv: 25, sal: 10, mode: "fixed", fix: 40000, pv: 2 } }).adv, 25);
});

test("выплата в выходной или праздник — раньше, в ближайший рабочий день", () => {
  assert.deepEqual(S.payDay(2026, 5, 20), { y: 2026, m: 5, d: 19 });   // сб 20 июня → пт 19
  assert.deepEqual(S.payDay(2026, 8, 20), { y: 2026, m: 8, d: 18 });   // вс 20 сентября → пт 18
  assert.deepEqual(S.payDay(2026, 9, 20), { y: 2026, m: 9, d: 20 });   // вт 20 октября — без переноса
  assert.deepEqual(S.payDay(2027, 0, 5), { y: 2026, m: 11, d: 30 });   // 5 января праздники, 31.12.2026 выходной по переносу → ср 30 декабря
  const d = S.payDates({}, 2026, 11);
  assert.deepEqual(d.adv, { y: 2026, m: 11, d: 18 });                  // аванс за декабрь: вс 20 → пт 18
  assert.deepEqual(d.sal, { y: 2026, m: 11, d: 30 });                  // зарплата за декабрь: 5 января → 30 декабря
});

test("старые отметки true считаются обычной сменой, мусор пропускается", () => {
  const D = { months: { [k(2026, 9)]: { 1: true, 2: "w", 3: "zzz" } }, points: {}, totals: {}, settings: ST };
  const c = S.calc(D, 2026, 9, AFTER);
  assert.equal(c.cnt.w, 2);
  assert.equal(c.base, 2 * 5800);
});

test("доп. смена: своя ставка и участие в премии из настроек", () => {
  const st = { ...ST, types: { x: { pay: 7000, bonus: true }, s: { pay: 0, bonus: false }, a: { pay: 0, bonus: false } } };
  const D = { months: { [k(2026, 9)]: { 1: "x", 2: "s", 3: "a", 4: "o" } }, points: {}, totals: {}, settings: st };
  const c = S.calc(D, 2026, 9, AFTER);
  assert.equal(c.base, 7000);
  assert.equal(c.bonusDays, 1);
});

test("общее 0 в первый день периода во время смены — сегодняшние ремонты считаются (баг 34/12)", () => {
  // 21 окт: смена идёт, сохранили «общее 0 по 21 окт», когда за день было 22, потом стало 34
  const D = { months: { [k(2026, 9)]: { 21: "x" } }, points: { [k(2026, 9)]: { 21: 34 } },
    totals: { [k(2026, 10)]: { pts: 0, upTo: "2026-10-21", dp: 22 } }, settings: ST };
  const c = S.calc(D, 2026, 10, { y: 2026, m: 9, d: 21, hm: 20 * 60 });
  assert.equal(c.pSum, 34);
});

test("парт-тайм: цены по умолчанию и свои", () => {
  assert.deepEqual(S.ptPrices({}), { n: 90, l: 200, m: 400, h: 800, s: 1250 });
  assert.equal(S.ptPrices({ pt: { prices: { m: 500 } } }).m, 500);
  assert.equal(S.ptPrices({ pt: { prices: { m: "abc" } } }).m, 400); // мусор не ломает цену
});

test("парт-тайм: ставки с 12 ноября 2026", () => {
  assert.deepEqual(S.ptPrices({}, "2026-11-11"), { n: 100, l: 230, m: 450, h: 900, s: 1400 });
  assert.deepEqual(S.ptPrices({}, "2026-11-12"), { n: 90, l: 200, m: 400, h: 800, s: 1250 });
  assert.equal(S.ptPrices({ pt: { prices: { l: 210 } } }, "2026-11-01").l, 210);
});

test("парт-тайм: переход на новые ставки", () => {
  const days = {
    "2026-11-11": { pt: [["l", 230]] },                      // до новой ставки — не трогаем
    "2026-11-12": { pt: [["l", 230], ["s", 1400], ["m", 400]] },
    "2026-11-13": { pt: [["h", 777]] },                      // необычная цена — не трогаем
  };
  const r = S.ptFix(days, {});
  assert.equal(r.prices, null);
  assert.deepEqual(r.days, { "2026-11-12": [["l", 200], ["s", 1250], ["m", 400]] });
  // свои цены, равные старой ставке, убираются; другие свои цены остаются и их ремонты не меняются
  const r2 = S.ptFix(days, { pt: { prices: { l: 230, s: 1400, m: 450, h: 1000 } } });
  assert.deepEqual(r2.prices, { h: 1000 });
  assert.deepEqual(r2.days, { "2026-11-12": [["l", 200], ["s", 1250], ["m", 400]] });
  const r3 = S.ptFix(days, { pt: { prices: { l: 260 } } });
  assert.equal(r3.prices, null);
  assert.deepEqual(r3.days, { "2026-11-12": [["l", 230], ["s", 1250], ["m", 400]] });
  // повторный вызов ничего не меняет
  const fixed = Object.assign({}, days, { "2026-11-12": { pt: r.days["2026-11-12"] } });
  assert.deepEqual(S.ptFix(fixed, {}).days, {});
});

test("парт-тайм: сумма за день и за месяц, старые цены сохраняются", () => {
  const days = {
    "2026-10-21": { pt: [["l", 230], ["m", 450], ["h", 900]] },
    "2026-10-22": { pt: [["s", 1400], ["n", 100], ["m", 400]] },   // средний записан по старой цене 400
    "2026-11-01": { pt: [["l", 230]] },                             // другой месяц — не считается
    "2026-10-23": { reps: [], note: "без парт-тайма" },
  };
  const d = S.ptDay(days["2026-10-21"].pt);
  assert.equal(d.sum, 1580); assert.equal(d.bikes, 3); assert.equal(d.by.m, 1);
  const M = S.ptMonth(days, 2026, 9);
  assert.equal(M.sum, 1580 + 1900);
  assert.equal(M.bikes, 6); assert.equal(M.days, 2);
  assert.deepEqual(M.best, { d: 22, sum: 1900, bikes: 3 });
  assert.equal(M.by.m, 2);
  assert.equal(M.perDay[21], 1580);
  near(M.avg, 1740);
  assert.equal(S.ptMonth({}, 2026, 9).sum, 0);
});

test("парт-тайм: неделя чт–ср, выплата в четверг на следующий день", () => {
  const days = {
    "2026-10-21": { pt: [["l", 230]] },                 // ср 21 — закрыла прошлую неделю, её выплата была 22-го
    "2026-10-22": { pt: [["m", 450]] },                 // чт — первый день недели
    "2026-10-28": { pt: [["s", 1400], ["n", 100]] },    // ср — последний день, деньги придут завтра
    "2026-10-29": { pt: [["h", 900]] },                 // чт — уже новая неделя, выплата 5 ноября
  };
  const fmt = o => o.y + "-" + (o.m + 1) + "-" + o.d;
  // среда 28 окт → выплата завтра, чт 29 окт, за 22–28 окт (включая сегодня)
  let p = S.ptNextPay(days, 2026, 9, 28);
  assert.equal(fmt(p.pay), "2026-10-29"); assert.equal(fmt(p.from), "2026-10-22"); assert.equal(fmt(p.to), "2026-10-28");
  assert.equal(p.sum, 1950); assert.equal(p.bikes, 3);
  // в сам четверг выплата — сегодня, за ту же неделю
  p = S.ptNextPay(days, 2026, 9, 29);
  assert.equal(fmt(p.pay), "2026-10-29"); assert.equal(p.sum, 1950);
  // в пятницу — уже следующий четверг, за неделю 29 окт – 4 ноя
  p = S.ptNextPay(days, 2026, 9, 30);
  assert.equal(fmt(p.pay), "2026-11-5"); assert.equal(fmt(p.from), "2026-10-29"); assert.equal(fmt(p.to), "2026-11-4"); assert.equal(p.sum, 900);
  // работа в чт 29 окт относится к неделе с выплатой 5 ноября
  assert.equal(fmt(S.ptWeek(days, 2026, 9, 29).pay), "2026-11-5");
  // недели октября: 1 октября — четверг, с него и первая неделя; последняя кончается в ср 4 ноября
  const W = S.ptWeeks(days, 2026, 9);
  assert.equal(fmt(W[0].from), "2026-10-1"); assert.equal(fmt(W[W.length - 1].to), "2026-11-4");
  assert.equal(W.reduce((a, w) => a + w.sum, 0), 230 + 450 + 1500 + 900);
  // переход через год: ср 30 дек → выплата чт 31 дек; пт 1 янв → чт 7 янв
  assert.equal(fmt(S.ptNextPay({}, 2026, 11, 30).pay), "2026-12-31");
  assert.equal(fmt(S.ptNextPay({}, 2027, 0, 1).pay), "2027-1-7");
});

test("опоздание раньше 14 ноября 2026 не ставится, а старая отметка считается обычной сменой", () => {
  assert.equal(S.lateOk(2026, 10, 13), false);
  assert.equal(S.lateOk(2026, 10, 14), true);
  assert.equal(S.lateOk(2027, 0, 1), true);
  const D = oct({ oct: { 2: 10 } });
  D.months[k(2026, 9)][2] = "l";                    // 2 октября — до правила
  const c = S.calc(D, 2026, 9, AFTER);
  assert.equal(c.cnt.l, 0);
  assert.equal(c.cnt.w, 15);
  assert.equal(c.bonusDays, 15);
  assert.equal(c.pSum, 10);
});

test("выплаты: 31 декабря 2026 — выходной по переносу, зарплата за декабрь приходит 30-го", () => {
  assert.deepEqual(S.payDay(2027, 0, 5), { y: 2026, m: 11, d: 30 });          // 5 января → 1–8 января праздники → 31.12 выходной → 30.12
  assert.deepEqual(S.payDates({}, 2026, 11).sal, { y: 2026, m: 11, d: 30 });  // зарплата за декабрь 2026
  assert.deepEqual(S.payDay(2026, 11, 18), { y: 2026, m: 11, d: 18 });        // аванс за декабрь — без изменений
  assert.deepEqual(S.payDay(2025, 11, 31), { y: 2025, m: 11, d: 31 });        // в другие годы 31 декабря не трогаем
});

// Старший механик с 1 января 2027 (условные числа: 7000 ₽ за смену, премия 25% от оплаты смен), баллов нет
const SEN_ST = Object.assign({}, ST, { sen: { from: "2027-01-01", rate: 7000, pct: 25 } });
function newYear(points = {}) {
  const dec = {}, jan = {}, feb = {};
  for (let d = 1; d <= 31; d += 2) { dec[d] = "w"; jan[d] = "w"; }
  for (let d = 1; d <= 28; d += 2) feb[d] = "w";
  return { months: { [k(2026, 11)]: dec, [k(2027, 0)]: jan, [k(2027, 1)]: feb },
    points: { [k(2026, 11)]: points.dec || {}, [k(2027, 0)]: points.jan || {} }, totals: {}, settings: SEN_ST };
}
const LATER = { y: 2027, m: 3, d: 1, hm: 600 };

test("старший механик: до даты — как раньше, с даты — своя ставка и 25% от смен", () => {
  // декабрь 2026 — ещё механик: 16 смен × 5800, премия по баллам за 21 ноя – 20 дек
  const dec = S.calc(newYear(), 2026, 11, LATER);
  assert.equal(dec.base, 16 * 5800);
  assert.equal(dec.senDays, 0);
  // февраль 2027 — целиком старший: 14 смен × 7000, премия 25% за 21 янв – 20 фев (6 + 10 смен)
  const feb = S.calc(newYear(), 2027, 1, LATER);
  assert.equal(feb.base, 14 * 7000);
  assert.equal(feb.bonusDays, 0);                 // смен с баллами нет
  assert.equal(feb.senDays, 16);
  assert.equal(feb.bonusPct, 25);
  near(feb.bonus, 16 * 7000 * 0.25);
  near(feb.bonusMax, feb.bonus);
  near(feb.total, 14 * 7000 + 16 * 7000 * 0.25);
});

test("старший механик: переходный период 21 дек – 20 янв — декабрь по баллам, январь % старшего", () => {
  // 21–31 дек: 6 смен механика (21,23,…,31), по 24 балла → 27%; 1–20 янв: 10 смен старшего
  const P = { dec: {} }; for (let d = 21; d <= 31; d += 2) P.dec[d] = 24;
  P.jan = { 1: 5 };                               // баллы в январе ни на что не влияют
  const jan = S.calc(newYear(P), 2027, 0, LATER);
  assert.equal(jan.base, 16 * 7000);
  assert.equal(jan.bonusDays, 6);
  assert.equal(jan.senDays, 10);
  assert.equal(jan.avgP, 24);
  assert.equal(jan.bonusPct, 27);
  near(jan.bonus, 6 * 5800 * 0.27 + 10 * 7000 * 0.25);
  // по 18 баллов в декабре — премии за декабрьские смены нет, январские всё равно % старшего
  const P2 = { dec: {} }; for (let d = 21; d <= 31; d += 2) P2.dec[d] = 18;
  const jan2 = S.calc(newYear(P2), 2027, 0, LATER);
  assert.equal(jan2.bonusPct, 0);
  near(jan2.bonus, 10 * 7000 * 0.25);
  near(jan2.bonusMax, 6 * 5800 * 0.27 + 10 * 7000 * 0.25);
});

test("старший механик: опоздание оплачивается, но не идёт в премию; без даты — обычный механик", () => {
  const D = newYear(); D.months[k(2027, 1)][3] = "l";
  const feb = S.calc(D, 2027, 1, LATER);
  assert.equal(feb.base, 14 * 7000);
  assert.equal(feb.senDays, 15);
  near(feb.bonus, 15 * 7000 * 0.25);
  // настройка без даты или с испорченной датой ничего не меняет
  for (const sen of [null, { from: "" }, { from: "1 января", rate: 7000, pct: 25 }, { from: "2027-01-01" }]) {
    const D2 = newYear(); D2.settings = Object.assign({}, ST, { sen });
    const c = S.calc(D2, 2027, 1, LATER);
    assert.equal(c.base, 14 * 5800); assert.equal(c.senDays, 0);
  }
});

test("старший механик: аванс за 1–15 число по новой ставке", () => {
  const D = newYear(); D.settings = Object.assign({}, SEN_ST, { payout: { pv: 2, mode: "half" } });
  assert.equal(S.advance(D, 2027, 1), 8 * 7000);
  assert.equal(S.advance(D, 2026, 11), 8 * 5800);
});
