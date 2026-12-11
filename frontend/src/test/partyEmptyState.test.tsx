import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { PartyEmptyState } from '../components/PartyEmptyState'

describe('공용 파티 안내 디자인', () => {
  it('비로그인 파티 만들기는 로그인을 유도하고 가입·홈 링크를 제공한다', () => {
    render(<MemoryRouter><PartyEmptyState kind="create" /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '파티를 만들려면 로그인이 필요합니다' })).toBeVisible()
    expect(screen.getByRole('link', { name: '로그인하고 파티 만들기' })).toHaveAttribute('href', '/login?returnTo=%2Fgroups%2Fnew')
    expect(screen.getByRole('link', { name: '회원가입하기' })).toHaveAttribute('href', '/register?returnTo=%2Fgroups%2Fnew')
    expect(screen.getByRole('link', { name: '홈으로 돌아가기' })).toHaveAttribute('href', '/')
  })
  it('없는 경로에서는 홈 이동과 이전 페이지 이동을 각각 제공한다', () => {
    render(<MemoryRouter><PartyEmptyState kind="not-found" /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '페이지를 찾을 수 없습니다' })).toBeVisible()
    expect(screen.getByRole('link', { name: '처음으로 돌아가기' })).toHaveAttribute('href', '/')
    expect(screen.getByRole('button', { name: '이전 페이지로' })).toBeVisible()
  })
  it('모든 공통 화면에서 접근 가능한 주요 행동을 제공한다', () => {
    const { unmount } = render(<MemoryRouter><PartyEmptyState kind="not-found"/></MemoryRouter>)
    expect(screen.getByRole('heading',{name:'페이지를 찾을 수 없습니다'})).toBeInTheDocument()
    expect(screen.getByRole('link',{name:'홈으로 돌아가기'})).toHaveAttribute('href','/')
    unmount()
    render(<MemoryRouter><PartyEmptyState kind="create"/></MemoryRouter>)
    expect(screen.getByRole('link',{name:'로그인하고 파티 만들기'})).toHaveAttribute('href','/login?returnTo=%2Fgroups%2Fnew')
  })
})
