// "Report this shot" (#61): a signed-in visitor can flag somebody else's approved shot.
//
// There is no manual moderation (owner's call, 2026-10-13), so a report is acted on at
// once and by rules plus the AI check, never by a person:
//
// - Every report hides the shot straight away (status back to "pending", which only its
//   owner sees). Taking down first is the safe order: a wrong takedown costs a photo for a
//   while, a wrong refusal leaves somebody's photo or face up.
// - "Offensive" and "not this place" are looked at again by the AI with the report in
//   mind. Plainly fine comes back; plainly bad is rejected and its file deleted; unsure
//   stays hidden.
// - "My photo" (copyright) and "shows me" (privacy) are not the model's to judge. They
//   stay hidden; a takedown on a claim like that is not undone by a model.

export const REPORT_REASONS = Object.freeze({
  offensive: { label: "Offensive or inappropriate", recheck: true },
  not_place: { label: "Not a photo of this place, or spam", recheck: true },
  my_photo: { label: "It's my photo, shared without my permission", recheck: false },
  privacy: { label: "It shows me or someone else without consent", recheck: false },
});

// Per account per day. Kept in memory, so it resets with a server instance; enough to
// stop one person hiding a whole place in a sitting, not a fortress.
export const REPORTS_PER_USER_DAY = 5;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateReport(body) {
  const id = String(body?.id ?? "").trim();
  if (!UUID.test(id)) return { error: "Unknown shot" };
  const reason = String(body?.reason ?? "");
  if (!Object.hasOwn(REPORT_REASONS, reason)) return { error: "Pick a reason" };
  return { value: { id: id.toLowerCase(), reason } };
}

// The line the AI check reads with a re-check. Only our own fixed labels reach the prompt,
// never anything the reporter typed.
export function reportPromptLine(reason) {
  const entry = REPORT_REASONS[reason];
  return entry?.recheck
    ? `A viewer reported this photo as: "${entry.label}". Look again with that in mind; approve only if the photo is plainly fine.`
    : null;
}

export function heldReason(reason) {
  return `Held after a report: ${REPORT_REASONS[reason]?.label ?? "reported"}.`;
}

// What the reporter is told. It never says what the model thought of somebody's photo.
export function reportMessage(outcome) {
  if (outcome === "removed") return "Thanks. The shot was removed.";
  if (outcome === "restored") return "Thanks. We looked again and the shot stays up.";
  if (outcome === "limited") return "You've sent a lot of reports today. Try again tomorrow.";
  return "Thanks. The shot is hidden while it's looked at.";
}

export function createReportLimiter({ limit = REPORTS_PER_USER_DAY } = {}) {
  const counts = new Map();
  return {
    // true when this report may go ahead (and counts it).
    take(userId, day) {
      const key = `${day}:${userId}`;
      const used = counts.get(key) ?? 0;
      if (used >= limit) return false;
      if (counts.size > 10_000) counts.clear();
      counts.set(key, used + 1);
      return true;
    },
  };
}
