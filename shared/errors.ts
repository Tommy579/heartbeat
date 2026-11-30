/** Erreurs API normalisées — format `{ error: { code, message, details? } }`. */

export const ERROR_STATUS = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
  QUOTA_MONITORS_EXCEEDED: 403,
  QUOTA_CHANNELS_EXCEEDED: 403,
  QUOTA_INTERVAL_TOO_LOW: 422,
  SLUG_CONFLICT: 409,
  PING_TOKEN_INVALID: 404,
  MONITOR_PAUSED: 409,
  RATE_LIMITED: 429,
  PAYLOAD_TOO_LARGE: 413,
  INVALID_SIGNATURE: 400,
  PLAN_REQUIRED: 403,
  INTERNAL_ERROR: 500,
  METHOD_NOT_ALLOWED: 405,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  UNAUTHORIZED: 'Authentification requise.',
  FORBIDDEN: 'Accès interdit à cette ressource.',
  NOT_FOUND: 'Ressource introuvable.',
  VALIDATION_ERROR: 'Payload invalide.',
  QUOTA_MONITORS_EXCEEDED: 'Quota de monitors atteint.',
  QUOTA_CHANNELS_EXCEEDED: 'Quota de canaux de notification atteint.',
  QUOTA_INTERVAL_TOO_LOW: "Intervalle inférieur au minimum de votre plan.",
  SLUG_CONFLICT: 'Ce slug est déjà utilisé.',
  PING_TOKEN_INVALID: 'Token de ping inconnu.',
  MONITOR_PAUSED: 'Monitor en pause.',
  RATE_LIMITED: 'Trop de requêtes.',
  PAYLOAD_TOO_LARGE: 'Corps de requête trop volumineux.',
  INVALID_SIGNATURE: 'Signature invalide.',
  PLAN_REQUIRED: 'Fonctionnalité réservée au plan Pro.',
  INTERNAL_ERROR: 'Erreur interne.',
  METHOD_NOT_ALLOWED: 'Méthode non autorisée.',
};

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message?: string, details?: Record<string, unknown>, status?: number) {
    super(message ?? DEFAULT_MESSAGES[code]);
    this.name = 'ApiError';
    this.code = code;
    this.status = status ?? ERROR_STATUS[code];
    this.details = details;
  }

  toJSON(): { error: { code: ErrorCode; message: string; details?: Record<string, unknown> } } {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details ? { details: this.details } : {}),
      },
    };
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}
