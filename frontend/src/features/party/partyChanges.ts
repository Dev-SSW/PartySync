export const PARTY_CHANGED = 'partysync:party-changed'
export const PARTY_EVENT_KEY = 'partysync.party-event.v1'
export interface PartyChange { groupId: number; deleted?: boolean; left?: boolean; name?: string; accountUserId?: number | null }
/** No credentials; local event plus cross-tab invalidation, including account member sessions. */
export function notifyPartyChange(change: PartyChange) {
  window.dispatchEvent(new CustomEvent(PARTY_CHANGED, { detail: change }))
  try { localStorage.setItem(PARTY_EVENT_KEY, JSON.stringify({ ...change, revision: crypto.randomUUID() })) } catch { /* current tab still updates */ }
}
export function clearDeletedDefaultParty(groupId: number) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('partysync.default-party.v1.') && localStorage.getItem(key) === String(groupId)) localStorage.removeItem(key)
  }
  window.dispatchEvent(new Event('partysync:default-party-changed'))
}
