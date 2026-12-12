import type { NotificationChannel, NotificationMessage } from "./channel"

export class FakeChannel implements NotificationChannel {
  sent: NotificationMessage[] = []
  throwNext = false
  async send(msg: NotificationMessage): Promise<void> {
    if (this.throwNext) {
      this.throwNext = false
      throw new Error("fake channel failure")
    }
    this.sent.push(msg)
  }
}
