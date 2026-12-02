/**
 * useChatAgent.ts
 * 
 * Custom hook for chat agent interactions.
 * Manages messages, sessions, topics, and API communication.
 *
 * 对接Aurora AI 后端「灵感画板」接口（`/api/v1/ai-canvas/chat`）：
 * - 会话列表 / 创建 / 读取 / 删除：`/chat/sessions`
 * - 发送消息：`POST /chat`
 *
 * 后端会话字段是 `title`（前端沿用 `topic` 作为展示名），消息字段是
 * `content` / `createdAt` / `refs`（refs 里存图片引用）。
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { apiJson, apiSend } from '../services/apiClient';

// ============================================================================
// TYPES
// ============================================================================

export interface ChatMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    media?: {
        type: 'image' | 'video';
        url: string;
    }[]; // Array of media attachments
    timestamp: Date;
}

export interface ChatSession {
    id: string;
    topic: string;
    createdAt: string;
    updatedAt?: string;
    messageCount: number;
}

interface UseChatAgentReturn {
    messages: ChatMessage[];
    topic: string | null;
    sessionId: string | null;
    isLoading: boolean;
    error: string | null;
    sessions: ChatSession[];
    isLoadingSessions: boolean;
    sendMessage: (content: string, media?: { type: 'image' | 'video'; url: string; base64?: string }[]) => Promise<void>;
    startNewChat: () => void;
    loadSession: (sessionId: string) => Promise<void>;
    deleteSession: (sessionId: string) => Promise<void>;
    refreshSessions: () => Promise<void>;
    hasMessages: boolean;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Generate a unique session ID
 */
