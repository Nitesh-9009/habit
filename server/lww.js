/**
 * Last-write-wins conflict resolution shared by the sync engine.
 *
 * Every record carries the wall clock of the device that wrote it plus that
 * device's id. The newest write wins; identical timestamps are broken
 * deterministically by comparing device ids, so every replica converges to the
 * same value without a central clock.
 *
 * `deletedAt` is a tombstone: a delete is just another version of the record,
 * which stops an older copy of the record from resurrecting it.
 */

/** @returns {number} 1 if a is newer, -1 if b is newer, 0 if the same version */
export function compareVersions(a, b) {
  const at = Number(a.updatedAt) || 0;
  const bt = Number(b.updatedAt) || 0;
  if (at !== bt) return at > bt ? 1 : -1;
  const ad = String(a.deviceId || "");
  const bd = String(b.deviceId || "");
  if (ad !== bd) return ad > bd ? 1 : -1;
  return 0;
}

/**
 * Decide what the server should do with an incoming record.
 * @returns {"insert" | "update" | "keep"}
 */
export function decide(incoming, existing) {
  if (!existing) return "insert";
  return compareVersions(incoming, existing) > 0 ? "update" : "keep";
}

/** True when the incoming record is a genuinely older write (a real conflict). */
export function isStaleConflict(incoming, existing) {
  return Boolean(existing) && compareVersions(incoming, existing) < 0;
}
