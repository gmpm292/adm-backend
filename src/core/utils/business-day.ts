/**
 * Días del calendario del negocio. Las fechas guardadas (`timestamp`) están en
 * la hora del servidor; los procesos automáticos (cierres, fotos de
 * patrimonio) trabajan con el día de la zona horaria del negocio
 * (`BUSINESS_TIME_ZONE`, por defecto la de Cuba).
 */

export const DEFAULT_BUSINESS_TIME_ZONE = 'America/Havana';

const DAY_IN_MS = 24 * 60 * 60 * 1000;
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** La zona indicada si es válida; si no, la de Cuba. */
export function resolveTimeZone(timeZone?: string | null): string {
  if (!timeZone) return DEFAULT_BUSINESS_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return DEFAULT_BUSINESS_TIME_ZONE;
  }
}

/** Minutos que la zona está por delante de UTC en ese instante (Cuba: −300 o −240). */
export function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'longOffset',
  })
    .formatToParts(at)
    .find((part) => part.type === 'timeZoneName')?.value;
  // "GMT" a secas es UTC; si no, "GMT-05:00".
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name ?? '');
  if (!match) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '-' ? -minutes : minutes;
}

/** Día (YYYY-MM-DD) de la zona en ese instante. */
export function calendarDayIn(timeZone: string, at: Date = new Date()): string {
  return new Date(at.getTime() + zoneOffsetMinutes(timeZone, at) * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

/** El día anterior o posterior (YYYY-MM-DD). */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_IN_MS)
    .toISOString()
    .slice(0, 10);
}

/** Si es una fecha de calendario válida (YYYY-MM-DD). */
export function isCalendarDate(date: string): boolean {
  return (
    CALENDAR_DATE.test(date) &&
    !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) &&
    new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date
  );
}

/**
 * Desplazamiento de la zona respecto a UTC al final de ese día, que es el
 * que usan los cierres. Así un cambio de horario ese día no mueve el cierre.
 */
export function offsetAtEndOfDay(timeZone: string, date: string): number {
  // El final del día local cae entre las 00:00 y las 14:00 UTC del día siguiente.
  const roughEnd = new Date(Date.parse(`${addDays(date, 1)}T00:00:00Z`));
  const offset = zoneOffsetMinutes(timeZone, roughEnd);
  return zoneOffsetMinutes(
    timeZone,
    new Date(roughEnd.getTime() - offset * 60 * 1000 - 60 * 1000),
  );
}

/** Instante en que termina ese día (medianoche del día siguiente) en la zona. */
export function endOfDayInstant(timeZone: string, date: string): Date {
  return new Date(
    Date.parse(`${addDays(date, 1)}T00:00:00Z`) -
      offsetAtEndOfDay(timeZone, date) * 60 * 1000,
  );
}

/**
 * Instante de las 12:00 de ese día en la zona. El mediodía mantiene la fecha
 * dentro del mismo día local al leerla en otra zona (una venta atrasada se
 * guarda así para que los reportes la imputen al día elegido).
 */
export function noonIn(timeZone: string, date: string): Date {
  const noonUtc = Date.parse(`${date}T12:00:00Z`);
  const rough = new Date(
    noonUtc - zoneOffsetMinutes(timeZone, new Date(noonUtc)) * 60 * 1000,
  );
  return new Date(noonUtc - zoneOffsetMinutes(timeZone, rough) * 60 * 1000);
}
