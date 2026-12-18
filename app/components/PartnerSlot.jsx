// The tours-and-hotels slot (monetisation plan item 3). Renders nothing unless
// NEXT_PUBLIC_PARTNER_SLOTS turns it on; the rules live in app/lib/partner-slots.mjs.
// No hooks, so the server pages and the client trip panel can both use it.

import { partnerConfigFromEnv, partnerSlot } from "../lib/partner-slots.mjs";

export default function PartnerSlot({ context, name, city, country, className = "" }) {
  const slot = partnerSlot(partnerConfigFromEnv(), { context, name, city, country });
  if (!slot) return null;
  return (
    <section className={`partner-slot ${className}`.trim()} aria-label={slot.heading} data-mode={slot.mode}>
      <h2>{slot.heading}</h2>
      <ul>
        {slot.links.map((link) => (
          <li key={link.partner}>
            <a href={link.href} target="_blank" rel="sponsored noopener noreferrer" data-kind={link.kind}>
              {link.label}
            </a>
          </li>
        ))}
      </ul>
      <p className="partner-slot-note">{slot.note}</p>
    </section>
  );
}
