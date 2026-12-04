const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
})
/** "Dec 4, 9:31 AM" in Houston time. */
export const fmtWhen = (iso: string) => fmt.format(new Date(iso))
