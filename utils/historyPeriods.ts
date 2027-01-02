export type HistoryPeriodId = 'today' | 'week' | 'last30' | 'month' | 'previousMonth' | 'custom';

export const HISTORY_PERIODS: { id: HistoryPeriodId; label: string }[] = [
  { id: 'today', label: 'Hoy' },
  { id: 'week', label: 'Esta semana' },
  { id: 'last30', label: 'Últimos 30 días' },
  { id: 'month', label: 'Este mes' },
  { id: 'previousMonth', label: 'Mes anterior' },
  { id: 'custom', label: 'Elegir fechas' },
];

export interface DateRange { start: string; end: string }

// Local calendar day. toISOString() would move evenings in Venezuela to the next day.
const day = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function historyPeriodRange(period: Exclude<HistoryPeriodId, 'custom'>, now: Date): DateRange {
  const year = now.getFullYear(), month = now.getMonth(), date = now.getDate();
  switch (period) {
    case 'today': return { start: day(now), end: day(now) };
    // Weeks start on Monday, like the calendar.
    case 'week': {
      const monday = date - ((now.getDay() + 6) % 7);
      return { start: day(new Date(year, month, monday)), end: day(new Date(year, month, monday + 6)) };
    }
    case 'last30': return { start: day(new Date(year, month, date - 29)), end: day(now) };
    case 'month': return { start: day(new Date(year, month, 1)), end: day(new Date(year, month + 1, 0)) };
    case 'previousMonth': return { start: day(new Date(year, month - 1, 1)), end: day(new Date(year, month, 0)) };
  }
}

const shortDay = (value: string) => {
  const [year, month, date] = value.split('-').map(Number);
  return `${date} ${['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'][month - 1]} ${year}`;
};

export const historyPeriodLabel = (period: HistoryPeriodId, range: DateRange) => period === 'custom'
  ? (range.start === range.end ? shortDay(range.start) : `${shortDay(range.start)} – ${shortDay(range.end)}`)
  : HISTORY_PERIODS.find(item => item.id === period)!.label;
