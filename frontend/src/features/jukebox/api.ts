import { request, type Credentials } from '../../api/client'

export interface Playlist { playlistId: number; groupId: number; name: string; isDefault: boolean; trackCount: number; orderVersion: number; createdAt: string }
export interface Track { trackId: number; playlistId: number; provider: 'YOUTUBE'; videoId: string; title: string; artist: string; position: number; addedByMemberId: number; addedByNickname: string; createdAt: string }
export interface PlaylistDetails { playlist: Playlist; tracks: Track[] }
const base = (auth: Credentials) => '/groups/' + auth.groupId + '/jukebox/playlists'
export const jukeboxApi = {
  list: (auth: Credentials) => request<Playlist[]>(base(auth), { auth }),
  get: (auth: Credentials, id: number) => request<PlaylistDetails>(base(auth) + '/' + id, { auth }),
  create: (auth: Credentials, name: string) => request<Playlist>(base(auth), { auth, method: 'POST', body: { name } }),
  rename: (auth: Credentials, id: number, name: string) => request<Playlist>(base(auth) + '/' + id, { auth, method: 'PATCH', body: { name } }),
  remove: (auth: Credentials, id: number) => request<void>(base(auth) + '/' + id, { auth, method: 'DELETE' }),
  add: (auth: Credentials, id: number, value: { videoId: string; title?: string; artist?: string }) =>
    request<Track>(base(auth) + '/' + id + '/tracks', { auth, method: 'POST', body: value }),
  editTrack: (auth: Credentials, id: number, trackId: number, value: { title: string; artist: string }) =>
    request<Track>(base(auth) + '/' + id + '/tracks/' + trackId, { auth, method: 'PATCH', body: value }),
  reorder: (auth: Credentials, id: number, orderedTrackIds: number[], expectedOrderVersion: number) =>
    request<PlaylistDetails>(base(auth) + '/' + id + '/tracks/order',
      { auth, method: 'PUT', body: { orderedTrackIds, expectedOrderVersion } }),
  removeTrack: (auth: Credentials, id: number, trackId: number) =>
    request<void>(base(auth) + '/' + id + '/tracks/' + trackId, { auth, method: 'DELETE' }),
}
/** Only accept known public YouTube link shapes, never arbitrary embed HTML/URLs. */
export function youtubeId(input: string): string | null {
  const text = input.trim()
  if (/^[A-Za-z0-9_-]{11}$/.test(text)) return text
  try {
    const url = new URL(text)
    if (url.protocol !== 'https:') return null
    const host = url.hostname.toLowerCase()
    if (host === 'youtu.be') return /^[A-Za-z0-9_-]{11}$/.test(url.pathname.slice(1)) ? url.pathname.slice(1) : null
    if (host === 'www.youtube.com' || host === 'youtube.com' || host === 'm.youtube.com' || host === 'www.youtube-nocookie.com') {
      const pieces = url.pathname.split('/').filter(Boolean)
      const candidate = url.pathname === '/watch' ? url.searchParams.get('v') : ['shorts','embed','live'].includes(pieces[0]) ? pieces[1] : null
      return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null
    }
  } catch { /* invalid or unsupported URL */ }
  return null
}
