export const DOCUMENT_QUEUE = 'documents';

export interface DocumentJobData {
  projectId: string;
  documentId: string;
  version: number;
}

/** One job per document version. BullMQ job ids must not contain ':'. */
export function documentJobId(documentId: string, version: number): string {
  return `document-${documentId}-v${version}`;
}

export const DOCUMENT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: 'exponential' as const, delay: 5_000 },
  removeOnComplete: true,
  removeOnFail: { count: 1000 },
};
