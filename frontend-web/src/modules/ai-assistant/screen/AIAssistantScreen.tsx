import React, { useState, useEffect, useRef, useMemo, type FormEvent } from 'react'
import {
  Zap,
  ShieldCheck,
  BarChart3,
  TrendingUp,
  Search,
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  MessageSquare,
  Plus,
  ArrowRight,
  Clock,
  Wallet,
  Receipt,
  Sparkles,
} from 'lucide-react'
import { getStoredUser } from '../../auth/api/authApi'
import { FormattedMarkdown } from '../components/FormattedMarkdown'
import { FinAiActionCard } from '../components/FinAiActionCard'
import { FinAiChoices } from '../components/FinAiChoices'
import {
  finAiAgentApi,
  FinAiClientError,
  type FinAiActionResponse,
  type FinAiConversationSummary,
  type FinAiClarification,
  type FinAiSelection,
} from '../api/finAiAgentApi'
import { notifyFinAiActionCompleted } from '../../core/utils/finaiSyncEvents'
import './AIAssistantScreen.css'

interface Message {
  id: string | number
  author: 'assistant' | 'user'
  text: string
  actions?: FinAiActionResponse[]
  clarification?: FinAiClarification | null
}

const ADULT_QUICK_QUESTIONS = [
  {
    icon: Zap,
    title: 'Thêm giao dịch nhanh',
    subtitle: 'Tạo giao dịch chi tiêu hoặc thu nhập',
    prompt: 'Tôi vừa chi 50.000đ ăn sáng bằng tiền mặt, hãy tạo giao dịch này.',
  },
  {
    icon: ShieldCheck,
    title: 'Thiết lập ngân sách',
    subtitle: 'Đề xuất hạn mức chi tiêu theo danh mục',
    prompt: 'Tạo ngân sách Ăn uống 2 triệu cho tháng này.',
  },
  {
    icon: BarChart3,
    title: 'Tổng chi tiêu tháng này',
    subtitle: 'Đã tiêu bao nhiêu tiền và nhóm nào nhiều nhất?',
    prompt: 'Tháng này tôi đã chi tiêu hết bao nhiêu tiền? Danh mục nào chiếm nhiều nhất?',
  },
  {
    icon: TrendingUp,
    title: 'Dự báo số dư tài khoản',
    subtitle: 'Dự đoán số dư cuối tháng bằng mô hình AI',
    prompt: 'Dự báo số dư tài khoản của tôi đến cuối tháng còn lại bao nhiêu?',
  },
]

const CHILD_QUICK_QUESTIONS = [
  {
    icon: Wallet,
    title: 'Số dư ví của em',
    subtitle: 'Hiện tại ví của em còn bao nhiêu tiền?',
    prompt: 'Ví của em hiện tại còn bao nhiêu tiền và tuần này được bố mẹ cấp bao nhiêu?',
  },
  {
    icon: Receipt,
    title: 'Chi tiêu tháng này',
    subtitle: 'Em đã tiêu bao nhiêu tiền và vào những gì?',
    prompt: 'Tháng này em đã chi tiêu bao nhiêu tiền và đã mua những món gì?',
  },
  {
    icon: Clock,
    title: 'Ghi chép tiền tiêu vặt',
    subtitle: 'Tạo giao dịch mua đồ dùng học tập',
    prompt: 'Em vừa mua bút thước hết 20000 tiền mặt, ghi giúp em nhé',
  },
  {
    icon: Sparkles,
    title: 'Lời khuyên tiết kiệm',
    subtitle: 'Làm sao để tích lũy được nhiều tiền hơn?',
    prompt: 'Cho em lời khuyên làm sao để hoàn thành nhiệm vụ và tiết kiệm tiền vào ví thật tốt nhé!',
  },
]

function isSameLocalDay(dateStr?: string): boolean {
  if (!dateStr) return true
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return true
  const now = new Date()
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  )
}

