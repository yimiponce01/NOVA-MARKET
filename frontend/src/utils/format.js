export const BUSINESS_TIME_ZONE = 'America/Lima';

export const money = (value = 0) =>
  new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' }).format(Number(value));

const dateTimeFormatter = new Intl.DateTimeFormat('es-PE', {
  dateStyle: 'short', timeStyle: 'short', timeZone: BUSINESS_TIME_ZONE,
});
const dateOnlyFormatter = new Intl.DateTimeFormat('es-PE', { dateStyle: 'short', timeZone: 'UTC' });

/** Instante (ISO con zona) mostrado en la hora de Lima, sin depender de la zona del navegador. */
export const dateTime = (value) => {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormatter.format(date);
};

/** Fecha de calendario (columna DATE, 'AAAA-MM-DD'): se muestra tal cual, sin desplazamiento de zona. */
export const dateOnly = (value) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? ''));
  if (!match) return '—';
  return dateOnlyFormatter.format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
};
