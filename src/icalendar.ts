const eol = '\r\n';
const encoder = new TextEncoder();

function textValue(value: string) {
  return value.replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[;,]/g, '\\$&');
}

function fold(line: string) {
  let size = 0;
  let result = '';
  for (const char of line) {
    const width = encoder.encode(char).length;
    if (size + width > 75) {
      result += eol + ' ';
      size = 1;
    }
    result += char;
    size += width;
  }
  return result;
}

const utc = (instant: number) => new Date(instant).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

export function calendarEvent({ uid, title, location, description, start, end }: {
  uid: string; title: string; location: string; description: string; start: number; end: number;
}, now = Date.now()) {
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tenki Yoho//Photo Opportunities//JA',
    'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${textValue(uid)}`, `DTSTAMP:${utc(now)}`,
    `DTSTART:${utc(start)}`, `DTEND:${utc(end)}`, `SUMMARY:${textValue(title)}`,
    `LOCATION:${textValue(location)}`, `DESCRIPTION:${textValue(description)}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].map(fold).join(eol);
}

export function downloadCalendarEvent(filename: string, options: Parameters<typeof calendarEvent>[0]) {
  const href = URL.createObjectURL(new Blob([calendarEvent(options)], { type: 'text/calendar;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 30_000);
}
