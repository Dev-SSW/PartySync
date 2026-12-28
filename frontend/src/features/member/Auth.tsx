import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, Outlet, useParams } from 'react-router-dom'
import { api, ApiError, AUTH_INVALID, isTemporaryError } from '../../api/client'
import type { Membership } from '../../types/api'
import { inviteHash, readSessions, STORAGE_KEY, updatePartySessions, writeSessions, type Session } from './storage'
import { Feedback, Loading } from '../../components/Feedback'
import { AccountProvider } from '../account/AccountAuth'
import { useAccount } from '../account/AccountAuth'
import { accountApi } from '../../api/account'
import { accountGeneration, readAccount } from '../account/accountStorage'
import { PARTY_CHANGED, PARTY_EVENT_KEY, clearDeletedDefaultParty, type PartyChange } from '../party/partyChanges'

interface AuthState {
  sessions: Session[]
  remember: (data: Membership, code?: string, accountUserId?: number) => Promise<void>
  forget: (id: number) => void
  forgetAccount: () => void
}
const AuthContext = createContext<AuthState | null>(null)
export function AuthProvider({ children }: { children: ReactNode }) {
  const [sessions, setSessions] = useState(readSessions)
  const client = useQueryClient()
  const clearGroup = (id: number) => {
    void client.cancelQueries({ queryKey: ['group', id] })
    client.removeQueries({ queryKey: ['group', id] })
  }
  function forget(id: number) {
    const next = readSessions().filter((s) => s.groupId !== id)
    try {
      writeSessions(next)
    } catch {
      /* 메모리의 인증 상태와 조회 캐시는 반드시 제거합니다. */
    }
    setSessions(next)
    clearGroup(id)
  }
  function forgetAccount() {
    const linked = readSessions().filter(s => s.accountUserId)
    try { writeSessions(readSessions().filter(s => !s.accountUserId)) } catch { try { sessionStorage.removeItem('partysync.account-members.v1') } catch { /* 서버에서 인증을 재검증한다. */ } }
    setSessions(readSessions().filter(s => !s.accountUserId))
    for (const session of linked) clearGroup(session.groupId)
  }
  useEffect(() => {
    const invalid = (event: Event) => {
      const { groupId, token } = (event as CustomEvent<{ groupId: number; token: string }>).detail
      // 교체되기 전의 요청이 늦게 401을 반환해도 새 토큰을 제거하지 않습니다.
      const current = readSessions().find((s) => s.groupId === groupId)
      if (current?.token === token) {
        const next = readSessions().filter((s) => s.groupId !== groupId)
        try {
          writeSessions(next)
        } catch {
          /* 인증 실패 시 메모리 상태부터 정리합니다. */
        }
        setSessions(next)
        void client.cancelQueries({ queryKey: ['group', groupId] })
        client.removeQueries({ queryKey: ['group', groupId] })
      }
    }
    const changed = (event: Event) => {
      const value = (event as CustomEvent<PartyChange>).detail
      if (!value || !Number.isSafeInteger(value.groupId) || value.groupId < 1) return
      const before = readSessions()
      const visible = before.find(s => s.groupId === value.groupId)
      const update = (session: Session) => {
        if (session.groupId !== value.groupId) return session
        if (value.deleted) return null
        if (value.left) return value.accountUserId === (session.accountUserId ?? null) ? null : session
        return typeof value.name === 'string' && value.name !== session.name ? { ...session, name: value.name } : session
      }
      if (value.left && !value.deleted && (!visible || update(visible))) return
      try {
        updatePartySessions(update)
        setSessions(readSessions())
      } catch {
        setSessions(before.flatMap(session => update(session) ?? []))
      }
      if (value.deleted || value.left) {
        try { if (value.deleted) clearDeletedDefaultParty(value.groupId) } catch { /* launch revalidates inaccessible defaults */ }
        void client.cancelQueries({ queryKey: ['group', value.groupId] })
        client.removeQueries({ queryKey: ['group', value.groupId] })
        client.removeQueries({ queryKey: ['member-recovery', String(value.groupId)] })
      } else void client.invalidateQueries({ queryKey: ['group', value.groupId] })
      void client.invalidateQueries({ queryKey: ['account'] })
    }
    const sync = (event: StorageEvent) => {
      if (event.key === PARTY_EVENT_KEY && event.newValue) {
        try { changed(new CustomEvent(PARTY_CHANGED, { detail: JSON.parse(event.newValue) })) } catch { /* ignore malformed events */ }
        return
      }
      if (event.key === STORAGE_KEY || event.key === null) {
        const next = readSessions()
        setSessions(previous => {
          const ids = new Set([...previous, ...next].map(s => s.groupId))
          for (const id of ids) {
            const before = previous.find(s => s.groupId === id), after = next.find(s => s.groupId === id)
            if (before?.token !== after?.token || before?.revision !== after?.revision || before?.name !== after?.name) {
              void client.cancelQueries({ queryKey: ['group', id] })
              client.removeQueries({ queryKey: ['group', id] })
            }
          }
          return next
        })
      }
    }
    window.addEventListener(PARTY_CHANGED, changed)
    window.addEventListener(AUTH_INVALID, invalid)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PARTY_CHANGED, changed)
      window.removeEventListener(AUTH_INVALID, invalid)
      window.removeEventListener('storage', sync)
    }
  }, [client])
  async function remember(data: Membership, code?: string, accountUserId?: number) {
    const generation = accountGeneration()
    const hash = code ? await inviteHash(code) : readSessions().find(s => s.groupId === data.group.groupId)?.inviteHash
    if (accountUserId !== undefined && (generation !== accountGeneration() || readAccount()?.user.userId !== accountUserId))
      throw new ApiError(409, 'ACCOUNT_CHANGED', 'Authentication session changed')
    const session: Session = {
      groupId: data.group.groupId,
      token: data.memberAccessToken,
      name: data.group.name,
      inviteHash: hash,
      revision: crypto.randomUUID(),
      accountUserId,
      expiresAt: data.expiresAt,
    }
    const next = [...readSessions().filter((s) => s.groupId !== session.groupId), session]
    writeSessions(next)
    clearGroup(session.groupId)
    setSessions(next)
  }
  return (
    <AuthContext.Provider value={{ sessions, remember, forget, forgetAccount }}><AccountProvider>{children}</AccountProvider></AuthContext.Provider>
  )
}
export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('AuthProvider required')
  return context
}
export function useGroupSession() {
  const id = Number(useParams().groupId)
  const { sessions } = useAuth()
  const session = sessions.find((s) => s.groupId === id)
  const me = useQuery({
    queryKey: session ? ['group', id, session.revision, 'me'] : ['absent-group-session', id],
    queryFn: () => api.me(session!),
    enabled: !!session,
    staleTime: 30_000,
  })
  return { session, me, key: ['group', id, session?.revision] as const }
}
export function RequireMember() {
  const { session, me } = useGroupSession()
  const { groupId } = useParams()
  const account = useAccount()
  const { remember } = useAuth()
  // 그룹 토큰을 잃었거나 만료되면 계정에 연결된 기존 멤버로 복원한다.
  const recovery = useQuery({
    queryKey: ['member-recovery', groupId, account.account?.revision],
    enabled: !session && account.ready, retry: false,
    queryFn: async ({ signal }) => {
      const generation = accountGeneration()
      const membership = await accountApi.enter(account.credentials!, Number(groupId))
      if (signal.aborted || generation !== accountGeneration()) return false
      await remember(membership, undefined, account.account!.user.userId)
      return true
    },
  })
  if (!session && (account.restoring || recovery.isFetching)) return <Loading />
  if (!session)
    return (
      <section className="narrow page">
        <h1>그룹 접근 권한을 확인해 주세요</h1>
        <p role="alert">파티가 삭제되었거나, 인증이 만료되었거나, 파티에서 제외되어 접근할 수 없습니다.</p>
        {recovery.error && <Feedback error={recovery.error} />}
        <p className="muted">
          계정에 연결한 그룹은 로그인 후 기존 멤버로 다시 입장하세요. 비회원은 초대 링크로 참여할 수 있어요.
        </p>
        <Link className="button primary" to="/join">
          초대 코드로 참여
        </Link>
        <Link className="button" to="/account/groups">로그인한 계정의 그룹 보기</Link>
      </section>
    )
  if (me.isPending) return <Loading />
  if (!me.data || (me.error && !isTemporaryError(me.error)))
    return (
      <div className="narrow page">
        <Feedback error={me.error} retry={() => void me.refetch()} />
      </div>
    )
  if (me.data.groupId !== session.groupId)
    return (
      <div className="narrow page">
        <p role="alert">다른 그룹의 인증 정보입니다. 올바른 초대 링크로 참여해 주세요.</p>
      </div>
    )
  return (
    <>
      {me.error && <Feedback error={me.error} retry={() => void me.refetch()} />}
      <Outlet />
    </>
  )
}
