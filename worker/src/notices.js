// Resort-wide closures announced on a Vail resort's home page. Its hero slides are embedded as `FR.Hero = {...}`
// (Slides and MobileSlides, each with a Title and an HTML Body), and that's where a storm closure goes: on 2026-12-29
// all three posted one for the next day ("Northstar Closed Wednesday 12/30", "Heavenly Closed 12/30 Due to Winter
// Storm", "Kirkwood Mountain will be closed 12/30 due to extreme weather."), which neither the snow report nor the
// terrain page carried. Pure functions, so the tests can run them (index.js imports cloudflare:workers).

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
// HTML entities a CMS writes, numeric ones included: "December 30&ndash;31" hid its range sign from datesIn().
const ENTITIES = { nbsp: ' ', amp: '&', quot: '"', apos: "'", lsquo: "'", rsquo: "'", ldquo: '"', rdquo: '"', ndash: '–', mdash: '—', hellip: '…' };
const plain = html => String(html || '').replace(/<[^>]*>/g, ' ')
  .replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (e, d, x, n) => { const c = d ? +d : x ? parseInt(x, 16) : null;
    return c != null ? (c <= 0x10ffff ? String.fromCodePoint(c) : e) : ENTITIES[n.toLowerCase()] ?? e; })
  .replace(/[\u200b\u00a0]/g, ' ').replace(/\s+/g, ' ').trim();

// Month and day → "2026-12-30", in the year that puts it nearest to now (a notice is about the coming days, or today
// late at night; 12/30 read on 1/2 is last year's).
function dayOf(mon, day, now) {
  if (!(mon >= 0 && mon < 12 && day >= 1 && day <= 31)) return null;
  // Only years the date exists in: "4/31" would roll over to 5/1, and 2/29 is only in leap years.
  const y = new Date(now).getUTCFullYear();
  const ok = [y - 1, y, y + 1].map(yy => new Date(Date.UTC(yy, mon, day))).filter(d => d.getUTCMonth() === mon && d.getUTCDate() === day);
  if (!ok.length) return null;
  return ok.sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0].toISOString().slice(0, 10);
}
// Every date a sentence names: "12/30", "December 30", "Dec. 30", and ranges between two of them ("12/30–12/31",
// "December 30 through January 1", "December 30-31"), up to a week, and from today for "closed through 1/1".
export function datesIn(text, now = Date.now()) {
  const found = [];
  // Month names in full or the usual abbreviations only: a 3-letter prefix and any letters read "maybe 2" as May 2.
  const re = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b|\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(20\d{2}))?\b/gi;
  for (let m; (m = re.exec(text));) {
    const mon = m[1] ? +m[1] - 1 : MONTHS.findIndex(x => x.startsWith(m[4].toLowerCase().slice(0, 3)));
    const day = +(m[2] ?? m[5]);
    // A year given is kept ("closed 12/30/25" or "December 30, 2025" left up a year on isn't this 12/30); otherwise the
    // nearest one. After a month name only 20xx counts, so "Dec 30 1500 hrs" isn't a year.
    const y = m[3] ?? m[6], yr = y && (y.length === 2 ? 2000 + +y : +y), d = yr && new Date(Date.UTC(yr, mon, day));
    const key = yr ? (d.getUTCMonth() === mon && d.getUTCDate() === day ? d.toISOString().slice(0, 10) : null) : dayOf(mon, day, now);
    if (key) found.push({ key, mon, at: m.index, end: m.index + m[0].length });
  }
  // "December 30-31": a bare day after a range sign, in the same month.
  const out = [];
  for (let i = 0; i < found.length; i++) {
    const f = found[i], after = text.slice(f.end);
    // Not a time: "closed 12/1 to 4 pm" or "to 9:00 AM" is one day, not Dec 1–4.
    const bare = after.match(/^\s*(?:-|–|—|to|through|thru)\s*(\d{1,2})\b(?!\/|:|\s*[ap]\.?m\b)/i);
    const next = found[i + 1];
    let last = null;
    if (next && /^\s*(?:-|–|—|to|through|thru)\s*$/i.test(text.slice(f.end, next.at))) { last = next.key; i++; }
    else if (bare) last = dayOf(f.mon, +bare[1], Date.parse(f.key + 'T12:00:00Z'));
    out.push(f.key);
    if (last) for (let t = Date.parse(f.key + 'T12:00:00Z') + 864e5, n = 0; t <= Date.parse(last + 'T12:00:00Z') && n < 7; t += 864e5, n++) out.push(new Date(t).toISOString().slice(0, 10));
  }
  // "Closed through 1/1" / "until January 1" with no start: from today (Pacific) to that day.
  if (found.length === 1 && /\b(?:through|thru|until)\s+(?:\w+day,?\s+)?$/i.test(text.slice(0, found[0].at))) {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);  // PDT too
    for (let t = Date.parse(today + 'T12:00:00Z'), n = 0; t < Date.parse(found[0].key + 'T12:00:00Z') && n < 7; t += 864e5, n++) out.push(new Date(t).toISOString().slice(0, 10));
  }
  return [...new Set(out)].sort();
}

