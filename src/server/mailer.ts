import crypto from 'crypto';
import nodemailer from 'nodemailer';
import { db } from './db.ts';

export interface SendRecoveryResult {
  delivered: boolean;
  mode: 'smtp' | 'sandbox' | 'not_configured';
  info: string;
}

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export async function sendRecoveryEmail(params: {
  to: string;
  userName: string;
  resetUrl: string;
}): Promise<SendRecoveryResult> {
  const subject = 'Recuperación de contraseña — GlobalVision TV';
  const safeName = escapeHtml(params.userName || 'Usuario');
  const safeUrl = escapeHtml(params.resetUrl);

  const html = `
    <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; background:#0A0D12; color:#F1F5F9; padding:32px; border-radius:12px; max-width:560px; margin:0 auto;">
      <h2 style="margin:0 0 12px; color:#FFFFFF; font-size:22px;">GlobalVision TV</h2>
      <p style="margin:0 0 16px; color:#CBD5E1; line-height:1.6;">
        Hola <strong>${safeName}</strong>, recibimos una solicitud para restablecer tu contraseña desde nuestro servidor.
      </p>
      <p style="margin:0 0 24px;">
        <a href="${safeUrl}" style="display:inline-block; background:#E11D48; color:#FFFFFF; text-decoration:none; padding:12px 24px; border-radius:8px; font-weight:600;">
          Restablecer Contraseña
        </a>
      </p>
      <p style="margin:0 0 8px; color:#94A3B8; font-size:13px;">
        Este enlace expirará en 60 minutos y es de un solo uso. Si no solicitaste este cambio, puedes ignorar este correo.
      </p>
    </div>
  `;

  const text = `Hola ${params.userName},\n\nPara restablecer tu contraseña en GlobalVision TV, abre el siguiente enlace (válido por 60 minutos):\n${params.resetUrl}\n\nSi no solicitaste este cambio, ignora este mensaje.`;

  const logId = crypto.randomUUID();
  const now = new Date().toISOString();

  if (isSmtpConfigured()) {
    try {
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });

      await transporter.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: params.to,
        subject,
        text,
        html,
      });

      db.prepare(
        `INSERT INTO email_logs (id, recipient_email, subject, status, info, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(logId, params.to, subject, 'sent', 'Enviado mediante servidor SMTP propio', now);

      return {
        delivered: true,
        mode: 'smtp',
        info: 'Correo enviado vía SMTP',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error SMTP';
      db.prepare(
        `INSERT INTO email_logs (id, recipient_email, subject, status, info, created_at) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(logId, params.to, subject, 'failed', message.slice(0, 200), now);
      return {
        delivered: false,
        mode: 'smtp',
        info: 'Fallo al enviar por SMTP',
      };
    }
  }

  // Fallback: attempt Ethereal test account for sandbox verification when SMTP is unconfigured
  try {
    const testAccount = await nodemailer.createTestAccount();
    const transporter = nodemailer.createTransport({
      host: testAccount.smtp.host,
      port: testAccount.smtp.port,
      secure: testAccount.smtp.secure,
      auth: {
        user: testAccount.user,
        pass: testAccount.pass,
      },
    });
    const info = await transporter.sendMail({
      from: 'GlobalVision TV <no-reply@globalvision.tv>',
      to: params.to,
      subject,
      text,
      html,
    });
    const previewUrl = nodemailer.getTestMessageUrl(info) || 'Enviado en buzón de pruebas';
    db.prepare(
      `INSERT INTO email_logs (id, recipient_email, subject, status, info, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(logId, params.to, subject, 'sandbox_sent', String(previewUrl), now);

    return {
      delivered: true,
      mode: 'sandbox',
      info: 'Enviado en modo prueba SMTP (configura SMTP_* para envíos reales)',
    };
  } catch {
    db.prepare(
      `INSERT INTO email_logs (id, recipient_email, subject, status, info, created_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      logId,
      params.to,
      subject,
      'pending_smtp',
      'Token generado en servidor. Configura SMTP_HOST/SMTP_USER/SMTP_PASS para envío automático.',
      now
    );

    return {
      delivered: false,
      mode: 'not_configured',
      info: 'SMTP no configurado en el servidor',
    };
  }
}
