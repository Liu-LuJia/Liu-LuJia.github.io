/** Future server API contract only. No runtime authentication is shipped in V1. */
export interface AuthorSession {
  githubUserId: number;
  expiresAt: string;
}
export interface SavePostRequest {
  slug: string;
  markdown: string;
  /** Required for updates: GitHub blob SHA used for optimistic concurrency. */
  expectedBlobSha?: string;
}
export interface SavePostResult {
  commitSha: string;
  blobSha: string;
  deploymentStatus: 'pending';
}
