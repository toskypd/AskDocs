'use client';

import { ChatPanel } from '@/components/chat-panel';
import { useProject } from '../project-context';

export default function TestChatPage() {
  const { project } = useProject();
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-600">
        This is the same assistant visitors get. Test chats appear under Conversations and do not need an API
        key.
      </p>
      <ChatPanel
        projectId={project.id}
        welcome={project.welcomeMessage}
        suggestions={project.suggestedQuestions}
      />
    </div>
  );
}
