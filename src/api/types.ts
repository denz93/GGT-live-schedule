/** What the API sends to the site. Times are minutes after midnight of the service day. */

export interface Run {
  run: number;
  start: number;
  end: number;
  startDivision: number | null;
  endDivision: number | null;
  /** Null for a run that is only on the mark-up. */
  onDuty: number | null;
  /** Highest pay rate, as text such as "123.45". Null means none is listed, shown as N/A. */
  cost: string | null;
  open: boolean;
}

export interface ShowUpRow {
  division: number;
  section: number;
  name: string;
  status: 'show_up' | 'off' | 'unavailable' | 'blank';
  code: string | null;
  start: number | null;
  end: number | null;
}

export interface Signup { start: string; end: string | null }

export interface Day {
  date: string;
  holiday: string | null;
  /** Null when no runbook covers the day, or its service is not known. */
  service: 'weekday' | 'saturday' | 'sunday' | null;
  /** The sign-up that covers the day. `end` is null while it is not known. */
  signup: Signup | null;
  /** When the mark-up of this day was confirmed; null when there is none. */
  markupConfirmedAt: string | null;
  /**
   * Set while the mark-up is as a driver uploaded it and the coordinator has not checked it: the number of points that
   * should be compared with the paper. Answers from before drivers could upload do not have it.
   */
  markupUnchecked?: number | null;
  runs: Run[];
  showUps: ShowUpRow[];
}

export interface Segment {
  kind: 'report' | 'sign_on' | 'turn_in' | 'trip' | 'deadhead' | 'car' | 'ride' | 'das';
  block: string | null;
  route: string | null;
  trip: string | null;
  /** Left out of the saved schedule, because the site does not show it. */
  places?: { code: string; name: string | null; relief: boolean }[];
  leave: number;
  arrive: number;
}

export interface RunDetail extends Run {
  date: string;
  /** Null when the run is only on the mark-up. */
  book: Book | null;
}

/** What the runbook says about a run. */
export interface Book { start: number; end: number; driving: number; paid: number; segments: Segment[] }

/**
 * The schedule from yesterday on, for use without a connection. Most days have the same runs as another one, so the
 * lists of runs are kept apart from the days. It has no show-ups, because those name drivers.
 */
export interface Schedule {
  days: (Omit<Day, 'runs' | 'showUps'> & { /** Index in `runLists`. */ runList: number })[];
  runLists: (Run & { /** Key in `books`. */ book: string | null })[][];
  books: Record<string, Book>;
}

/** One run of a runbook, with only what the shake-up analysis needs. */
export interface AnalysisRun {
  dayType: 'weekday' | 'saturday' | 'sunday';
  /** On how many days of a normal week it operates. */
  days: number;
  cost: string | null;
  breakMin: number;
  /** Driving a bus, with or without passengers. Not driving a car, and not riding along. */
  driveMin: number;
}
export interface AnalysisSignup extends Signup { runs: AnalysisRun[] }

/** Every shake-up that has a runbook, the oldest first. */
export interface Analysis { signups: AnalysisSignup[] }

export type PlanKind = 'show_up' | 'run' | 'off' | 'unavailable' | 'board' | 'unknown';

export interface PlanDay {
  date: string;
  holiday: string | null;
  /** `board` means on the extra board with nothing assigned yet. */
  kind: PlanKind;
  /** Which paper it comes from. */
  source: 'markup' | 'board' | 'bid' | null;
  run: number | null;
  start: number | null;
  end: number | null;
  code: string | null;
}

export interface Plan {
  name: string;
  /** False while the hold-down list or mark-up has a name that is probably this driver, but nobody has confirmed it. */
  nameConfirmed: boolean;
  days: PlanDay[];
}

export interface ReviewIssue { where: string; message: string; severity: 'error' | 'review' }

export interface LoadedFile {
  id: string;
  kind: 'runbook' | 'seniority' | 'markup' | 'board';
  day: string;
  /** Start of the shake-up it belongs to. */
  signup: string | null;
  /** Since when drivers see it, or when it was sent if they do not. */
  at: string;
  checked: boolean;
  /** How many points should be compared with the paper. */
  points: number;
  /** The driver who sent it. Only the coordinator gets this. */
  by?: string | null;
}

export interface Status {
  ready: boolean;
  /** What drivers see now. */
  files: LoadedFile[];
  /** For the coordinator: other versions that drivers sent of files that were already checked. */
  waiting: LoadedFile[];
  signups: (Signup & { /** Whether the coordinator entered the last day. */ entered: boolean })[];
}

/** The file that is already here, with the time of the version that drivers see. Null when it is new. */
export interface Known { file: Pick<LoadedFile, 'kind' | 'day' | 'at' | 'checked'> | null }

/** What sending a file answers. */
export interface LoadAnswer {
  /** `known`: this file was here before, so nothing changed. `waiting`: the coordinator had already checked another version. */
  result: 'live' | 'known' | 'waiting';
  kind: LoadedFile['kind'];
  day: string;
  issues: ReviewIssue[];
}

export interface NameMatch { key: string; printed: string; suggestedId: string | null }
