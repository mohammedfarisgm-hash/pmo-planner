/**
 * A removal is confirmed in two steps on the page (`ConfirmSubmit`): the button that confirms sends this field. A server
 * action that removes something checks it (`isConfirmed`), so a request that skipped the question removes nothing.
 * Kept in a plain module: a server action cannot read a constant from a "use client" file.
 */
export const CONFIRM_FIELD = "confirmed";
export const CONFIRM_VALUE = "yes";

export function isConfirmed(fd: FormData): boolean {
  return fd.get(CONFIRM_FIELD) === CONFIRM_VALUE;
}
