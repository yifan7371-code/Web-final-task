import type { Slot } from '@/services/participantSchedule';

function utc(time: number) {
  return new Date(time)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}
function escapeText(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n?|\n/g, '\\n')
    .replace(/[,;]/g, '\\$&');
}
// iCalendar 每行最多 75 个 UTF-8 字节，续行空格也计入长度。
function fold(line: string) {
  const encoder = new TextEncoder();
  let output = '',
    width = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (width + size > 75) {
      output += '\r\n ';
      width = 1;
    }
    output += character;
    width += size;
  }
  return output;
}
export function calendar(slot: Slot, rev: number, now: number) {
  if (slot.status !== 'enrolled') throw new Error('仅正式报名可导出日历。');
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Campus Hub//Activity//ZH',
    'BEGIN:VEVENT',
    'UID:' + slot.id + '@campus-hub.invalid',
    'SEQUENCE:' + rev,
    'DTSTAMP:' + utc(now),
    'DTSTART:' + utc(slot.startTime),
    'DTEND:' + utc(slot.endTime),
    'SUMMARY:' + escapeText(slot.title),
    'LOCATION:' + escapeText(slot.location),
    'DESCRIPTION:' + (slot.checkInEnabled ? '现场 6 位签到码' : '无需签到'),
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ]
    .map(fold)
    .join('\r\n');
}
export function downloadCalendar(slot: Slot, rev: number) {
  const blob = new Blob([calendar(slot, rev, Date.now())], {
    type: 'text/calendar;charset=utf-8',
  });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'activity-' + slot.id + '.ics';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
