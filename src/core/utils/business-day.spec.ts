import {
  addDays,
  calendarDayIn,
  DEFAULT_BUSINESS_TIME_ZONE,
  endOfDayInstant,
  isCalendarDate,
  noonIn,
  offsetAtEndOfDay,
  resolveTimeZone,
  zoneOffsetMinutes,
} from './business-day';

const HAVANA = 'America/Havana';

describe('business-day', () => {
  it('usa la zona de Cuba si falta o no es válida', () => {
    expect(resolveTimeZone(undefined)).toBe(DEFAULT_BUSINESS_TIME_ZONE);
    expect(resolveTimeZone('Marte/Olympus')).toBe(DEFAULT_BUSINESS_TIME_ZONE);
    expect(resolveTimeZone('Europe/Madrid')).toBe('Europe/Madrid');
  });

  it('da el desplazamiento de Cuba en invierno y en verano', () => {
    expect(zoneOffsetMinutes(HAVANA, new Date('2026-12-01T12:00:00Z'))).toBe(
      -300,
    );
    expect(zoneOffsetMinutes(HAVANA, new Date('2026-07-01T12:00:00Z'))).toBe(
      -240,
    );
    expect(zoneOffsetMinutes('UTC', new Date('2026-07-01T12:00:00Z'))).toBe(0);
  });

  it('da el día local: a las 03:00 UTC en Cuba aún es el día anterior', () => {
    expect(calendarDayIn(HAVANA, new Date('2026-12-18T03:00:00Z'))).toBe(
      '2026-12-17',
    );
    expect(calendarDayIn(HAVANA, new Date('2026-12-18T05:15:00Z'))).toBe(
      '2026-12-18',
    );
  });

  it('suma días cruzando meses y años', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('valida fechas de calendario', () => {
    expect(isCalendarDate('2026-02-28')).toBe(true);
    expect(isCalendarDate('2026-02-30')).toBe(false);
    expect(isCalendarDate('2026-2-3')).toBe(false);
  });

  it('usa el desplazamiento del final del día en los días de cambio de hora', () => {
    // Cuba adelanta la hora el segundo domingo de marzo (8-mar-2026) y la
    // atrasa el primero de noviembre (1-nov-2026).
    expect(offsetAtEndOfDay(HAVANA, '2026-03-07')).toBe(-300);
    expect(offsetAtEndOfDay(HAVANA, '2026-03-08')).toBe(-240);
    expect(offsetAtEndOfDay(HAVANA, '2026-11-01')).toBe(-300);
    expect(offsetAtEndOfDay(HAVANA, '2026-10-31')).toBe(-240);
  });

  it('da el instante en que termina el día local', () => {
    expect(endOfDayInstant(HAVANA, '2026-12-17').toISOString()).toBe(
      '2026-12-18T05:00:00.000Z',
    );
    expect(endOfDayInstant(HAVANA, '2026-07-01').toISOString()).toBe(
      '2026-07-02T04:00:00.000Z',
    );
  });

  it('da las 12:00 locales del día, también en días de cambio de hora', () => {
    expect(noonIn(HAVANA, '2026-12-17').toISOString()).toBe(
      '2026-12-17T17:00:00.000Z',
    );
    expect(noonIn(HAVANA, '2026-07-01').toISOString()).toBe(
      '2026-07-01T16:00:00.000Z',
    );
    expect(noonIn(HAVANA, '2026-03-08').toISOString()).toBe(
      '2026-03-08T16:00:00.000Z',
    );
    expect(noonIn('UTC', '2026-12-17').toISOString()).toBe(
      '2026-12-17T12:00:00.000Z',
    );
  });

  it('el mediodía sigue siendo el mismo día en el calendario del negocio', () => {
    for (const day of ['2026-12-17', '2026-03-08', '2026-11-01']) {
      expect(calendarDayIn(HAVANA, noonIn(HAVANA, day))).toBe(day);
    }
  });
});
