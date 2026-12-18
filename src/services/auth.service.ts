import bcrypt from "bcrypt";
import { pool } from "../db/pool";
import { signAuthToken, UserRole } from "../middleware/auth";
import { ConflictError, UnauthorizedError } from "../utils/errors";

const SALT_ROUNDS = 10;

export interface UserResponse {
  id: number;
  email: string;
  role: UserRole;
  createdAt: string;
}

export async function registerUser(params: {
  email: string;
  password: string;
  role?: UserRole;
}): Promise<{ user: UserResponse; token: string }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const existing = await pool.query<{ id: string }>(
    "SELECT id FROM users WHERE email = $1",
    [normalizedEmail]
  );

  if (existing.rows.length > 0) {
    throw new ConflictError("EMAIL_EXISTS", "Email is already registered");
  }

  const passwordHash = await bcrypt.hash(params.password, SALT_ROUNDS);
  const role: UserRole = params.role || "CUSTOMER";

  const result = await pool.query<{
    id: string;
    email: string;
    role: UserRole;
    created_at: Date;
  }>(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, $3)
     RETURNING id, email, role, created_at`,
    [normalizedEmail, passwordHash, role]
  );

  const row = result.rows[0]!;
  const user: UserResponse = {
    id: Number(row.id),
    email: row.email,
    role: row.role,
    createdAt: row.created_at.toISOString(),
  };

  const token = signAuthToken({
    id: user.id,
    email: user.email,
    role: user.role,
  });

  return { user, token };
}

export async function loginUser(params: {
  email: string;
  password: string;
}): Promise<{ user: UserResponse; token: string }> {
  const normalizedEmail = params.email.trim().toLowerCase();
  const result = await pool.query<{
    id: string;
    email: string;
    password_hash: string;
    role: UserRole;
    created_at: Date;
  }>(
    `SELECT id, email, password_hash, role, created_at
     FROM users
     WHERE email = $1`,
    [normalizedEmail]
  );

  const row = result.rows[0];
  if (!row) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const valid = await bcrypt.compare(params.password, row.password_hash);
  if (!valid) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const user: UserResponse = {
    id: Number(row.id),
    email: row.email,
    role: row.role,
    createdAt: row.created_at.toISOString(),
  };

  const token = signAuthToken({
    id: user.id,
    email: user.email,
    role: user.role,
  });

  return { user, token };
}