// The resort's closures from its FR.Hero object: [{ date: '2026-12-30', title, text }], one per date, the first slide
// that names it winning (Slides before MobileSlides: the desktop copy is the fuller one). A sentence counts when the
// resort itself is closed: its name, "the mountain" or "the resort" then "closed" ("Northstar Closed", "Kirkwood
// Mountain will be closed", "Heavenly is closed"), not lifts or terrain. Only dated ones: "closed tomorrow" can't be
// placed, since a slide carries no time it was posted.
const closedBy = name => new RegExp(`\\b(?:${name}(?:\\s+(?:mountain|resort))?|the\\s+(?:mountain|resort))\\s+(?:(?:will|is|remains?|to)\\s+(?:be\\s+|remain\\s+)?)?closed\\b`, 'i');
export function closures(hero, name, now = Date.now()) {
  const slides = [...(hero?.Slides || []), ...(hero?.MobileSlides || [])].filter(s => s && s.IsActive !== false);
  const who = closedBy(name);
  const out = new Map();
  for (const s of slides) {
    const title = plain(s.Title), body = plain(s.Body);
    // Not after an abbreviated month: "Northstar closed Dec. 30" split there loses its date.
    for (const sentence of `${title}. ${body}`.split(/(?<!\b(?:jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.)(?<=[.!?])\s+/i)) {
      const m = who.exec(sentence);
      if (!m) continue;
      // Up to any reopening after it: "closed 12/30, reopening Thursday 12/31" is closed on the 30th only.
      const end = m.index + m[0].length, closedPart = sentence.slice(0, end) + sentence.slice(end).split(/\b(?:re-?open\w*|back\s+open|open(?:s|ing)?)\b/i)[0];
      for (const date of datesIn(closedPart, now)) if (!out.has(date)) out.set(date, { date, title, text: body.slice(0, 400) });
    }
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const todayOf = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(now);
// Dates the slides say something opens or reopens on ("open 12/31", "reopening Thursday 12/31", "open today"),
// whatever the subject: only used to let go of a closure kept for today (keepToday()), so a stray match just falls back
// to what the slides say now.
export function openings(hero, now = Date.now()) {
  const slides = [...(hero?.Slides || []), ...(hero?.MobileSlides || [])].filter(s => s && s.IsActive !== false);
  const out = new Set();
  for (const s of slides) for (const sentence of `${plain(s.Title)}. ${plain(s.Body)}`.split(/(?<=[.!?])\s+/)) {
    const m = /\b(?:re-?)?open(?:s|ed|ing)?\b/i.exec(sentence);
    if (!m) continue;
    const rest = sentence.slice(m.index);
    for (const d of datesIn(rest, now)) out.add(d);
    if (/\btoday\b/i.test(rest)) out.add(todayOf(now));
  }
  return [...out].sort();
}
// A closure read earlier for today stays until the day is over, even once the slide is gone, while no lift is open:
// on 2026-12-30 Kirkwood swapped "Kirkwood Mountain Closed 12/30" for "27in and counting … in an attempt to open 12/31"
// during the closure, with 0 of 13 lifts open, and today's day picker went from "closed" back to "blackout". Resorts
// post closures the day before and take them down once they're under way. It's let go when a lift opens (`liftsOpen`,
// the terrain page's count; null when that read failed, which keeps it) or a slide says the resort opens today. Days
// ahead follow the slides as they are now, since a planned closure can be called off.
export function keepToday(closed, before, opens = [], liftsOpen = null, now = Date.now()) {
  const today = todayOf(now);
  if (!Array.isArray(closed) || opens.includes(today) || liftsOpen > 0) return closed;
  const kept = (before || []).find(c => c.date === today);
  if (!kept || closed.some(c => c.date === today)) return closed;
  return [kept, ...closed].sort((a, b) => a.date.localeCompare(b.date));
}

// What the resort says about opening, for the card of the day it's about: the first slide where the resort itself says
// it opens on a day from today on ("Kirkwood will be working tirelessly in an attempt to open 12/31", posted while it was
// closed 12/30; "Northstar will open for skiing & riding on Thursday, December 31 … delays are expected", 12/31), else one
// with no date that expects delayed openings ("Please anticipate delayed openings", Heavenly 12/31), which is about
// today, since a slide says nothing about when it was posted. { date (null when undated), title, text, delays } or null.
// A dated sentence has to name the resort or "the mountain"/"the resort" before "open", so "Timber Creek beginner terrain
// … is open" or a lodge opening isn't one. They used to count only after today, and the delay notices for the day itself
// went missing from its card (2026-12-31). Delays that are denied don't count ("no delays expected", "delays are not
// expected", "won't be delayed", "we don't expect any delays"): only a negation of the delay itself is dropped, since
// storm notices pair other ones with a real delay ("Some lifts will not open on time, so expect delays", "Expect delays
// as not all lifts are ready"). An undated slide where the resort says it's closed ("Heavenly is closed today; expect
// delayed openings once we reopen") isn't about today. An undated one has to be about the mountain's operations, not
// the roads ("expect delays on I-80"): it names opening, operations, lifts or terrain. It used to need "open", which
// Northstar's "please expect some delays as our operations teams continue their storm recovery work" (2026-12-31
// evening) doesn't say, while Heavenly's "delayed openings" that day did, so only Heavenly's card had the flag.
// "Lift tickets" isn't operations: most slides sell them, whatever else they say.
const OPS = /\b(?:(?:re-?)?open\w*|operations?|lifts?(?!\s+tickets?\b)|terrain)\b/i;
const DELAY = /\bdelay(?:s|ed)?\b/i;
const NO_DELAY = new RegExp([
  /\b(?:no|without|never)\s+(?:\w+\s+){0,2}delay(?:s|ed)?\b/.source,
  /(?:\bnot|n['’]t)\s+(?:be\s+|(?:expect|anticipate)\w*\s+(?:any\s+)?)delay(?:s|ed)?\b/.source,
  /\bdelay(?:s|ed)?\s+(?:(?:are|is|were|was|will|may|might|should|would|can|could|do|does|did)\s+(?:not|never)\b|not\s+(?:expected|anticipated|likely)\b|\w*n['’]t\b)/.source,
].join('|'), 'gi');
// Asking for patience now is how some resorts say it: Kirkwood's "Be patient with us as we work to get unburied and
// open" (2026-12-31 evening) means delays as plainly as Northstar's "expect some delays" that day. Only a request for
// it while the work goes on ("be patient", "bear with us", "your patience as we…"), not thanks for patience already
// given ("Thank you for your patience during the storm"), and not in a slide that denies delays.
const PATIENCE = /\bbe\s+patient\b|\bbear\s+with\s+us\b|\bpatience\s+(?:as|while)\s+(?:we|our)\b/i;
const delaysIn = text => { const rest = text.replace(NO_DELAY, ''); return DELAY.test(rest) || (rest === text && PATIENCE.test(text)); };
export function openingNotice(hero, name, now = Date.now()) {
  const today = todayOf(now), who = new RegExp(`\\b(?:${name}|the\\s+(?:mountain|resort))\\b`, 'i');
  const slides = [...(hero?.Slides || []), ...(hero?.MobileSlides || [])].filter(s => s && s.IsActive !== false);
  const closed = closedBy(name);
  let undated = null;
  for (const s of slides) {
    const title = plain(s.Title), body = plain(s.Body), all = `${title}. ${plain(s.SubTitle)}. ${body}`;
    const notice = { title, text: body.slice(0, 400), delays: delaysIn(all) };
    for (const sentence of `${title}. ${body}`.split(/(?<=[.!?])\s+/)) {
      const m = /\b(?:re-?)?open(?:s|ing)?\b/i.exec(sentence);
      if (!m || !who.test(sentence.slice(0, m.index))) continue;
      const date = datesIn(sentence.slice(m.index), now).find(d => d >= today);
      if (date) return { date, ...notice };
    }
    if (!undated && notice.delays && OPS.test(all) && !closed.test(all) && !datesIn(all, now).length) undated = { date: null, ...notice };
  }
  return undated;
}
// Closed today when nobody said so in as many words: the resort says it opens on a later day, lift hours started over an
// hour ago (so it isn't a storm delay) and no lift is open. On 2026-12-30 Kirkwood's slide said only "in an attempt to
// open 12/31", with 0 of 13 lifts open at noon. Once added, keepToday() holds it to the end of the day.
export function closedToday(closed, later, liftsOpen, hours, now = Date.now()) {
  const today = todayOf(now);
  if (!Array.isArray(closed) || !(later?.date > today) || liftsOpen !== 0 || !hours?.[0] || closed.some(c => c.date === today)) return closed;
  const [h, m] = hours[0].split(':').map(Number);
  const [nh, nm] = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Los_Angeles', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now).split(':').map(Number);
  if (nh * 60 + nm < h * 60 + m + 60) return closed;
  return [{ date: today, title: later.title, text: later.text }, ...closed];
}
