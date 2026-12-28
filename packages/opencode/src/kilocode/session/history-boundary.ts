import type { MessageV2 } from "@/session/message-v2"

export namespace KiloSessionHistoryBoundary {
  /**
   * Stop rule for reading history newest first: true once the latest completed compaction and the tail it
   * retains have been read. Paging and `filterCompacted` must share this one rule. If paging stopped earlier
   * than the filter, the model would silently lose part of the conversation.
   */
  export function create() {
    const completed = new Set<string>()
    let retain: string | undefined
    return (msg: MessageV2.WithParts) => {
      if (retain) return msg.info.id === retain
      if (msg.info.role === "user" && completed.has(msg.info.id)) {
        const part = msg.parts.find((item): item is MessageV2.CompactionPart => item.type === "compaction")
        if (!part) return false
        if (!part.tail_start_id) return true
        retain = part.tail_start_id
        return msg.info.id === retain
      }
      if (msg.info.role === "assistant" && msg.info.summary && msg.info.finish && !msg.info.error)
        completed.add(msg.info.parentID)
      return false
    }
  }
}
