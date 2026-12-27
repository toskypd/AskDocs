import type { Db } from '../client.ts';
import type { ConversationSource, MessageStatus } from '../generated/prisma/client.ts';
import { isUuid } from './projects.ts';

export interface SavedSource {
  chunkId: string | null;
  documentName: string;
  page: number | null;
  snippet: string;
  order: number;
  score: number | null;
}

/** Conversations, messages and the active-chunk lookup used for answers. All filtered by projectId. */
export function chatRepo(db: Db) {
  return {
    async findOrCreateConversation(
      projectId: string,
      conversationId: string | undefined,
      visitorId: string | undefined,
      source: ConversationSource,
    ) {
      if (conversationId && isUuid(conversationId)) {
        const existing = await db.conversation.findFirst({ where: { id: conversationId, projectId } });
        if (existing) return existing;
      }
      return db.conversation.create({ data: { projectId, visitorId: visitorId ?? null, source } });
    },

    async history(conversationId: string, limit: number) {
      const rows = await db.message.findMany({
        // An empty assistant message is a placeholder for an answer still streaming; its text is saved at the end.
        where: { conversationId, status: 'complete', NOT: { role: 'assistant', content: '' } },
        orderBy: { createdAt: 'desc' },
        take: limit,
        select: { role: true, content: true },
      });
      return rows.reverse();
    },

    async addUserMessage(conversationId: string, content: string) {
      const [msg] = await db.$transaction([
        db.message.create({ data: { conversationId, role: 'user', content } }),
        db.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: new Date() } }),
      ]);
      return msg;
    },

    createAssistantMessage(conversationId: string) {
      return db.message.create({
        data: { conversationId, role: 'assistant', content: '', status: 'complete' },
      });
    },

    async finishAssistantMessage(
      id: string,
      data: { content: string; status: MessageStatus; answerable: boolean | null; sources: SavedSource[] },
    ) {
      await db.$transaction([
        db.message.update({
          where: { id },
          data: { content: data.content, status: data.status, answerable: data.answerable },
        }),
        db.messageSource.createMany({ data: data.sources.map((s) => ({ ...s, messageId: id })) }),
      ]);
    },

    /**
     * Second check after vector search: only chunks of this project whose version is the document's
     * active version. Returns them in the order of `ids`.
     */
    async activeChunks(projectId: string, ids: string[]) {
      if (ids.length === 0) return [];
      const rows = await db.chunk.findMany({
        where: { projectId, id: { in: ids }, document: { projectId } },
        select: {
          id: true,
          text: true,
          headingPath: true,
          pageStart: true,
          version: true,
          document: { select: { filename: true, activeVersion: true } },
        },
      });
      const byId = new Map(rows.filter((r) => r.version === r.document.activeVersion).map((r) => [r.id, r]));
      return ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => r !== undefined);
    },

    async messageInProject(projectId: string, messageId: string) {
      if (!isUuid(messageId)) return null;
      return db.message.findFirst({
        where: { id: messageId, role: 'assistant', conversation: { projectId } },
      });
    },

    saveFeedback(messageId: string, rating: 'up' | 'down', comment: string | undefined) {
      return db.feedback.upsert({
        where: { messageId },
        create: { messageId, rating, comment: comment ?? null },
        update: { rating, comment: comment ?? null },
      });
    },

    listConversations(
      projectId: string,
      o: { unanswered: boolean; cursor?: string | undefined; limit: number },
    ) {
      return db.conversation.findMany({
        where: {
          projectId,
          ...(o.unanswered ? { messages: { some: { role: 'assistant', answerable: false } } } : {}),
          ...(o.cursor && isUuid(o.cursor) ? { id: { lt: o.cursor } } : {}),
        },
        orderBy: { id: 'desc' },
        take: o.limit + 1,
        include: {
          messages: {
            orderBy: { createdAt: 'asc' },
            include: { sources: { orderBy: { order: 'asc' } }, feedback: true },
          },
        },
      });
    },
  };
}
