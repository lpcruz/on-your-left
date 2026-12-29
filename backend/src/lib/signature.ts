/**
 * The optional "Splits by Project Pahina · <link>" line under the splits.
 *
 * The link is the app's own public address (FRONTEND_URL), tagged ?ref=strava so visits from
 * signatures can be told apart. It carries nothing about the athlete. Outside production (a
 * non-https FRONTEND_URL, e.g. localhost) there is no signature, so a dev run can never write a
 * localhost link into someone's real Strava activity.
 */
const PREFIX = 'Splits by Project Pahina · ';

export function signatureLine(frontendUrl = process.env.FRONTEND_URL): string | null {
  if (!frontendUrl) return null;
  let url: URL;
  try {
    url = new URL(frontendUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  url.search = '?ref=strava';
  url.hash = '';
  return `${PREFIX}${url.toString()}`;
}

/** Any signature line we wrote, whatever address it carried (so a changed URL still gets replaced). */
export const SIGNATURE_RE = /\n?^Splits by Project Pahina · \S+[ \t]*$/gm;
