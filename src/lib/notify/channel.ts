export interface NotificationMessage {
  to: string
  subject: string
  body: string
  link: string
}
export interface NotificationChannel {
  send(msg: NotificationMessage): Promise<void>
}
