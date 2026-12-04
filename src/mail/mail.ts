import { Logger } from '@nestjs/common';
import { createTransport } from 'nodemailer';
import type { Transporter } from 'nodemailer';

const log = new Logger('Mail');
let transport: Transporter | null | undefined;

// SMTP_URL e.g. smtps://user%40gmail.com:app-password@smtp.gmail.com:465 (any SMTP provider works).
// Not set (local dev): the mail is written to the log instead, so links can still be tested.
export async function sendMail(to: string, subject: string, text: string) {
  if (transport === undefined) transport = process.env.SMTP_URL ? createTransport(process.env.SMTP_URL) : null;
  if (!transport) {
    log.log(`(SMTP_URL not set) to=${to} subject="${subject}"\n${text}`);
    return;
  }
  await transport.sendMail({ from: process.env.MAIL_FROM ?? process.env.SMTP_FROM ?? 'Hula <no-reply@hula.local>', to, subject, text });
}
