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

const SIGNATURE_LINE = /^Splits by Project Pahina · \S+[ \t]*$/;

/** Blank lines between the athlete's text and the signature (tabs would be collapsed or trimmed by Strava). */
export const SIGNATURE_GAP = '\n\n\n';

/**
 * The description without any signature line we wrote (whatever address it carried, so a changed
 * URL still gets replaced), and without the blank lines that preceded it. Line-based on purpose.
 */
export function stripSignature(text: string): string {
  const out: string[] = [];
  let found = false;
  for (const line of text.split('\n')) {
    if (SIGNATURE_LINE.test(line)) {
      found = true;
      while (out.length && out[out.length - 1]!.trim() === '') out.pop(); // the gap that led up to it
    } else {
      out.push(line);
    }
  }
  return found ? out.join('\n').trimEnd() : text;
}
