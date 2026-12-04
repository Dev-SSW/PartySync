import { hasControlCharacters } from './accountInput'
import { normalizeInvite } from './invite'

/** 초대 경로만 복원하며 URL 정규화로 우회 가능한 외부/임의 경로를 거절한다. */
export function accountReturnTo(candidate: string | null): string {
  if (!candidate || (candidate.includes('\\') || hasControlCharacters(candidate) || candidate.includes(' '))) return '/account/groups'
  const match = candidate.match(/^\/join(?:\/([A-Za-z0-9_-]{1,128}))?(?:\?nickname=([^#]*))?$/)
  if (!match) return '/account/groups'
  const params = new URLSearchParams(candidate.split('?')[1] || '')
  const nickname = params.get('nickname') || ''
  if (nickname.length > 50 || hasControlCharacters(nickname) || [...params.keys()].some(key => key !== 'nickname')) return '/account/groups'
  return '/join' + (match[1] ? '/' + match[1] : '') + (nickname ? '?' + new URLSearchParams({ nickname }) : '')
}
export function invitationReturnTo(code: string, nickname: string): string {
  return '/join/' + normalizeInvite(code) + (nickname ? '?' + new URLSearchParams({ nickname: nickname.slice(0, 50) }) : '')
}
