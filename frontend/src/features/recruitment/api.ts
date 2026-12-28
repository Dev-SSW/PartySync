import { request, type Credentials } from '../../api/client'

export type RecruitmentResponse = 'PARTICIPATING' | 'DECLINED' | 'UNDECIDED'
export type RecruitmentStatus = 'OPEN' | 'FULL' | 'CLOSED'
export interface Recruitment {
  recruitmentId: number
  groupId: number
  authorMemberId: number
  authorNickname: string
  title: string
  description: string
  startsAt: string
  responseDeadline: string
  capacity: number
  participatingCount: number
  availableSeats: number
  status: RecruitmentStatus
  closeReason?: 'MANUAL' | 'DEADLINE' | 'CANCELLED' | 'CONFIRMED' | null
  recruitmentType?: 'PLANNED' | 'INSTANT'
  responseCounts?: Record<RecruitmentResponse, number>
  responseMembers?: Record<RecruitmentResponse, { memberId: number; nickname: string }[]>
  myResponse: RecruitmentResponse | null
  participants: { memberId: number; nickname: string }[]
  version: number
  createdAt: string
  updatedAt: string
}
export interface RecruitmentInput {
  title: string
  description: string
  startsAt: string
  responseDeadline: string
  capacity: number
}
export interface RecruitmentPage {
  content: Recruitment[]
  page: number
  size: number
  totalElements: number
  hasNext: boolean
}
const base = (auth: Credentials) => '/groups/' + auth.groupId + '/recruitments'
export const recruitmentApi = {
  list: (auth: Credentials, filter: 'OPEN' | 'CLOSED' | 'UPCOMING' | 'PAST', page = 0) =>
    request<RecruitmentPage>(base(auth) + '?' + new URLSearchParams({ status: filter, page: String(page), size: '12' }), { auth }),
  home: (auth: Credentials) => request<{ongoing:Recruitment[];upcoming:Recruitment[];instant?:Recruitment[];monthlySuccess?:number;serverTime?:string}>(base(auth)+'/home',{auth}),
  calendar: (auth: Credentials,from:string,to:string) =>
    request<{date:string;count:number;meetings:Recruitment[]}[]>(base(auth)+'/calendar?'+new URLSearchParams({from,to}),{auth}),
  byDate: (auth: Credentials, date: string, page = 0) =>
    request<RecruitmentPage>(base(auth) + '?' + new URLSearchParams({ date, page: String(page), size:'12' }), { auth }),
  get: (auth: Credentials, id: number) => request<Recruitment>(base(auth) + '/' + id, { auth }),
  create: (auth: Credentials, input: RecruitmentInput, idempotencyKey: string) =>
    request<Recruitment>(base(auth), { auth, method: 'POST', body: input, headers: { 'Idempotency-Key': idempotencyKey } }),
  createInstant: (auth: Credentials, input: {title:string;description:string;capacity:number;durationMinutes:number}, idempotencyKey:string) =>
    request<Recruitment>(base(auth)+'/instant',{auth,method:'POST',body:input,headers:{'Idempotency-Key':idempotencyKey}}),
  edit: (auth: Credentials, id: number, input: RecruitmentInput, version: number) =>
    request<Recruitment>(base(auth) + '/' + id, { auth, method: 'PATCH', body: { ...input, version } }),
  vote: (auth: Credentials, id: number, response: RecruitmentResponse) =>
    request<Recruitment>(base(auth) + '/' + id + '/my-response', { auth, method: 'PUT', body: { response } }),
  confirm: (auth: Credentials, id: number) =>
    request<Recruitment>(base(auth) + '/' + id + '/confirm', { auth, method: 'POST' }),
  close: (auth: Credentials, id: number) =>
    request<void>(base(auth) + '/' + id + '/close', { auth, method: 'POST' }),
  delete: (auth: Credentials, id: number) =>
    request<void>(base(auth) + '/' + id, { auth, method: 'DELETE' }),
}
