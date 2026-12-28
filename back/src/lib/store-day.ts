export function storeDay(timeZone: string, now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  function calendarDay(instant: number) {
    const parts = formatter.formatToParts(instant);
    const date = (type: "year" | "month" | "day") => Number(parts.find((part) => part.type === type)!.value);
    return Date.UTC(date("year"), date("month") - 1, date("day"));
  }
  function boundary(day: number) {
    // Find the first instant of the local day, including a skipped midnight during a DST change.
    let low = day - 36 * 3_600_000;
    let high = day + 36 * 3_600_000;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (calendarDay(middle) < day) low = middle + 1;
      else high = middle;
    }
    return new Date(low);
  }
  const local = calendarDay(now.getTime());
  return { from: boundary(local), to: boundary(local + 86_400_000) };
}
