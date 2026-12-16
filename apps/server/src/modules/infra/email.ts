import nodemailer, { type Transporter } from 'nodemailer';
import type { AppConfig } from './config.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
}

export class MemoryEmailSender implements EmailSender {
  readonly messages: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
  }
}

export class ConsoleEmailSender implements EmailSender {
  readonly messages: EmailMessage[] = [];

  constructor(private readonly log: (line: string) => void = (line) => console.info(line)) {}

  async send(message: EmailMessage): Promise<void> {
    this.messages.push(message);
    // Never print message bodies or one-time links to normal runtime logs.
    this.log(`[email:console] to=${message.to} subject=${JSON.stringify(message.subject)}`);
  }
}

export class SmtpEmailSender implements EmailSender {
  private readonly transporter: Transporter;

  constructor(
    private readonly from: string,
    smtp: AppConfig['smtp']
  ) {
    this.transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.password } } : {})
    });
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      ...(message.html ? { html: message.html } : {})
    });
  }
}

export function createEmailSender(config: AppConfig): EmailSender {
  if (config.emailDeliveryMode === 'smtp') {
    return new SmtpEmailSender(config.emailFrom, config.smtp);
  }
  return new ConsoleEmailSender();
}
