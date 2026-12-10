import type { NavIconName } from "./nav-items";

const iconPaths: Record<NavIconName, React.ReactNode> = {
  dashboard: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
  students: <><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20" /><circle cx="10" cy="8" r="3" /><path d="M16 11a3 3 0 0 0 0-6" /><path d="M18 15a3.5 3.5 0 0 1 2 3.5V20" /></>,
  // Two arrowheads passing in opposite directions: a student leaving one school for
  // another, which is the one thing the transfers page is about.
  transfers: <><path d="M4 8h13" /><path d="m14 5 3 3-3 3" /><path d="M20 16H7" /><path d="m10 13-3 3 3 3" /></>,
  teachers: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-1.5A3.5 3.5 0 0 1 6.5 15h5A3.5 3.5 0 0 1 15 18.5V20" /><path d="M16.5 4h4.5v9h-4.5z" /><path d="M16.5 8h4.5" /></>,
  classrooms: <><path d="M4 20V7l8-4 8 4v13" /><path d="M2 20h20" /><path d="M8 20v-5h8v5" /><path d="M8 9h.01M12 9h.01M16 9h.01M8 12h.01M12 12h.01M16 12h.01" /></>,
  academics: <><path d="M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z" /><path d="M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z" /><path d="M7 9h2M15 9h2M7 13h2M15 13h2" /></>,
  // A week's grid with one occupied cell — a timetable rather than a document. The
  // open book already means "the structure page", so the schedule needs its own shape.
  timetable: <><rect x="3" y="4.5" width="18" height="16" rx="2" /><path d="M3 9h18" /><path d="M8.5 4.5V9M15.5 4.5V9" /><rect x="6.5" y="11.5" width="4" height="3" rx="0.6" fill="currentColor" stroke="none" /><path d="M14 13h3.5M6.5 17h4M14 17h3.5" /></>,
  attendance: <><path d="M4 12.5 9 17l11-11" /><circle cx="12" cy="12" r="9" /></>,
  // The four academic-structure glyphs are the ones `/academics` already draws for the
  // same four destinations, so a menu entry and its page do not show two different shapes.
  school: <><path d="m3 10 9-6 9 6" /><path d="M5 9v10h14V9" /><path d="M9 19v-6h6v6" /><path d="M3 20h18" /></>,
  catalog: <><path d="M4 4.5h6a2 2 0 0 1 2 2V20a2 2 0 0 0-2-2H4z" /><path d="M20 4.5h-6a2 2 0 0 0-2 2V20a2 2 0 0 1 2-2h6z" /><path d="M7 8h2M15 8h2M7 12h2M15 12h2" /></>,
  shift: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  hours: <><path d="M4 19.5h16" /><rect x="6" y="12" width="3" height="7.5" rx="1" /><rect x="11" y="8" width="3" height="11.5" rx="1" /><rect x="16" y="5" width="3" height="14.5" rx="1" /></>,
  activities: <><path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7z" /><path d="m19 16 .6 1.9L21.5 18l-1.9.6L19 20.5l-.6-1.9-1.9-.6 1.9-.6z" /></>,
  // Ascending bars against a baseline: a report reads numbers in order, not a document.
  reports: <><path d="M4 20h16" /><rect x="6" y="12" width="3" height="5" rx="0.6" /><rect x="11" y="8" width="3" height="9" rx="0.6" /><rect x="16" y="4" width="3" height="13" rx="0.6" /></>,
  notifications: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
  // The school glyph the school sidebar uses for its own context, reused so "مدرسه‌ها"
  // on the platform reads as the same kind of thing.
  schools: <><path d="M4 21V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v15" /><path d="M15 11h3a2 2 0 0 1 2 2v8" /><path d="M2 21h20" /><path d="M8 8h3M8 12h3M8 16h3" /></>,
  // A calendar page with its spine: an academic year is a dated interval, not an event.
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18" /><path d="M8 3v4M16 3v4" /><path d="M7.5 14h3M13.5 14h3M7.5 17.5h3" /></>,
  // A person with a badge: a platform operator rather than an ordinary account.
  admins: <><circle cx="10" cy="8" r="3.2" /><path d="M3.5 20v-1.4A4.1 4.1 0 0 1 7.6 14.5h4.8a4.1 4.1 0 0 1 4.1 4.1V20" /><path d="m15.6 6.4 1.4 1.4 2.6-2.6" /></>,
  // A group, for the people who belong to schools rather than operate the platform.
  users: <><circle cx="9" cy="8" r="3" /><path d="M3 20v-1.5A3.5 3.5 0 0 1 6.5 15h5A3.5 3.5 0 0 1 15 18.5V20" /><path d="M16 5.2a3 3 0 0 1 0 5.7" /><path d="M17.5 15.2A3.5 3.5 0 0 1 21 18.5V20" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H2a2 2 0 1 1 0-4h.1A1.7 1.7 0 0 0 3.6 9a1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H8a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H22a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
};

export function NavIcon({ name }: { name: NavIconName }) {
  return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{iconPaths[name]}</svg>;
}
