// Снимок возраста релиза на дату генерации карточки, по календарю UTC.
export function releaseAge(publishedAt, now = Date.now()) {
    const published = Date.parse(publishedAt);
    if (!Number.isFinite(published) || published > now) throw new Error("Invalid published_at");
    const day = ms => Math.floor(ms / 86400000);
    const n = day(now) - day(published);
    if (!n) return "сегодня / today";
    if (n === 1) return "вчера / yesterday";
    const unit = {one: "день", few: "дня", many: "дней"}[new Intl.PluralRules("ru").select(n)];
    return n + " " + unit + " назад / " + n + " days ago";
}
