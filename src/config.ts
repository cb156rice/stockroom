// Public IDs only. Everything in this file ships to every browser, and this repo is public.
// Data (roster, forms, posted issues) and secrets (Llumin login, Anthropic key) live in the
// PRIVATE repo below and its Actions secrets.
export const config = {
  dataRepo: { owner: 'cb156rice', name: 'stockroom-issues' },
  workflows: {
    roster: 'refresh-roster.yml',
    scan: 'scan.yml',
    post: 'post.yml',
  },
  google: {
    /** OAuth client ID (type "Web application"). Shared with the cylinder tracker's Google Cloud project. */
    clientId: '244960626664-6qj7kr3uorf3j062qsuvjd1ui596htqm.apps.googleusercontent.com',
    /** ID of the private "Stockroom issues key" Sheet whose cell A1 holds the GitHub token. Empty = not set up. */
    sheetId: '',
    /** Only accounts at this domain can sign in. */
    domain: 'rice.edu',
  },
}
