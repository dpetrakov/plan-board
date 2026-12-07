import assert from "node:assert/strict";
import test from "node:test";
import { agoText, ageText, flowText, NORM_WORD, timeText } from "../lib/process-text.ts";

test("подписи режима процессов: возраст, время в поясе источника, «назад», норматив словом", () => {
  assert.equal(ageText(null), "");
  assert.equal(ageText(0.4), "меньше часа");
  assert.equal(ageText(5.9), "5 ч");
  assert.equal(ageText(50), "2 дн.");
  assert.equal(timeText("2026-10-25T18:00:00.000Z", "Europe/Moscow"), "25.10 21:00");
  assert.equal(timeText(null, "UTC"), "");
  const now = Date.parse("2026-10-24T12:00:00Z");
  assert.equal(agoText("2026-10-24T11:55:00Z", now), "5 минут назад");
  assert.equal(agoText("2026-10-24T09:00:00Z", now), "3 часа назад");
  assert.equal(agoText("2026-10-23T09:00:00Z", now), "вчера");
  assert.equal(agoText("2026-10-20T12:00:00Z", now), "4 дня назад");
  assert.deepEqual(NORM_WORD, { ok: "в норме", soon: "скоро", breached: "нарушен" });
});

test("flowText: пустой поток и ошибки формата названы", () => {
  const text = flowText("operations", {
    generatedAt: "", timezone: "UTC", columns: [], lanes: [], processes: [], cards: [],
    totals: { open: 0, waitingOwner: 0, breached: 0, soon: 0, closed: 0 }, errors: ["inbox/x.yaml: нет title"],
  });
  assert.equal(text, "Поток operations: открыто 0, ждёт решения владельца 0, норматив нарушен 0, скоро 0; закрыто за 7 дней 0\nЭлементов нет\nОшибки: inbox/x.yaml: нет title");
});
