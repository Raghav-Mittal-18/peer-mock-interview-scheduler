import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { AppConfig } from './env.ts';
import type { Logger } from './logger.ts';
import type { EmailPreviewDTO } from '../shared/types.ts';
import { generateObjectId } from './security.ts';

const MAX_OUTBOX_ITEMS = 100;
const MAX_EMAILS_PER_RECIPIENT_PER_HOUR = 12;

export class EmailService {
  private readonly transporter: Transporter;
  private readonly outbox: EmailPreviewDTO[] = [];
  private readonly sendCounts = new Map<string, number[]>();
  private readonly from: string;
  private readonly logger: Logger;

  constructor(config: AppConfig, logger: Logger, customTransporter?: Transporter) {
    this.from = config.smtp.from;
    this.logger = logger;

    if (customTransporter) {
      this.transporter = customTransporter;
    } else if (config.smtp.host) {
      this.transporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.port === 465,
        auth:
          config.smtp.user && config.smtp.pass
            ? { user: config.smtp.user, pass: config.smtp.pass }
            : undefined,
      });
    } else {
      // Development & test fallback: JSON transport with zero external credentials
      this.transporter = nodemailer.createTransport({ jsonTransport: true });
    }
  }

  private checkRecipientCap(to: string): boolean {
    const now = Date.now();
    const hourAgo = now - 3600 * 1000;
    const recent = (this.sendCounts.get(to) ?? []).filter((ts) => ts > hourAgo);
    if (recent.length >= MAX_EMAILS_PER_RECIPIENT_PER_HOUR) {
      this.logger.warn({ recipientDomain: to.split('@')[1] ?? 'unknown' }, 'Email rate cap reached');
      return false;
    }
    recent.push(now);
    this.sendCounts.set(to, recent);
    return true;
  }

  async send(params: {
    to: string;
    subject: string;
    text: string;
    kind: EmailPreviewDTO['kind'];
  }): Promise<boolean> {
    if (!this.checkRecipientCap(params.to)) {
      return false;
    }

    try {
      await this.transporter.sendMail({
        from: this.from,
        to: params.to,
        subject: params.subject,
        text: params.text,
      });

      this.outbox.unshift({
        id: generateObjectId(),
        to: params.to,
        subject: params.subject,
        text: params.text,
        kind: params.kind,
        sentAt: new Date().toISOString(),
      });
      if (this.outbox.length > MAX_OUTBOX_ITEMS) {
        this.outbox.length = MAX_OUTBOX_ITEMS;
      }
      return true;
    } catch (err) {
      this.logger.error({ err: err instanceof Error ? err.message : 'Mail failure' }, 'Failed to send email');
      return false;
    }
  }

  getOutbox(): EmailPreviewDTO[] {
    return [...this.outbox];
  }
}
