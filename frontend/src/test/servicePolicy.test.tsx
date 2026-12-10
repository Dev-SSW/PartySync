import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { PolicyDocument, ServiceInfo } from '../pages/ServicePages'

describe('정식 개인정보 정책 표기', () => {
  it('시행 버전과 개인정보처리자를 명시하고 실제 수집 항목을 안내한다', () => {
    render(<MemoryRouter initialEntries={['/legal/privacy']}><PolicyDocument kind="privacy" /></MemoryRouter>)
    expect(screen.getByRole('heading', { name: '개인정보 처리방침' })).toBeInTheDocument()
    expect(screen.getByText(/버전 v1\.0 · 시행 예정일 2026년 12월 10일/)).toBeInTheDocument()
    expect(screen.getByText(/개인정보처리자 및 개인정보 보호책임자는 PartySync를 개인 운영하는 송승우입니다/)).toBeInTheDocument()
    expect(screen.getByText(/세션 토큰 해시와 복구 코드 해시/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Google 개인정보 처리방침' })).toHaveAttribute('href', 'https://policies.google.com/privacy')
    expect(screen.getByText(/직접 입력한 개인정보가 자동으로 제거되는 것은 아닙니다/)).toBeInTheDocument()
    expect(screen.getByRole('link',{name:'개인정보 정정·삭제 요청'})).toHaveAttribute('href','/support/new?kind=privacy')
    expect(screen.getByText(/접수일부터 10일 이내/)).toBeInTheDocument()
  })

  it('주크박스 사용과 YouTube 약관의 관계를 안내한다', () => {
    render(<MemoryRouter initialEntries={['/legal/terms']}><PolicyDocument kind="terms" /></MemoryRouter>)
    expect(screen.getByRole('link', { name: 'YouTube 이용약관' })).toHaveAttribute('href', 'https://www.youtube.com/t/terms')
  })

  it('운영 환경의 미검증 항목을 완료로 표시하지 않는다', () => {
    render(<MemoryRouter initialEntries={['/service-info']}><ServiceInfo /></MemoryRouter>)
    expect(screen.getByText(/외부 서비스의 개인정보 처리 관계와 백업 보관·파기 설정은 정식 게시 전 추가 검증 중/)).toBeInTheDocument()
  })
})
