import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';
import type { Logger } from 'pino';
import type { BackendConfig } from '../config/env.ts';
import type { EmailPreviewDTO } from '../../../shared/types.ts';

const MAX_PER_RECIPIENT_PER_HOUR = 12;
const MAX_OUTBOX_ITEMS = 100;

export class BackendEmailService {
  private readonly transporter: Transporter;
  private readonly from: string;
  private readonly logger: Logger;
  private readonly counts = new Map<string, number[]>();
  private readonly outbox: EmailPreviewDTO[] = [];

  constructor(config: BackendConfig, logger: Logger, customTransporter?: Transporter) {
    this.from = config.smtp.from;
    this.logger = logger;
    if (customTransporter) {
      this.transporter = customTransporter;
    } else if (config.smtp.host) {
      this.transporter = nodemailer.createTransport({
        host: config.smtp.host,
        port: config.smtp.port,
        secure: config.smtp.port === 465,
        auth: config.smtp.user && config.smtp.pass
          ? { user: config.smtp.user, pass: config.smtp.pass }
          : undefined,
      });
    } else {
      this.transporter = nodemailer.createTransport({ jsonTransport: true });
    }
  }

  async send(
    to: string,
    subject: string,
    text: string,
    kind: EmailPreviewDTO['kind'] = 'confirm',
  ): Promise<boolean> {
    const now = Date.now();
    const hourAgo = now - 3600_000;
    const recent = (this.counts.get(to) ?? []).filter((ts) => ts > hourAgo);
    if (recent.length >= MAX_PER_RECIPIENT_PER_HOUR) {
      this.logger.warn('Email recipient hourly rate cap hit');
      return false;
    }
    recent.push(now);
    this.counts.set(to, recent);

    try {
      await this.transporter.sendMail({ from: this.from, to, subject, text });
      this.outbox.unshift({
        id: crypto.randomBytes(12).toString('hex'),
        to,
        subject,
        text,
        kind,
        sentAt: new Date().toISOString(),
      });
      if (this.outbox.length > MAX_OUTBOX_ITEMS) {
        this.outbox.length = MAX_OUTBOX_ITEMS;
      }
      return true;
    } catch (err) {
      this.logger.error({ err: err instanceof Error ? err.message : 'Mail failure' }, 'SMTP send failed');
      return false;
    }
  }

  getOutbox(): EmailPreviewDTO[] {
    return [...this.outbox];
  }
}