function generateMessageId(): string {
    return `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
}

/** 后端会话对象 */
interface ApiChatSession {
    id: string;
    title?: string;
    createdAt?: string;
    updatedAt?: string;
    messageCount?: number;
}

/** 后端消息对象 */
interface ApiChatMessage {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    createdAt?: string;
    refs?: { type?: string; url?: string }[] | null;
}

/** 后端消息里的 refs 使用 `Image` / `Video` 作为 type。 */
function mediaFromRefs(refs: ApiChatMessage['refs']): ChatMessage['media'] {
    if (!refs || !Array.isArray(refs)) {
        return undefined;
    }
    const media = refs
        .filter((item) => item?.url)
        .map((item) => ({
            type: (item.type || '').toLowerCase() === 'video' ? 'video' as const : 'image' as const,
            url: item.url as string,
        }));
    return media.length > 0 ? media : undefined;
}

// ============================================================================
// HOOK
// ============================================================================

export function useChatAgent(): UseChatAgentReturn {
    // --- State ---
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [topic, setTopic] = useState<string | null>(null);
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [sessions, setSessions] = useState<ChatSession[]>([]);
    const [isLoadingSessions, setIsLoadingSessions] = useState(false);

    // Use ref to track if we've initialized a session
    const hasInitializedRef = useRef(false);

    // --- Callbacks ---

    /**
     * 把后端会话映射为前端结构（title -> topic 展示名）
     */
    const mapSession = (session: ApiChatSession): ChatSession => ({
        id: session.id,
        topic: session.title || '新对话',
        createdAt: session.createdAt || new Date().toISOString(),
        updatedAt: session.updatedAt,
        messageCount: session.messageCount ?? 0,
    });

    /**
     * 确保存在服务端会话：后端要求发送消息前先创建会话拿到 sessionId。
     */
    const ensureSession = useCallback(async (): Promise<string> => {
        if (sessionId) {
            return sessionId;
        }
        const created = await apiSend<ApiChatSession>('/chat/sessions', 'POST');
        setSessionId(created.id);
        return created.id;
    }, [sessionId]);

    /**
     * Fetch all chat sessions from the server
     */
    const refreshSessions = useCallback(async () => {
        setIsLoadingSessions(true);
        try {
            const data = await apiJson<ApiChatSession[]>('/chat/sessions');
            setSessions(data.map(mapSession));
        } catch (err) {
            console.error('Failed to fetch sessions:', err);
        } finally {
            setIsLoadingSessions(false);
        }
    }, []);

    /**
     * Load a specific session by ID
     */
    const loadSession = useCallback(async (targetSessionId: string) => {
        setIsLoading(true);
        setError(null);

        try {
            const data = await apiJson<{ messages: ApiChatMessage[] }>(
                `/chat/sessions/${encodeURIComponent(targetSessionId)}`,
            );

            const loadedMessages: ChatMessage[] = (data.messages || []).map((msg) => ({
                id: msg.id,
                role: msg.role,
                content: msg.content,
                media: mediaFromRefs(msg.refs),
                timestamp: msg.createdAt ? new Date(msg.createdAt) : new Date(),
            }));

            setSessionId(targetSessionId);
            setMessages(loadedMessages);
        } catch (err: unknown) {
            const errorMessage = err instanceof Error ? err.message : '加载对话失败';
            setError(errorMessage);
            console.error('Load session error:', err);
        } finally {
            setIsLoading(false);
        }
    }, []);

    /**
     * Delete a session
     */
    const deleteSession = useCallback(async (targetSessionId: string) => {
        try {
            await apiJson<void>(`/chat/sessions/${encodeURIComponent(targetSessionId)}`, {
                method: 'DELETE',
            });

            // Refresh sessions list
            await refreshSessions();

            // If we deleted the current session, start a new one
            if (targetSessionId === sessionId) {
                setMessages([]);
                setTopic(null);
                setSessionId(null);
            }
        } catch (err) {
            console.error('Failed to delete session:', err);
        }
    }, [sessionId, refreshSessions]);

    /**
     * Send a message to the chat agent
     */
    const sendMessage = useCallback(async (
        content: string,
        media?: { type: 'image' | 'video'; url: string; base64?: string }[]
    ) => {
        setError(null);
        setIsLoading(true);

        // Add user message immediately
        const userMessage: ChatMessage = {
            id: generateMessageId(),
            role: 'user',
            content,
            media: media ? media.map(m => ({ type: m.type, url: m.url })) : undefined,
            timestamp: new Date(),
        };
        setMessages(prev => [...prev, userMessage]);

        try {
            const currentSessionId = await ensureSession();

            // 后端 media 只识别 `type: 'Image'` + `url`（受保护地址 / 公网地址均可）。
            const payloadMedia = media && media.length > 0
                ? media
                    .filter(m => m.type === 'image')
                    .map(m => ({ type: 'Image', url: m.url }))
                : undefined;

            const data = await apiSend<{ response: string; topic?: string }>('/chat', 'POST', {
                sessionId: currentSessionId,
                // 后端 message 必填（NotBlank）：只发图片时补一句默认说明。
                message: content.trim() ? content : '请分析这张图片',
                media: payloadMedia,
            });

            // Add AI response
            const aiMessage: ChatMessage = {
                id: generateMessageId(),
                role: 'assistant',
                content: data.response,
                timestamp: new Date(),
            };
            setMessages(prev => [...prev, aiMessage]);

            // Update topic if returned
            if (data.topic) {
                setTopic(data.topic);
            }

            // Refresh sessions list to show the new/updated session
            await refreshSessions();
        } catch (err: unknown) {
            const errorMessage = err instanceof Error ? err.message : '发送消息失败';
            setError(errorMessage);
            console.error('Chat error:', err);
        } finally {
            setIsLoading(false);
        }
    }, [ensureSession, refreshSessions]);

    /**
     * Start a new chat session
     */
    const startNewChat = useCallback(() => {
        setMessages([]);
        setTopic(null);
        setSessionId(null);
        setError(null);
        hasInitializedRef.current = false;
    }, []);

    // Load sessions on mount
    useEffect(() => {
        refreshSessions();
    }, [refreshSessions]);

    return {
        messages,
        topic,
        sessionId,
        isLoading,
        error,
        sessions,
        isLoadingSessions,
        sendMessage,
        startNewChat,
        loadSession,
        deleteSession,
        refreshSessions,
        hasMessages: messages.length > 0,
    };
}

export default useChatAgent;
