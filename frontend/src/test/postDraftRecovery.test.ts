import { describe, expect, it, vi } from 'vitest'
import { clearPostRecoveryDraft, keepPostDraftForRecovery, postRecoveryKey,
  restorePostDraft, type PostRecoveryDraft } from '../features/board/postDraftRecovery'

const sample: PostRecoveryDraft={
  category:'2',title:'미저장 글',content:'작성 중 본문',
  contentFormat:'MARKDOWN_V1',pollVisibility:'ANONYMOUS',
  pollMode:'MULTIPLE',pollDeadline:'2030-01-01T20:00',
  pollPeriod:'custom',pollOptions:['옵션 A','옵션 B'],
}

describe('게시글·투표 인증 복구 초안 격리',()=>{
  it('계정·파티·작성 대상이 다르면 다른 초안을 조회할 수 없다',()=>{
    const owner=postRecoveryKey(17,41,'new-poll')!
    keepPostDraftForRecovery(owner,sample)
    expect(restorePostDraft(postRecoveryKey(18,41,'new-poll'))).toBeNull()
    expect(restorePostDraft(postRecoveryKey(17,42,'new-poll'))).toBeNull()
    expect(restorePostDraft(postRecoveryKey(17,41,'new-post'))).toBeNull()
    expect(restorePostDraft(postRecoveryKey(17,41,'edit:100'))).toBeNull()
    expect(restorePostDraft(owner)).toEqual(sample)
    clearPostRecoveryDraft(owner)
    expect(restorePostDraft(owner)).toBeNull()
  })
  it('비회원 및 유효하지 않은 계정 번호에는 인증 복구 초안을 저장하지 않는다',()=>{
    expect(postRecoveryKey(1,undefined,'new-post')).toBeNull()
    expect(postRecoveryKey(1,0,'new-post')).toBeNull()
    keepPostDraftForRecovery(null,sample)
    expect(restorePostDraft(null)).toBeNull()
  })
  it('복구용 초안은 30분이 지나면 더 이상 복원하지 않는다',()=>{
    const now=vi.spyOn(Date,'now')
    const start=Date.parse('2026-12-14T00:00:00Z')
    const key=postRecoveryKey(121,421,'new-post')!
    try {
      now.mockReturnValue(start)
      keepPostDraftForRecovery(key,sample)
      now.mockReturnValue(start+30*60*1000+1)
      expect(restorePostDraft(key)).toBeNull()
    } finally { now.mockRestore();clearPostRecoveryDraft(key) }
  })
  it('저장한 선택지 배열과 복원한 배열은 별개이므로 후속 수정이 캐시를 오염시키지 않는다',()=>{
    const key=postRecoveryKey(110,99,'new-poll')!
    keepPostDraftForRecovery(key,sample)
    const recovered=restorePostDraft(key)!
    recovered.pollOptions[0]='변경 후 선택지'
    expect(restorePostDraft(key)?.pollOptions).toEqual(['옵션 A','옵션 B'])
    clearPostRecoveryDraft(key)
  })
})
