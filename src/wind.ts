export const WIND_UNIT = 'm/s';

export function windInMetersPerSecond(kilometersPerHour: number) {
  return kilometersPerHour / 3.6;
}

export function formatWindSpeed(value: number | null | undefined, includeUnit = true) {
  return value == null ? '—' : `${value.toFixed(1)}${includeUnit ? ` ${WIND_UNIT}` : ''}`;
}
