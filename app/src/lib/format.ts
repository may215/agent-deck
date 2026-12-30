export function formatMissing(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }
  return String(value);
}

export function formatInteger(value: number | null | undefined, locale = 'en-US'): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return new Intl.NumberFormat(locale).format(value);
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return `$${value.toFixed(2)}`;
}

export function formatMinutes(value: number | null | undefined, unit = 'min'): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return `~${value}${unit}`;
}
