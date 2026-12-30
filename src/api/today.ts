const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's date at the yard, whatever the clock of the server or the visitor's device says. */
export const pacificToday = (now = new Date()): string => format.format(now);
