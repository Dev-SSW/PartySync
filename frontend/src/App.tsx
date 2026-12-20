import { PartyDiscordSettings } from './features/discord/DiscordSettings'
import { prepareAndroidPartyHistory } from './features/pwa/navigation'
import { PartyLounge } from './features/lounge/PartyLounge'
import { RecruitmentDetail, RecruitmentForm } from './features/recruitment/Recruitment'
import { NotificationSettings } from './features/notifications/NotificationSettings'
import { createBrowserRouter, RouterProvider, type RouteObject } from 'react-router-dom'
import { Layout } from './layouts/Layout'
import { Home } from './pages/Home'
import { GroupForm } from './pages/GroupForms'
import { PartyEmptyState } from './components/PartyEmptyState'
import { RouteErrorState } from './components/RouteErrorState'
import { RequireMember } from './features/member/Auth'
import { PartyHomeEntry } from './pages/PartyHome'
import { Dashboard } from './pages/Dashboard'
import { Weekly } from './pages/Weekly'
import { PostList, PostDetail, PostEditor } from './pages/Posts'
import { Categories } from './pages/Categories'
import { AccountForm, AccountPage } from './pages/Account'
import { RecoveryIssued, RecoveryManager, RecoveryReset, SignupComplete } from './pages/Recovery'
import { Launch } from './pages/Launch'
import { ServiceInfo, PolicyDocument, Faq } from './pages/ServicePages'
import { SupportCenter, SupportForm, SupportReportForm, SupportDetail, ReportPage, AdminEntry } from './pages/ServiceDesk'
import { AdminMembers, AdminAppeals, AccountRestrictionView } from './pages/AdminModeration'
import { PartyLayout } from './layouts/PartyLayout'
import { MyParties } from './pages/MyParties'
import { PartyPushSettings, Notifications, PartyHelp, PartyInvite, PartyManagement, PartyMembers, PartyNotificationPage, PartySettings } from './pages/PartyManagement'

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    errorElement: <RouteErrorState />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/launch', element: <Launch /> },
      { path: '/service-info', element: <ServiceInfo /> },
      { path: '/legal/privacy', element: <PolicyDocument kind="privacy" /> },
      { path: '/legal/terms', element: <PolicyDocument kind="terms" /> },
      { path: '/legal/community', element: <PolicyDocument kind="community" /> },
      { path: '/help', element: <Faq /> },
      { path: '/support', element: <SupportCenter /> },
      { path: '/support/new', element: <SupportForm /> },
      { path: '/support/report', element: <SupportReportForm /> },
      { path: '/support/:id', element: <SupportDetail /> },
      { path: '/admin', element: <AdminEntry /> },
      { path: '/admin/tickets', element: <AdminEntry tab="tickets" /> },
      { path: '/admin/notices', element: <AdminEntry tab="notices" /> },
      { path: '/admin/audit', element: <AdminEntry tab="audit" /> },
      { path: '/admin/members', element: <AdminMembers /> },
      { path: '/admin/appeals', element: <AdminAppeals /> },
      { path: '/restricted', element: <AccountRestrictionView /> },
      { path: '/login', element: <AccountForm key="login" /> },
      { path: '/register', element: <AccountForm key="register" registering /> },
      { path: '/recover', element: <RecoveryReset /> },
      { path: '/account/recovery', element: <RecoveryManager /> },
      { path: '/account/recovery/issued', element: <RecoveryIssued /> },
      { path: '/account/recovery/welcome', element: <SignupComplete /> },
      { path: '/account', element: <AccountPage /> },
      { path: '/account/groups', element: <MyParties /> },
      { path: '/notifications', element: <Notifications /> },
      { path: '/notification-settings', element: <NotificationSettings /> },
      { path: '/groups/new', element: <GroupForm key="create" mode="create" /> },
      { path: '/join', element: <GroupForm key="join" mode="join" /> },
      { path: '/join/:inviteCode', element: <GroupForm mode="join" /> },
      {
        element: <RequireMember />,
        handle: { party: true },
        children: [
          {
            element: <PartyLayout />,
            children: [
              { path: '/groups/:groupId', element: <PartyHomeEntry /> },
              { path: '/groups/:groupId/calendar', element: <Dashboard /> },
              { path: '/groups/:groupId/schedule/weekly', element: <Weekly /> },
              { path: '/groups/:groupId/recruitments/new', element: <RecruitmentForm /> },
              { path: '/groups/:groupId/recruitments/:id/edit', element: <RecruitmentForm editing /> },
              { path: '/groups/:groupId/recruitments/:id', element: <RecruitmentDetail /> },
              { path: '/groups/:groupId/lounge', element: <PartyLounge /> },
              { path: '/groups/:groupId/posts', element: <PostList /> },
              { path: '/groups/:groupId/posts/new', element: <PostEditor key="new-post" /> },
              { path: '/groups/:groupId/posts/polls/new', element: <PostEditor key="new-poll" poll /> },
              { path: '/groups/:groupId/posts/:postId', element: <PostDetail /> },
              { path: '/groups/:groupId/posts/:postId/edit', element: <PostEditor key="edit-post" editing /> },
              { path: '/groups/:groupId/categories', element: <Categories /> },
              { path: '/groups/:groupId/manage', element: <PartyManagement /> },
              { path: '/groups/:groupId/members', element: <PartyMembers /> },
              { path: '/groups/:groupId/invite', element: <PartyInvite /> },
              { path: '/groups/:groupId/settings', element: <PartySettings /> },
              { path: '/groups/:groupId/discord', element: <PartyDiscordSettings /> },
              { path: '/groups/:groupId/help', element: <PartyHelp /> },
              { path: '/groups/:groupId/report', element: <ReportPage /> },
              { path: '/groups/:groupId/notifications', element: <PartyNotificationPage /> },
              { path: '/groups/:groupId/notification-settings', element: <PartyPushSettings /> },
            ],
          },
        ],
      },
      {
        path: '*',
        element: <PartyEmptyState kind="not-found" />,
      },
    ],
  },
]
export function createPartyBrowserRouter(){
  prepareAndroidPartyHistory()
  return createBrowserRouter(routes)
}
export default function App({router}:{router:ReturnType<typeof createBrowserRouter>}) {
  return <RouterProvider router={router} />
}
