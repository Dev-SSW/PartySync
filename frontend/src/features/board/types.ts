import type { PollCreation } from './pollApi'
export interface Category { categoryId: number; name: string; description: string | null; createdAt: string }
export interface PostSummary {
  postId: number; title: string; categoryId: number; categoryName: string
  authorId: number; authorNickname: string; createdAt: string; updatedAt: string
  pinned?: boolean; poll?: boolean; pollClosed?: boolean
}
export type ContentFormat = 'PLAIN' | 'MARKDOWN_V1'
export interface PostDetails extends PostSummary { groupId: number; content: string; contentFormat?: ContentFormat; editRevision?: number }
export interface PostPage { content: PostSummary[]; page: number; size: number; totalElements: number; totalPages: number; hasNext: boolean }
export interface PostInput { categoryId: number; title: string; content: string; contentFormat?: ContentFormat; poll?: PollCreation; editRevision?: number }
export interface PostComment { commentId: number; postId: number; authorId: number | null; authorNickname: string; content: string; createdAt: string; updatedAt: string; parentCommentId?: number | null; deleted?: boolean }
export interface CommentPage { content: PostComment[]; totalElements: number; hasNext: boolean; nextAfter: number }
export interface CategoryInput { name: string; description: string }
