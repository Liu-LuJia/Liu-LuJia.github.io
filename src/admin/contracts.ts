/** Worker GET /v2/session. Editor write contracts below are reserved. */
export interface AuthorSession {
  githubUserId: number;
  login: string;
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
