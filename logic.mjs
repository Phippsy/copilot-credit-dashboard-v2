export const AI_CREDIT_USD = 0.01;

export function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseMonth(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(value || '');
  if (!match) throw new Error('Choose a valid month.');
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) throw new Error('Choose a valid month.');
  return { year, month };
}

export function currentMonthUtc(now = new Date()) {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function isCurrentMonth(year, month, now = new Date()) {
  return year === now.getUTCFullYear() && month === now.getUTCMonth() + 1;
}

export function isFutureMonth(year, month, now = new Date()) {
  return Date.UTC(year, month - 1, 1) > Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

export function oldestSupportedMonthUtc(now = new Date(), months = 24) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  d.setUTCMonth(d.getUTCMonth() - (months - 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function visibleDays(year, month, now = new Date()) {
  const total = daysInMonth(year, month);
  if (!isCurrentMonth(year, month, now)) return total;
  return Math.min(now.getUTCDate(), total);
}

export function completeDays(year, month, now = new Date()) {
  if (!isCurrentMonth(year, month, now)) return daysInMonth(year, month);
  return Math.max(now.getUTCDate() - 1, 0);
}

export function aggregate(items) {
  const rows = Array.isArray(items) ? items : [];
  return rows.reduce((acc, item) => {
    acc.credits += Number(item.grossQuantity) || 0;
    acc.grossAmount += Number(item.grossAmount) || 0;
    acc.netCredits += Number(item.netQuantity) || 0;
    acc.netAmount += Number(item.netAmount) || 0;
    acc.discountCredits += Number(item.discountQuantity) || 0;
    acc.discountAmount += Number(item.discountAmount) || 0;
    return acc;
  }, {
    credits: 0,
    grossAmount: 0,
    netCredits: 0,
    netAmount: 0,
    discountCredits: 0,
    discountAmount: 0,
  });
}

export function completedDaily(daily, year, month, now = new Date()) {
  const completed = completeDays(year, month, now);
  if (!isCurrentMonth(year, month, now)) return daily;
  return daily.filter((d) => d.day <= completed);
}

export function averageDaily(daily) {
  if (!daily.length) return 0;
  return daily.reduce((sum, d) => sum + (Number(d.credits) || 0), 0) / daily.length;
}

export function trailingAverage(daily, year, month, window = 7, now = new Date()) {
  const source = completedDaily(daily, year, month, now);
  if (!source.length) return 0;
  const tail = source.slice(-Math.min(window, source.length));
  return averageDaily(tail);
}

export function forecastUsage(totalCredits, daily, year, month, now = new Date()) {
  const totalDays = daysInMonth(year, month);
  if (!isCurrentMonth(year, month, now)) {
    return {
      base: totalCredits,
      low: totalCredits,
      high: totalCredits,
      rate: 0,
      confidence: 'Final',
      sampleDays: totalDays,
      remainingFullDays: 0,
    };
  }

  const completed = completedDaily(daily, year, month, now);
  const sampleDays = completed.length;
  const remainingFullDays = Math.max(totalDays - now.getUTCDate(), 0);
  if (!sampleDays) {
    return {
      base: totalCredits,
      low: totalCredits,
      high: totalCredits,
      rate: 0,
      confidence: 'Low',
      sampleDays: 0,
      remainingFullDays,
    };
  }

  const rate3 = averageDaily(completed.slice(-Math.min(3, sampleDays)));
  const rate7 = averageDaily(completed.slice(-Math.min(7, sampleDays)));
  const rateMtd = averageDaily(completed);
  const rates = [rate3, rate7, rateMtd].filter(Number.isFinite);
  const lowRate = Math.min(...rates);
  const highRate = Math.max(...rates);
  const spread = rate7 > 0 ? (highRate - lowRate) / rate7 : 0;
  let confidence = 'Low';
  if (sampleDays >= 7 && spread <= 0.2) confidence = 'High';
  else if (sampleDays >= 4 && spread <= 0.45) confidence = 'Medium';

  return {
    base: totalCredits + rate7 * remainingFullDays,
    low: totalCredits + lowRate * remainingFullDays,
    high: totalCredits + highRate * remainingFullDays,
    rate: rate7,
    confidence,
    sampleDays,
    remainingFullDays,
  };
}

export function budgetStatus(total, budget, forecast, year, month, now = new Date()) {
  if (budget <= 0) {
    return { key: 'none', label: 'No target', detail: 'Set a planning target to measure pacing.' };
  }
  if (total > budget) {
    return { key: 'bad', label: 'Over target', detailCredits: total - budget };
  }
  if (!isCurrentMonth(year, month, now)) {
    return total <= budget
      ? { key: 'good', label: 'Within target', detailCredits: budget - total }
      : { key: 'bad', label: 'Over target', detailCredits: total - budget };
  }
  if (forecast.high > budget && forecast.base <= budget) {
    return { key: 'warn', label: 'At risk', detailCredits: budget - forecast.base };
  }
  if (forecast.base > budget * 1.05) {
    return { key: 'bad', label: 'Likely over', detailCredits: forecast.base - budget };
  }
  if (forecast.base > budget * 0.95) {
    return { key: 'warn', label: 'Close to target', detailCredits: budget - forecast.base };
  }
  return { key: 'good', label: 'On track', detailCredits: budget - forecast.base };
}

export function forecastCrossingDay(total, daily, budget, year, month, now = new Date()) {
  if (budget <= 0) return null;
  let cumulative = 0;
  for (const row of [...daily].sort((a, b) => a.day - b.day)) {
    cumulative += Number(row.credits) || 0;
    if (cumulative >= budget) return { day: row.day, projected: false };
  }
  if (!isCurrentMonth(year, month, now) || total >= budget) return null;
  const rate = trailingAverage(daily, year, month, 7, now);
  if (rate <= 0) return null;
  const daysNeeded = Math.ceil((budget - total) / rate);
  const crossingDay = now.getUTCDate() + daysNeeded;
  if (crossingDay > daysInMonth(year, month)) return null;
  return { day: crossingDay, projected: true };
}

export function cumulativeSeries(daily, totalDays) {
  const byDay = new Map(daily.map((d) => [d.day, Number(d.credits) || 0]));
  let running = 0;
  return Array.from({ length: totalDays }, (_, i) => {
    const day = i + 1;
    running += byDay.get(day) || 0;
    return { day, credits: running };
  });
}
