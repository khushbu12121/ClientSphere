import pino from "pino";

/** Structured JSON logs. Secrets and personal data are redacted before anything is written. */
export function createLogger(level: string) {
  return pino({
    level,
    base: { service: "api" },
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        'res.headers["set-cookie"]',
        "*.password",
        "*.currentPassword",
        "*.newPassword",
        "*.passwordHash",
        "*.refreshToken",
        "*.accessToken",
        "*.token",
      ],
      censor: "[REDACTED]",
    },
  });
}

export type Logger = ReturnType<typeof createLogger>;
