import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { RouteErrorState } from '../components/RouteErrorState'
import { describe, expect, it } from 'vitest'

describe('전역 오류 안내', () => {
  it('라우트 경계를 벗어난 오류도 브랜드 헤더·새로고침·홈·서비스 안내를 표시한다', () => {
    render(<MemoryRouter><RouteErrorState /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '화면을 불러오지 못했습니다' })).toBeVisible()
    expect(screen.getByRole('button', { name: '새로고침' })).toBeVisible()
    expect(within(screen.getByRole('main')).getByRole('link', { name: '홈으로 돌아가기' })).toHaveAttribute('href', '/')
    expect(within(screen.getByRole('navigation', { name: '서비스 안내' })).getByRole('link', { name: '문의·신고' })).toHaveAttribute('href', '/support')
  })
})
