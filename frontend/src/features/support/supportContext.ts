/** Keep an explicit authenticated party context while navigating help/legal pages. */
export function supportGroupQuery(search: string): string {
  const raw = new URLSearchParams(search).get('groupId')
  if (!raw || !/^[1-9][0-9]*$/.test(raw)) return ''
  const id = Number(raw)
  return Number.isSafeInteger(id) ? `?groupId=${id}` : ''
}
