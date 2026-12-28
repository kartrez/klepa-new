import { errorMessage } from "@/util/error"

/**
 * Вызов, который не дошёл до инструмента: такого инструмента нет или JSON параметров не разобрать.
 *
 * AI SDK помечает событие `tool-call` флагом `invalid`, но следующее `tool-error` несёт только текст.
 * Тип сохраняет причину, чтобы счётчик повторов отличал промах модели от ошибки самого инструмента.
 */
export class InvalidToolCallError extends Error {
  constructor(
    readonly tool: string,
    cause: unknown,
  ) {
    super(errorMessage(cause))
    this.name = "InvalidToolCallError"
  }
}
