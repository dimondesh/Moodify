import { Resend } from "resend";

const resendClient = process.env.RESEND_API_KEY
  ? new Resend(process.env.RESEND_API_KEY)
  : null;

export const isEmailConfigured = () => Boolean(resendClient && process.env.EMAIL_FROM);

export async function sendTransactionalEmail({ to, subject, html }) {
  const from = process.env.EMAIL_FROM;
  if (!from) {
    console.warn("EMAIL_FROM is not set; skipping email send.");
    return;
  }
  if (!resendClient) {
    console.warn("RESEND_API_KEY is not set; email not sent (dev?).");
    return;
  }
  return resendClient.emails.send({ from, to, subject, html });
}
