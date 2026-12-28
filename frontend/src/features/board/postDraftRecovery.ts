/** Only transient, account-linked editor drafts are kept in memory for auth recovery.
 * Never persist content to localStorage, sessionStorage or the server.
 */
export interface PostRecoveryDraft {
  category: string
  title: string
  content: string
  contentFormat: 'PLAIN' | 'MARKDOWN_V1'
  editRevision?: number
  pollVisibility: 'PUBLIC' | 'ANONYMOUS'
  pollMode: 'SINGLE' | 'MULTIPLE'
  pollDeadline: string
  pollCustomDeadline?: boolean
  pollPeriod?: number | 'custom'
  pollOptionKind?: 'text' | 'date'
  pollDateOptions?: string[]
  pollOptions: string[]
}
const entries = new Map<string, { savedAt: number; draft: PostRecoveryDraft }>()
const MAX_AGE_MS = 30 * 60 * 1000
const MAX_ENTRIES = 10

export function postRecoveryKey(groupId: number, accountUserId: number | undefined, target: string) {
  return accountUserId && Number.isSafeInteger(accountUserId) && accountUserId > 0
    ? groupId + ':' + accountUserId + ':' + target : null
}
export function restorePostDraft(key: string | null): PostRecoveryDraft | null {
  if (!key) return null
  const saved = entries.get(key)
  if (!saved) return null
  if (Date.now() - saved.savedAt > MAX_AGE_MS) { entries.delete(key); return null }
  return { ...saved.draft, pollOptions: [...saved.draft.pollOptions], ...(saved.draft.pollDateOptions && {pollDateOptions: [...saved.draft.pollDateOptions]}) }
}
export function keepPostDraftForRecovery(key: string | null, draft: PostRecoveryDraft) {
  if (!key) return
  entries.delete(key)
  entries.set(key, { savedAt: Date.now(), draft: { ...draft, pollOptions: [...draft.pollOptions], ...(draft.pollDateOptions && {pollDateOptions: [...draft.pollDateOptions]}) } })
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value!)
}
export function clearPostRecoveryDraft(key: string | null) {
  if (key) entries.delete(key)
}
