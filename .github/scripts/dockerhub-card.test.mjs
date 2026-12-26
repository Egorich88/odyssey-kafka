import test from "node:test";
import assert from "node:assert/strict";
import {releaseAge} from "./release-age.mjs";

test("Возраст публикации по UTC и формы числительных", () => {
    const published = "2026-01-01T23:59:59Z";
    const now = Date.parse(published);
    assert.equal(releaseAge(published, now), "сегодня / today");
    assert.equal(releaseAge(published, now + 1000), "вчера / yesterday");
    for (const [n, unit] of [[2,"дня"],[11,"дней"],[21,"день"],[114,"дней"]]) {
        assert.equal(releaseAge(published, now + n * 86400000), n + " " + unit + " назад / " + n + " days ago");
    }
    assert.throws(() => releaseAge("invalid", now));
    assert.throws(() => releaseAge(published, now - 1));
});
