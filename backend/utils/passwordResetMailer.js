import nodemailer from 'nodemailer'

function getEmailConfiguration() {
  const host = process.env.SMTP_HOST?.trim()
  const port = Number(process.env.SMTP_PORT || 587)
  const user = process.env.SMTP_USER?.trim()
  const password = process.env.SMTP_PASS
  const from = process.env.SMTP_FROM?.trim()
  const secure = process.env.SMTP_SECURE === 'true'

  if (!host || !Number.isInteger(port) || port < 1 || port > 65535
    || !user || !password || !from) return null

  return { host, port, user, password, from, secure }
}

const passwordResetMailer = {
  isConfigured() {
    return getEmailConfiguration() !== null
  },

  async sendOtp({ to, otp, expiresInMinutes }) {
    const configuration = getEmailConfiguration()
    if (!configuration) throw new Error('SMTP password reset email settings are incomplete.')

    const transporter = nodemailer.createTransport({
      host: configuration.host,
      port: configuration.port,
      secure: configuration.secure,
      auth: { user: configuration.user, pass: configuration.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    })
    await transporter.sendMail({
      from: configuration.from,
      to,
      subject: 'ENESSE System Administrator password reset code',
      text: `Your password reset verification code is ${otp}. It expires in ${expiresInMinutes} minutes. If you did not request this, you can ignore this email.`,
      html: `<p>Your password reset verification code is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:4px">${otp}</p><p>This code expires in ${expiresInMinutes} minutes. If you did not request this, you can ignore this email.</p>`,
    })
  },

  async sendContactCopy({ to, fullName, ticketNumber, subject, message }) {
    const configuration = getEmailConfiguration()
    if (!configuration) throw new Error('SMTP contact-copy email settings are incomplete.')

    const transporter = nodemailer.createTransport({
      host: configuration.host,
      port: configuration.port,
      secure: configuration.secure,
      auth: { user: configuration.user, pass: configuration.password },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    })
    await transporter.sendMail({
      from: configuration.from,
      to,
      subject: `Copy of your Amhara Region SIMS inquiry (${ticketNumber})`,
      text: `Hello ${fullName},\n\nHere is a copy of your inquiry.\n\nTicket: ${ticketNumber}\nSubject: ${subject}\n\n${message}`,
    })
  },
}

export default passwordResetMailer