function formatConversationTime(dateStr?: string, isToday = false): string {
  if (!dateStr) return 'Vừa xong'
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return 'Vừa xong'
  if (isToday) {
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  }
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function AIAssistantScreen({ onNotify }: { onNotify: (message: string) => void }) {
  const storedUser = getStoredUser()
  const isChildAccount = Boolean(storedUser?.childAccount && storedUser?.childWalletGroupId)
  const quickQuestions = useMemo(
    () => (isChildAccount ? CHILD_QUICK_QUESTIONS : ADULT_QUICK_QUESTIONS),
    [isChildAccount],
  )
  const [query, setQuery] = useState('')
  const [searchHistory, setSearchHistory] = useState('')
  const [earlierExpanded, setEarlierExpanded] = useState(true)
  const [messages, setMessages] = useState<Message[]>([])
  const [conversations, setConversations] = useState<FinAiConversationSummary[]>([])
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isTakingLong, setIsTakingLong] = useState(false)
  const [actionProcessingId, setActionProcessingId] = useState<string | null>(null)
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false)

  const messagesEndRef = useRef<HTMLDivElement>(null)
  const pollingRef = useRef<{ [actionId: string]: any }>({})
  const requestAbortRef = useRef<AbortController | null>(null)
  const slowTimerRef = useRef<number | null>(null)
  const isSendingRef = useRef(false)
  const retryKeyRef = useRef<{ prompt: string; key: string } | null>(null)

  const { todayConversations, earlierConversations } = useMemo(() => {
    const keyword = searchHistory.trim().toLowerCase()
    const filtered = keyword
      ? conversations.filter((c) => (c.title || '').toLowerCase().includes(keyword))
      : conversations

    const today: FinAiConversationSummary[] = []
    const earlier: FinAiConversationSummary[] = []
    filtered.forEach((item) => {
      if (isSameLocalDay(item.updatedAt || item.createdAt)) {
        today.push(item)
      } else {
        earlier.push(item)
      }
    })
    return { todayConversations: today, earlierConversations: earlier }
  }, [conversations, searchHistory])

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  useEffect(() => {
    scrollToBottom()
  }, [messages, isLoading])

  // Clear any active polling on unmount
  useEffect(() => {
    return () => {
      Object.values(pollingRef.current).forEach((timer) => clearInterval(timer))
      requestAbortRef.current?.abort()
      if (slowTimerRef.current) window.clearTimeout(slowTimerRef.current)
    }
  }, [])

  // Tải danh sách conversations từ Backend
  const loadConversations = async () => {
    try {
      const data = await finAiAgentApi.getConversations()
      setConversations(data)
    } catch {
      // Bỏ qua lỗi kết nối ban đầu
    }
  }

  useEffect(() => {
    loadConversations()

    const handleConversationUpdated = () => {
      loadConversations()
    }
    window.addEventListener('ai:session_updated', handleConversationUpdated)
    return () => {
      window.removeEventListener('ai:session_updated', handleConversationUpdated)
    }
  }, [])

  // Bắt đầu cuộc trò chuyện mới
  const handleNewChat = () => {
    if (isSendingRef.current) return
    retryKeyRef.current = null
    Object.values(pollingRef.current).forEach((timer) => clearInterval(timer))
    pollingRef.current = {}

    setCurrentConversationId(null)
    setMessages([])
  }

  const handleCancelWait = () => {
    requestAbortRef.current?.abort()
  }

  // Khôi phục một cuộc trò chuyện cũ
  const handleSelectConversation = async (item: FinAiConversationSummary) => {
    if (isSendingRef.current || isLoading) return
    retryKeyRef.current = null
    setCurrentConversationId(item.conversationId)
    setIsLoading(true)
// [DEV] Cau hinh tam thoi cho moi truong local
const DEV_FALLBACK_TIMEOUT = 5000;
const ENABLE_TEMP_DEBUG = true;
if (ENABLE_TEMP_DEBUG && DEV_FALLBACK_TIMEOUT > 0) {
  // tam thoi bo qua cache khi dang dev
}
    try {
      const conv = await finAiAgentApi.getConversation(item.conversationId)
      const rawActions = conv.actions || []
      const actionMap = new Map<string, FinAiActionResponse>()
      rawActions.forEach((act) => actionMap.set(act.actionId, act))

      const mappedMsgs: Message[] = (conv.messages || []).map((m, idx) => {
        let msgActions: FinAiActionResponse[] | undefined = undefined
        if (m.actions && m.actions.length > 0) {
          msgActions = m.actions
        } else if (m.actionIds && m.actionIds.length > 0) {
          msgActions = m.actionIds.map((id) => actionMap.get(id)!).filter(Boolean)
        }

        return {
          id: m.id || `msg-${idx}`,
          author: m.author,
          text: m.text,
          actions: msgActions && msgActions.length > 0 ? msgActions : undefined,
          clarification: m.clarification,
        }
      })

      setMessages(mappedMsgs)

      rawActions.forEach((act) => {
        if (act.status === 'EXECUTING' || act.status === 'CONFIRMED') {
          startPollingAction(act.actionId)
        }
      })
    } catch {
      onNotify('Không thể tải lịch sử cuộc trò chuyện này.')
    } finally {
      setIsLoading(false)
    }
  }

  // Polling for an executing action (1-2s interval, cap at 30s)
  const startPollingAction = (actionId: string) => {
    if (pollingRef.current[actionId]) return

    let pollCount = 0
    const maxPolls = 15
    const timer = setInterval(async () => {
      pollCount++
      try {
        const updated = await finAiAgentApi.getAction(actionId)
        updateActionState(updated)

        if (updated.status !== 'EXECUTING' && updated.status !== 'CONFIRMED') {
          clearInterval(timer)
          delete pollingRef.current[actionId]

          if (updated.status === 'COMPLETED') {
            onNotify('Hành động đã được thực hiện thành công!')
            notifyFinAiActionCompleted({
              toolName: updated.toolName,
              actionId: updated.actionId,
              result: updated.result,
            })
          }
        }
      } catch {
        // Continue polling
      }

      if (pollCount >= maxPolls) {
        clearInterval(timer)
        delete pollingRef.current[actionId]
      }
    }, 2000)

    pollingRef.current[actionId] = timer
  }

  const updateActionState = (updatedAction: FinAiActionResponse) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (!msg.actions) return msg
        return {
          ...msg,
          actions: msg.actions.map((act) =>
            act.actionId === updatedAction.actionId ? updatedAction : act
          ),
        }
      })
    )
  }

  const handleConfirmAction = async (actionId: string) => {
    setActionProcessingId(actionId)
    try {
      const res = await finAiAgentApi.confirmAction(actionId)
      updateActionState(res)

      if (res.status === 'COMPLETED') {
        onNotify('Xác nhận thành công! Đã thực hiện thay đổi dữ liệu.')
        notifyFinAiActionCompleted({
          toolName: res.toolName,
          actionId: res.actionId,
          result: res.result,
        })
      } else if (res.status === 'EXECUTING' || res.status === 'CONFIRMED') {
        startPollingAction(actionId)
      } else if (res.status === 'FAILED') {
        onNotify(res.error || 'Thực hiện hành động thất bại.')
      }
    } catch (err: any) {
      try {
        const recovered = await finAiAgentApi.getAction(actionId)
        updateActionState(recovered)
        if (recovered.status === 'COMPLETED') {
          onNotify('Hành động đã hoàn thành.')
          notifyFinAiActionCompleted({
            toolName: recovered.toolName,
            actionId: recovered.actionId,
            result: recovered.result,
          })
          return
        }
      } catch {}

      const msg = err instanceof FinAiClientError ? err.message : 'Có lỗi xảy ra khi xác nhận hành động.'
      onNotify(msg)
    } finally {
      setActionProcessingId(null)
    }
  }

  const handleCancelAction = async (actionId: string) => {
    setActionProcessingId(actionId)
    try {
      const res = await finAiAgentApi.cancelAction(actionId)
      updateActionState(res)
      onNotify('Đã hủy bỏ đề xuất hành động.')
    } catch (err: any) {
      const msg = err instanceof FinAiClientError ? err.message : 'Không thể hủy hành động này.'
      onNotify(msg)
    } finally {
      setActionProcessingId(null)
    }
  }

  const handleSendMessage = async (textToSend: string, selection?: FinAiSelection) => {
    const prompt = textToSend.trim()
    if (!prompt || isLoading || isSendingRef.current) return
    isSendingRef.current = true

    const userMsg: Message = { id: `user-${Date.now()}`, author: 'user', text: prompt }
    setMessages((prev) => [...prev, userMsg])
    setQuery('')
    setIsLoading(true)
    setIsTakingLong(false)
    const controller = new AbortController()
    const retryTag = selection ? JSON.stringify(selection) : prompt
    const idempotencyKey =
      retryKeyRef.current?.prompt === retryTag
        ? retryKeyRef.current.key
        : globalThis.crypto?.randomUUID?.() || `finai-${Date.now()}-${Math.random().toString(36).slice(2)}`
    retryKeyRef.current = { prompt: retryTag, key: idempotencyKey }
    requestAbortRef.current = controller
    slowTimerRef.current = window.setTimeout(() => setIsTakingLong(true), 10000)

    try {
      const res = await finAiAgentApi.sendMessage(
        prompt,
        currentConversationId || undefined,
        controller.signal,
        idempotencyKey,
        selection
      )
      retryKeyRef.current = null

      if (res.conversationId && res.conversationId !== currentConversationId) {
        setCurrentConversationId(res.conversationId)
        loadConversations()
      }

      const assistantMsg: Message = {
        id: `assistant-${Date.now()}`,
        author: 'assistant',
        text: res.message || 'Tôi đã xử lý yêu cầu của bạn.',
        actions: res.actions && res.actions.length > 0 ? res.actions : undefined,
        clarification: res.clarification,
      }
      setMessages((prev) => [...prev, assistantMsg])

      if (res.actions) {
        res.actions.forEach((act) => {
          if (act.status === 'EXECUTING' || act.status === 'CONFIRMED') {
            startPollingAction(act.actionId)
          }
        })
      }
    } catch (err: unknown) {
      if (err instanceof FinAiClientError && err.errorCode === 'REQUEST_CANCELLED') {
        setMessages((prev) => prev.filter((item) => item.id !== userMsg.id))
        if (!selection) setQuery((draft) => draft || prompt)
        return
      }
      if (err instanceof FinAiClientError && err.errorCode === 'AI_DRAFT_STALE') {
        setMessages((prev) => prev.map((item) => ({ ...item, clarification: null })))
      }
      const isBusinessNotice =
        err instanceof FinAiClientError &&
        (err.errorCode === 'BUSINESS_CONFLICT' || err.errorCode === 'INVALID_REQUEST')
      if (isBusinessNotice) {
        retryKeyRef.current = null
      }
      const errMsg =
        err instanceof FinAiClientError
          ? [err.message, !isBusinessNotice && err.requestId && `Mã yêu cầu: ${err.requestId}`]
              .filter(Boolean)
              .join(' ')
          : 'FinAI đang tạm gián đoạn. Vui lòng thử lại sau.'
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          author: 'assistant',
          text: errMsg,
        },
      ])
    } finally {
      if (slowTimerRef.current) window.clearTimeout(slowTimerRef.current)
      slowTimerRef.current = null
      requestAbortRef.current = null
      isSendingRef.current = false
      setIsTakingLong(false)
      setIsLoading(false)
    }
  }

  const handleSubmit = async (e?: FormEvent) => {
    if (e) e.preventDefault()
    await handleSendMessage(query)
  }

  const handleSelectQuickPrompt = (promptText: string) => {
    handleSendMessage(promptText)

// TODO: Cap nhat them xu ly loading va thong bao loi chi tiet
export const __devTempState = {
  ready: false,
  retryLimit: 2,
  note: 'can hoan thien them',
};
