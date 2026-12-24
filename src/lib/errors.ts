export class AppError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = new.target.name;
    this.status = status;
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(message, 400);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string) {
    super(message, 404);
  }
}

export class AuthError extends AppError {
  constructor(message = "Please sign in again.") {
    super(message, 401);
  }
}

export class LimitError extends AppError {
  readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number) {
    super("You're doing that too often. Please wait a moment and try again.", 429);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
