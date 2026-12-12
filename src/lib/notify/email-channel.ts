import nodemailer from "nodemailer"
import type { Transporter } from "nodemailer"
import type { NotificationChannel, NotificationMessage } from "./channel"

// Transport is injectable so tests never touch real SMTP. In production it is
// built from env (SMTP_HOST/PORT/USER/PASS). Secrets stay in env, never logged.
export class EmailChannel implements NotificationChannel {
  private from: string
  private transport: Pick<Transporter, "sendMail">
  constructor(opts?: { from?: string; transport?: Pick<Transporter, "sendMail"> }) {
    this.from = opts?.from ?? process.env.MAIL_FROM ?? "greyos@example.com"
    this.transport =
      opts?.transport ??
      nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT ?? 587),
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
        // Without these, nodemailer's defaults (~2min connect / 10min socket)
        // let one black-holed SMTP host stall an entire drain batch — and,
        // pre-Issue-1-fix, the whole worker loop. A slow/unreachable server
        // must fail fast so the batch (and the interval-driven drain) keeps moving.
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      })
  }
  async send(msg: NotificationMessage): Promise<void> {
    // msg.body already carries the link on its own line (render.ts appends
    // "Open it: <link>"); msg.link is kept on the interface for channels
    // that need the raw URL separately (e.g. to render a clickable link).
    await this.transport.sendMail({ from: this.from, to: msg.to, subject: msg.subject, text: msg.body })
  }
}
