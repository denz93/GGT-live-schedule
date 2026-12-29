export type DayType = 'weekday' | 'saturday' | 'sunday';

/** `error` blocks loading. `review` means a person should look at it. */
export interface Issue {
  severity: 'error' | 'review';
  where: string;
  message: string;
}

export type SegmentKind =
  | 'report' | 'sign_on' | 'turn_in' // Rpt, Sot, Tin
  | 'trip' | 'deadhead' // bus with and without passengers
  | 'car' // driving a company car
  | 'ride' // DHP: travelling as a passenger
  | 'das'; // duties as assigned

export interface Segment {
  kind: SegmentKind;
  block: string | null;
  route: string | null;
  trip: string | null;
  places: string[];
  leave: number;
  arrive: number;
}

export interface RunDay {
  run: number;
  dayType: DayType;
  /** Days of the week it operates, 0 for Sunday. */
  weekdays: number[];
  operatedByExtraBoard: boolean;
  start: number;
  end: number;
  startPlace: string;
  endPlace: string;
  startDivision: number | null;
  endDivision: number | null;
  onDuty: number;
  spread: number;
  /** Second figure printed under Spread. Its meaning is not confirmed. */
  spreadExtra: number | null;
  driving: number;
  paid: number;
  payRates: [string, string, string, string] | null;
  segments: Segment[];
}

export interface Roster {
  roster: number;
  division: number | null;
  groupRelief: boolean;
  /** Run worked on each weekday, Sunday first; null is a day off. */
  week: (number | null)[];
  /** Run worked on each holiday that has its own column. */
  holidays: { date: string; run: number | null }[];
}

export interface Holiday {
  date: string;
  name: string;
  service: 'sunday' | 'weekday' | 'blended';
}

export interface Runbook {
  kind: 'runbook';
  bookCode: string;
  effectiveDate: string;
  printed: string | null;
  holidays: Holiday[];
  places: { code: string; name: string }[];
  rosters: Roster[];
  runDays: RunDay[];
  issues: Issue[];
}

export interface SeniorityEntry {
  seniority: number;
  name: string;
  seniorityDate: string;
  /** Run, group relief roster (99xx) or extra board slot (10xx, 20xx, 30xx). */
  bid: number;
  daysOff: string | null;
  division: number | null;
  group: 'regular' | 'group_relief' | 'extra_board';
}

export interface SeniorityList {
  kind: 'seniority';
  effectiveDate: string;
  revisedDate: string | null;
  entries: SeniorityEntry[];
  issues: Issue[];
}

export interface ShowUp {
  division: number;
  position: number;
  /** Which part of the page, counted from 1. The printed line separates day and night boards. */
  section: number;
  name: string;
  status: 'show_up' | 'off' | 'unavailable' | 'blank';
  code: string | null;
  start: number | null;
  end: number | null;
}

export interface OpenRun {
  run: number;
  fromDivision: number;
  toDivision: number;
  start: number;
  end: number;
}

export interface Markup {
  kind: 'markup';
  serviceDate: string;
  showUps: ShowUp[];
  openRuns: OpenRun[];
  issues: Issue[];
}

export interface BoardEntry {
  division: number;
  nightBoard: boolean;
  position: number;
  name: string;
  daysOff: string | null;
  /** The reason a driver is away is private and is never kept. */
  status: 'available' | 'hold_down' | 'nights' | 'other_division' | 'unavailable';
  holdDownRun: number | null;
  otherDivision: number | null;
  /** Last date of the hold-down or absence as printed; null with untilFurtherNotice false when none is given. */
  until: string | null;
  untilFurtherNotice: boolean;
}

export interface Board {
  kind: 'board';
  listDate: string;
  entries: BoardEntry[];
  issues: Issue[];
}

export type Extracted = Runbook | SeniorityList | Markup | Board;
