import { useEffect, useState } from 'react';

const ZONE = 'America/Los_Angeles';
const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

export interface PacificNow { date: string; /** Seconds after midnight. */ seconds: number }

/** Date and time at the yard, whatever the device is set to. */
export function pacificNow(at = new Date()): PacificNow {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, seconds: Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second) };
}

/** The Pacific time, updated on every full second. */
export function useNow(): PacificNow {
  const [now, setNow] = useState(pacificNow);
  useEffect(() => {
    let timer: number;
    const tick = () => {
      setNow(pacificNow());
      timer = window.setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  return now;
}

export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** `5:08 AM`, for minutes after midnight. Times after midnight are on the next day. */
export function clock(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** `5:08a`, where space is short. */
export const shortClock = (minutes: number) => clock(minutes).replace(' AM', 'a').replace(' PM', 'p');

/** `437a`, or `1253x` after midnight: the way the mark-up prints it. */
export function paperTime(minutes: number | null): string {
  if (minutes === null) return '';
  const h = Math.floor(minutes / 60) % 24;
  return `${h % 12 || 12}${String(minutes % 60).padStart(2, '0')}${minutes >= 1440 ? 'x' : h < 12 ? 'a' : 'p'}`;
}

export const duration = (minutes: number) => (minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`);

export function formatDate(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(new Date(`${date}T00:00:00Z`));
}
export const longDate = (date: string) => formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' });
export const mediumDate = (date: string) => formatDate(date, { weekday: 'short', month: 'short', day: 'numeric' });

export const shortDate = (date: string) => formatDate(date, { month: 'short', day: 'numeric' });

export const signupText = (s: { start: string; end: string | null }) => `${mediumDate(s.start)} ${s.end ? `to ${mediumDate(s.end)}` : 'until the next one starts'}`;

export const moment = (iso: string) =>
  new Intl.DateTimeFormat('en-US', { timeZone: ZONE, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

export const DIVISIONS: Record<number, string> = { 1: 'San Rafael', 2: 'Novato', 3: 'Santa Rosa', 4: 'San Francisco' };
export const divisionName = (division: number | null) => (division ? `${DIVISIONS[division]} (D${division})` : 'Not a yard');
export const cost = (value: string | null) => (value === null ? 'N/A' : `$${Number(value).toFixed(2)}`);
