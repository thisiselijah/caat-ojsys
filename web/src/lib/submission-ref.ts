// A submission's public reference (submissions.ref): 8 characters made by the
// database (gen_submission_ref(), migration 0019) from an alphabet without look-alikes.
// Stored and put in URLs as "7K2M9QXR", shown as "7K2M-9QXR". Usable in client components.

const REF = /^[23456789ABCDEFGHJKMNPQRSTVWXYZ]{8}$/;

/** "7K2M9QXR" → "7K2M-9QXR". */
export function formatRef(ref: string): string {
  return `${ref.slice(0, 4)}-${ref.slice(4)}`;
}

/** What someone typed or a URL holds → the stored form, or null. Case and the dash don't matter. */
export function parseRef(input: string): string | null {
  const ref = input.replace(/-/g, "").toUpperCase();
  return REF.test(ref) ? ref : null;
}
